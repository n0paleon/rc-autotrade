use serde_json::Value;
use serde_json::json;

use crate::store::Store;
use crate::trend::Point;
use crate::trend::TrendSignal;

use super::Engine;
use super::label_for;
use super::runtime::Runtime;

impl Engine {
    pub fn reset_market_state(&mut self) {
        self.runtime.clear();
    }

    pub fn reset_counters(&mut self) {
        for runtime in self.runtime.values_mut() {
            runtime.orders = 0;
            runtime.fills = 0;
            runtime.wins = 0;
            runtime.failures = 0;
            runtime.last_result = None;
        }
    }

    /// Releases runtimes for targets that no longer exist and have not been
    /// seen for `max_idle_ms`. A target that is deleted and re-added within that
    /// window keeps its history, so the chart is unchanged.
    pub fn prune_orphan_runtimes(&mut self, store: &Store, now: i64, max_idle_ms: i64) -> usize {
        let before = self.runtime.len();
        self.runtime.retain(|item_id, runtime| {
            if store.find_config(item_id).is_some() {
                return true;
            }
            let last_seen = runtime.seen_at.or(runtime.hydrated_at).unwrap_or(0);
            let has_data = runtime.last_price.is_some()
                || !runtime.history.is_empty()
                || !runtime.fill_history.is_empty()
                || runtime.trend.is_some();
            has_data && now.saturating_sub(last_seen) <= max_idle_ms
        });
        before - self.runtime.len()
    }

    pub fn refresh_trend(&mut self, store: &Store, item_id: &str) -> Option<TrendSignal> {
        let config = store.find_config(item_id)?.clone();
        let now = self.now();
        let desired_qty = config.desired_qty;
        let runtime = self.runtime_for(&config.item_id, desired_qty);
        if runtime.fill_qty_for != desired_qty {
            runtime.fill_history.clear();
            runtime.last_fill = None;
            runtime.fill_qty_for = desired_qty;
        }
        Self::compute_trend(&config, runtime, now, true)
    }

    /// Full per-target runtime view, including the complete price series.
    ///
    /// Only the explicit `GET /api/state` (without `compact=1`) and the tests
    /// use this. Everything that ships a snapshot to the browser or a socket
    /// uses [`Self::runtime_snapshot_limited`] instead: a full 24 h series for
    /// every target is up to `CONFIGS_MAX × PRICE_HISTORY_LIMIT` points, and
    /// serialising that while holding the store mutex stalls the frame path.
    pub fn runtime_snapshot(&self, store: &Store) -> Value {
        self.runtime_snapshot_limited(store, None)
    }

    /// Per-target runtime view with each price series cut to its newest
    /// `history_limit` points **before** serialisation.
    ///
    /// Trimming the JSON afterwards (the old `trim_runtime_history` helper)
    /// produced a small payload but still paid for turning every point into a
    /// `serde_json::Value` while the store lock was held, which is exactly the
    /// cost this limit avoids.
    pub fn runtime_snapshot_limited(&self, store: &Store, history_limit: Option<usize>) -> Value {
        let mut out = serde_json::Map::new();
        // Only targets that still exist are exposed. Orphan runtimes are kept
        // for a grace period (see `prune_orphan_runtimes`) but never serialized,
        // so a long delete history no longer costs CPU on every snapshot.
        for config in &store.state.configs {
            let key = config.item_id.to_ascii_lowercase();
            let Some(runtime) = self.runtime.get(&key) else {
                continue;
            };
            let label = label_for(Some(config), &key);
            out.insert(key, runtime_json(runtime, config, label, history_limit));
        }
        Value::Object(out)
    }
}

/// Newest `limit` points of a series without allocating a second vector.
fn history_tail(history: &[Point], limit: Option<usize>) -> &[Point] {
    match limit {
        Some(limit) if history.len() > limit => &history[history.len() - limit..],
        _ => history,
    }
}

