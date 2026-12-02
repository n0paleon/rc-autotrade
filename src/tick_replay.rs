//! Offline replay of the auto-price tracker over captured raw ticks.
//!
//! The one-minute `price_points` series cannot answer the questions a
//! sub-minute bucket/dwell needs: how long a bait listing actually survived,
//! how far apart frames really arrived, whether the bucket median saw two
//! prints or one. Captured `price_ticks` (see `RC_TICK_CAPTURE`) can, and this
//! module replays the *same* bucket/EMA/buy-zone logic the engine runs, then
//! sweeps the parameters and reports what each set would have done.
//!
//! It is deliberately read-only and offline: no orders, no store, no clock.

use std::path::Path;

use rusqlite::Connection;
use serde_json::{Value, json};

use crate::autoprice::{LevelTracker, auto_target};
use crate::engine::minute::MinuteAgg;
use crate::model::PriceTick;

/// A print below this share of the reference level counts as accident-like.
const ACCIDENT_FRACTION: f64 = 0.55;
/// A price above this share of the reference level means the accident is over.
const RECOVERED_FRACTION: f64 = 0.60;
/// Maximum accident episode length before it is treated as a real level move.
const ACCIDENT_MAX_MS: i64 = 60_000;
/// Reference level time constant used by the replay and its diagnostics.
const REFERENCE_TAU_MS: i64 = 60_000;
/// Discount below the reference level that still counts as a good fill.
const WIN_DISCOUNT: f64 = 0.30;
/// Discount below the reference level that counts as buying at the market.
const BAD_DISCOUNT: f64 = 0.10;

/// One order that the live worker really filled, used to separate "a rival
/// took the bait" from "our own worker took the bait we are replaying".
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RealFill {
    pub at: i64,
    pub price: f64,
}

/// One replay configuration. Bucket/dwell/tau/regime mirror the engine constants
/// and are overridable so a sweep can test them against a real tick stream.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Params {
    pub bucket_ms: i64,
    pub dwell_ms: i64,
    pub tau_ms: i64,
    pub regime_ms: i64,
    pub discount_pct: f64,
    /// Order round trip used to decide whether the listing was still there.
    pub latency_ms: i64,
}

impl Default for Params {
    fn default() -> Self {
        Self {
            bucket_ms: crate::constants::AUTO_PRICE_BUCKET_MS,
            dwell_ms: crate::constants::AUTO_PRICE_SETTLE_DWELL_MS,
            tau_ms: crate::constants::AUTO_PRICE_TAU_MS,
            regime_ms: crate::constants::AUTO_PRICE_REGIME_MS,
            discount_pct: crate::constants::AUTO_PRICE_DEFAULT_DISCOUNT_PCT,
            latency_ms: 250,
        }
    }
}

/// Aggregate result of replaying one parameter set over the whole capture.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Report {
    pub items: usize,
    pub ticks: usize,
    pub signals: usize,
    pub fills: usize,
    pub missed: usize,
    pub unknown: usize,
    pub win: usize,
    pub bad: usize,
    pub discount_sum: f64,
    pub target_err_sum: f64,
    pub target_samples: usize,
    pub accidents: usize,
    pub caught: usize,
}

/// Reads captured ticks grouped by item id, oldest first.
pub fn load_ticks(path: &Path, since: i64) -> Result<Vec<(String, Vec<PriceTick>)>, String> {
    let uri = format!("file:{}?mode=ro", path.display());
    let conn = Connection::open_with_flags(
        uri,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_URI,
    )
    .map_err(|e| format!("could not open {}: {e}", path.display()))?;
    let mut statement = conn
        .prepare(
            "SELECT item_id, at, price, stock, total_count, healthy,
                    base_target, auto_price, discount_pct, auto_cap
             FROM price_ticks WHERE at >= ?1 ORDER BY item_id, at",
        )
        .map_err(|e| format!("could not read ticks: {e}"))?;
    let rows = statement
        .query_map([since], |row| {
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
        })
        .map_err(|e| format!("could not read ticks: {e}"))?;
    let mut out: Vec<(String, Vec<PriceTick>)> = Vec::new();
    for tick in rows {
        let tick = tick.map_err(|e| format!("could not decode tick: {e}"))?;
        match out.last_mut() {
            Some((item, list)) if item == &tick.item_id => list.push(tick),
            _ => out.push((tick.item_id.clone(), vec![tick])),
        }
    }
    Ok(out)
}

