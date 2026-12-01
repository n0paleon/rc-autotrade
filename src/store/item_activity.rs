use std::collections::{BTreeMap, HashMap};

use rusqlite::params;

use crate::clock::now_ms;
use crate::constants::{
    ITEM_ACTIVITY_LIMIT, ITEM_ACTIVITY_PAGE_SIZE, ITEM_EVENT_BUCKET_MS, ITEM_EVENT_DAY_MS,
    ITEM_EVENT_HISTORY_DAYS, ITEM_EVENT_RAW_WINDOW_MS, ITEM_EVENT_RETENTION_DAYS,
};
use crate::model::{ItemActivityReport, ItemActivityRow, ItemTypeTotal};

use super::Store;
use super::state::{
    ItemActivityQuery, ItemEventAccum, ItemEventRow, item_day_at, item_event_bucket_at,
};

/// Relative distance between a range's cheapest and dearest best ask, as a
/// percentage of the cheaper price: `(max - min) / min * 100`.
///
/// Using the minimum as the base keeps the number intuitive ("max is 30% above
/// min") and matches the filter's meaning: a 30% threshold keeps items whose
/// best ask moved by at least a third of its lowest observed value. A missing or
/// non-positive base cannot define a ratio, so it yields `None`.
fn price_spread_pct(min: Option<f64>, max: Option<f64>) -> Option<f64> {
    match (min, max) {
        (Some(low), Some(high))
            if low.is_finite() && low > 0.0 && high.is_finite() && high >= low =>
        {
            Some((high - low) / low * 100.0)
        }
        _ => None,
    }
}

/// One item's folded activity for the requested range.
struct Aggregate {
    events: i64,
    events_24h: i64,
    first_at: i64,
    last_at: i64,
    item_type: String,
    // Folded from the per-bucket extremes of the buckets in range:
    // min of the mins and max of the maxes is the range's true pair.
    min_price: Option<f64>,
    max_price: Option<f64>,
}

impl Aggregate {
    fn empty() -> Self {
        Self {
            events: 0,
            events_24h: 0,
            first_at: i64::MAX,
            last_at: i64::MIN,
            item_type: String::new(),
            min_price: None,
            max_price: None,
        }
    }
}

/// Folds one stored slice (a 5-minute bucket or a rolled-up day) into an
/// item's aggregate.
///
/// `bucket_end` is inclusive, so a slice that merely overlaps the range still
/// counts. That keeps both granularities on the same rule: a partially covered
/// slice belongs to the range.
#[allow(clippy::too_many_arguments)]
fn fold_slice<'a>(
    aggregates: &mut HashMap<&'a str, Aggregate>,
    item_id: &'a str,
    bucket: i64,
    bucket_end: i64,
    accum: &ItemEventAccum,
    since: i64,
    until: i64,
    day_ago: i64,
    now: i64,
) {
    if bucket > until {
        return;
    }
    let in_range = bucket_end >= since;
    let in_day = bucket <= now && bucket_end >= day_ago;
    if !in_range && !in_day {
        return;
    }
    let entry = aggregates.entry(item_id).or_insert_with(Aggregate::empty);
    if in_range {
        entry.events += accum.events;
        entry.first_at = entry.first_at.min(bucket.max(since));
        let last_frame = accum.last_seen_at.unwrap_or(bucket_end);
        entry.last_at = entry.last_at.max(last_frame.clamp(since, until));
        if let Some(low) = accum.min_price {
            entry.min_price = Some(entry.min_price.map_or(low, |current| current.min(low)));
        }
        if let Some(high) = accum.max_price {
            entry.max_price = Some(entry.max_price.map_or(high, |current| current.max(high)));
        }
    }
    if in_day {
        entry.events_24h += accum.events;
    }
    if entry.item_type.is_empty()
        && let Some(item_type) = accum.item_type.as_deref()
    {
        entry.item_type = item_type.to_string();
    }
}

impl Store {
    // ── per-item market activity ────────────────────────────────────────────

    /// Counts one market frame for `item_id` into its bucket and stamps the
    /// catalogue entry, so an id that was never added to the fleet still appears
    /// (and gets a name) on the item monitor.
    ///
    /// Everything stays in memory on the frame path; the flusher below writes
    /// the batches in one transaction and rolls completed buckets into days.
    pub fn note_item_event(&mut self, item_id: &str, item_type: Option<&str>, at: i64) {
        self.note_item_event_priced(item_id, item_type, at, None);
    }

