//! Raw tick capture storage.
//!
//! These rows exist for one purpose: replay the auto-price logic at the
//! resolution the engine actually saw, instead of the one-minute snapshot the
//! deck uses. The write path is batched from an in-memory buffer, so the frame
//! path never touches SQLite.

use rusqlite::params;

use crate::model::PriceTick;

use super::Store;

/// Reads captured ticks for one item, oldest first.
///
/// Free function so the offline replay tool can use the same SQL through a
/// read-only connection without opening a writer.
pub(crate) fn load_price_ticks(
    conn: &rusqlite::Connection,
    item_id: &str,
    since: i64,
) -> Result<Vec<PriceTick>, String> {
    let mut statement = conn
        .prepare(
            "SELECT item_id, at, price, stock, total_count, healthy,
                    base_target, auto_price, discount_pct, auto_cap
             FROM price_ticks
             WHERE item_id = ?1 AND at >= ?2
             ORDER BY at ASC",
        )
        .map_err(|e| format!("could not read price ticks: {e}"))?;
    let rows = statement.query_map(params![item_id, since], |row| {
        Ok(PriceTick {
            item_id: row.get(0)?,
            at: row.get(1)?,
            price: row.get(2)?,
            stock: row.get(3)?,
            total_count: row.get(4)?,
            healthy: row.get::<_, i64>(5)? != 0,
            base_target: row.get(6)?,
            auto_price: row.get::<_, i64>(7)? != 0,
            discount_pct: row.get(8)?,
            cap: row.get(9)?,
        })
    });
    let rows = rows.map_err(|e| format!("could not read price ticks: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("could not decode price ticks: {e}"))
}

/// Lists the item ids that have captured ticks at or after `since`, newest
/// activity first.
pub(crate) fn tick_item_ids(
    conn: &rusqlite::Connection,
    since: i64,
) -> Result<Vec<String>, String> {
    let mut statement = conn
        .prepare(
            "SELECT item_id, MAX(at) AS last FROM price_ticks
             WHERE at >= ?1 GROUP BY item_id ORDER BY last DESC",
        )
        .map_err(|e| format!("could not read tick items: {e}"))?;
    let rows = statement.query_map(params![since], |row| row.get::<_, String>(0));
    let rows = rows.map_err(|e| format!("could not read tick items: {e}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("could not decode tick items: {e}"))
}

impl Store {
    /// Writes one batch of captured ticks in a single transaction.
    pub fn append_price_ticks(&self, ticks: &[PriceTick]) -> Result<(), String> {
        if ticks.is_empty() {
            return Ok(());
        }
        let tx = self
            .db
            .unchecked_transaction()
            .map_err(|e| format!("could not start a tick transaction: {e}"))?;
        for tick in ticks {
            tx.execute(
                "INSERT OR REPLACE INTO price_ticks
                 (item_id, at, price, stock, total_count, healthy,
                  base_target, auto_price, discount_pct, auto_cap)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    tick.item_id,
                    tick.at,
                    tick.price,
                    tick.stock,
                    tick.total_count,
                    tick.healthy as i64,
                    tick.base_target,
                    tick.auto_price as i64,
                    tick.discount_pct,
                    tick.cap
                ],
            )
            .map_err(|e| format!("could not write price tick: {e}"))?;
        }
        tx.commit()
            .map_err(|e| format!("could not commit price ticks: {e}"))
    }

    /// Drops captured ticks older than `cutoff`. Called from the maintenance
    /// tick; the table is small enough that one statement is harmless.
    pub fn prune_price_ticks(&self, cutoff: i64) -> Result<usize, String> {
        self.db
            .execute("DELETE FROM price_ticks WHERE at < ?1", params![cutoff])
            .map_err(|e| format!("could not prune price ticks: {e}"))
    }

    /// Loads one item's ticks through the writer connection. The offline replay
    /// tool uses [`load_price_ticks`] on a read-only connection instead.
    pub fn load_price_ticks(&self, item_id: &str, since: i64) -> Result<Vec<PriceTick>, String> {
        load_price_ticks(&self.db, item_id, since)
    }

    /// Item ids with captured ticks at or after `since`.
    pub fn tick_item_ids(&self, since: i64) -> Result<Vec<String>, String> {
        tick_item_ids(&self.db, since)
    }
}