/// Reads the live worker's filled orders for the same window, so a replay can
/// tell "our own order bought this bait" apart from "a rival beat us".
pub fn load_real_fills(path: &Path, since: i64) -> Result<Vec<(String, Vec<RealFill>)>, String> {
    let uri = format!("file:{}?mode=ro", path.display());
    let conn = Connection::open_with_flags(
        uri,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_URI,
    )
    .map_err(|e| format!("could not open {}: {e}", path.display()))?;
    let mut statement = conn
        .prepare(
            "SELECT item_id, at, unit_price FROM orders
             WHERE status = 'filled' AND at >= ?1 AND unit_price > 0
             ORDER BY item_id, at",
        )
        .map_err(|e| format!("could not read orders: {e}"))?;
    let rows = statement
        .query_map([since], |row| {
            Ok((
                row.get::<_, String>(0)?,
                RealFill {
                    at: row.get(1)?,
                    price: row.get(2)?,
                },
            ))
        })
        .map_err(|e| format!("could not read orders: {e}"))?;
    let mut out: Vec<(String, Vec<RealFill>)> = Vec::new();
    for row in rows {
        let (item, fill) = row.map_err(|e| format!("could not decode order: {e}"))?;
        match out.last_mut() {
            Some((current, list)) if current == &item => list.push(fill),
            _ => out.push((item, vec![fill])),
        }
    }
    Ok(out)
}

/// Percentile of a sorted slice, clamped to the last element.
fn percentile(sorted: &[i64], p: f64) -> Option<i64> {
    if sorted.is_empty() {
        return None;
    }
    let index = ((sorted.len() as f64 - 1.0) * p).round() as usize;
    sorted.get(index).copied()
}

fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

/// Replays one item's ticks, folding the result into `report`.
fn replay_item(ticks: &[PriceTick], real_fills: &[RealFill], params: &Params, report: &mut Report) {
    if ticks.is_empty() {
        return;
    }
    report.items += 1;
    report.ticks += ticks.len();

    let mut reference = LevelTracker::with_timings(ticks[0].price, REFERENCE_TAU_MS, 0);
    let mut tracker = LevelTracker::with_timings(ticks[0].price, params.tau_ms, params.regime_ms);
    let mut bucket: Option<MinuteAgg> = None;
    // (at, price, reference level at signal time)
    let mut signals: Vec<(i64, f64, f64)> = Vec::new();
    let mut last_signal_at = i64::MIN;
    let mut accident_start: Option<i64> = None;
    let mut accident_signal = false;

    for tick in ticks {
        let ref_level = reference
            .as_ref()
            .map(|level| level.level())
            .unwrap_or(tick.price);
        if let Some(reference) = reference.as_mut() {
            // An infinite ceiling means "always a normal observation".
            reference.observe(tick.at, tick.price, f64::INFINITY, true);
        }

        // Accident episode bookkeeping on the reference level *before* this
        // print, so the print itself cannot define the level it is measured
        // against.
        if tick.price <= ref_level * ACCIDENT_FRACTION {
            if accident_start.is_none() {
                accident_start = Some(tick.at);
                accident_signal = false;
                report.accidents += 1;
            }
        } else if tick.price > ref_level * RECOVERED_FRACTION
            && let Some(start) = accident_start.take()
        {
            let _ = start;
            if accident_signal {
                report.caught += 1;
            }
        }
        if let Some(start) = accident_start
            && tick.at.saturating_sub(start) > ACCIDENT_MAX_MS
        {
            accident_start = None;
            if accident_signal {
                report.caught += 1;
            }
        }

        let Some(tracker_ref) = tracker.as_mut() else {
            continue;
        };
        let ceiling =
            auto_target(tracker_ref.level(), params.discount_pct, None).unwrap_or(tick.base_target);

        // One order per target is in flight until it settles, so a frame that
        // repeats the same bait while the previous order is still on the wire
        // does not open a second order. Without this, a bait print quoted on
        // two consecutive frames would be counted twice.
        let is_signal =
            tick.price <= ceiling + 1e-12 && tick.at.saturating_sub(last_signal_at) >= 1_000;
        if is_signal {
            last_signal_at = tick.at;
            signals.push((tick.at, tick.price, ref_level));
            if accident_start.is_some() {
                accident_signal = true;
            }
        }

        // Target error: how close the served ceiling is to what the recorded
        // discount implies for the reference level.
        let expected = ref_level * (1.0 - params.discount_pct / 100.0);
        if expected > 0.0 {
            report.target_err_sum += (ceiling / expected - 1.0).abs();
            report.target_samples += 1;
        }

        let bucket_at = tick.at.div_euclid(params.bucket_ms) * params.bucket_ms;
        let mut closed: Option<(i64, f64)> = None;
        match bucket.take() {
            Some(mut agg) if agg.bucket == bucket_at => {
                agg.observe(tick.at, tick.price);
                bucket = Some(agg);
            }
            Some(mut agg) if agg.bucket < bucket_at => {
                closed = Some((agg.bucket, agg.close()));
                let mut next = MinuteAgg::start_with(
                    bucket_at,
                    agg.settled,
                    bucket_at,
                    params.bucket_ms,
                    params.dwell_ms,
                );
                next.observe(tick.at, tick.price);
                bucket = Some(next);
            }
            _ => {
                bucket = Some(MinuteAgg::start_with(
                    bucket_at,
                    tick.price,
                    tick.at,
                    params.bucket_ms,
                    params.dwell_ms,
                ));
            }
        }

        if let Some((at, sample)) = closed
            && let Some(tracker_ref) = tracker.as_mut()
        {
            // `healthy` from the captured frame: a blocked engine must not
            // accept a regime change, exactly like the live path.
            tracker_ref.observe(at, sample, ceiling, tick.healthy);
        }
    }

    if accident_start.is_some() && accident_signal {
        report.caught += 1;
    }

    // Availability model: an order fired at tick i fills only if the listing
    // still answers at `at + latency`. A real fill of our own worker inside that
    // window counts as filled too; otherwise the capture would blame every
    // accident our live orders bought on a rival.
    let latency = params.latency_ms.max(0);
    for (at, price, ref_level) in &signals {
        report.signals += 1;
        let target_at = at.saturating_add(latency);
        let real = real_fills
            .iter()
            .find(|fill| fill.at <= at + latency + 2_000 && fill.at >= *at)
            .filter(|fill| fill.price <= *price + 1e-12);
        let index = ticks.partition_point(|tick| tick.at < target_at);
        let available = match ticks.get(index) {
            Some(next) => next.price <= *price + 1e-12,
            None => false,
        };
        if real.is_some() || available {
            let fill_price = real.map(|fill| fill.price).unwrap_or(*price);
            report.fills += 1;
            let discount = 1.0 - fill_price / ref_level;
            report.discount_sum += discount;
            if discount >= WIN_DISCOUNT {
                report.win += 1;
            }
            if discount <= BAD_DISCOUNT {
                report.bad += 1;
            }
        } else if ticks.get(index).is_none() {
            report.unknown += 1;
        } else {
            report.missed += 1;
        }
    }
}

