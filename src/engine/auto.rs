//! Frame-path glue for the auto target price.
//!
//! [`crate::autoprice`] owns the maths; this module owns the per-target state
//! around it:
//!
//! * one 15-second [`MinuteAgg`] whose duration-weighted median feeds the
//!   tracker (the chart's minute aggregator is too slow for a market that
//!   moves every second);
//! * the lazy bootstrap that seeds a tracker from the newest stored close when
//!   auto price is switched on for a target that was running without it;
//! * the decision order that keeps the feature from chasing itself: the frame
//!   is judged against the ceiling that existed *before* this frame's
//!   observation, and only then is the level updated.
//!
//! Nothing here touches an order. A cheap frame that survives the bucket is a
//! buy signal handled by the planner; the level only moves on observations the
//! planner could not act on, or when the regime window proves a real crash.

use crate::autoprice::{LevelTracker, auto_target};
use crate::constants::{
    AUTO_PRICE_BUCKET_MS, AUTO_PRICE_LEVEL_TRUST_MS, AUTO_PRICE_SETTLE_DWELL_MS,
};
use crate::model::Target;
use crate::rules::round_price;
use crate::store::Store;

use super::Engine;
use super::minute::MinuteAgg;
use super::types::AutoLevelTick;

/// True when a target's auto level may not be used for a new order yet.
///
/// A tracker that has never folded in a live print is either restored from the
/// market snapshot or was seeded from the newest stored close. The snapshot case
/// carries its observation time; once that is older than
/// [`AUTO_PRICE_LEVEL_TRUST_MS`] the level may no longer describe the book, and
/// the planner holds the buy until a real print has folded in. A quick restart
/// (or a seed taken from history a few seconds ago) stays trusted, so this gate
/// never turns into a permanent stop for a healthy target.
pub(super) fn auto_level_untrusted(
    config: &Target,
    tracker: Option<&LevelTracker>,
    hydrated_at: Option<i64>,
    now: i64,
) -> bool {
    if !config.auto_price {
        return false;
    }
    let Some(tracker) = tracker else {
        return false;
    };
    if tracker.is_observed() {
        return false;
    }
    hydrated_at.is_some_and(|at| now.saturating_sub(at) > AUTO_PRICE_LEVEL_TRUST_MS)
}

/// What the frame path needs to know about auto price for this target.
#[derive(Debug, Clone, Copy)]
pub(super) struct AutoPriceFrame {
    /// Ceiling the order decision must use. Equal to the stored target price
    /// whenever auto price is off or no level exists yet.
    pub(super) ceiling: f64,
    /// Tracked level after this frame's observation, when one exists.
    pub(super) level: Option<f64>,
    /// True when [`auto_level_untrusted`] lets this level decide new buys.
    pub(super) trusted: bool,
    /// True while a cheap observation is waiting out the regime window.
    pub(super) pending: bool,
}

impl Engine {
    /// Advances the auto-price state for one market frame and returns the
    /// ceiling to decide it with.
    ///
    /// `healthy` is the engine's ability to act on a cheap frame (mode plans,
    /// nothing in flight or reconciling, no failure backoff). The tracker uses
    /// it to decide whether a persistent price is allowed to become the level:
    /// a price the engine simply failed to buy must not reprice the target.
    pub(super) fn auto_price_for_frame(
        &mut self,
        config: &Target,
        now: i64,
        best_price: f64,
        healthy: bool,
    ) -> AutoPriceFrame {
        let base = config.target_price;
        let runtime = self.runtime_for(&config.item_id, config.desired_qty);

        if !config.auto_price {
            // Leaving stale tracker state behind would make a later re-enable
            // start from a level the market left long ago; clearing it makes the
            // next enable reseed from the newest close.
            runtime.auto = None;
            runtime.auto_bucket = None;
            runtime.auto_level_hydrated_at = None;
            return AutoPriceFrame {
                ceiling: base,
                level: None,
                trusted: true,
                pending: false,
            };
        }

        if runtime.auto.is_none() {
            // Seed from the newest stored minute close, not from the raw ask
            // that selected the cheapest ladder rung: a bait listing can be the
            // best ask but must never define the initial level.
            let seed = runtime
                .history
                .last()
                .map(|point| point.p)
                .or(runtime.last_price)
                .unwrap_or(0.0);
            runtime.auto = LevelTracker::bootstrap(seed);
            runtime.auto_bucket = None;
        }

        let ceiling = match runtime.auto.as_ref() {
            Some(tracker) => {
                let level = tracker.level();
                auto_target(level, config.auto_price_discount_pct, config.auto_price_cap)
                    .unwrap_or(base)
            }
            None => {
                return AutoPriceFrame {
                    ceiling: base,
                    level: None,
                    trusted: true,
                    pending: false,
                };
            }
        };

        let bucket = now.div_euclid(AUTO_PRICE_BUCKET_MS) * AUTO_PRICE_BUCKET_MS;
        let mut closed = None;
        match runtime.auto_bucket.take() {
            Some(mut agg) if agg.bucket == bucket => {
                agg.observe(now, best_price);
                runtime.auto_bucket = Some(agg);
            }
            Some(mut agg) if agg.bucket < bucket => {
                // The bucket that just ended is the observation; the new bucket
                // starts at the price that ruled its end, exactly like the
                // chart's minute rollover.
                closed = Some((agg.bucket, agg.close()));
                let mut next = MinuteAgg::start_with(
                    bucket,
                    agg.settled,
                    bucket,
                    AUTO_PRICE_BUCKET_MS,
                    AUTO_PRICE_SETTLE_DWELL_MS,
                );
                next.observe(now, best_price);
                runtime.auto_bucket = Some(next);
            }
            _ => {
                runtime.auto_bucket = Some(MinuteAgg::start_with(
                    bucket,
                    best_price,
                    now,
                    AUTO_PRICE_BUCKET_MS,
                    AUTO_PRICE_SETTLE_DWELL_MS,
                ));
            }
        }

        if let Some((at, sample)) = closed
            && let Some(mut tracker) = runtime.auto
        {
            // The ceiling measured before this observation is the one the
            // planner is using for this frame. Feeding the post-update ceiling
            // back in would let one frame both trigger and reprice.
            tracker.observe(at, sample, ceiling, healthy);
            runtime.auto = Some(tracker);
        }

        let (level, trusted, pending) = match runtime.auto.as_ref() {
            Some(tracker) => (
                Some(tracker.level()),
                !auto_level_untrusted(config, Some(tracker), runtime.auto_level_hydrated_at, now),
                tracker.is_pending(),
            ),
            None => (None, true, false),
        };
        AutoPriceFrame {
            ceiling,
            level,
            trusted,
            pending,
        }
    }

