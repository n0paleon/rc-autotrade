use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use crate::clock::now_ms;
use crate::constants::{
    LOOT_LOG_MAX_PAGE_SIZE, LOOT_LOG_PAGE_SIZE, MAX_HISTORY, MAX_REPORT_PRODUCTS,
};
use crate::model::{OrderEntry, Product, ProductView, ReportTotals, ReportView};
use crate::rules::round_price;

use super::Store;
use super::rows::{row_to_entry, row_to_entry_lite};
use super::state::{HistoryPage, HistoryQuery};
use super::targets::{escape_like, product_key};

/// How many units an order asked for, and therefore how many a failed order
/// missed. `requested_qty` is the attempted count on both current and legacy
/// failed rows (the migration preserved it before zeroing `qty`), so the
/// fulfillment count is only a last-resort fallback for an odd in-memory row.
fn attempted_qty(entry: &OrderEntry) -> i64 {
    entry.requested_qty.unwrap_or(entry.qty).max(0)
}

// ── read path ───────────────────────────────────────────────────────────────
//
// Free functions so the writer (boot hydration, tests) and the read-only
// replica used by the HTTP endpoints share one statement.

pub(crate) fn history_count(conn: &Connection) -> Result<i64, String> {
    conn.query_row("SELECT COUNT(*) FROM orders", [], |row| row.get(0))
        .map_err(|e| format!("could not count the loot log: {e}"))
}

/// SQL expression for every published sort column.
///
/// This is the only place a column name is interpolated into SQL, and the key
/// comes from the deck only after the handler checked it against
/// `filter::LOG_SCHEMA.sort`. An unknown key falls back to the natural order
/// instead of reaching the statement. `marginPct` repeats
/// `filter::log::margin_pct` exactly so a rule and a sort agree on which rows
/// have a margin.
pub(super) const SORT_SQL: &[(&str, &str)] = &[
    ("at", "at"),
    ("label", "label COLLATE NOCASE"),
    ("status", "status"),
    ("requestedQty", "requested_qty"),
    ("stockAtTrigger", "stock_at_trigger"),
    ("qty", "qty"),
    ("unitPrice", "unit_price"),
    ("totalPrice", "total_price"),
    ("targetPrice", "target_price"),
    ("profitRlt", "profit_rlt"),
    (
        "marginPct",
        "CASE WHEN status <> 'failed' AND target_price > 0 AND qty > 0 \
         THEN (profit_rlt / (target_price * qty)) * 100 END",
    ),
    ("latencyMs", "latency_ms"),
];

pub(super) fn sort_expression(key: &str) -> Option<&'static str> {
    SORT_SQL
        .iter()
        .find(|(candidate, _)| *candidate == key)
        .map(|(_, expression)| *expression)
}

