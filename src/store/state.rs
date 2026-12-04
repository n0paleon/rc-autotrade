use std::collections::BTreeMap;

use crate::clock::now_ms;
use crate::constants::{EVENT_BUCKET_MS, ITEM_EVENT_BUCKET_MS};
use crate::filter::TableFilter;
use crate::model::{OrderEntry, Product, Session, Settings, Stats, Target};

#[derive(Debug, Clone)]
pub struct State {
    pub created_at: i64,
    pub updated_at: i64,
    pub worker_token_hash: Option<String>,
    pub worker_token_preview: Option<String>,
    pub session: Session,
    pub configs: Vec<Target>,
    pub settings: Settings,
    pub stats: Stats,
    pub report_since: i64,
    pub report: BTreeMap<String, Product>,
    pub history: Vec<OrderEntry>,
    /// Saved rule and sort per table, keyed by the table id used on the wire
    /// (`order-log`, `target-fleet`, `profit-by-product`).
    ///
    /// Kept in memory so the state snapshot can ship it without touching SQLite,
    /// and written through on every save so a restart restores it.
    pub filters: BTreeMap<String, TableFilter>,
    /// Rows in the `orders` table.
    ///
    /// Maintained in memory instead of counted on every page: the loot log is
    /// paged constantly and `COUNT(*)` over a large table is a full index scan
    /// under the store lock. It is recomputed on boot/restore, incremented on
    /// a new row and decremented by the retention sweep.
    pub history_total: i64,
}

impl State {
    pub(super) fn fresh() -> Self {
        let now = now_ms();
        Self {
            created_at: now,
            updated_at: now,
            worker_token_hash: None,
            worker_token_preview: None,
            session: Session::default(),
            configs: Vec::new(),
            settings: Settings::default(),
            stats: Stats {
                since: now,
                profit_rlt: 0.0,
                spent_rlt: 0.0,
                bought: 0,
                filled: 0,
                wins: 0,
                failed: 0,
                orders_sent: 0,
            },
            report_since: now,
            report: BTreeMap::new(),
            history: Vec::new(),
            filters: BTreeMap::new(),
            history_total: 0,
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub entries: Vec<OrderEntry>,
    pub total: i64,
    pub limit: usize,
    pub offset: i64,
    pub has_more: bool,
}

#[derive(Debug, Clone, Default)]
pub struct HistoryQuery {
    pub q: String,
    pub status: String,
    /// "" (all) | "positive" (profit_rlt > 0) | "negative" (profit_rlt < 0).
    /// Rows with exactly zero profit match neither bucket.
    pub profit: String,
    pub limit: Option<usize>,
    pub offset: i64,
    pub before_at: i64,
    pub before_id: String,
    /// Cached row count for an unfiltered query. When present and no filter is
    /// active, `history_page` skips its `COUNT(*)` and reports this instead.
    pub total_hint: Option<i64>,
    /// Compiled rule. When present, the page is found by evaluating the rule on
    /// every row after the SQL filters, so `total` counts matches and
    /// `before_at`/`before_id` paging is replaced by `offset` paging.
    pub filter: Option<std::sync::Arc<crate::filter::Program>>,
    /// Server-side sort column key, one of `crate::filter::LOG_SCHEMA.sort`.
    pub sort: Option<String>,
    pub sort_dir: Option<crate::filter::SortDir>,
}

#[derive(Debug, Clone, Default)]
pub(super) struct ItemEventAccum {
    pub(super) events: i64,
    pub(super) last_seen_at: Option<i64>,
    pub(super) item_type: Option<String>,
    /// Cheapest and dearest best ask seen in this bucket. Kept per bucket so the
    /// monitor can answer price extremes for any date range by folding the
    /// buckets it covers, instead of storing one all-time pair per item.
    pub(super) min_price: Option<f64>,
    pub(super) max_price: Option<f64>,
}

impl ItemEventAccum {
    /// Adds `other` into this accumulator.
    ///
    /// Used when a raw 5-minute bucket leaves the recent window and has to be
    /// folded into its day: counts add up, timestamps widen, extremes keep the
    /// wider pair and the first known type sticks.
    pub(super) fn fold(&mut self, other: &Self) {
        self.events += other.events;
        self.last_seen_at = match (self.last_seen_at, other.last_seen_at) {
            (Some(current), Some(incoming)) => Some(current.max(incoming)),
            (current, incoming) => current.or(incoming),
        };
        if self.item_type.is_none() {
            self.item_type = other.item_type.clone();
        }
        if let Some(low) = other.min_price {
            self.min_price = Some(self.min_price.map_or(low, |current| current.min(low)));
        }
        if let Some(high) = other.max_price {
            self.max_price = Some(self.max_price.map_or(high, |current| current.max(high)));
        }
    }
}

/// One `item_event_points` row on its way into the memory map.
#[derive(Debug, Clone)]
pub(super) struct ItemEventRow {
    pub(super) key: (i64, String),
    pub(super) accum: ItemEventAccum,
}

/// Start of the 5-minute bucket that owns `at`.
pub fn event_bucket_at(at: i64) -> i64 {
    at.div_euclid(EVENT_BUCKET_MS) * EVENT_BUCKET_MS
}

/// Meta key holding the first instant counted by the marketplace-only event
/// scope. A database written before the scope was narrowed has no key, so the
/// first boot stamps it and the API hides the older all-frame buckets.
pub(super) const MARKET_EVENT_SCOPE_KEY: &str = "market_event_scope_at";

/// Start of the 5-minute bucket that owns `at` for the per-item monitor.
pub fn item_event_bucket_at(at: i64) -> i64 {
    at.div_euclid(ITEM_EVENT_BUCKET_MS) * ITEM_EVENT_BUCKET_MS
}

/// Start of the day a 5-minute bucket is rolled up into.
pub fn item_day_at(at: i64) -> i64 {
    at.div_euclid(crate::constants::ITEM_EVENT_DAY_MS) * crate::constants::ITEM_EVENT_DAY_MS
}

/// One aggregation request for [`crate::store::Store::item_activity`]. Deserialised straight
/// from `GET /api/item-activity`: the deck sends a date range, an optional item
/// type, an optional search term and a row cap.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemActivityQuery {
    /// Inclusive start of the range, epoch ms. 0 means "retention start".
    #[serde(default)]
    pub since: i64,
    /// Inclusive end of the range, epoch ms. 0 means "now".
    #[serde(default)]
    pub until: i64,
    /// "" (all) or one of the item types the feed reports.
    #[serde(rename = "itemType", default)]
    pub item_type: String,
    /// Case-insensitive substring over the resolved name and the item id.
    #[serde(default)]
    pub q: String,
    /// Keep only rows whose min/max price distance is at least this percent.
    /// `None` (or 0) means no spread filter. Rows without priced frames are
    /// excluded whenever a threshold is set.
    #[serde(rename = "minSpreadPct", default)]
    pub min_spread_pct: Option<f64>,
    /// Rows per page. Clamped to [`crate::constants::ITEM_ACTIVITY_LIMIT`].
    #[serde(default)]
    pub limit: usize,
    /// Rows to skip after ranking, for pagination.
    #[serde(default)]
    pub offset: usize,
}