    /// Rolls the auto-price bucket of every quiet target on the clock.
    ///
    /// The frame path only closes a [`MinuteAgg`] when the item's *next* frame
    /// arrives. A change-driven feed never sends that frame while the book
    /// stands still, so after a move the level used to freeze at the price
    /// before it: the counter that would have folded the new price in was left
    /// open forever, and the chart kept looking fresh because the minute sampler
    /// writes the last frame's price anyway.
    ///
    /// Closing the bucket here does not invent an observation: the sample is the
    /// bucket's own duration-weighted median of real prints, and the quiet-close
    /// dwell guard keeps the bait protection. `healthy` mirrors the frame path,
    /// so an engine that cannot act still cannot reprice a crash. The tick only
    /// reports targets whose rounded level, ceiling or pending flag changed,
    /// which keeps the socket quiet once a level has settled.
    pub fn tick_auto_price(&mut self, store: &Store, now: i64) -> Vec<AutoLevelTick> {
        let configs: Vec<Target> = store
            .state
            .configs
            .iter()
            .filter(|config| config.auto_price)
            .cloned()
            .collect();
        if configs.is_empty() {
            return Vec::new();
        }
        let mode_plans = store.state.settings.mode.plans();
        let bucket = now.div_euclid(AUTO_PRICE_BUCKET_MS) * AUTO_PRICE_BUCKET_MS;
        let mut ticks = Vec::new();

        for config in configs {
            let runtime = self.runtime_for(&config.item_id, config.desired_qty);
            let Some(mut agg) = runtime.auto_bucket.take() else {
                continue;
            };
            // Wait until the bucket has been over for the dwell guard's worth of
            // silence. With a change-driven feed that silence *is* the proof that
            // the bucket's last candidate held, which is what lets a print from
            // the bucket's final seconds survive the close.
            if agg.bucket + AUTO_PRICE_BUCKET_MS + AUTO_PRICE_SETTLE_DWELL_MS > now {
                runtime.auto_bucket = Some(agg);
                continue;
            }
            let healthy = mode_plans
                && !runtime.inflight
                && now >= runtime.blocked_until
                && runtime.reconcile.is_none();
            let Some(mut tracker) = runtime.auto else {
                // Auto price was switched off between the frame and this tick.
                runtime.auto_bucket = None;
                continue;
            };

            let ceiling = auto_target(
                tracker.level(),
                config.auto_price_discount_pct,
                config.auto_price_cap,
            )
            .unwrap_or(config.target_price);
            let level_before = tracker.level();
            let pending_before = tracker.is_pending();
            let sample = agg.close_quiet(now);
            // The bucket's start is the observation's real age, not `now`: a
            // level rolled from hours-old prints must keep reading as old.
            tracker.observe(agg.bucket, sample, ceiling, healthy);
            let level = tracker.level();
            let target = auto_target(level, config.auto_price_discount_pct, config.auto_price_cap)
                .unwrap_or(config.target_price);
            let pending = tracker.is_pending();
            let level_at = tracker.last_at();
            runtime.auto = Some(tracker);

            // Start the next window at the price the closed one settled on. With
            // no frames at all this keeps re-observing the last real print, so a
            // move stranded in the open bucket is folded in within one more tick.
            runtime.auto_bucket = Some(MinuteAgg::start_with(
                bucket,
                agg.settled,
                bucket,
                AUTO_PRICE_BUCKET_MS,
                AUTO_PRICE_SETTLE_DWELL_MS,
            ));

            if round_price(level) != round_price(level_before)
                || round_price(target) != round_price(ceiling)
                || pending != pending_before
            {
                let floor = config.min_market_price.filter(|floor| *floor > 0.0);
                ticks.push(AutoLevelTick {
                    item_id: config.item_id.clone(),
                    auto_level: level,
                    effective_target_price: target,
                    auto_pending: pending,
                    auto_level_at: level_at,
                    market_level: level,
                    at_market_floor: floor.is_some_and(|floor| level <= floor),
                    below_market_floor: floor.is_some_and(|floor| level < floor),
                    at: now,
                });
            }
        }
        ticks
    }
}
