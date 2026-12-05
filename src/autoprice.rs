//! Auto target price.
//!
//! A target can either use the price the operator typed — a number that goes
//! stale the moment the market level moves — or derive its ceiling from a
//! tracked market level:
//!
//! ```text
//! ceiling = level × (1 − discount / 100)      [optionally capped]
//! ```
//!
//! The level is an exponential moving average of the item's *settled* best ask.
//! "Settled" is what makes this safe against the accident the whole feature
//! exists for: the cheapest listing is often a seller who typed the marketplace
//! floor by mistake (≈50 % of the true level), and that listing disappears in
//! under a second once it is bought. A single frame carrying that price must
//! never drag the level down, otherwise the ceiling follows the accident instead
//! of exploiting it.
//!
//! Two independent guards enforce that:
//!
//! 1. **Bucket median** (in the engine): each `AUTO_PRICE_BUCKET_MS` slice is
//!    reduced to its duration-weighted median *after* a `AUTO_PRICE_SETTLE_DWELL_MS`
//!    dwell guard. A price that only held for one tick contributes almost no
//!    weight and cannot become the median.
//! 2. **Buy-zone rule** (here): a settled price at or under the *current ceiling*
//!    is a buy signal, never a level observation. Only a move that survives
//!    `AUTO_PRICE_REGIME_MS` while the engine is able to act is accepted as a
//!    regime change, which is what lets a genuine crash reprice the target.
//!
//! This module is pure: no clock, no store, no I/O. Every decision in it is
//! unit-testable with plain integers and floats.

use crate::constants::{AUTO_PRICE_REGIME_MS, AUTO_PRICE_TAU_MS};
use crate::num::js_round;
use crate::rules::round_price;

/// Largest log-ratio a candidate may drift from the pending price and still
/// count as "the same cheap print". Three percent is above any tick size the
/// marketplace quotes, so it only merges observations of one level.
const PENDING_MATCH_PCT: f64 = 3.0;

/// Derives the order ceiling from a tracked level.
///
/// Returns `None` when the level is unusable (missing, zero, non-finite), which
/// callers treat as "fall back to the stored target price". The result is
/// rounded to the six-decimal RLT precision and clamped at the optional cap;
/// a non-positive cap is ignored rather than turning the ceiling into zero.
pub fn auto_target(level: f64, discount_pct: f64, cap: Option<f64>) -> Option<f64> {
    if !level.is_finite() || level <= 0.0 {
        return None;
    }
    if !discount_pct.is_finite() {
        return None;
    }
    let discount = discount_pct.clamp(0.0, 90.0);
    let mut price = level * (1.0 - discount / 100.0);
    if let Some(cap) = cap
        && cap.is_finite()
        && cap > 0.0
    {
        price = price.min(cap);
    }
    let price = round_price(price);
    if price.is_finite() && price > 0.0 {
        Some(price)
    } else {
        None
    }
}

/// The discount that reproduces the operator's current manual ceiling.
///
/// Enabling auto price should not move the ceiling on day one: given the price
/// that is already configured and the level the market is at, this returns the
/// percentage that makes `level × (1 − d)` land on it. Outside the useful band
/// the value is clamped, so a target that is already far above the level seeds
/// at 0 and one far below it seeds at the maximum instead of refusing to start.
pub fn seed_discount_pct(target_price: f64, level: f64) -> Option<f64> {
    if !target_price.is_finite() || target_price <= 0.0 || !level.is_finite() || level <= 0.0 {
        return None;
    }
    let raw = (1.0 - target_price / level) * 100.0;
    let rounded = js_round(raw * 100.0) / 100.0;
    Some(rounded.clamp(0.0, 90.0))
}

/// The level tracked for one target.
///
/// Created from the last known market price (boot hydration, or the newest
/// stored close when auto price is switched on for an existing target), then
/// updated only by [`Self::observe`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LevelTracker {
    level: f64,
    /// Time of the newest observation that actually moved the level. `None`
    /// until the first observation, which bootstraps at once.
    last_at: Option<i64>,
    /// A settled price under the ceiling, waiting out the regime window.
    pending: Option<(f64, i64)>,
    tau_ms: i64,
    regime_ms: i64,
}

impl LevelTracker {
    /// Starts a tracker at a known level. Returns `None` for an unusable level,
    /// which keeps "no level yet, use the stored ceiling" representable.
    pub fn bootstrap(level: f64) -> Option<Self> {
        Self::with_timings(level, AUTO_PRICE_TAU_MS, AUTO_PRICE_REGIME_MS)
    }

    /// Same tracker with explicit timings, for offline parameter sweeps.
    pub fn with_timings(level: f64, tau_ms: i64, regime_ms: i64) -> Option<Self> {
        if !level.is_finite() || level <= 0.0 {
            return None;
        }
        Some(Self {
            level,
            last_at: None,
            pending: None,
            tau_ms: tau_ms.max(1),
            regime_ms: regime_ms.max(0),
        })
    }

    pub fn level(&self) -> f64 {
        self.level
    }

