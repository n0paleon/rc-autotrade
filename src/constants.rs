//! Numeric constants shared by the backend and the React deck.
//!
//! The UI mirrors the ones it needs in `ui/src/lib/constants.js`; the values
//! here are the source of truth because the server re-validates every request.

pub const APP_NAME: &str = "TURU.RC";
pub const APP_VERSION: &str = "1.0.0";

/// Browser identity sent by every upstream HTTP and WebSocket request.
pub const USER_AGENT: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

use crate::model::Mode;

/// Rollercoin reports marketplace prices in micro-RLT (1 RLT = 1_000_000).
pub const PRICE_SCALE: f64 = 1_000_000.0;

/// How many recent orders stay in memory for the live panel; SQLite keeps all.
pub const MAX_HISTORY: usize = 200;

/// Loot-log rows the browser receives by default (snapshot + one page).
pub const LOOT_LOG_PAGE_SIZE: usize = 50;

/// Hard cap for a single `/api/history` page.
pub const LOOT_LOG_MAX_PAGE_SIZE: usize = 200;

/// Upper bound for the persistent per-product profit report.
pub const MAX_REPORT_PRODUCTS: usize = 500;

/// How many log lines are buffered for clients that connect late.
pub const LOG_BUFFER_SIZE: usize = 250;

/// Price points included per target in the initial `/api/state` response.
///
/// A full 24 h window is ~1440 points per target; with many targets that alone
/// dominates the snapshot body. The chart backfills older points on demand
/// from `/api/price-history`, so the boot snapshot only needs a short tail.
pub const STATE_HISTORY_LIMIT: usize = 180;

/// How many 1-minute price points the chart needs (24h).
pub const PRICE_HISTORY_LIMIT: usize = 1440;

/// Raw 1-minute price points are kept this long before the prune job drops them.
pub const PRICE_RETENTION_DAYS: i64 = 14;

/// Raw per-frame best-ask ticks are kept this long.
///
/// The minute series cannot answer questions about intra-minute timing (how
/// long a bait listing survived, how far apart frames really are), so a short
/// window of full-resolution ticks is captured to replay the auto-price and
/// dwell logic offline. The whole target fleet produces only ~30k rows/day.
pub const TICK_RETENTION_DAYS: i64 = 7;

/// How often captured ticks are written to SQLite.
pub const TICK_FLUSH_INTERVAL_MS: u64 = 2_000;

/// Bound on the in-memory tick buffer. The flush task runs every two seconds and
/// the fleet emits a few ticks per second at most, so this only guards against a
/// stuck writer; dropping silently would corrupt a replay, so overflow is logged.
pub const TICK_BUFFER_MAX: usize = 20_000;

/// One retention sweep deletes at most this much stored time per statement.
///
/// The table is `WITHOUT ROWID` and SQLite has no `DELETE ... LIMIT`, so a
/// sweep is split into contiguous `bucket_at` slices instead. Each slice is its
/// own short write transaction, which lets the market frame path interleave
/// between them: a full sweep at the 100-target ceiling is a few hundred
/// milliseconds of work, but never one single blocking delete.
pub const PRICE_PRUNE_CHUNK_MS: i64 = 6 * 3_600_000;

/// How long one maintenance tick may spend draining the expired backlog
/// before yielding the store back to the frame path.
pub const PRICE_PRUNE_TICK_BUDGET_MS: u64 = 250;

/// Boot waits this long for the expired backlog, then hands the rest to the
/// maintenance loop. Rows past retention are never served, so finishing late
/// costs nothing but disk.
pub const PRICE_PRUNE_BOOT_BUDGET_MS: u64 = 500;

/// Incremental-vacuum pages reclaimed per maintenance tick once enough free
/// pages have accumulated. Bounded so a reclaim never becomes a long write
/// transaction.
pub const VACUUM_RECLAIM_PAGES: i64 = 512;

/// How long a loot-log row is kept. `orders` is the only table with no natural
/// bound (price points are bounded by targets x retention), and every row
/// carries the upstream payload, so an unbounded log eventually dominates the
/// database. Aggregates live in `report_products`/`stats` and are unaffected.
pub const ORDER_RETENTION_DAYS: i64 = 90;

/// Hard row cap on the loot log, whichever comes first. At the 60 orders/minute
/// ceiling a 90-day window would be millions of rows; this keeps search and
/// paging bounded on a laptop.
pub const ORDER_MAX_ROWS: i64 = 200_000;