/// Replays the whole capture with one parameter set.
pub fn replay_all(
    items: &[(String, Vec<PriceTick>)],
    real_fills: &[(String, Vec<RealFill>)],
    params: &Params,
) -> Report {
    let mut report = Report::default();
    for (item_id, ticks) in items {
        let empty = Vec::new();
        let fills = real_fills
            .iter()
            .find(|(id, _)| id == item_id)
            .map(|(_, fills)| fills)
            .unwrap_or(&empty);
        replay_item(ticks, fills, params, &mut report);
    }
    report
}

/// Converts one report into the JSON row the sweep prints.
pub fn report_json(params: &Params, report: &Report) -> Value {
    let fills = report.fills.max(1) as f64;
    json!({
        "bucketMs": params.bucket_ms,
        "dwellMs": params.dwell_ms,
        "tauMs": params.tau_ms,
        "regimeMs": params.regime_ms,
        "discountPct": params.discount_pct,
        "latencyMs": params.latency_ms,
        "items": report.items,
        "ticks": report.ticks,
        "signals": report.signals,
        "fills": report.fills,
        "missed": report.missed,
        "unknown": report.unknown,
        "fillPct": round1(100.0 * report.fills as f64 / report.signals.max(1) as f64),
        "winPct": round1(100.0 * report.win as f64 / fills),
        "badPct": round1(100.0 * report.bad as f64 / fills),
        "fillDiscountPct": round1(100.0 * report.discount_sum / fills),
        "targetErrPct": round1(100.0 * report.target_err_sum / report.target_samples.max(1) as f64),
        "accidents": report.accidents,
        "caught": report.caught,
        "caughtPct": round1(100.0 * report.caught as f64 / report.accidents.max(1) as f64),
    })
}