    pub fn last_at(&self) -> Option<i64> {
        self.last_at
    }

    /// True once this tracker has folded in at least one real observation.
    ///
    /// A hydrated tracker (restored from the market snapshot) starts without one:
    /// the engine treats that as "the level is not trustworthy for a new order
    /// yet", because the snapshot may predate the current book.
    pub fn is_observed(&self) -> bool {
        self.last_at.is_some()
    }

    /// True while a cheap print is waiting out the regime window.
    pub fn is_pending(&self) -> bool {
        self.pending.is_some()
    }

    /// Feeds one settled bucket observation.
    ///
    /// * `at` — the bucket's start (or close) timestamp, monotonic.
    /// * `sample` — the bucket's duration-weighted median, already dwell-filtered.
    /// * `ceiling` — the ceiling the engine is using *right now* (computed from
    ///   the level as it stood before this observation, so one frame can never
    ///   both trigger and reprice).
    /// * `healthy` — the engine is able to act (mode plans, no order in flight,
    ///   no backoff). A regime change is only accepted while this holds; a
    ///   price the engine simply failed to buy must not reprice the target.
    pub fn observe(&mut self, at: i64, sample: f64, ceiling: f64, healthy: bool) {
        if !sample.is_finite() || sample <= 0.0 {
            return;
        }
        if sample <= ceiling + 1e-12 {
            // Buy zone: a settled print at or under the ceiling. This may be
            // the accident we want to buy, or a real crash. Only persistence
            // (and an engine able to act) separates the two.
            let same_price = self
                .pending
                .map(|(pending, _)| (sample / pending).ln().abs() <= PENDING_MATCH_PCT / 100.0)
                .unwrap_or(false);
            let since = match self.pending {
                Some((_, since)) if same_price => since,
                _ => {
                    self.pending = Some((sample, at));
                    at
                }
            };
            if healthy && at.saturating_sub(since) >= self.regime_ms {
                self.level = sample;
                self.last_at = Some(at);
                self.pending = None;
            }
            return;
        }

        let Some(last_at) = self.last_at else {
            // First observation above the ceiling: adopt it directly. It is
            // already a bucket median, so there is nothing to smooth yet.
            self.level = sample;
            self.last_at = Some(at);
            self.pending = None;
            return;
        };

        self.pending = None;
        let dt = at.saturating_sub(last_at).max(0) as f64;
        let gain = 1.0 - (-dt / self.tau_ms as f64).exp();
        let log_level = self.level.ln() + gain * (sample.ln() - self.level.ln());
        let level = log_level.exp();
        if level.is_finite() && level > 0.0 {
            self.level = level;
            self.last_at = Some(at);
        }
    }
}