/// How long the raw upstream JSON columns are kept. The detail modal needs them
/// for recent debugging; an old row keeps its timings and outcome but drops the
/// payload, which is what makes the average row ~4x smaller.
pub const RAW_EVENTS_RETENTION_DAYS: i64 = 7;

/// One loot-log retention statement deletes at most this much stored time.
/// Chunked for the same reason as the price sweep: a single large DELETE would
/// hold the store lock the frame path needs.
pub const ORDER_PRUNE_CHUNK_MS: i64 = 6 * 3_600_000;

/// How long shutdown waits for purchase requests that are already in flight.
/// An accepted order that never reaches the loot log is exactly the failure
/// this budget prevents; a stuck upstream still cannot hold the process open.
pub const PURCHASE_DRAIN_TIMEOUT_MS: u64 = 5_000;

/// Free-page ratio above which the boot log points at a one-off `VACUUM`.
/// Existing databases keep `auto_vacuum=0`, so they can only be converted
/// while the worker is stopped.
pub const VACUUM_HINT_RATIO: f64 = 0.10;

/// Widest window `/api/price-history` will serve. The chart's 7-day period
/// needs a week of 1-minute closes; retention keeps a second week for slack.
pub const PRICE_HISTORY_DAYS: i64 = 7;

/// At most one `market_snapshot` write per item per window.
pub const MARKET_SNAPSHOT_THROTTLE_MS: i64 = 2_000;

/// Current-minute price point is rewritten at most this often.
pub const PRICE_POINT_WRITE_INTERVAL_MS: i64 = 15_000;

/// Width of one stored price bucket. The chart's finest period is 1 minute.
pub const PRICE_BUCKET_MS: i64 = 60_000;

/// A new best price must hold this long before the chart's minute close
/// accepts it. The feed is change-driven and the cheapest listing can be a
/// one-unit bait order, so a print that disappears again inside this window
/// never reaches the stored series or the live line.
pub const PRICE_SETTLE_DWELL_MS: i64 = 3_000;

/// Width of one auto-price observation bucket.
///
/// Much shorter than the chart's minute: the level tracker has to follow a
/// market that moves every few seconds, while the duration-weighted median
/// inside the bucket still rejects a one-frame bait listing.
pub const AUTO_PRICE_BUCKET_MS: i64 = 15_000;

/// A print must hold this long before the auto-price bucket median accepts it.
///
/// Longer than [`PRICE_SETTLE_DWELL_MS`] because here it guards money, not the
/// chart: a repricing that treats a 3 s wick as the new level would move the
/// ceiling under the ask. Production order round trips sit around 4 s at p99.
pub const AUTO_PRICE_SETTLE_DWELL_MS: i64 = 5_000;

/// EMA time constant of the tracked level.
///
/// The gain is `1 - exp(-dt / tau)`, so a dense feed is smoothed and a sparse
/// feed (dt >> tau) jumps straight to the new level. One constant therefore
/// covers both a component that moves every second and a miner quoted once a
/// minute, without a per-item tuning knob.
pub const AUTO_PRICE_TAU_MS: i64 = 20_000;

/// How long a price under the current ceiling must survive before it is
/// accepted as a regime change (a real crash) rather than a passing accident.
///
/// The engine normally buys any listing at or under its ceiling, so a cheap
/// price that survives this long either means the engine could not act (backoff,
/// rate limit, no stock) or that the market really did move.
pub const AUTO_PRICE_REGIME_MS: i64 = 60_000;

/// How old a hydrated auto level may be and still be trusted for a new order.
///
/// The market snapshot restores the level a worker had at its last live frame.
/// A restart a few minutes later resumes a level that still describes the book,
/// but a snapshot from hours ago may belong to a market that has moved since.
/// Past this window the engine holds new buys until the level has observed a
/// live print again; a fresh-level restart is not blocked.
pub const AUTO_PRICE_LEVEL_TRUST_MS: i64 = 5 * 60_000;

/// Default discount below the tracked level when a target enables auto price.
pub const AUTO_PRICE_DEFAULT_DISCOUNT_PCT: f64 = 40.0;

/// The sampler writes one close per minute from each target's last live frame,
/// so an item that simply did not move reads as flat instead of missing.
pub const PRICE_SAMPLE_INTERVAL_MS: u64 = 60_000;