    /// Frame-path variant that also folds the frame's best ask into the bucket's
    /// running min/max. The market feed reports a price for every RLT listing,
    /// so the item monitor can answer "how cheap/dear was this in the selected
    /// range" for ids that were never targets either.
    pub fn note_item_event_priced(
        &mut self,
        item_id: &str,
        item_type: Option<&str>,
        at: i64,
        price: Option<f64>,
    ) {
        let key = item_id.to_ascii_lowercase();
        if key.is_empty() {
            return;
        }
        let bucket = item_event_bucket_at(at);
        {
            let accum = self.item_events.entry((bucket, key.clone())).or_default();
            accum.events += 1;
            accum.last_seen_at = Some(at);
            if let Some(item_type) = item_type.filter(|value| !value.is_empty()) {
                accum.item_type = Some(item_type.to_ascii_lowercase());
            }
            if let Some(price) = price.filter(|value| value.is_finite() && *value > 0.0) {
                accum.min_price = Some(accum.min_price.map_or(price, |low| low.min(price)));
                accum.max_price = Some(accum.max_price.map_or(price, |high| high.max(price)));
            }
        }
        self.item_event_dirty.insert((bucket, key.clone()));

        let entry = self.catalog.entry(key).or_default();
        if entry.first_seen_at.is_none() {
            entry.first_seen_at = Some(at);
            entry.item_id = item_id.to_string();
        }
        entry.last_seen_at = Some(at);
        if let Some(item_type) = item_type.filter(|value| !value.is_empty()) {
            let item_type = item_type.to_ascii_lowercase();
            if entry.item_type.is_empty() {
                entry.item_type = item_type;
            }
        }
    }

