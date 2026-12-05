use std::collections::BTreeMap;

use crate::constants::{PRICE_BUCKET_MS, PRICE_SCALE, PRICE_SETTLE_DWELL_MS};

use super::reconcile::price_key;

/// One minute's robust close.
///
/// The stored series used to take the last write of a minute as its close, so a
/// single transient print — a one-unit bait listing, a cancelled ask — redrew
/// the whole chart and then propagated into every coarser bucket. This
/// aggregator instead weighs each price by how long it actually held and
/// reports the duration-weighted median: a price seen for less than half the
/// minute cannot move the close, while a real move wins as soon as it holds.
///
/// A [`PRICE_SETTLE_DWELL_MS`] debounce runs first, so a print that vanishes
/// within a few seconds never enters the weights at all. The guard only shapes
/// the chart and the sampler; order decisions still read the raw best ask.
#[derive(Debug, Clone)]
pub(crate) struct MinuteAgg {
    pub(crate) bucket: i64,
    /// Width of this aggregator's window. The chart uses one minute; the auto
    /// price tracker uses a much shorter bucket and passes its own width in.
    bucket_ms: i64,
    /// How long a candidate price must hold before the bucket accepts it.
    dwell_ms: i64,
    /// Price that currently rules the minute.
    pub(crate) settled: f64,
    /// Instant up to which `settled` has been accrued into `weights`.
    accrued_to: i64,
    /// A different price waiting for the dwell guard to accept it.
    candidate: Option<(f64, i64)>,
    /// Micro-RLT price -> milliseconds that price held.
    weights: BTreeMap<i64, i64>,
    /// Lowest and highest price that actually held this minute. Transient
    /// prints rejected by the dwell guard are excluded on purpose.
    pub(crate) low: f64,
    pub(crate) high: f64,
    /// Lowest and highest print seen this minute, before the dwell guard. This
    /// is the raw band: it does include one-frame bait, so the chart can show
    /// it only when the viewer asks for it.
    pub(crate) raw_low: f64,
    pub(crate) raw_high: f64,
}

impl MinuteAgg {
    /// The chart's ordinary one-minute aggregator.
    pub(crate) fn start(bucket: i64, price: f64, at: i64) -> Self {
        Self::start_with(bucket, price, at, PRICE_BUCKET_MS, PRICE_SETTLE_DWELL_MS)
    }

    /// The same duration-weighted median over a caller-chosen window and dwell
    /// guard. Used by the auto price tracker, whose window is seconds rather
    /// than a minute while its dwell guard is longer than the chart's.
    pub(crate) fn start_with(
        bucket: i64,
        price: f64,
        at: i64,
        bucket_ms: i64,
        dwell_ms: i64,
    ) -> Self {
        Self {
            bucket,
            bucket_ms: bucket_ms.max(1),
            dwell_ms: dwell_ms.max(0),
            settled: price,
            accrued_to: at.clamp(bucket, bucket + bucket_ms.max(1)),
            candidate: None,
            weights: BTreeMap::new(),
            low: price,
            high: price,
            raw_low: price,
            raw_high: price,
        }
    }

    /// Records the price seen at `at` and returns the running minute close.
    pub(crate) fn observe(&mut self, at: i64, price: f64) -> f64 {
        let at = at.clamp(self.bucket, self.bucket + self.bucket_ms);
        self.accrue(at);
        // The raw band sees every print, including a candidate that may never
        // pass the dwell guard.
        self.raw_low = self.raw_low.min(price);
        self.raw_high = self.raw_high.max(price);
        if price_key(price) != price_key(self.settled) {
            match self.candidate {
                Some((candidate, since)) if price_key(candidate) == price_key(price) => {
                    if at - since >= self.dwell_ms {
                        self.settled = price;
                        self.candidate = None;
                        self.low = self.low.min(price);
                        self.high = self.high.max(price);
                    }
                }
                _ => self.candidate = Some((price, at)),
            }
        } else {
            self.candidate = None;
        }
        self.median()
    }

    /// Accrues the settled price up to `until`, but never past the bucket end.
    fn accrue(&mut self, until: i64) {
        let until = until.clamp(self.bucket, self.bucket + self.bucket_ms);
        if until > self.accrued_to {
            *self.weights.entry(price_key(self.settled)).or_insert(0) += until - self.accrued_to;
            self.accrued_to = until;
        }
    }

    /// Cheapest price whose duration reaches half the bucket. On an exact tie
    /// the lower price wins, so a close is never biased upward by rounding.
    fn median(&self) -> f64 {
        let total: i64 = self.weights.values().sum();
        if total <= 0 {
            return self.settled;
        }
        let mut cumulative = 0i64;
        for (key, duration) in &self.weights {
            cumulative += *duration;
            // Reaching half is enough, so an exact tie resolves to the cheaper
            // price instead of rounding the close upward.
            if cumulative * 2 >= total {
                return *key as f64 / PRICE_SCALE;
            }
        }
        self.settled
    }

    /// Final close for the bucket, including the tail after the last frame.
    ///
    /// A candidate that was seen for at least the dwell guard before the bucket
    /// ended is promoted here even if no later frame confirmed it. The feed is
    /// change-driven, so "no frame since" means "price unchanged": without this,
    /// a sparse item (frames further apart than the dwell) could never move the
    /// auto level at all, and a target whose frames arrive once per bucket would
    /// trade on its boot level forever.
    pub(crate) fn close(&mut self) -> f64 {
        self.finish(self.bucket + self.bucket_ms)
    }

    /// Final close for a bucket the feed has gone quiet on.
    ///
    /// The frame path only rolls a bucket when the item's *next* frame arrives,
    /// which never happens while its book stands still. This close is meant for
    /// a caller that rolls on the clock instead: [`Self::close`] measures the
    /// dwell against the bucket end, so a print that landed in its last seconds
    /// would be thrown away even though the silence that followed proves it held.
    /// `now` is that proof; the median itself still only weights time inside the
    /// bucket, exactly like [`Self::close`].
    pub(crate) fn close_quiet(&mut self, now: i64) -> f64 {
        let end = self.bucket + self.bucket_ms;
        self.finish(now.max(end))
    }

    /// Promotes a candidate that held for [`Self::dwell_ms`] before
    /// `held_through`, then returns the bucket's duration-weighted median.
    fn finish(&mut self, held_through: i64) -> f64 {
        let end = self.bucket + self.bucket_ms;
        if let Some((candidate, since)) = self.candidate {
            let since = since.clamp(self.bucket, end);
            if held_through.saturating_sub(since) >= self.dwell_ms {
                self.accrue(since);
                self.settled = candidate;
                self.low = self.low.min(candidate);
                self.high = self.high.max(candidate);
                self.candidate = None;
                self.accrued_to = since;
            }
        }
        self.accrue(end);
        self.median()
    }

    /// Running close without accepting a new price, for the quiet-minute
    /// sampler: it carries the settled level instead of inventing a tick.
    pub(crate) fn value(&mut self, at: i64) -> f64 {
        self.accrue(at);
        self.median()
    }
}