/// One page of the permanent loot log.
///
/// Without a rule this is the familiar SQL page: newest first (or by the
/// requested column), with the cached row count for a plain query. With a rule
/// every row that passed the SQL filters is evaluated, which is the only way to
/// filter the *whole* permanent log rather than the forty rows the deck has
/// paged in. A rule therefore switches paging from the `(at, id)` cursor to
/// `offset` paging: a cursor says "rows older than X", but a match may sort
/// after rows that are not matches, so "older than the last loaded match" is
/// not a valid resume point for an arbitrary sort.
pub(crate) fn history_page(conn: &Connection, query: HistoryQuery) -> Result<HistoryPage, String> {
    let term = query.q.trim().chars().take(64).collect::<String>();
    let like = if term.is_empty() {
        String::new()
    } else {
        format!("%{}%", escape_like(&term))
    };
    let status = if query.status == "filled" || query.status == "failed" {
        query.status.clone()
    } else {
        String::new()
    };
    let profit = if query.profit == "positive" || query.profit == "negative" {
        query.profit.clone()
    } else {
        String::new()
    };
    let page_size = query
        .limit
        .unwrap_or(LOOT_LOG_PAGE_SIZE)
        .clamp(1, LOOT_LOG_MAX_PAGE_SIZE);
    let unfiltered = term.is_empty() && status.is_empty() && profit.is_empty();
    let skip = query.offset.max(0);

    let cursor = query.filter.is_none()
        && query.sort.is_none()
        && query.before_at > 0
        && !query.before_id.is_empty();
    let offset = if cursor { 0 } else { skip };

    let sort_sql = query.sort.as_deref().and_then(sort_expression);
    let direction = query.sort_dir.unwrap_or(crate::filter::SortDir::Desc);
    let order_by = match sort_sql {
        Some(expression) => format!(
            "(({expression}) IS NULL) ASC, ({expression}) {}, at DESC, id DESC",
            direction.as_str()
        ),
        None => "at DESC, id DESC".to_string(),
    };

    // `(?3 = 'positive' AND profit_rlt > 0) OR (?3 = 'negative' AND profit_rlt < 0)
    //  OR ?3 = ''` — empty means no profit filter.
    let profit_clause = "((?3 = '' OR (?3 = 'positive' AND profit_rlt > 0) OR (?3 = 'negative' AND profit_rlt < 0)))";
    let mut sql = format!(
        "SELECT id, order_id, item_id, label, qty, requested_qty, stock_at_trigger, unit_price, total_price,
                target_price, profit_rlt, status, at, latency_ms,
                note, message
         FROM orders
         WHERE (?1 = '' OR label LIKE ?1 ESCAPE '\\' OR item_id LIKE ?1 ESCAPE '\\')
           AND (?2 = '' OR status = ?2)
           AND {profit_clause}"
    );
    let mut bindings: Vec<Box<dyn rusqlite::ToSql>> =
        vec![Box::new(like), Box::new(status), Box::new(profit)];
    if cursor {
        sql.push_str(" AND (at < ?4 OR (at = ?4 AND id < ?5))");
        bindings.push(Box::new(query.before_at));
        bindings.push(Box::new(query.before_id.clone()));
    }
    sql.push_str(&format!(" ORDER BY {order_by}"));
    if query.filter.is_none() {
        if cursor {
            sql.push_str(" LIMIT ?6");
            bindings.push(Box::new((page_size + 1) as i64));
        } else {
            sql.push_str(" LIMIT ?4 OFFSET ?5");
            bindings.push(Box::new((page_size + 1) as i64));
            bindings.push(Box::new(offset));
        }
    }

    let mut statement = conn
        .prepare(&sql)
        .map_err(|e| format!("could not prepare history page: {e}"))?;
    let refs: Vec<&dyn rusqlite::ToSql> = bindings.iter().map(|b| b.as_ref()).collect();
    let mapped = statement
        .query_map(refs.as_slice(), row_to_entry_lite)
        .map_err(|e| format!("could not query history: {e}"))?;

    let Some(program) = query.filter.as_ref() else {
        let rows: Vec<OrderEntry> = mapped
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("could not decode history: {e}"))?;
        let total: i64 = match (unfiltered, query.total_hint) {
            // The handler keeps an up-to-date row count, so a plain page does
            // not pay for a full-index COUNT.
            (true, Some(hint)) => hint,
            _ => conn
                .query_row(
                    "SELECT COUNT(*) FROM orders
                     WHERE (?1 = '' OR label LIKE ?1 ESCAPE '\\' OR item_id LIKE ?1 ESCAPE '\\')
                       AND (?2 = '' OR status = ?2)
                       AND (?3 = '' OR (?3 = 'positive' AND profit_rlt > 0)
                            OR (?3 = 'negative' AND profit_rlt < 0))",
                    params![
                        if term.is_empty() {
                            String::new()
                        } else {
                            format!("%{}%", escape_like(&term))
                        },
                        if query.status == "filled" || query.status == "failed" {
                            query.status
                        } else {
                            String::new()
                        },
                        if query.profit == "positive" || query.profit == "negative" {
                            query.profit
                        } else {
                            String::new()
                        }
                    ],
                    |row| row.get(0),
                )
                .unwrap_or(0),
        };
        let has_more = rows.len() > page_size;
        return Ok(HistoryPage {
            entries: rows.into_iter().take(page_size).collect(),
            total,
            limit: page_size,
            offset,
            has_more,
        });
    };

    // One `now` for the whole page: `now()` and `ageMs` must agree row to row,
    // and the count is taken over exactly the snapshot the page was cut from.
    let now = now_ms();
    let evaluator = program.evaluator(now);
    let mut matched = 0i64;
    let mut page: Vec<OrderEntry> = Vec::with_capacity(page_size);
    for row in mapped {
        let entry = row.map_err(|e| format!("could not decode history: {e}"))?;
        if !evaluator.matches(&entry) {
            continue;
        }
        matched += 1;
        if matched <= offset {
            continue;
        }
        if page.len() < page_size {
            page.push(entry);
        }
    }
    let total = matched;
    let has_more = total > offset + page.len() as i64;
    Ok(HistoryPage {
        entries: page,
        total,
        limit: page_size,
        offset,
        has_more,
    })
}

