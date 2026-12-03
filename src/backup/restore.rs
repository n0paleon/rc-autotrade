use std::path::{Path, PathBuf};

use rusqlite::params;

use crate::store::Store;

use super::paths::{safe_prefix, timestamp};
use super::{BACKUP_DIRNAME, ParsedBackup, RESTORE_MODE, RestoreResult};

/// Writes a consistent copy of the live database with `VACUUM INTO`.
pub fn create_database_snapshot(store: &Store, prefix: &str, now: i64) -> Result<PathBuf, String> {
    create_database_snapshot_from(&store.db, &store.data_dir, prefix, now)
}

/// Connection-agnostic snapshot writer.
///
/// `VACUUM INTO` only reads the source database, so the HTTP export runs it on
/// the read-only replica: a multi-second copy of a large database then never
/// holds the writer that the frame path needs.
pub fn create_database_snapshot_from(
    conn: &rusqlite::Connection,
    data_dir: &Path,
    prefix: &str,
    now: i64,
) -> Result<PathBuf, String> {
    let dir = data_dir.join(BACKUP_DIRNAME);
    std::fs::create_dir_all(&dir)
        .map_err(|error| format!("could not create {}: {error}", dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }

    let base = format!("{}-{}", safe_prefix(prefix), timestamp(now));
    let mut file = dir.join(format!("{base}.db"));
    for index in 2.. {
        if !file.exists() {
            break;
        }
        file = dir.join(format!("{base}-{index}.db"));
    }

    conn.execute("VACUUM INTO ?1", params![file.to_string_lossy()])
        .map_err(|error| format!("Could not write the database snapshot: {error}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600));
    }
    Ok(file)
}

/// Forces the settings row in a downloaded `.db` snapshot back to shadow mode.
///
/// `VACUUM INTO` copies the whole database, including the trading mode that was
/// armed on the source worker. A snapshot restored by hand would otherwise
/// resume live trading on the new machine, so the export path rewrites that one
/// row to [`RESTORE_MODE`] — the same mode a JSON import produces.
///
/// Only the downloadable copy is sanitized. The pre-import safety snapshot keeps
/// the exact prior row so it can still revert the worker faithfully.
pub fn sanitize_snapshot_mode(path: &Path) -> Result<(), String> {
    let conn = rusqlite::Connection::open(path)
        .map_err(|error| format!("could not open the database snapshot: {error}"))?;
    // The copy inherits the source journal mode. Switching the copy back to a
    // rollback journal folds the rewritten row into the main file, which is the
    // only file the browser downloads.
    let _: String = conn
        .query_row("PRAGMA journal_mode = DELETE", [], |row| row.get(0))
        .map_err(|error| format!("could not prepare the database snapshot: {error}"))?;
    let (dry_run, paused) = RESTORE_MODE.legacy_flags();
    conn.execute(
        "UPDATE settings SET mode = ?1, dry_run = ?2, paused = ?3 WHERE id = 1",
        params![RESTORE_MODE.as_str(), dry_run as i64, paused as i64],
    )
    .map_err(|error| format!("could not reset the snapshot trading mode: {error}"))?;
    Ok(())
}

/// Replaces the portable tables with a validated backup inside one transaction.
///
/// `snapshot` writes a pre-import safety copy on the writer connection before
/// the restore. The HTTP handler instead builds that copy on the read-only
/// replica while the writer is still free, and calls
/// [`restore_backup_with_snapshot`] directly.
pub fn restore_backup(
    store: &mut Store,
    backup: &ParsedBackup,
    restore_credentials: bool,
    snapshot: bool,
    now: i64,
) -> Result<RestoreResult, String> {
    let safety = if snapshot {
        Some(create_database_snapshot(store, "pre-import", now)?)
    } else {
        None
    };
    restore_backup_with_snapshot(store, backup, restore_credentials, safety, now)
}

/// Restores a validated backup, reporting a safety copy that was created by the
/// caller (normally from the read-only replica, so the writer is not blocked by
/// `VACUUM INTO` while orders can still arrive).
pub fn restore_backup_with_snapshot(
    store: &mut Store,
    backup: &ParsedBackup,
    restore_credentials: bool,
    safety: Option<PathBuf>,
    now: i64,
) -> Result<RestoreResult, String> {
    // `parse_backup` already strips the mode, but the enforcement lives here
    // too: `restore_backup` is the only function that writes the settings row,
    // and it must never write anything but shadow, even for a hand-built
    // `ParsedBackup`. The legacy mirrors follow from the forced mode, so an
    // older reader sees dry-run rather than an armed pair.
    let mut settings = backup.settings;
    settings.mode = RESTORE_MODE;
    let stats = backup.stats;
    let targets = backup.targets.clone();
    let orders = backup.orders.clone();
    let products = backup.report_products.clone();
    let session = if restore_credentials {
        backup.credentials.clone()
    } else {
        None
    };

    let tx = store
        .db
        .unchecked_transaction()
        .map_err(|error| format!("could not start restore transaction: {error}"))?;

    for table in [
        "market_snapshot",
        "price_points",
        "orders",
        "report_products",
        "targets",
    ] {
        tx.execute(&format!("DELETE FROM {table}"), [])
            .map_err(|error| format!("could not clear {table}: {error}"))?;
    }

    let (dry_run, paused) = settings.legacy_flags();
    tx.execute(
        "UPDATE settings SET delay_per_order = ?1, max_orders_per_minute = ?2,
                dry_run = ?3, auto_refresh = ?4, paused = ?5, mode = ?6,
                total_price_markup_pct = ?7 WHERE id = 1",
        params![
            settings.delay_per_order,
            settings.max_orders_per_minute,
            dry_run as i64,
            settings.auto_refresh as i64,
            paused as i64,
            settings.mode.as_str(),
            settings.total_price_markup_pct
        ],
    )
    .map_err(|error| format!("could not restore settings: {error}"))?;

    tx.execute(
        "UPDATE stats SET since = ?1, profit_rlt = ?2, spent_rlt = ?3, bought = ?4,
                filled = ?5, wins = ?6, failed = ?7, orders_sent = ?8 WHERE id = 1",
        params![
            stats.since,
            stats.profit_rlt,
            stats.spent_rlt,
            stats.bought,
            stats.filled,
            stats.wins,
            stats.failed,
            stats.orders_sent
        ],
    )
    .map_err(|error| format!("could not restore stats: {error}"))?;

    for target in &targets {
        tx.execute(
            "INSERT INTO targets
             (item_id, label, item_type, rarity_color, target_price, desired_qty,
              high_stock_threshold, min_acceptable_qty, allow_partial_order, active,
              auto_price, auto_price_discount_pct, auto_price_cap, min_market_price,
              created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10,
                     ?11, ?12, ?13, ?14, ?15, ?16)",
            params![
                target.item_id,
                target.label,
                target.item_type,
                target.rarity_color,
                target.target_price,
                target.desired_qty,
                target.high_stock_threshold,
                target.min_acceptable_qty,
                target.allow_partial_order as i64,
                target.active as i64,
                target.auto_price as i64,
                target.auto_price_discount_pct,
                target.auto_price_cap,
                target.min_market_price,
                target.created_at,
                target.updated_at
            ],
        )
        .map_err(|error| format!("could not restore target: {error}"))?;
    }

    for order in &orders {
        tx.execute(
            "INSERT OR REPLACE INTO orders
             (id, order_id, item_id, label, qty, requested_qty, stock_at_trigger, unit_price, total_price, target_price,
              profit_rlt, status, at, latency_ms, timings, raw_events, note, message)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
            params![
                order.id,
                order.order_id,
                order.item_id,
                order.label,
                order.qty,
                order.requested_qty,
                order.stock_at_trigger,
                order.unit_price,
                order.total_price,
                order.target_price,
                order.profit_rlt,
                order.status,
                order.at,
                order.latency_ms,
                order
                    .timings
                    .as_ref()
                    .and_then(|timings| serde_json::to_string(timings).ok()),
                order
                    .raw_events
                    .as_ref()
                    .and_then(crate::raw_events::encode),
                order.note,
                order.message
            ],
        )
        .map_err(|error| format!("could not restore loot entry: {error}"))?;
    }

    for product in &products {
        tx.execute(
            "INSERT INTO report_products
             (product_key, item_id, label, fills, failed, qty, failed_qty, spent_rlt, profit_rlt,
              first_at, last_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                product.product_key,
                product.item_id,
                product.label,
                product.fills,
                product.failed,
                product.qty,
                product.failed_qty,
                product.spent_rlt,
                product.profit_rlt,
                product.first_at,
                product.last_at
            ],
        )
        .map_err(|error| format!("could not restore profit row: {error}"))?;
    }

    // Backups written before the winrate fix have no `wins` counter. The loot
    // log restored above still carries every order's profit, so rebuild the
    // counter here rather than restoring a report that reads 0% winrate.
    tx.execute_batch(
        "UPDATE report_products AS p SET wins = COALESCE((
             SELECT COUNT(*) FROM orders o
             WHERE o.status <> 'failed' AND o.profit_rlt >= 0 AND (
               CASE
                 WHEN trim(o.item_id) <> '' THEN lower(trim(o.item_id))
                 WHEN trim(o.label) <> '' THEN 'label:' || lower(trim(o.label))
                 ELSE 'unknown'
               END
             ) = p.product_key
         ), 0)",
    )
    .map_err(|error| format!("could not rebuild win counters: {error}"))?;

    tx.execute(
        "INSERT INTO meta (key, value) VALUES ('created_at', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![backup.created_at.to_string()],
    )
    .map_err(|error| format!("could not restore meta: {error}"))?;
    tx.execute(
        "INSERT INTO meta (key, value) VALUES ('report_since', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![backup.report_since.to_string()],
    )
    .map_err(|error| format!("could not restore meta: {error}"))?;

    if let Some(session) = &session {
        tx.execute(
            "UPDATE session SET access_token = ?1, refresh_token = ?2, cookie = ?3,
                    source = ?4, updated_at = ?5, last_refresh_at = ?6,
                    refresh_count = ?7, last_error = ?8 WHERE id = 1",
            params![
                session.access_token,
                session.refresh_token,
                session.cookie,
                session
                    .source
                    .clone()
                    .unwrap_or_else(|| "backup".to_string()),
                session.updated_at.unwrap_or(now),
                session.last_refresh_at,
                session.refresh_count,
                session.last_error
            ],
        )
        .map_err(|error| format!("could not restore session: {error}"))?;
    }

    tx.commit()
        .map_err(|error| format!("could not commit restore: {error}"))?;

    store.reload()?;

    let safety_backup = safety.as_ref().map(|path| {
        path.strip_prefix(&store.data_dir)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/")
    });

    Ok(RestoreResult {
        targets: targets.len() as i64,
        orders: orders.len() as i64,
        report_products: products.len() as i64,
        credentials_restored: session.is_some(),
        safety_backup,
        safety_backup_path: safety,
    })
}