/// The ceiling a target should use for the frame being decided.
///
/// Returns the stored target price whenever auto price is off, before a level
/// exists, or when the derived value is unusable — the fallback is deliberate
/// and keeps a new target tradeable from its first frame.
pub fn effective_target(
    base_target: f64,
    auto_enabled: bool,
    tracker: Option<&LevelTracker>,
    discount_pct: f64,
    cap: Option<f64>,
) -> (f64, Option<f64>) {
    if !auto_enabled {
        return (base_target, None);
    }
    let Some(tracker) = tracker else {
        return (base_target, None);
    };
    match auto_target(tracker.level(), discount_pct, cap) {
        Some(target) => (target, Some(tracker.level())),
        None => (base_target, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::constants::AUTO_PRICE_DEFAULT_DISCOUNT_PCT;

    fn tracker() -> LevelTracker {
        LevelTracker::bootstrap(1.0).expect("valid level")
    }

    #[test]
    fn target_is_level_minus_discount_and_rounds_to_micro_rlt() {
        assert_eq!(auto_target(1.0, 40.0, None), Some(0.6));
        assert_eq!(auto_target(0.012345, 40.0, None), Some(0.007407));
        assert_eq!(auto_target(1.0, 0.0, None), Some(1.0));
        assert_eq!(auto_target(1.0, 90.0, None), Some(0.1));
    }

    #[test]
    fn a_bad_level_or_discount_falls_back_to_the_stored_target() {
        assert_eq!(auto_target(f64::NAN, 40.0, None), None);
        assert_eq!(auto_target(0.0, 40.0, None), None);
        assert_eq!(auto_target(-1.0, 40.0, None), None);
        assert_eq!(auto_target(1.0, f64::NAN, None), None);
        // A non-positive cap is ignored, not honoured as a zero ceiling.
        assert_eq!(auto_target(1.0, 40.0, Some(0.0)), Some(0.6));
        assert_eq!(auto_target(1.0, 40.0, Some(-2.0)), Some(0.6));
    }

    #[test]
    fn the_cap_only_ever_lowers_the_ceiling() {
        assert_eq!(auto_target(1.0, 40.0, Some(0.5)), Some(0.5));
        assert_eq!(auto_target(1.0, 40.0, Some(2.0)), Some(0.6));
    }

    #[test]
    fn the_first_observation_bootstraps_the_level() {
        let mut tracker = tracker();
        tracker.observe(0, 1.5, 0.9, true);
        assert_eq!(tracker.level(), 1.5);
        assert!(tracker.last_at().is_some());
    }

    #[test]
    fn a_first_observation_under_the_ceiling_never_becomes_the_level() {
        let mut tracker = tracker();
        // Auto price enabled right when an accident is on screen: the seeded
        // level must survive it instead of starting life at half the market.
        tracker.observe(0, 0.5, 0.6, true);
        assert_eq!(tracker.level(), 1.0);
        assert!(tracker.is_pending());
        tracker.observe(15_000, 1.0, 0.6, true);
        assert_eq!(tracker.level(), 1.0);
        assert!(tracker.last_at().is_some());
    }

    #[test]
    fn a_normal_move_is_followed_by_an_ema_gain() {
        let mut tracker = tracker();
        tracker.observe(0, 1.0, 0.6, true);
        // One full tau later, half of the gap is closed (1 - e^-1 ≈ 0.632).
        tracker.observe(20_000, 2.0, 1.2, true);
        let expected = (2.0_f64).powf(0.6321);
        assert!((tracker.level() - expected).abs() < 0.01, "{tracker:?}");
        assert!(!tracker.is_pending());
    }

    #[test]
    fn a_sparse_feed_jumps_to_the_new_level() {
        let mut tracker = tracker();
        tracker.observe(0, 1.0, 0.6, true);
        tracker.observe(600_000, 1.5, 0.9, true);
        assert!((tracker.level() - 1.5).abs() < 0.001);
    }

    #[test]
    fn a_price_under_the_ceiling_never_reprices_the_level() {
        let mut tracker = tracker();
        tracker.observe(0, 1.0, 0.6, true);
        // The accident the feature exists for: half of the level, bought within
        // the same second. It is under the ceiling, so it must be a signal only.
        for at in (0..30_000).step_by(1_000) {
            tracker.observe(at, 0.5, 0.6, true);
        }
        assert_eq!(tracker.level(), 1.0);
        assert!(tracker.is_pending());
    }

    #[test]
    fn a_persistent_crash_reprises_once_the_regime_window_holds() {
        let mut tracker = tracker();
        tracker.observe(0, 1.0, 0.6, true);
        for at in (0..50_000).step_by(5_000) {
            tracker.observe(at, 0.5, 0.6, true);
        }
        assert_eq!(tracker.level(), 1.0, "under the regime window");
        tracker.observe(60_000, 0.5, 0.6, true);
        assert_eq!(tracker.level(), 0.5, "regime accepted");
        assert!(!tracker.is_pending());
    }

    #[test]
    fn a_blocked_engine_does_not_accept_a_regime_change() {
        let mut tracker = tracker();
        tracker.observe(0, 1.0, 0.6, true);
        for at in (0..300_000).step_by(5_000) {
            tracker.observe(at, 0.5, 0.6, false);
        }
        assert_eq!(tracker.level(), 1.0, "no decision while unable to act");
        // Once it can act again and the price is still there, it is accepted.
        tracker.observe(300_000, 0.5, 0.6, true);
        assert_eq!(tracker.level(), 0.5);
    }

    #[test]
    fn a_new_ceiling_above_the_pending_price_clears_the_regime_window() {
        let mut tracker = tracker();
        tracker.observe(0, 1.0, 0.6, true);
        tracker.observe(5_000, 0.5, 0.6, true);
        // The market recovers before the window closes: the accident is over.
        tracker.observe(10_000, 1.0, 0.6, true);
        assert!(!tracker.is_pending());
        assert_eq!(tracker.level(), 1.0);
    }

    #[test]
    fn seed_discount_reproduces_the_manual_ceiling() {
        assert_eq!(seed_discount_pct(0.65, 1.0), Some(35.0));
        assert_eq!(seed_discount_pct(1.0, 1.0), Some(0.0));
        // Already above the level: clamp at 0 rather than refusing to seed.
        assert_eq!(seed_discount_pct(2.0, 1.0), Some(0.0));
        assert_eq!(seed_discount_pct(0.01, 1.0), Some(90.0));
        assert_eq!(seed_discount_pct(0.0, 1.0), None);
        assert_eq!(seed_discount_pct(0.1, f64::NAN), None);
    }

    #[test]
    fn effective_target_falls_back_until_a_level_exists() {
        assert_eq!(effective_target(0.1, false, None, 40.0, None), (0.1, None));
        assert_eq!(effective_target(0.1, true, None, 40.0, None), (0.1, None));
        let mut tracker = tracker();
        tracker.observe(0, 2.0, 1.2, true);
        assert_eq!(
            effective_target(0.1, true, Some(&tracker), 40.0, None),
            (1.2, Some(2.0))
        );
    }

    #[test]
    fn default_discount_is_forty_percent() {
        assert_eq!(AUTO_PRICE_DEFAULT_DISCOUNT_PCT, 40.0);
    }
}
