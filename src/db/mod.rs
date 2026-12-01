//! SQLite bootstrap: schema, forward-only migrations, file permissions and the
//! data-directory lock.
//!
//! The database format is the compatibility boundary across builds: same
//! tables, same `user_version`, same WAL settings.
//!
//! Two connections exist per process:
//!
//! * the writer owned by [`crate::store::Store`], which every mutation goes
//!   through;
//! * a read-only replica ([`ReadDb`]) that serves the HTTP chart, loot-log and
//!   benchmark endpoints. WAL lets it read a consistent snapshot without ever
//!   waiting for — or blocking — the writer, so a 7-day price series can be
//!   decoded without stalling the market frame path.

use std::fs;
use std::path::Path;
use std::time::Duration;

use rusqlite::Connection;

use crate::logger::Logger;

mod lock;
mod reader;
mod schema;

#[cfg(test)]
mod tests;

use lock::secure;
use schema::migrate;

pub use lock::lock_data_dir;
pub use reader::ReadDb;
pub use schema::{MODE_LIVE, MODE_OFF, MODE_SHADOW, SCHEMA_SQL};

pub const SCHEMA_VERSION: i64 = 8;
pub const DB_FILENAME: &str = "rollercoin.db";

/// Page accounting for the maintenance loop and the boot-time reclaim hint.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PageStats {
    pub pages: i64,
    pub free: i64,
}

impl PageStats {
    /// Share of the file that is already free, `0.0` when the file is empty.
    pub fn reclaimable_ratio(&self) -> f64 {
        if self.pages <= 0 {
            0.0
        } else {
            self.free as f64 / self.pages as f64
        }
    }
}

/// Current file size and freelist, both in pages.
pub fn page_stats(conn: &Connection) -> PageStats {
    let pages = conn
        .query_row("PRAGMA page_count", [], |row| row.get(0))
        .unwrap_or(0);
    let free = conn
        .query_row("PRAGMA freelist_count", [], |row| row.get(0))
        .unwrap_or(0);
    PageStats { pages, free }
}

/// `PRAGMA auto_vacuum`: 0 none, 1 full, 2 incremental.
pub fn auto_vacuum_mode(conn: &Connection) -> i64 {
    conn.query_row("PRAGMA auto_vacuum", [], |row| row.get(0))
        .unwrap_or(0)
}

/// Installs the SQLite profile tracer that feeds [`crate::db_metrics`].
fn install_metrics(
    conn: &mut Connection,
    metrics: std::sync::Arc<crate::db_metrics::DbMetrics>,
) -> Result<(), String> {
    use rusqlite::trace::{TraceEvent, TraceEventCodes};
    conn.trace_v2(
        TraceEventCodes::SQLITE_TRACE_PROFILE,
        Some(move |event: TraceEvent<'_>| {
            if let TraceEvent::Profile(statement, duration) = event {
                metrics.record(&statement.sql(), duration);
            }
        }),
    )
    .map_err(|error| format!("could not install SQLite metrics: {error}"))
}

/// Opens the read-only replica used by the HTTP read endpoints.
///
/// The main database file is opened with `SQLITE_OPEN_READ_ONLY` and
/// `query_only`, so a bug in a handler can never turn a GET into a write. WAL
/// readers take a consistent snapshot per statement without blocking the
/// writer, which is what keeps a 7-day chart query off the frame path.
pub fn open_reader(
    data_dir: &Path,
    metrics: Option<std::sync::Arc<crate::db_metrics::DbMetrics>>,
) -> Result<Connection, String> {
    use rusqlite::OpenFlags;

    let file = data_dir.join(DB_FILENAME);
    let mut conn = Connection::open_with_flags(
        &file,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|error| {
        format!(
            "could not open read-only SQLite replica at {}: {error}",
            file.display()
        )
    })?;
    conn.busy_timeout(Duration::from_millis(5_000))
        .map_err(|error| format!("could not set reader busy_timeout: {error}"))?;
    // `PRAGMA query_only` is deliberately *not* set here: SQLite classifies
    // `VACUUM INTO` as a write statement and rejects it under `query_only`, even
    // though it only reads the source database. The backup export runs on this
    // connection, so the open flag stays the only guard — and it already makes
    // every real mutation fail with SQLITE_READONLY.
    // 8 MiB of page cache: the chart endpoints scan a few thousand pages per
    // request and the writer already keeps its own cache.
    conn.pragma_update(None, "cache_size", -8_000_i64)
        .map_err(|error| format!("could not size the reader cache: {error}"))?;
    if let Some(metrics) = metrics {
        install_metrics(&mut conn, metrics)?;
    }
    Ok(conn)
}