/// A feed that has not delivered a single frame for this long is treated as
/// down, not as a quiet market. The sampler stays silent so a real outage keeps
/// showing as a hole in the chart.
pub const PRICE_SAMPLE_FEED_IDLE_MS: i64 = 120_000;

/// Market frames are counted in 5-minute buckets. Every chart timeframe
/// (5m, 15m, 30m, 1h, 2h) divides this evenly, so the coarser zoom levels are
/// sums of the same stored rows instead of separate series.
pub const EVENT_BUCKET_MS: i64 = 5 * 60_000;

/// Event history kept in SQLite (and hydrated into memory on boot). One week of
/// chart plus a day of slack so the oldest visible bucket is never truncated.
pub const EVENT_RETENTION_DAYS: i64 = 8;

/// Widest window `/api/events` will serve.
pub const EVENT_HISTORY_DAYS: i64 = 7;

/// Dirty event buckets are written to SQLite in one transaction this often.
/// Counting stays in memory, so a busy feed never pays a write per frame.
pub const EVENT_FLUSH_INTERVAL_MS: u64 = 10_000;

/// Per-item market-frame counts are bucketed in 5-minute slices. Unlike the
/// global activity chart this table is keyed by item id, so the item monitor can
/// answer "which item ids moved the most" for an arbitrary range.
///
/// The monitor's finest window is one hour, so an hourly bucket could not answer
/// it without counting a partly-elapsed hour as a whole one. 5 minutes matches
/// `EVENT_BUCKET_MS`, divides the hour evenly (12 slices), and still keeps the
/// row count modest: a month of a busy feed is ~8 600 slices per item at worst.
pub const ITEM_EVENT_BUCKET_MS: i64 = 5 * 60_000;

/// Item-activity history kept in SQLite. The monitor serves a 30-day window;
/// the extra slack means the oldest selectable bucket is never truncated.
pub const ITEM_EVENT_RETENTION_DAYS: i64 = 31;

/// Widest window `/api/item-activity` will serve, in days.
pub const ITEM_EVENT_HISTORY_DAYS: i64 = 30;

/// Dirty item-activity buckets are written in one transaction this often. The
/// frame path only touches an in-memory map, like the event counter.
pub const ITEM_EVENT_FLUSH_INTERVAL_MS: u64 = 15_000;

/// Width of one rolled-up activity day for the item monitor.
///
/// The monitor keeps 5-minute buckets only for the newest
/// `ITEM_EVENT_RAW_HOURS`; everything older is folded into one row per item per
/// day. That keeps the in-memory map (and therefore every monitor request)
/// bounded by `items x 31` instead of `items x 8 928`, without a second table.
pub const ITEM_EVENT_DAY_MS: i64 = 86_400_000;

/// How much raw 5-minute activity the monitor keeps in memory before rolling
/// it up. 48 hours covers every rolling range the deck requests (1H/3H/12H/1D)
/// with room to spare, while still bounding the map.
pub const ITEM_EVENT_RAW_HOURS: i64 = 48;

/// The raw window in milliseconds.
pub const ITEM_EVENT_RAW_WINDOW_MS: i64 = ITEM_EVENT_RAW_HOURS * 3_600_000;

/// How many item ids one activity response may return.
pub const ITEM_ACTIVITY_LIMIT: usize = 250;

/// Rows per page when the caller does not ask for a size. The deck pages the
/// table, so a full range no longer has to fit in one response.
pub const ITEM_ACTIVITY_PAGE_SIZE: usize = 100;

/// Control-socket telemetry cadence. Every `TELEMETRY_INTERVAL_SECS` the
/// socket pushes `gateway` (which carries `marketEventCount`), `system`,
/// `latency` and `benchmark` together. Pushing `gateway` per frame re-rendered
/// the HUD for no benefit.
///
/// The deck mirrors this in `ui/src/lib/constants.js` (`TELEMETRY_PUSH_MS`):
/// the `/min` readout decays after ~1.3× this window, so changing one without
/// the other makes the rate flicker between pushes.
pub const TELEMETRY_INTERVAL_SECS: u64 = 3;

/// Market ticks are coalesced per item before they reach the control socket.
/// The feed is change-driven and can emit many frames per second for one item;
/// the deck only needs a handful. 250 ms keeps the live price/stock readout
/// visually continuous while cutting the WebSocket traffic (and the per-socket
/// serialisation) to at most four ticks per second per target.
pub const MARKET_BROADCAST_INTERVAL_MS: u64 = 250;