/// Structural diagnostics that do not depend on the sweep parameters. These
/// decide whether the engine's bucket/dwell are even well-matched to the feed:
/// real frame gaps, how often one bucket holds more than one frame, and how
/// long accident prints actually survive.
pub fn diagnostics(items: &[(String, Vec<PriceTick>)]) -> Value {
    let mut gaps: Vec<i64> = Vec::new();
    let mut tick_count = 0usize;
    let mut item_count = 0usize;
    let mut accident_ms: Vec<i64> = Vec::new();
    let mut accident_count = 0usize;
    let mut low_prints = 0usize;
    let mut price_moves = 0usize;
    let mut one_frame_buckets = 0usize;
    let mut multi_frame_buckets = 0usize;

    for (_, ticks) in items {
        if ticks.is_empty() {
            continue;
        }
        item_count += 1;
        tick_count += ticks.len();
        for window in ticks.windows(2) {
            gaps.push(window[1].at - window[0].at);
            if window[1].price != window[0].price {
                price_moves += 1;
            }
        }

        let mut reference = LevelTracker::with_timings(ticks[0].price, REFERENCE_TAU_MS, 0);
        let mut started: Option<i64> = None;
        for tick in ticks {
            let ref_level = reference
                .as_ref()
                .map(|level| level.level())
                .unwrap_or(tick.price);
            if let Some(reference) = reference.as_mut() {
                reference.observe(tick.at, tick.price, f64::INFINITY, true);
            }
            if tick.price <= ref_level * ACCIDENT_FRACTION {
                low_prints += 1;
                if started.is_none() {
                    started = Some(tick.at);
                    accident_count += 1;
                }
            } else if tick.price > ref_level * RECOVERED_FRACTION
                && let Some(start) = started.take()
            {
                accident_ms.push(tick.at.saturating_sub(start));
            }
        }

        let mut previous_bucket: Option<i64> = None;
        let mut bucket_frames = 0usize;
        for tick in ticks {
            let bucket = tick.at.div_euclid(crate::constants::AUTO_PRICE_BUCKET_MS)
                * crate::constants::AUTO_PRICE_BUCKET_MS;
            if previous_bucket == Some(bucket) {
                bucket_frames += 1;
            } else {
                if previous_bucket.is_some() {
                    if bucket_frames > 1 {
                        multi_frame_buckets += 1;
                    } else {
                        one_frame_buckets += 1;
                    }
                }
                previous_bucket = Some(bucket);
                bucket_frames = 1;
            }
        }
        if bucket_frames > 1 {
            multi_frame_buckets += 1;
        } else {
            one_frame_buckets += 1;
        }
    }

    gaps.sort_unstable();
    accident_ms.sort_unstable();
    let skipped = gaps
        .iter()
        .filter(|gap| **gap > crate::constants::AUTO_PRICE_BUCKET_MS)
        .count();

    json!({
        "items": item_count,
        "ticks": tick_count,
        "gapMs": {
            "p50": percentile(&gaps, 0.50),
            "p90": percentile(&gaps, 0.90),
            "p99": percentile(&gaps, 0.99),
            "max": gaps.last().copied(),
        },
        "gapsSkippingABucketPct": round1(100.0 * skipped as f64 / gaps.len().max(1) as f64),
        "buckets": {
            "oneFrame": one_frame_buckets,
            "multiFrame": multi_frame_buckets,
            "multiFramePct": round1(
                100.0 * multi_frame_buckets as f64
                    / (one_frame_buckets + multi_frame_buckets).max(1) as f64,
            ),
        },
        "priceMovesPct": round1(100.0 * price_moves as f64 / tick_count.max(1) as f64),
        "accidents": accident_count,
        "accidentLifetimeMs": {
            "p50": percentile(&accident_ms, 0.50),
            "p90": percentile(&accident_ms, 0.90),
            "p99": percentile(&accident_ms, 0.99),
            "max": accident_ms.last().copied(),
        },
        "lowPrints": low_prints,
        "lowPrintsPct": round1(100.0 * low_prints as f64 / tick_count.max(1) as f64),
    })
}

/// Parameter grid used by the capture analysis: seven bucket/dwell pairs, three
/// EMA constants, three regime windows and two order latencies.
pub fn default_grid() -> Vec<Params> {
    let mut grid = Vec::new();
    for (bucket_ms, dwell_ms) in [
        (5_000, 1_000),
        (10_000, 3_000),
        (15_000, 5_000),
        (20_000, 5_000),
        (30_000, 5_000),
        (30_000, 10_000),
        (60_000, 10_000),
    ] {
        for tau_ms in [10_000, 20_000, 60_000] {
            for regime_ms in [30_000, 60_000, 120_000] {
                for latency_ms in [250, 600] {
                    grid.push(Params {
                        bucket_ms,
                        dwell_ms,
                        tau_ms,
                        regime_ms,
                        discount_pct: crate::constants::AUTO_PRICE_DEFAULT_DISCOUNT_PCT,
                        latency_ms,
                    });
                }
            }
        }
    }
    grid
}

