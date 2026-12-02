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
use crate::constants::{AUTO_PRICE_BUCKET_MS, AUTO_PRICE_SETTLE_DWELL_MS};
use crate::model::Target;

use super::Engine;
use super::minute::MinuteAgg;

/// What the frame path needs to know about auto price for this target.
#[derive(Debug, Clone, Copy)]
pub(super) struct AutoPriceFrame {
    /// Ceiling the order decision must use. Equal to the stored target price
    /// whenever auto price is off or no level exists yet.
    pub(super) ceiling: f64,
    /// Tracked level after this frame's observation, when one exists.
    pub(super) level: Option<f64>,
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
            return AutoPriceFrame {
                ceiling: base,
                level: None,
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

        let (level, pending) = match runtime.auto.as_ref() {
            Some(tracker) => (Some(tracker.level()), tracker.is_pending()),
            None => (None, false),
        };
        AutoPriceFrame {
            ceiling,
            level,
            pending,
        }
    }
}
