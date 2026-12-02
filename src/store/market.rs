use std::time::{Duration, Instant};

use rusqlite::{Connection, params};

use crate::clock::now_ms;
use crate::constants::{PRICE_PRUNE_CHUNK_MS, PRICE_RETENTION_DAYS};
use crate::model::{MarketSnapshot, PriceBand, PricePoint, PriceSeriesPoint};

use super::Store;

// ── read path ───────────────────────────────────────────────────────────────
//
// These free functions take the connection explicitly so the same SQL serves
// both the writer (boot hydration, tests) and the read-only replica that the
// HTTP endpoints use. The `Store` methods below are thin delegates kept for the
// boot path and the existing tests.

pub(crate) fn load_market_snapshots(conn: &Connection) -> Result<Vec<MarketSnapshot>, String> {
    let mut statement = conn
        .prepare(
            "SELECT item_id, last_price, last_stock, allowed_price_min, allowed_price_max,
                    allowed_at, item_type, auto_level, auto_level_at, seen_at
             FROM market_snapshot",
        )
        .map_err(|e| format!("could not read market snapshots: {e}"))?;
    let rows = statement.query_map([], |row| {
        Ok(MarketSnapshot {
            item_id: row.get(0)?,
            last_price: row.get(1)?,
            last_stock: row.get(2)?,
            allowed_price_min: row.get(3)?,
            allowed_price_max: row.get(4)?,
            allowed_at: row.get(5)?,
            item_type: row.get(6)?,
            auto_level: row.get(7)?,
            auto_level_at: row.get(8)?,
            seen_at: row.get(9)?,
        })
    });
    let rows = rows.map_err(|e| format!("could not read market snapshots: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("could not decode market snapshots: {e}"))
}

pub(crate) fn load_price_history(
    conn: &Connection,
    item_id: &str,
    limit: usize,
    since: i64,
) -> Result<Vec<PricePoint>, String> {
    let mut statement = conn
        .prepare(
            "SELECT item_id, bucket_at, price, low_price, high_price,
                    raw_low_price, raw_high_price, fill_price, fill_qty, fill_approx
             FROM price_points
             WHERE item_id = ?1 AND (?2 = 0 OR bucket_at >= ?2)
             ORDER BY bucket_at DESC LIMIT ?3",
        )
        .map_err(|e| format!("could not read price history: {e}"))?;
    let rows = statement.query_map(params![item_id, since, limit as i64], |row| {
        Ok(PricePoint {
            item_id: row.get(0)?,
            bucket_at: row.get(1)?,
            price: row.get(2)?,
            low_price: row.get(3)?,
            high_price: row.get(4)?,
            raw_low_price: row.get(5)?,
            raw_high_price: row.get(6)?,
            fill_price: row.get(7)?,
            fill_qty: row.get(8)?,
            fill_approx: row.get::<_, i64>(9)? != 0,
        })
    });
    let rows = rows.map_err(|e| format!("could not read price history: {e}"))?;
    let mut points = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("could not decode price history: {e}"))?;
    points.reverse();
    Ok(points)
}

/// Raw 1-minute closes (plus their held and raw low/high bands) for one item,
/// oldest first. Unlike `load_price_history` this is not capped by the live
/// chart window, so the 3d/7d periods can reach back into the retained week.
pub(crate) fn price_series(
    conn: &Connection,
    item_id: &str,
    since: i64,
) -> Result<Vec<PriceSeriesPoint>, String> {
    let mut statement = conn
        .prepare(
            "SELECT bucket_at, price,
                    COALESCE(low_price, price), COALESCE(high_price, price),
                    COALESCE(raw_low_price, low_price, price),
                    COALESCE(raw_high_price, high_price, price)
             FROM price_points
             WHERE item_id = ?1 AND bucket_at >= ?2
             ORDER BY bucket_at ASC",
        )
        .map_err(|e| format!("could not read price series: {e}"))?;
    let rows = statement.query_map(params![item_id, since], |row| {
        Ok(PriceSeriesPoint {
            bucket_at: row.get(0)?,
            price: row.get(1)?,
            low: row.get(2)?,
            high: row.get(3)?,
            raw_low: row.get(4)?,
            raw_high: row.get(5)?,
        })
    });
    let rows = rows.map_err(|e| format!("could not read price series: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("could not decode price series: {e}"))
}

impl Store {
    // ── market cache ────────────────────────────────────────────────────────

    pub fn load_market_snapshots(&self) -> Vec<MarketSnapshot> {
        match self.load_market_snapshots_fallible() {
            Ok(snapshots) => snapshots,
            Err(error) => {
                self.report_read_error("could not restore the market cache", &error);
                Vec::new()
            }
        }
    }

    /// Fallible form used by boot hydration, which must fail loudly instead of
    /// starting with an empty cache.
    pub fn load_market_snapshots_fallible(&self) -> Result<Vec<MarketSnapshot>, String> {
        load_market_snapshots(&self.db)
    }

    pub fn save_market_snapshot(&self, snapshot: &MarketSnapshot) -> Result<(), String> {
        // Hot path: the statement is cached so a snapshot write does not pay a
        // prepare per frame.
        let mut statement = self
            .db
            .prepare_cached(
                "INSERT INTO market_snapshot
                 (item_id, last_price, last_stock, allowed_price_min, allowed_price_max,
                  allowed_at, item_type, auto_level, auto_level_at, seen_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(item_id) DO UPDATE SET
                   last_price = excluded.last_price,
                   last_stock = excluded.last_stock,
                   allowed_price_min = excluded.allowed_price_min,
                   allowed_price_max = excluded.allowed_price_max,
                   allowed_at = excluded.allowed_at,
                   item_type = excluded.item_type,
                   auto_level = excluded.auto_level,
                   auto_level_at = excluded.auto_level_at,
                   seen_at = excluded.seen_at",
            )
            .map_err(|e| format!("could not cache market snapshot statement: {e}"))?;
        statement
            .execute(params![
                snapshot.item_id,
                snapshot.last_price,
                snapshot.last_stock,
                snapshot.allowed_price_min,
                snapshot.allowed_price_max,
                snapshot.allowed_at,
                snapshot.item_type,
                snapshot.auto_level,
                snapshot.auto_level_at,
                snapshot.seen_at
            ])
            .map(|_| ())
            .map_err(|e| format!("could not save market snapshot: {e}"))
    }

    pub fn save_market_snapshots(&self, snapshots: &[MarketSnapshot]) -> Result<(), String> {
        let tx = self
            .db
            .unchecked_transaction()
            .map_err(|e| format!("could not start transaction: {e}"))?;
        for snapshot in snapshots {
            tx.execute(
                "INSERT INTO market_snapshot
                 (item_id, last_price, last_stock, allowed_price_min, allowed_price_max,
                  allowed_at, item_type, auto_level, auto_level_at, seen_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(item_id) DO UPDATE SET
                   last_price = excluded.last_price,
                   last_stock = excluded.last_stock,
                   allowed_price_min = excluded.allowed_price_min,
                   allowed_price_max = excluded.allowed_price_max,
                   allowed_at = excluded.allowed_at,
                   item_type = excluded.item_type,
                   auto_level = excluded.auto_level,
                   auto_level_at = excluded.auto_level_at,
                   seen_at = excluded.seen_at",
                params![
                    snapshot.item_id,
                    snapshot.last_price,
                    snapshot.last_stock,
                    snapshot.allowed_price_min,
                    snapshot.allowed_price_max,
                    snapshot.allowed_at,
                    snapshot.item_type,
                    snapshot.auto_level,
                    snapshot.auto_level_at,
                    snapshot.seen_at
                ],
            )
            .map_err(|e| format!("could not save market snapshot: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("could not commit market snapshots: {e}"))
    }

    pub fn load_price_history(&self, item_id: &str, limit: usize, since: i64) -> Vec<PricePoint> {
        match self.load_price_history_fallible(item_id, limit, since) {
            Ok(points) => points,
            Err(error) => {
                self.report_read_error("could not restore stored price history", &error);
                Vec::new()
            }
        }
    }

    pub fn load_price_history_fallible(
        &self,
        item_id: &str,
        limit: usize,
        since: i64,
    ) -> Result<Vec<PricePoint>, String> {
        load_price_history(&self.db, item_id, limit, since)
    }

    /// Raw 1-minute closes (plus their held and raw low/high bands) for one
    /// item, oldest first. Unlike `load_price_history` this is not capped by
    /// the live chart window, so the 3d/7d periods can reach back into the
    /// retained week.
    pub fn price_series(&self, item_id: &str, since: i64) -> Vec<PriceSeriesPoint> {
        match price_series(&self.db, item_id, since) {
            Ok(points) => points,
            Err(error) => {
                self.report_read_error("could not read the price series", &error);
                Vec::new()
            }
        }
    }

    pub fn record_price_point(
        &self,
        item_id: &str,
        bucket_at: i64,
        price: f64,
        band: PriceBand,
        fill: Option<(f64, f64, bool)>,
    ) -> Result<(), String> {
        let (fill_price, fill_qty, fill_approx) = match fill {
            Some((price, qty, approx)) => (Some(price), Some(qty), approx),
            None => (None, None, false),
        };
        let mut statement = self
            .db
            .prepare_cached(
                "INSERT INTO price_points
                 (item_id, bucket_at, price, low_price, high_price,
                  raw_low_price, raw_high_price, fill_price, fill_qty, fill_approx)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(item_id, bucket_at) DO UPDATE SET
                   price = excluded.price,
                   low_price = excluded.low_price,
                   high_price = excluded.high_price,
                   raw_low_price = excluded.raw_low_price,
                   raw_high_price = excluded.raw_high_price,
                   fill_price = COALESCE(excluded.fill_price, price_points.fill_price),
                   fill_qty = COALESCE(excluded.fill_qty, price_points.fill_qty),
                   fill_approx = excluded.fill_approx",
            )
            .map_err(|e| format!("could not cache price point statement: {e}"))?;
        statement
            .execute(params![
                item_id,
                bucket_at,
                price,
                band.low,
                band.high,
                band.raw_low,
                band.raw_high,
                fill_price,
                fill_qty,
                fill_approx as i64
            ])
            .map(|_| ())
            .map_err(|e| format!("could not record price point: {e}"))
    }

    /// Writes a batch of sampled closes in one transaction. A sample never
    /// carries a fill, so re-sampling a bucket that already holds a fill keeps
    /// the fill columns intact.
    pub fn record_price_samples(
        &self,
        samples: &[(&str, i64, f64, f64, f64, f64, f64)],
    ) -> Result<(), String> {
        if samples.is_empty() {
            return Ok(());
        }
        let tx = self
            .db
            .unchecked_transaction()
            .map_err(|e| format!("could not start transaction: {e}"))?;
        {
            let mut statement = tx
                .prepare_cached(
                    "INSERT INTO price_points
                     (item_id, bucket_at, price, low_price, high_price,
                      raw_low_price, raw_high_price, fill_price, fill_qty, fill_approx)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, NULL, 0)
                     ON CONFLICT(item_id, bucket_at) DO UPDATE SET
                       price = excluded.price,
                       low_price = excluded.low_price,
                       high_price = excluded.high_price,
                       raw_low_price = excluded.raw_low_price,
                       raw_high_price = excluded.raw_high_price",
                )
                .map_err(|e| format!("could not cache price sample statement: {e}"))?;
            for (item_id, bucket_at, price, low, high, raw_low, raw_high) in samples {
                statement
                    .execute(params![
                        item_id, bucket_at, price, low, high, raw_low, raw_high
                    ])
                    .map_err(|e| format!("could not record price sample: {e}"))?;
            }
        }
        tx.commit()
            .map_err(|e| format!("could not commit price samples: {e}"))
    }

    /// Oldest stored bucket, if the table has any row.
    ///
    /// The `bucket_at` index answers `MIN` with one seek, so the sweep can tell
    /// when it has walked past the last expired row without scanning the table.
    pub fn oldest_price_bucket(&self) -> Option<i64> {
        self.db
            .query_row("SELECT MIN(bucket_at) FROM price_points", [], |row| {
                row.get::<_, Option<i64>>(0)
            })
            .ok()
            .flatten()
    }

    /// Deletes one contiguous slice of expired price points.
    ///
    /// The table is `WITHOUT ROWID` and bundled SQLite has no `DELETE ... LIMIT`,
    /// so the sweep is addressed by the `bucket_at` range instead: it walks
    /// backwards from `cutoff` in `chunk_ms` slices, one short statement each.
    /// The cursor lives on the store, so a budgeted sweep resumes where the
    /// previous one stopped instead of restarting from the cutoff.
    ///
    /// Returns `(rows_deleted, done)`.
    pub fn prune_price_history_chunk(
        &mut self,
        cutoff: i64,
        chunk_ms: i64,
        oldest: i64,
    ) -> Result<(u64, bool), String> {
        if oldest >= cutoff {
            self.price_prune_cursor = 0;
            return Ok((0, true));
        }
        // `0` means "no sweep in progress", so start at the cutoff. A cursor
        // above the cutoff (retention was tightened, clock moved back) is stale
        // for the same reason. Any other value resumes where the previous
        // budgeted sweep stopped: comparing it against `oldest` would restart
        // the sweep instead, because deleting a slice moves `oldest` down to
        // exactly the cursor.
        let start = if self.price_prune_cursor <= 0 || self.price_prune_cursor > cutoff {
            cutoff
        } else {
            self.price_prune_cursor
        };
        let lo = (start - chunk_ms.max(60_000)).max(oldest);
        let deleted =
            self.db
                .execute(
                    "DELETE FROM price_points WHERE bucket_at >= ?1 AND bucket_at < ?2",
                    params![lo, start],
                )
                .map_err(|e| format!("could not prune price history: {e}"))? as u64;
        let done = lo <= oldest;
        self.price_prune_cursor = if done { 0 } else { lo };
        Ok((deleted, done))
    }

    /// Drains the expired price backlog for at most `budget`, one slice at a
    /// time. Used at boot and by the maintenance loop so a retention sweep
    /// never becomes one long write transaction that stalls the frame path.
    pub fn prune_price_history_budgeted(&mut self, budget: Duration) -> Result<u64, String> {
        let cutoff = now_ms() - PRICE_RETENTION_DAYS * 86_400_000;
        let Some(oldest) = self.oldest_price_bucket() else {
            return Ok(0);
        };
        let started = Instant::now();
        let mut total = 0u64;
        loop {
            let (deleted, done) =
                self.prune_price_history_chunk(cutoff, PRICE_PRUNE_CHUNK_MS, oldest)?;
            total += deleted;
            if done || started.elapsed() >= budget {
                break;
            }
        }
        Ok(total)
    }

    /// Deletes every expired price point. Kept for callers that want the whole
    /// backlog gone (tests, and any offline maintenance), not for the live loop.
    pub fn prune_price_history(&mut self) -> Result<u64, String> {
        self.prune_price_history_budgeted(Duration::MAX)
    }

    /// Reclaims free pages on a database created with `auto_vacuum=INCREMENTAL`.
    ///
    /// Returns the number of pages handed back to the filesystem. A no-op on a
    /// pre-incremental database, which needs an offline `VACUUM` once.
    pub fn reclaim_free_pages(&self, pages: i64) -> Result<u64, String> {
        if crate::db::auto_vacuum_mode(&self.db) != 2 {
            return Ok(0);
        }
        let before = crate::db::page_stats(&self.db).free;
        self.db
            .execute_batch(&format!("PRAGMA incremental_vacuum({})", pages.max(1)))
            .map_err(|e| format!("could not reclaim free pages: {e}"))?;
        let after = crate::db::page_stats(&self.db).free;
        Ok(before.saturating_sub(after).max(0) as u64)
    }

    /// Non-blocking WAL checkpoint. `PASSIVE` never waits for readers and never
    /// truncates the log from under a writer, so it is safe to run on a timer.
    pub fn checkpoint_wal(&self) -> Result<(), String> {
        self.db
            .query_row("PRAGMA wal_checkpoint(PASSIVE)", [], |_row| Ok(()))
            .map_err(|e| format!("could not checkpoint WAL: {e}"))
    }
}