/// Sweeps a grid over the capture and returns one JSON row per parameter set.
pub fn sweep(
    items: &[(String, Vec<PriceTick>)],
    real_fills: &[(String, Vec<RealFill>)],
    grid: &[Params],
) -> Vec<Value> {
    let mut rows = Vec::new();
    for params in grid {
        let report = replay_all(items, real_fills, params);
        rows.push(report_json(params, &report));
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ticks(points: &[(i64, f64, bool)]) -> Vec<PriceTick> {
        points
            .iter()
            .map(|(at, price, healthy)| PriceTick {
                item_id: "item".into(),
                at: *at,
                price: *price,
                stock: 10,
                total_count: None,
                healthy: *healthy,
                base_target: 0.1,
                auto_price: true,
                discount_pct: 40.0,
                cap: None,
            })
            .collect()
    }

    #[test]
    fn a_quiet_level_produces_no_signals() {
        let mut points = Vec::new();
        for step in 0..60 {
            points.push((1_000_000 + step * 5_000, 1.0, true));
        }
        let items = vec![("item".to_string(), ticks(&points))];
        let report = replay_all(&items, &[], &Params::default());
        assert_eq!(report.signals, 0);
        assert_eq!(report.ticks, 60);
    }

    #[test]
    fn a_listing_that_survives_latency_is_a_fill() {
        let mut points = Vec::new();
        for step in 0..10 {
            points.push((1_000_000 + step * 5_000, 1.0, true));
        }
        points.push((1_050_000, 0.5, true));
        points.push((1_050_500, 0.5, true));
        points.push((1_055_000, 1.0, true));
        let items = vec![("item".to_string(), ticks(&points))];
        let report = replay_all(&items, &[], &Params::default());
        assert!(report.signals >= 1, "the bait print is inside the ceiling");
        assert_eq!(report.fills, 1);
        assert_eq!(report.missed, 0);
        assert!(report.win >= 1);
        assert!((report.discount_sum / report.fills as f64 - 0.5).abs() < 0.1);
    }

    #[test]
    fn a_bait_print_that_vanishes_before_latency_is_a_miss() {
        let mut points = Vec::new();
        for step in 0..10 {
            points.push((1_000_000 + step * 5_000, 1.0, true));
        }
        points.push((1_050_000, 0.5, true));
        points.push((1_050_100, 1.0, true));
        // A later print after the modelled latency proves the bait is gone:
        // without it the replay cannot decide between "missed" and "no data".
        points.push((1_050_600, 1.0, true));
        let items = vec![("item".to_string(), ticks(&points))];
        let report = replay_all(&items, &[], &Params::default());
        assert_eq!(report.signals, 1);
        assert_eq!(report.fills, 0);
        assert_eq!(report.missed, 1);
    }

    #[test]
    fn our_own_real_fill_counts_even_when_the_book_moved_on() {
        let mut points = Vec::new();
        for step in 0..10 {
            points.push((1_000_000 + step * 5_000, 1.0, true));
        }
        points.push((1_050_000, 0.5, true));
        points.push((1_050_100, 1.0, true));
        let items = vec![("item".to_string(), ticks(&points))];
        let real = vec![(
            "item".to_string(),
            vec![RealFill {
                at: 1_050_180,
                price: 0.5,
            }],
        )];
        let report = replay_all(&items, &real, &Params::default());
        assert_eq!(report.fills, 1);
        assert_eq!(report.missed, 0);
    }

    #[test]
    fn diagnostics_measure_gaps_and_accident_lifetime() {
        let mut points = Vec::new();
        for step in 0..8 {
            points.push((1_000_000 + step * 5_000, 1.0, true));
        }
        points.push((1_040_000, 0.5, true));
        points.push((1_045_000, 0.5, true));
        points.push((1_050_000, 1.0, true));
        let items = vec![("item".to_string(), ticks(&points))];
        let value = diagnostics(&items);
        assert_eq!(value["gapMs"]["p50"], 5_000);
        assert!(value["accidents"].as_u64().unwrap() >= 1);
        assert!(value["accidentLifetimeMs"]["p50"].as_i64().unwrap() >= 5_000);
    }

    #[test]
    fn every_grid_row_is_json() {
        let mut points = Vec::new();
        for step in 0..30 {
            points.push((
                1_000_000 + step * 5_000,
                if step == 12 { 0.5 } else { 1.0 },
                true,
            ));
        }
        let items = vec![("item".to_string(), ticks(&points))];
        let rows = sweep(&items, &[], &default_grid());
        assert!(!rows.is_empty());
        assert!(rows.iter().all(|row| row.is_object()));
    }
}