    /// The ranked item monitor for one range.
    ///
    /// Reads the in-memory accumulators: the raw 5-minute window and the daily
    /// rollup that replaces it once a bucket ages out. The two never overlap —
    /// a bucket is either still raw or has been folded into its day — so folding
    /// both counts every frame exactly once. Ids are matched case-insensitively;
    /// `events_24h` is computed against `now`, not against the requested range,
    /// so the heat column keeps meaning "busy right now".
    ///
    /// Pagination happens **after** ranking and after the per-type totals are
    /// summed, so page 2 is the next slice of the same ordering and the type
    /// summary always describes the whole range rather than the current page.
    /// The per-type totals are also summed before the category, search and
    /// spread filters are applied: the deck keeps one badge per known type on
    /// screen, and those counts must not vanish while the table is narrowed.
    pub fn item_activity(&self, query: &ItemActivityQuery, now: i64) -> ItemActivityReport {
        let since = if query.since > 0 {
            query.since
        } else {
            now - ITEM_EVENT_HISTORY_DAYS * 86_400_000
        };
        let until = if query.until > 0 { query.until } else { now };
        let day_ago = now - 86_400_000;
        let wanted_type = query.item_type.trim().to_ascii_lowercase();
        let term = query.q.trim().to_ascii_lowercase();
        let limit = match query.limit {
            // 0 means "caller did not ask", which is the default page size; a
            // literal clamp would turn it into 1 and silently serve one row.
            0 => ITEM_ACTIVITY_PAGE_SIZE,
            requested => requested.min(ITEM_ACTIVITY_LIMIT),
        };
        let offset = query.offset;
        // 0 (and any non-finite value) means "no threshold": keep every row,
        // including the ones with no priced frames.
        let min_spread = query
            .min_spread_pct
            .filter(|value| value.is_finite() && *value > 0.0);

        let mut aggregates: HashMap<&str, Aggregate> = HashMap::new();
        // Recent window: 5-minute resolution.
        for ((bucket, item_id), accum) in &self.item_events {
            fold_slice(
                &mut aggregates,
                item_id,
                *bucket,
                *bucket + ITEM_EVENT_BUCKET_MS - 1,
                accum,
                since,
                until,
                day_ago,
                now,
            );
        }
        // Older window: daily resolution. Bounded by ids x days, not ids x
        // buckets, which is what keeps this request cheap on a month-long range.
        for ((day, item_id), accum) in &self.item_days {
            fold_slice(
                &mut aggregates,
                item_id,
                *day,
                *day + ITEM_EVENT_DAY_MS - 1,
                accum,
                since,
                until,
                day_ago,
                now,
            );
        }

        // Build every row first: the per-type totals are a summary of the whole
        // range, not of the current category or search filter. They have to be
        // summed before the filters narrow the table so the header badges and
        // the category menu keep the same shape (and the same counts) while the
        // reader is looking at one category.
        let mut rows: Vec<ItemActivityRow> = aggregates
            .into_iter()
            .filter(|(_, aggregate)| aggregate.events > 0)
            .map(|(item_id, aggregate)| {
                let catalog = self.catalog.get(item_id);
                // The type a frame was counted under wins over the catalogue.
                // Frames are grouped by the type the feed reported, so using
                // anything else here would let the per-type totals disagree
                // with the very counts they summarise — and a later `item-info`
                // lookup would silently move rows between categories.
                let item_type = if aggregate.item_type.is_empty() {
                    catalog
                        .map(|item| item.item_type.clone())
                        .filter(|value| !value.is_empty())
                        .unwrap_or_else(|| "mutation_component".to_string())
                } else {
                    aggregate.item_type.clone()
                };
                let label = catalog.map(|item| item.label.clone()).unwrap_or_default();
                let tracked = self.find_config(item_id).is_some();
                let first_at = (aggregate.first_at != i64::MAX).then_some(aggregate.first_at);
                let last_at = (aggregate.last_at != i64::MIN).then_some(aggregate.last_at);
                // Derives from the range's own extremes, so the displayed spread
                // and the min-spread filter describe the same window.
                let spread = price_spread_pct(aggregate.min_price, aggregate.max_price);
                ItemActivityRow {
                    item_id: item_id.to_string(),
                    item_type,
                    label,
                    rarity: catalog.and_then(|item| item.rarity.clone()),
                    rarity_color: catalog.and_then(|item| item.rarity_color.clone()),
                    events: aggregate.events,
                    events_24h: aggregate.events_24h,
                    first_at,
                    last_at,
                    min_price: aggregate.min_price,
                    max_price: aggregate.max_price,
                    price_spread_pct: spread,
                    tracked,
                }
            })
            .collect();

        // Totals describe every row in the range, before the filters narrow the
        // table and before paging. The deck renders one badge per known type,
        // so these counts must not disappear when one category is selected.
        let mut type_totals: BTreeMap<String, ItemTypeTotal> = BTreeMap::new();
        for row in &rows {
            let entry = type_totals
                .entry(row.item_type.clone())
                .or_insert_with(|| ItemTypeTotal {
                    item_type: row.item_type.clone(),
                    events: 0,
                    items: 0,
                });
            entry.events += row.events;
            entry.items += 1;
        }

        rows.retain(|row| {
            if !wanted_type.is_empty() && row.item_type != wanted_type {
                return false;
            }
            // With a threshold set, a row with no priced frames cannot qualify:
            // it has no distance to measure against the requested minimum.
            if let Some(minimum) = min_spread
                && !row.price_spread_pct.is_some_and(|spread| spread >= minimum)
            {
                return false;
            }
            if term.is_empty() {
                return true;
            }
            row.label.to_ascii_lowercase().contains(&term) || row.item_id.contains(&term)
        });

        rows.sort_by(|a, b| {
            b.events
                .cmp(&a.events)
                .then(b.events_24h.cmp(&a.events_24h))
                // A stable tiebreak keeps the table from reshuffling between
                // polls when two ids moved exactly as often.
                .then_with(|| a.item_id.cmp(&b.item_id))
        });

        // These totals describe every row that matched the filters, not just
        // the page being served.
        let total_events: i64 = rows.iter().map(|row| row.events).sum();
        let total_rows = rows.len();
        let page: Vec<ItemActivityRow> = rows.into_iter().skip(offset).take(limit).collect();

        ItemActivityReport {
            rows: page,
            total_rows,
            total_events,
            type_totals: type_totals.into_values().collect(),
        }
    }