/// Hard cap on the coalescing buffer. Only reached with a pathological number
/// of distinct targets; the flusher then drains early instead of growing.
pub const MARKET_COALESCE_MAX: usize = 512;

/// Runtime defaults, used when the database has no settings row yet.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DefaultSettings {
    pub delay_per_order: i64,
    pub max_orders_per_minute: i64,
    pub mode: Mode,
    pub auto_refresh: bool,
    pub total_price_markup_pct: f64,
}

pub const DEFAULT_SETTINGS: DefaultSettings = DefaultSettings {
    delay_per_order: 200,
    max_orders_per_minute: 60,
    // A fresh install rehearses instead of trading. Arming live is a deliberate
    // operator transition (shadow -> live), never a side effect of setup.
    mode: Mode::Shadow,
    auto_refresh: true,
    // Off by default: an upgrade must not silently raise the price ceiling of
    // every order. The deck exposes it in CONFIG → Runtime config.
    total_price_markup_pct: 0.0,
};

pub struct Limits;

impl Limits {
    pub const TARGET_PRICE_MAX: f64 = 1_000_000.0;
    pub const QTY_MAX: i64 = 10_000;
    pub const STOCK_THRESHOLD_MAX: i64 = 1_000_000;
    pub const DELAY_MIN: i64 = 50;
    pub const DELAY_MAX: i64 = 60_000;
    pub const ORDERS_PER_MINUTE_MIN: i64 = 1;
    pub const ORDERS_PER_MINUTE_MAX: i64 = 600;
    /// `totalPriceMarkupPct` is a percentage added to the purchase request's
    /// total price. 0 keeps the exact listing total; the cap keeps one typo
    /// from turning a snipe into a 10× overpay.
    pub const MARKUP_MIN: f64 = 0.0;
    pub const MARKUP_MAX: f64 = 100.0;
    pub const MARKUP_DECIMALS: f64 = 2.0;
    /// Auto-price discount below the tracked level. 0 buys at the level itself;
    /// 90 leaves a tenth of it. The range is closed at both ends so a typo can
    /// never put the ceiling at (or under) zero.
    pub const AUTO_DISCOUNT_MIN: f64 = 0.0;
    pub const AUTO_DISCOUNT_MAX: f64 = 90.0;
    pub const AUTO_DISCOUNT_DECIMALS: f64 = 2.0;
    pub const LABEL_MAX: usize = 48;
    pub const CONFIGS_MAX: usize = 100;
    pub const BODY_BYTES: usize = 256 * 1024;
}

/// Order status codes used by the upstream fill frames.
pub const ORDER_STATUS_FILLED: i64 = 12;
pub const ORDER_STATUS_FAILED: i64 = 2;

#[cfg(test)]
mod tests {
    use super::*;

    // The defaults are compile-time constants; this test is a tripwire that the
    // shipped values stay safe, so clippy's constant-folding warning does not
    // apply.
    #[allow(clippy::assertions_on_constants)]
    #[test]
    fn defaults_are_safe() {
        assert_eq!(DEFAULT_SETTINGS.delay_per_order, 200);
        assert_eq!(DEFAULT_SETTINGS.max_orders_per_minute, 60);
        assert_eq!(DEFAULT_SETTINGS.mode, Mode::Shadow);
        assert!(DEFAULT_SETTINGS.auto_refresh);
        assert_eq!(DEFAULT_SETTINGS.total_price_markup_pct, 0.0);
    }

    #[test]
    fn mode_capabilities_are_explicit() {
        assert!(!Mode::Off.plans() && !Mode::Off.submits() && !Mode::Off.probes());
        assert!(Mode::Shadow.plans() && !Mode::Shadow.submits() && Mode::Shadow.probes());
        assert!(Mode::Live.plans() && Mode::Live.submits() && Mode::Live.probes());
    }

    /// The one property that matters for money: only live can submit, and an
    /// off row never mirrors into a pair that reads as "armed, not dry".
    #[test]
    fn legacy_flags_never_describe_off_as_live_trading() {
        for mode in [Mode::Off, Mode::Shadow, Mode::Live] {
            let (dry_run, paused) = mode.legacy_flags();
            assert_eq!(
                Mode::from_legacy(dry_run, paused),
                mode,
                "legacy mirror must round-trip {mode:?}"
            );
        }
        let (dry_run, paused) = Mode::Off.legacy_flags();
        assert!(
            dry_run && paused,
            "off must stay visibly stopped to old readers"
        );
    }
}