/// Reads the two heavy JSON columns for a single row.
///
/// Lists never select `timings`/`raw_events`: the SQLite profile timer keeps
/// running until the statement resets, so decoding frames while iterating
/// rows is reported as a slow SELECT even when the query itself is cheap.
/// The deck asks for one entry at a time when its detail modal opens.
pub(crate) fn order_detail(conn: &Connection, id: &str) -> Result<Option<OrderEntry>, String> {
    conn.query_row(
        "SELECT id, order_id, item_id, label, qty, requested_qty, stock_at_trigger, unit_price, total_price,
                target_price, profit_rlt, status, at, latency_ms, timings, raw_events,
                note, message
         FROM orders WHERE id = ?1",
        params![id],
        row_to_entry,
    )
    .optional()
    .map_err(|e| format!("could not read order {id}: {e}"))
}

impl Store {
    /// Appends one confirmed/failed order to the permanent loot log.
    pub fn add_history(&mut self, entry: OrderEntry) -> Result<(), String> {
        self.state.history.insert(0, entry.clone());
        if self.state.history.len() > MAX_HISTORY {
            self.state.history.truncate(MAX_HISTORY);
        }

        self.record_product(&entry, true);

        let tx = self
            .db
            .unchecked_transaction()
            .map_err(|e| format!("could not start transaction: {e}"))?;
        tx.execute(
            "INSERT OR REPLACE INTO orders
             (id, order_id, item_id, label, qty, requested_qty, stock_at_trigger, unit_price, total_price, target_price,
              profit_rlt, status, at, latency_ms, timings, raw_events, note, message)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)",
            params![
                entry.id,
                entry.order_id,
                entry.item_id,
                entry.label,
                entry.qty,
                entry.requested_qty,
                entry.stock_at_trigger,
                entry.unit_price,
                entry.total_price,
                entry.target_price,
                entry.profit_rlt,
                entry.status,
                entry.at,
                entry.latency_ms,
                entry
                    .timings
                    .as_ref()
                    .and_then(|t| serde_json::to_string(t).ok()),
                entry
                    .raw_events
                    .as_ref()
                    .and_then(crate::raw_events::encode),
                entry.note,
                entry.message
            ],
        )
        .map_err(|e| format!("could not write order {}: {e}", entry.id))?;
        let stats = self.state.stats;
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
        .map_err(|e| format!("could not write stats: {e}"))?;
        tx.commit()
            .map_err(|e| format!("could not commit order: {e}"))?;
        self.state.history_total += 1;
        Ok(())
    }

    pub fn has_order(&self, id: &str) -> bool {
        match self.has_order_fallible(id) {
            Ok(found) => found,
            Err(error) => {
                self.report_read_error("could not check the loot log for a duplicate", &error);
                false
            }
        }
    }

    /// Fallible duplicate lookup. Callers that must not guess use this.
    pub fn has_order_fallible(&self, id: &str) -> Result<bool, String> {
        if id.is_empty() {
            return Ok(false);
        }
        self.db
            .query_row(
                "SELECT 1 FROM orders WHERE id = ?1",
                params![id],
                |_| Ok(()),
            )
            .optional()
            .map(|found| found.is_some())
            .map_err(|e| format!("could not read order {id}: {e}"))
    }

    /// Updates late, non-blocking diagnostics without rewriting the loot row.
    pub fn update_history_timings(&mut self, id: &str, raw: &Value) -> bool {
        let Some(incoming) = crate::timings::sanitize(raw) else {
            return false;
        };
        let existing: Option<String> = self
            .db
            .query_row(
                "SELECT timings FROM orders WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()
            .ok()
            .flatten();
        let Some(existing) = existing else {
            return false;
        };

        // Merge: new marks win, old marks survive a partial update.
        let mut merged: Value = serde_json::from_str(&existing).unwrap_or(Value::Null);
        let patch_value = serde_json::to_value(&incoming).unwrap_or(Value::Null);
        if let (Some(base), Some(patch)) = (merged.as_object_mut(), patch_value.as_object()) {
            for (key, value) in patch {
                base.insert(key.clone(), value.clone());
            }
        }
        let Some(timings) = crate::timings::sanitize(&merged) else {
            return false;
        };
        let encoded = serde_json::to_string(&timings).unwrap_or_default();
        let changes = self
            .db
            .execute(
                "UPDATE orders SET timings = ?1 WHERE id = ?2",
                params![encoded, id],
            )
            .unwrap_or(0);
        if changes == 0 {
            return false;
        }
        if let Some(entry) = self.state.history.iter_mut().find(|row| row.id == id) {
            entry.timings = Some(timings);
        }
        true
    }

    pub fn history_count(&self) -> i64 {
        match history_count(&self.db) {
            Ok(total) => total,
            Err(error) => {
                self.report_read_error("could not count the loot log", &error);
                0
            }
        }
    }

    pub fn history_count_fallible(&self) -> Result<i64, String> {
        history_count(&self.db)
    }

    /// One page of the permanent loot log, newest first.
    pub fn history_page(&self, query: HistoryQuery) -> Result<HistoryPage, String> {
        history_page(&self.db, query)
    }

    /// Reads the two heavy JSON columns for a single row.
    pub fn order_detail(&self, id: &str) -> Result<Option<OrderEntry>, String> {
        order_detail(&self.db, id)
    }

    // ── report ──────────────────────────────────────────────────────────────

    fn record_product(&mut self, entry: &OrderEntry, persist: bool) {
        let key = product_key(&entry.item_id, &entry.label);
        let at = if entry.at > 0 { entry.at } else { now_ms() };
        let product = self
            .state
            .report
            .entry(key.clone())
            .or_insert_with(|| Product {
                item_id: entry.item_id.clone(),
                label: entry.label.chars().take(48).collect(),
                fills: 0,
                wins: 0,
                failed: 0,
                qty: 0,
                failed_qty: 0,
                spent_rlt: 0.0,
                profit_rlt: 0.0,
                first_at: at,
                last_at: at,
            });

        if !entry.label.is_empty() {
            product.label = entry.label.chars().take(48).collect();
        }
        if !entry.item_id.is_empty() {
            product.item_id = entry.item_id.clone();
        }
        product.first_at = product.first_at.min(at);
        product.last_at = product.last_at.max(at);

        if entry.status == "failed" {
            product.failed += 1;
            // The units the request asked for but never got. `requested_qty`
            // is the attempted count; legacy rows carry it too (the migration
            // preserved it), so the sum is exact for new and old rows alike.
            product.failed_qty += attempted_qty(entry);
        } else {
            product.fills += 1;
            // A fill only counts as a win when it broke even or made profit.
            // Zero (and `-0.0`) is a win; a losing fill is still a completed
            // attempt, so it stays in the denominator of the winrate.
            if entry.profit_rlt >= 0.0 {
                product.wins += 1;
                // The session HUD uses the same definition of a win as the
                // report, so both counters move together here.
                self.state.stats.wins += 1;
            }
            product.qty += entry.qty.max(0);
            product.spent_rlt = round_price(product.spent_rlt + entry.total_price.max(0.0));
            product.profit_rlt = round_price(product.profit_rlt + entry.profit_rlt);
        }

        self.trim_report(persist);
        if persist && let Some(product) = self.state.report.get(&key) {
            let _ = self.write_product(&key, product);
        }
    }

    fn trim_report(&mut self, persist: bool) {
        if self.state.report.len() <= MAX_REPORT_PRODUCTS {
            return;
        }
        let mut keys: Vec<(String, f64)> = self
            .state
            .report
            .iter()
            .map(|(key, product)| (key.clone(), product.profit_rlt))
            .collect();
        keys.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
        let drop_count = keys.len() - MAX_REPORT_PRODUCTS;
        for (key, _) in keys.into_iter().take(drop_count) {
            self.state.report.remove(&key);
            if persist {
                let _ = self.db.execute(
                    "DELETE FROM report_products WHERE product_key = ?1",
                    params![key],
                );
            }
        }
    }

    fn write_product(&self, key: &str, product: &Product) -> rusqlite::Result<()> {
        self.db.execute(
            "INSERT INTO report_products
             (product_key, item_id, label, fills, wins, failed, qty, failed_qty, spent_rlt, profit_rlt,
              first_at, last_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(product_key) DO UPDATE SET
               item_id = excluded.item_id,
               label = excluded.label,
               fills = excluded.fills,
               wins = excluded.wins,
               failed = excluded.failed,
               qty = excluded.qty,
               failed_qty = excluded.failed_qty,
               spent_rlt = excluded.spent_rlt,
               profit_rlt = excluded.profit_rlt,
               first_at = excluded.first_at,
               last_at = excluded.last_at",
            params![
                key,
                product.item_id,
                product.label,
                product.fills,
                product.wins,
                product.failed,
                product.qty,
                product.failed_qty,
                product.spent_rlt,
                product.profit_rlt,
                product.first_at,
                product.last_at
            ],
        )?;
        Ok(())
    }

    /// All-time profit grouped by product.
    pub fn report_view(&self) -> ReportView {
        let mut items: Vec<ProductView> = self
            .state
            .report
            .values()
            .map(|product| {
                let completed = product.fills + product.failed;
                ProductView {
                    item_id: product.item_id.clone(),
                    label: product.label.clone(),
                    fills: product.fills,
                    wins: product.wins,
                    failed: product.failed,
                    qty: product.qty,
                    failed_qty: product.failed_qty,
                    spent_rlt: round_price(product.spent_rlt),
                    profit_rlt: round_price(product.profit_rlt),
                    first_at: product.first_at,
                    last_at: product.last_at,
                    avg_buy: if product.qty > 0 {
                        round_price(product.spent_rlt / product.qty as f64)
                    } else {
                        0.0
                    },
                    margin_pct: if product.spent_rlt > 0.0 {
                        Some((product.profit_rlt / product.spent_rlt * 1000.0).round() / 10.0)
                    } else {
                        None
                    },
                    success_pct: if completed > 0 {
                        Some((product.wins as f64 / completed as f64 * 100.0).round() as i64)
                    } else {
                        None
                    },
                }
            })
            .collect();

        items.sort_by(|a, b| {
            b.profit_rlt
                .partial_cmp(&a.profit_rlt)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(
                    b.spent_rlt
                        .partial_cmp(&a.spent_rlt)
                        .unwrap_or(std::cmp::Ordering::Equal),
                )
                .then_with(|| a.label.cmp(&b.label))
        });

        let mut totals = ReportTotals {
            products: items.len(),
            fills: 0,
            wins: 0,
            failed: 0,
            qty: 0,
            failed_qty: 0,
            spent_rlt: 0.0,
            profit_rlt: 0.0,
            margin_pct: None,
            success_pct: None,
        };
        for item in &items {
            totals.fills += item.fills;
            totals.wins += item.wins;
            totals.failed += item.failed;
            totals.qty += item.qty;
            totals.failed_qty += item.failed_qty;
            totals.spent_rlt += item.spent_rlt;
            totals.profit_rlt += item.profit_rlt;
        }
        totals.spent_rlt = round_price(totals.spent_rlt);
        totals.profit_rlt = round_price(totals.profit_rlt);
        totals.margin_pct = if totals.spent_rlt > 0.0 {
            Some((totals.profit_rlt / totals.spent_rlt * 1000.0).round() / 10.0)
        } else {
            None
        };
        let completed = totals.fills + totals.failed;
        totals.success_pct = if completed > 0 {
            Some((totals.wins as f64 / completed as f64 * 100.0).round() as i64)
        } else {
            None
        };

        ReportView {
            since: self.state.report_since,
            totals,
            items,
        }
    }
}

// ── retention ───────────────────────────────────────────────────────────────

use crate::constants::{
    ORDER_MAX_ROWS, ORDER_PRUNE_CHUNK_MS, ORDER_RETENTION_DAYS, RAW_EVENTS_RETENTION_DAYS,
};
use std::time::{Duration, Instant};

impl Store {
    /// Oldest `at` in the loot log, if any. Served by the `orders_at` index.
    fn oldest_order_at(&self) -> Option<i64> {
        self.db
            .query_row("SELECT MIN(at) FROM orders", [], |row| {
                row.get::<_, Option<i64>>(0)
            })
            .ok()
            .flatten()
    }

    /// Deletes one contiguous slice of loot rows past the retention window.
    ///
    /// Time slices rather than `DELETE ... LIMIT` because the log has to stay
    /// bounded without one multi-second statement under the store lock. The
    /// cursor resumes the sweep on the next maintenance tick.
    pub fn prune_orders_chunk(
        &mut self,
        cutoff_at: i64,
        oldest: i64,
    ) -> Result<(u64, bool), String> {
        if oldest >= cutoff_at {
            self.order_prune_cursor = 0;
            return Ok((0, true));
        }
        let start = if self.order_prune_cursor <= 0 || self.order_prune_cursor > cutoff_at {
            cutoff_at
        } else {
            self.order_prune_cursor
        };
        let lo = (start - ORDER_PRUNE_CHUNK_MS).max(oldest);
        let deleted =
            self.db
                .execute(
                    "DELETE FROM orders WHERE at >= ?1 AND at < ?2",
                    params![lo, start],
                )
                .map_err(|e| format!("could not prune the loot log: {e}"))? as u64;
        let done = lo <= oldest;
        self.order_prune_cursor = if done { 0 } else { lo };
        self.state.history_total = (self.state.history_total - deleted as i64).max(0);
        Ok((deleted, done))
    }

    /// Clears the raw upstream payloads of rows older than the payload window.
    ///
    /// The row itself, its timings and its outcome stay: only
    /// `timings`/`raw_events` consolidation is lost, which is what keeps the
    /// average row small once a log is months old.
    pub fn scrub_raw_events_chunk(
        &mut self,
        cutoff_at: i64,
        oldest: i64,
    ) -> Result<(u64, bool), String> {
        if oldest >= cutoff_at {
            self.raw_events_cursor = 0;
            return Ok((0, true));
        }
        let start = if self.raw_events_cursor <= 0 || self.raw_events_cursor > cutoff_at {
            cutoff_at
        } else {
            self.raw_events_cursor
        };
        let lo = (start - ORDER_PRUNE_CHUNK_MS).max(oldest);
        let cleared =
            self.db
                .execute(
                    "UPDATE orders SET raw_events = NULL
                 WHERE at >= ?1 AND at < ?2 AND raw_events IS NOT NULL",
                    params![lo, start],
                )
                .map_err(|e| format!("could not trim stored payloads: {e}"))? as u64;
        let done = lo <= oldest;
        self.raw_events_cursor = if done { 0 } else { lo };
        Ok((cleared, done))
    }

    /// Enforces [`ORDER_MAX_ROWS`] by dropping the oldest rows.
    ///
    /// The cap is what keeps search and paging bounded at the 60 orders/minute
    /// ceiling, where a purely time-based window could still be millions of
    /// rows.
    pub fn trim_orders_to_cap(&mut self) -> Result<u64, String> {
        self.trim_orders_over(ORDER_MAX_ROWS)
    }

    /// Cap enforcement with an explicit limit, so the paging logic is testable
    /// without inserting a full 200 000-row log.
    pub(crate) fn trim_orders_over(&mut self, max_rows: i64) -> Result<u64, String> {
        let mut deleted_total = 0u64;
        loop {
            let excess = self.state.history_total - max_rows;
            if excess <= 0 {
                break;
            }
            let batch = excess.min(10_000);
            let deleted = self
                .db
                .execute(
                    "DELETE FROM orders WHERE id IN (
                         SELECT id FROM orders ORDER BY at ASC, id ASC LIMIT ?1
                     )",
                    params![batch],
                )
                .map_err(|e| format!("could not trim the loot log: {e}"))?
                as u64;
            if deleted == 0 {
                // The cached count is ahead of the table (manual edit, restore
                // from an older file); resync once instead of looping forever.
                match history_count(&self.db) {
                    Ok(total) => self.state.history_total = total,
                    Err(error) => {
                        self.report_read_error("could not resync the loot-log count", &error);
                        self.state.history_total = 0;
                    }
                }
                break;
            }
            deleted_total += deleted;
            self.state.history_total = (self.state.history_total - deleted as i64).max(0);
        }
        Ok(deleted_total)
    }

    /// Runs every loot-log retention step for at most `budget`.
    ///
    /// Returns `(rows_deleted, payloads_cleared)`. Called at boot and from the
    /// maintenance loop, so a large backlog is drained in bounded slices
    /// instead of one long write transaction that would stall order recording.
    pub fn prune_orders_budgeted(&mut self, budget: Duration) -> Result<(u64, u64), String> {
        let started = Instant::now();
        let now = now_ms();
        let mut deleted = 0u64;
        let mut cleared = 0u64;
        let Some(oldest) = self.oldest_order_at() else {
            self.order_prune_cursor = 0;
            self.raw_events_cursor = 0;
            return Ok((0, 0));
        };

        let raw_cutoff = now - RAW_EVENTS_RETENTION_DAYS * 86_400_000;
        if oldest < raw_cutoff {
            loop {
                let (step, done) = self.scrub_raw_events_chunk(raw_cutoff, oldest)?;
                cleared += step;
                if done || started.elapsed() >= budget {
                    break;
                }
            }
        }

        let age_cutoff = now - ORDER_RETENTION_DAYS * 86_400_000;
        if oldest < age_cutoff {
            loop {
                let (step, done) = self.prune_orders_chunk(age_cutoff, oldest)?;
                deleted += step;
                if done || started.elapsed() >= budget {
                    break;
                }
            }
        }

        if self.state.history_total > ORDER_MAX_ROWS && started.elapsed() < budget {
            deleted += self.trim_orders_to_cap()?;
        }
        Ok((deleted, cleared))
    }
}