    /// Total market frames the monitor knows about in a range, for the summary
    /// line. Counts every id, not just the rows the pagination cap returns.
    pub fn item_activity_total(&self, since: i64, until: i64) -> i64 {
        let mut total = 0i64;
        for ((bucket, _), accum) in &self.item_events {
            if *bucket <= until && bucket + ITEM_EVENT_BUCKET_MS > since {
                total += accum.events;
            }
        }
        for ((day, _), accum) in &self.item_days {
            if *day <= until && day + ITEM_EVENT_DAY_MS > since {
                total += accum.events;
            }
        }
        total
    }

    /// Writes every dirty item bucket in one transaction, folds buckets that
    /// left the raw window into their day, then drops expiry.
    pub fn flush_item_events(&mut self) -> Result<u64, String> {
        let pending: Vec<((i64, String), ItemEventAccum)> = self
            .item_event_dirty
            .iter()
            .filter_map(|key| {
                self.item_events
                    .get(key)
                    .map(|accum| (key.clone(), accum.clone()))
            })
            .collect();

        if !pending.is_empty() {
            let tx = self
                .db
                .unchecked_transaction()
                .map_err(|e| format!("could not start item event flush: {e}"))?;
            {
                let mut statement = tx
                    .prepare_cached(
                        "INSERT INTO item_event_points
                             (item_id, bucket_at, item_type, events, last_seen_at,
                              min_price, max_price)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                         ON CONFLICT(item_id, bucket_at) DO UPDATE SET
                           events = excluded.events,
                           item_type = COALESCE(excluded.item_type, item_type),
                           last_seen_at = excluded.last_seen_at,
                           min_price = excluded.min_price,
                           max_price = excluded.max_price",
                    )
                    .map_err(|e| format!("could not cache item event statement: {e}"))?;
                for ((bucket, item_id), accum) in &pending {
                    statement
                        .execute(params![
                            item_id,
                            bucket,
                            accum.item_type,
                            accum.events,
                            accum.last_seen_at,
                            accum.min_price,
                            accum.max_price
                        ])
                        .map_err(|e| format!("could not record item event point: {e}"))?;
                }
            }
            tx.commit()
                .map_err(|e| format!("could not commit item event points: {e}"))?;
            self.item_event_dirty.clear();
        }

        self.roll_item_events_into_days(now_ms());
        self.prune_item_events()?;
        Ok(pending.len() as u64)
    }

    /// Moves every raw bucket that has left the recent window into its daily
    /// aggregate.
    ///
    /// The bucket's rows are already in SQLite by the time this runs (it is
    /// called after a successful flush), so dropping the raw entry only changes
    /// the in-memory shape: the monitor keeps the same totals, and a restart
    /// rebuilds the days from the stored buckets.
    fn roll_item_events_into_days(&mut self, now: i64) {
        // Never roll a bucket whose rows are not persisted yet: that would drop
        // the only copy if the flush failed.
        if !self.item_event_dirty.is_empty() {
            return;
        }
        let cutoff = now - ITEM_EVENT_RAW_WINDOW_MS;
        let stale: Vec<((i64, String), ItemEventAccum)> = self
            .item_events
            .iter()
            .take_while(|((bucket, _), _)| *bucket + ITEM_EVENT_BUCKET_MS - 1 < cutoff)
            .map(|(key, accum)| (key.clone(), accum.clone()))
            .collect();
        for ((bucket, item_id), accum) in stale {
            let day = item_day_at(bucket);
            self.item_days
                .entry((day, item_id.clone()))
                .or_default()
                .fold(&accum);
            self.item_events.remove(&(bucket, item_id));
        }
    }