pub(super) fn runtime_json(
    runtime: &Runtime,
    config: &crate::model::Target,
    label: String,
    history_limit: Option<usize>,
) -> Value {
    let mut value = serde_json::Map::new();
    let (effective_target_price, _) = crate::autoprice::effective_target(
        config.target_price,
        config.auto_price,
        runtime.auto.as_ref(),
        config.auto_price_discount_pct,
        config.auto_price_cap,
    );
    value.insert("label".into(), json!(label));
    value.insert("lastPrice".into(), json!(runtime.last_price));
    value.insert("lastStock".into(), json!(runtime.last_stock));
    value.insert("lastSeenAt".into(), json!(runtime.last_seen_at));
    value.insert("seenAt".into(), json!(runtime.seen_at));
    value.insert("stale".into(), json!(runtime.stale));
    value.insert("itemType".into(), json!(runtime.item_type));
    value.insert("allowedPriceMin".into(), json!(runtime.allowed_price_min));
    value.insert("allowedPriceMax".into(), json!(runtime.allowed_price_max));
    value.insert("allowedAt".into(), json!(runtime.allowed_at));
    // Auto price: the derived ceiling the engine uses, the stored fallback it
    // would use without a level, and the level itself so the deck can explain
    // every ceiling it renders.
    value.insert("effectiveTargetPrice".into(), json!(effective_target_price));
    value.insert("baseTargetPrice".into(), json!(config.target_price));
    value.insert("autoPrice".into(), json!(config.auto_price));
    value.insert(
        "autoPriceDiscountPct".into(),
        json!(config.auto_price_discount_pct),
    );
    value.insert("autoPriceCap".into(), json!(config.auto_price_cap));
    value.insert(
        "autoLevel".into(),
        json!(runtime.auto.as_ref().map(|tracker| tracker.level())),
    );
    // When the level was last folded in. A hydrated level reports the snapshot's
    // observation time until a live one replaces it, so the deck can show an
    // honest age instead of a level that silently predates the process.
    value.insert(
        "autoLevelAt".into(),
        json!(
            runtime
                .auto
                .as_ref()
                .and_then(|tracker| tracker.last_at())
                .or(runtime.auto_level_hydrated_at)
        ),
    );
    value.insert(
        "autoPending".into(),
        json!(runtime.auto.as_ref().is_some_and(|t| t.is_pending())),
    );
    // Market floor guard: the deck needs the same level the planner compared so
    // a card can show "at floor" without recomputing from a raw quote.
    let market_level = runtime
        .auto
        .as_ref()
        .map(|tracker| tracker.level())
        .or_else(|| runtime.history.last().map(|point| point.p))
        .or(runtime.last_price);
    let floor = config.min_market_price.filter(|floor| *floor > 0.0);
    value.insert("minMarketPrice".into(), json!(config.min_market_price));
    value.insert("marketLevel".into(), json!(market_level));
    value.insert(
        "atMarketFloor".into(),
        json!(matches!((floor, market_level), (Some(floor), Some(level)) if level <= floor)),
    );
    value.insert(
        "belowMarketFloor".into(),
        json!(matches!((floor, market_level), (Some(floor), Some(level)) if level < floor)),
    );
    value.insert(
        "history".into(),
        serde_json::to_value(history_tail(&runtime.history, history_limit)).unwrap_or(Value::Null),
    );
    value.insert(
        "lastFill".into(),
        serde_json::to_value(runtime.last_fill).unwrap_or(Value::Null),
    );
    value.insert(
        "trend".into(),
        serde_json::to_value(&runtime.trend).unwrap_or(Value::Null),
    );
    value.insert("trendAt".into(), json!(runtime.trend_at));
    value.insert("hydratedAt".into(), json!(runtime.hydrated_at));
    value.insert("inflight".into(), json!(runtime.inflight));
    value.insert("orders".into(), json!(runtime.orders));
    value.insert("fills".into(), json!(runtime.fills));
    value.insert("wins".into(), json!(runtime.wins));
    value.insert("failures".into(), json!(runtime.failures));
    value.insert("lastResult".into(), json!(runtime.last_result));
    value.insert("failureStreak".into(), json!(runtime.failure_streak));
    value.insert("blockedUntil".into(), json!(runtime.blocked_until));
    value.insert(
        "reconcile".into(),
        serde_json::to_value(runtime.reconcile).unwrap_or(Value::Null),
    );
    value.insert("lastLogAt".into(), json!(runtime.last_log_at));
    value.insert("lastOrderAt".into(), json!(runtime.last_order_at));
    value.insert("lastInRangeAt".into(), json!(runtime.last_in_range_at));
    Value::Object(value)
}