/// Opens (and bootstraps) the SQLite database.
pub fn open(
    data_dir: &Path,
    logger: &Logger,
    metrics: Option<std::sync::Arc<crate::db_metrics::DbMetrics>>,
) -> Result<Connection, String> {
    fs::create_dir_all(data_dir)
        .map_err(|error| format!("could not create {}: {error}", data_dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(data_dir, fs::Permissions::from_mode(0o700));
    }

    let file = data_dir.join(DB_FILENAME);
    // A zero-length file is a fresh install. This has to be decided from the
    // filesystem: opening the connection and reading any pragma or table writes
    // the database header with the default `auto_vacuum=0`, after which the
    // setting can only be changed by an offline `VACUUM`.
    let fresh = fs::metadata(&file)
        .map(|meta| meta.len() == 0)
        .unwrap_or(true);
    let mut conn = Connection::open(&file).map_err(|error| {
        format!(
            "could not open SQLite database at {}: {error}",
            file.display()
        )
    })?;
    // `auto_vacuum` is a property of the file header and only takes effect when
    // it is set before the first table exists. Fresh installs opt into
    // incremental reclaim; an existing file keeps whatever it was created
    // with, because converting it needs an offline `VACUUM` (see the hint below).
    if fresh {
        conn.pragma_update(None, "auto_vacuum", "INCREMENTAL")
            .map_err(|error| format!("could not enable incremental vacuum: {error}"))?;
    }

    conn.busy_timeout(Duration::from_millis(5_000))
        .map_err(|error| format!("could not set busy_timeout: {error}"))?;
    // `journal_mode` returns a row, so it cannot go through `pragma_update`.
    let mode: String = conn
        .query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))
        .map_err(|error| format!("could not enable WAL: {error}"))?;
    conn.pragma_update(None, "synchronous", "NORMAL")
        .map_err(|error| format!("could not set synchronous: {error}"))?;
    // WAL auto-checkpoints every ~1000 pages, but the file itself is only
    // truncated when a checkpoint finishes. Capping the journal keeps the
    // on-disk footprint predictable without changing any stored row.
    conn.pragma_update(None, "journal_size_limit", 32 * 1024 * 1024_i64)
        .map_err(|error| format!("could not set journal_size_limit: {error}"))?;
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|error| format!("could not enable foreign keys: {error}"))?;

    let version: i64 = conn
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap_or(0);
    if version > SCHEMA_VERSION {
        return Err(format!(
            "database schema v{version} is newer than this build (v{SCHEMA_VERSION}); upgrade the worker instead of downgrading the data"
        ));
    }

    conn.execute_batch(SCHEMA_SQL)
        .map_err(|error| format!("could not apply schema: {error}"))?;
    migrate(&conn).map_err(|error| format!("could not migrate schema: {error}"))?;
    conn.pragma_update(None, "user_version", SCHEMA_VERSION)
        .map_err(|error| format!("could not stamp user_version: {error}"))?;

    for suffix in ["", "-wal", "-shm"] {
        secure(Path::new(&format!("{}{suffix}", file.display())));
    }

    if let Some(metrics) = metrics {
        install_metrics(&mut conn, metrics)?;
    }

    // A pre-incremental database can grow past its live row count and only
    // reclaim space offline. Say so once at boot, with the exact command,
    // instead of silently keeping a bloated file forever.
    if !fresh && auto_vacuum_mode(&conn) == 0 {
        let stats = page_stats(&conn);
        if stats.reclaimable_ratio() >= crate::constants::VACUUM_HINT_RATIO {
            logger.info(
                "db",
                format!(
                    "{} of {} pages are free; stop the worker and run `sqlite3 data/{DB_FILENAME} 'PRAGMA auto_vacuum=INCREMENTAL; VACUUM;'` once to reclaim them and enable incremental vacuum",
                    stats.free, stats.pages
                ),
            );
        }
    }

    logger.debug(
        "db",
        format!(
            "opened {} via rusqlite (schema v{SCHEMA_VERSION}, journal {mode}, auto_vacuum {})",
            file.display(),
            auto_vacuum_mode(&conn)
        ),
    );
    Ok(conn)
}

/// Checkpoints the WAL so a copied `.db` file is self-contained.
pub fn checkpoint_and_close(conn: &Connection) {
    let _: Result<String, _> =
        conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |row| row.get(0));
}