    /// Rebuilds the raw window and the daily rollup from SQLite after a restart.
    ///
    /// The recent 48 hours are loaded row by row (bounded by ids x 576). The
    /// rest of the month is aggregated in SQL, so a busy month never lands in
    /// memory as hundreds of thousands of 5-minute rows just to be folded on
    /// the first request.
    pub(super) fn hydrate_item_events(&mut self) {
        let now = now_ms();
        let retention_start = now - ITEM_EVENT_RETENTION_DAYS * 86_400_000;
        let raw_cutoff = (now - ITEM_EVENT_RAW_WINDOW_MS).max(retention_start);

        let raw = (|| -> Result<Vec<ItemEventRow>, String> {
            let mut statement = self
                .db
                .prepare(
                    "SELECT item_id, bucket_at, item_type, events, last_seen_at,
                            min_price, max_price
                     FROM item_event_points WHERE bucket_at >= ?1",
                )
                .map_err(|e| format!("could not prepare item event read: {e}"))?;
            let rows = statement
                .query_map(params![raw_cutoff], |row| {
                    let item_id: String = row.get(0)?;
                    let bucket: i64 = row.get(1)?;
                    Ok(ItemEventRow {
                        key: (bucket, item_id),
                        accum: ItemEventAccum {
                            events: row.get(3)?,
                            last_seen_at: row.get(4)?,
                            item_type: row.get(2)?,
                            min_price: row.get(5)?,
                            max_price: row.get(6)?,
                        },
                    })
                })
                .map_err(|e| format!("could not read item events: {e}"))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| format!("could not decode item events: {e}"))
        })();
        match raw {
            Ok(rows) => {
                for row in rows {
                    self.item_events.insert(row.key, row.accum);
                }
            }
            Err(error) => self.logger.warn("store", error),
        }

        let days = (|| -> Result<BTreeMap<(i64, String), ItemEventAccum>, String> {
            let mut statement = self
                .db
                .prepare(
                    "SELECT item_id,
                            (bucket_at / ?1) * ?1 AS day_at,
                            SUM(events),
                            MAX(last_seen_at),
                            MAX(item_type),
                            MIN(min_price),
                            MAX(max_price)
                     FROM item_event_points
                     WHERE bucket_at >= ?2 AND bucket_at < ?3
                     GROUP BY item_id, day_at",
                )
                .map_err(|e| format!("could not prepare item day read: {e}"))?;
            let rows = statement
                .query_map(
                    params![ITEM_EVENT_DAY_MS, retention_start, raw_cutoff],
                    |row| {
                        let item_id: String = row.get(0)?;
                        let day: i64 = row.get(1)?;
                        Ok((
                            (day, item_id),
                            ItemEventAccum {
                                events: row.get(2)?,
                                last_seen_at: row.get(3)?,
                                item_type: row.get(4)?,
                                min_price: row.get(5)?,
                                max_price: row.get(6)?,
                            },
                        ))
                    },
                )
                .map_err(|e| format!("could not read item days: {e}"))?;
            rows.collect::<Result<BTreeMap<_, _>, _>>()
                .map_err(|e| format!("could not decode item days: {e}"))
        })();
        match days {
            Ok(days) => self.item_days = days,
            Err(error) => self.logger.warn("store", error),
        }
    }

    fn prune_item_events(&mut self) -> Result<(), String> {
        let now = now_ms();
        let raw_cutoff = now - ITEM_EVENT_RAW_WINDOW_MS;
        let day_cutoff = now - ITEM_EVENT_RETENTION_DAYS * 86_400_000;
        let expired = self
            .item_events
            .keys()
            .next()
            .map(|(bucket, _)| *bucket < raw_cutoff)
            .unwrap_or(false)
            || self
                .item_days
                .keys()
                .next()
                .map(|(day, _)| *day < day_cutoff)
                .unwrap_or(false);
        // A month of rolled-up days for a busy feed is a few thousand entries;
        // an hourly sweep is plenty. An expiry between sweeps (clock jump,
        // restored data) still forces the sweep immediately.
        if !expired && now - self.item_event_pruned_at < 3_600_000 {
            return Ok(());
        }
        self.item_event_pruned_at = now;
        // Raw buckets older than the window have been rolled into days; keep
        // only an unflushed bucket so its rows cannot be lost before the next
        // flush. The roll step already skips while dirty is non-empty.
        self.item_events
            .retain(|(bucket, _), _| *bucket >= raw_cutoff);
        self.item_event_dirty
            .retain(|(bucket, _)| *bucket >= raw_cutoff);
        self.item_days.retain(|(day, _), _| *day >= day_cutoff);
        self.db
            .execute(
                "DELETE FROM item_event_points WHERE bucket_at < ?1",
                params![day_cutoff],
            )
            .map(|_| ())
            .map_err(|e| format!("could not prune item activity: {e}"))
    }
}
