//! Chart endpoints backed by the store's event and price series.
//!
//! Both endpoints read through the read-only replica ([`AppState::read_db`])
//! and return typed bodies, so the row decode happens on a blocking helper and
//! the JSON is built after every lock has been released. Nothing here can delay
//! the market frame path, which is what used to happen when a 7-day series was
//! assembled while holding the store mutex.

use std::collections::HashMap;
use std::sync::Arc;

use axum::Json;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;

use super::AppState;
use super::auth::Auth;
use crate::clock::now_ms;
use crate::constants::{
    EVENT_BUCKET_MS, EVENT_HISTORY_DAYS, EVENT_RETENTION_DAYS, PRICE_BUCKET_MS, PRICE_HISTORY_DAYS,
    PRICE_RETENTION_DAYS,
};
use crate::item_activity::{self, ActivityFilters};
use crate::lock::lock;
use crate::model::PriceSeriesPoint;

/// One point on the wire. Field names match the deck's chart contract.
#[derive(Debug, Clone, Copy, Serialize)]
struct SeriesPoint {
    t: i64,
    p: f64,
    l: f64,
    h: f64,
    rl: f64,
    rh: f64,
}

/// One 5-minute activity bucket on the wire.
#[derive(Debug, Clone, Copy, Serialize)]
struct EventPoint {
    t: i64,
    n: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PriceHistoryBody {
    ok: bool,
    item_id: String,
    days: i64,
    bucket_ms: i64,
    since: i64,
    until: i64,
    retention_days: i64,
    points: Vec<SeriesPoint>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct EventHistoryBody {
    ok: bool,
    days: i64,
    bucket_ms: i64,
    since: i64,
    until: i64,
    retention_days: i64,
    points: Vec<EventPoint>,
}

/// Folds 1-minute rows into fixed-width buckets, newest close last.
///
/// The close is the bucket's last stored close, `l`/`h` are the extremes of the
/// dwell-guarded band and `rl`/`rh` the extremes of every print. The chart only
/// needs the shape, so a 7-day series can be served at 5-minute resolution
/// without losing its envelope — and the response shrinks from ~1 MB to ~120 KB.
pub(crate) fn bucket_series(points: &[PriceSeriesPoint], bucket_ms: i64) -> Vec<PriceSeriesPoint> {
    let bucket_ms = bucket_ms.max(PRICE_BUCKET_MS);
    if bucket_ms <= PRICE_BUCKET_MS {
        return points.to_vec();
    }
    let mut out: Vec<PriceSeriesPoint> = Vec::with_capacity(points.len() / 5 + 1);
    let mut current: Option<PriceSeriesPoint> = None;
    for point in points {
        let bucket_at = point.bucket_at.div_euclid(bucket_ms) * bucket_ms;
        match current.as_mut() {
            Some(open) if open.bucket_at == bucket_at => {
                open.price = point.price;
                open.low = Some(min_opt(open.low, point.low.unwrap_or(point.price)));
                open.high = Some(max_opt(open.high, point.high.unwrap_or(point.price)));
                open.raw_low = Some(min_opt(open.raw_low, point.raw_low.unwrap_or(point.price)));
                open.raw_high = Some(max_opt(
                    open.raw_high,
                    point.raw_high.unwrap_or(point.price),
                ));
            }
            _ => {
                if let Some(open) = current.take() {
                    out.push(open);
                }
                let price = point.price;
                current = Some(PriceSeriesPoint {
                    bucket_at,
                    price,
                    low: Some(point.low.unwrap_or(price)),
                    high: Some(point.high.unwrap_or(price)),
                    raw_low: Some(point.raw_low.unwrap_or(price)),
                    raw_high: Some(point.raw_high.unwrap_or(price)),
                });
            }
        }
    }
    if let Some(open) = current {
        out.push(open);
    }
    out
}

fn min_opt(current: Option<f64>, value: f64) -> f64 {
    current.map_or(value, |current| current.min(value))
}

fn max_opt(current: Option<f64>, value: f64) -> f64 {
    current.map_or(value, |current| current.max(value))
}

/// Chooses a bucket width that keeps `points` under `max_points` while never
/// going below the stored 1-minute resolution.
pub(crate) fn bucket_for_limit(first: i64, last: i64, max_points: usize) -> i64 {
    if max_points == 0 || last <= first {
        return PRICE_BUCKET_MS;
    }
    let span = last - first;
    let wanted = span as f64 / max_points as f64;
    let buckets = (wanted / PRICE_BUCKET_MS as f64).ceil().max(1.0) as i64;
    (buckets * PRICE_BUCKET_MS).max(PRICE_BUCKET_MS)
}

/// Folds `points` until it fits `max_points`.
///
/// A computed width can still produce one bucket more than asked for when the
/// series starts mid-bucket (the first and last slices are partial), so this
/// widens the bucket and retries. Returns the folded series and the width that
/// was actually used, which the response echoes as `bucketMs`.
pub(crate) fn fold_to_limit(
    points: &[PriceSeriesPoint],
    max_points: usize,
) -> (Vec<PriceSeriesPoint>, i64) {
    if max_points == 0 || points.len() <= max_points {
        return (points.to_vec(), PRICE_BUCKET_MS);
    }
    let (Some(first), Some(last)) = (points.first(), points.last()) else {
        return (Vec::new(), PRICE_BUCKET_MS);
    };
    let mut bucket_ms = bucket_for_limit(first.bucket_at, last.bucket_at, max_points);
    loop {
        let folded = bucket_series(points, bucket_ms);
        if folded.len() <= max_points || bucket_ms >= 86_400_000 {
            return (folded, bucket_ms);
        }
        bucket_ms = (bucket_ms * 2).min(86_400_000);
    }
}

/// Bucketed marketplace-command counts for the activity chart: listing/price
/// updates and order fulfillment results. Buckets stay at the stored 5-minute
/// resolution; the deck sums them into 15m/30m/1h/2h windows so that boundaries
/// line up with the viewer's local clock, not the server's.
pub(super) async fn events_view(
    _auth: Auth,
    State(state): State<Arc<AppState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let days = params
        .get("days")
        .and_then(|value| value.parse::<i64>().ok())
        .unwrap_or(1)
        .clamp(1, EVENT_HISTORY_DAYS);
    let now = now_ms();
    // The counter lives in memory; the guard is held only while copying it.
    let (since, series) = {
        let store = lock(&state.store);
        // Buckets written before the marketplace-only scope cannot be split by
        // command, so they must not be presented as market activity.
        let since = (now - days * 86_400_000).max(store.event_scope_at());
        (since, store.event_series(since))
    };
    let body = EventHistoryBody {
        ok: true,
        days,
        bucket_ms: EVENT_BUCKET_MS,
        since,
        until: now,
        retention_days: EVENT_RETENTION_DAYS,
        points: series
            .into_iter()
            .map(|(bucket_at, events)| EventPoint {
                t: bucket_at,
                n: events,
            })
            .collect(),
    };
    Json(body).into_response()
}

/// Ranked per-item activity for the item monitor.
///
/// Answers "which item ids was the market busiest on" for an arbitrary range,
/// including ids that were never added to the target fleet. Names come from the
/// catalogue; the first response for an unseen id spends a bounded slice of its
/// budget asking `item-info`, and later refreshes pick up whatever is left.
pub(super) async fn item_activity_view(
    _auth: Auth,
    State(state): State<Arc<AppState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let filters = ActivityFilters::parse(&params, now_ms());
    // Everything that touches the store happens inside a short critical
    // section; the upstream lookups below run with no lock held.
    let (mut view, credentials, pending) = {
        let store = lock(&state.store);
        let view = item_activity::activity_view(&store, &filters);
        let pending = item_activity::pending_names(&store, &view.rows);
        (
            view,
            crate::session::credentials(&store.state.session),
            pending,
        )
    };

    if !pending.is_empty() {
        let resolved =
            item_activity::resolve_pending(&state.item_info, &credentials, &state.logger, pending)
                .await;
        let mut store = lock(&state.store);
        view.unresolved = item_activity::apply_resolved(&mut store, &mut view.rows, resolved);
        // The tracked flag is part of the row, so a target edited while the
        // table is open is reflected on the next poll without a second request.
        for row in view.rows.iter_mut() {
            row.tracked = store.find_config(&row.item_id).is_some();
        }
    }

    Json(serde_json::json!({ "ok": true, "activity": view })).into_response()
}

/// Raw 1-minute closes for one target, used by the price chart's 3d/7d periods.
///
/// The deck buckets them client-side so every boundary follows the viewer's
/// local clock, and merges the live 24h window on top. `bucketMs` (or
/// `maxPoints`) lets a caller ask the worker to fold the series down before it
/// is serialised, which keeps a week-long request in the low hundreds of KB.
pub(super) async fn price_history_view(
    _auth: Auth,
    State(state): State<Arc<AppState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let item_id = params
        .get("itemId")
        .or_else(|| params.get("item_id"))
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let Some(item_id) = item_id else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "ok": false, "error": "itemId is required." })),
        )
            .into_response();
    };
    let days = params
        .get("days")
        .and_then(|value| value.parse::<i64>().ok())
        .unwrap_or(1)
        .clamp(1, PRICE_HISTORY_DAYS);
    let requested_bucket = params
        .get("bucketMs")
        .and_then(|value| value.parse::<i64>().ok())
        .map(|value| value.clamp(PRICE_BUCKET_MS, 86_400_000));
    let max_points = params
        .get("maxPoints")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(0);
    let now = now_ms();
    let since = now - days * 86_400_000;

    // Decode on the replica, away from the writer, then fold and serialise with
    // no lock held at all. A failed read is reported: an empty chart would look
    // like "this item never traded".
    let points = crate::blocking::run({
        let state = state.clone();
        let item_id = item_id.clone();
        move || state.read_db.price_series(&item_id, since)
    });
    let points = match points {
        Ok(points) => points,
        Err(message) => {
            state
                .logger
                .warn("analytics", format!("price history read failed: {message}"));
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "ok": false, "error": message })),
            )
                .into_response();
        }
    };

    let (points, bucket_ms) = match requested_bucket {
        Some(bucket) => (bucket_series(&points, bucket), bucket),
        None => fold_to_limit(&points, max_points),
    };

    let body = PriceHistoryBody {
        ok: true,
        item_id,
        days,
        bucket_ms,
        since,
        until: now,
        retention_days: PRICE_RETENTION_DAYS,
        points: points
            .into_iter()
            .map(|point| SeriesPoint {
                t: point.bucket_at,
                p: point.price,
                l: point.low.unwrap_or(point.price),
                h: point.high.unwrap_or(point.price),
                rl: point.raw_low.unwrap_or(point.price),
                rh: point.raw_high.unwrap_or(point.price),
            })
            .collect(),
    };
    Json(body).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn point(at: i64, price: f64) -> PriceSeriesPoint {
        PriceSeriesPoint {
            bucket_at: at,
            price,
            low: Some(price),
            high: Some(price),
            raw_low: Some(price),
            raw_high: Some(price),
        }
    }

    #[test]
    fn bucketing_keeps_the_envelope_and_the_newest_close() {
        let minute = PRICE_BUCKET_MS;
        let points: Vec<PriceSeriesPoint> = (0..5)
            .map(|index| {
                let mut point = point(index * minute, 1.0 + index as f64);
                point.low = Some(0.5 + index as f64);
                point.high = Some(2.0 + index as f64);
                point
            })
            .collect();

        let folded = bucket_series(&points, 5 * minute);
        assert_eq!(folded.len(), 1, "five minutes fold into one 5m bucket");
        let bucket = &folded[0];
        assert_eq!(bucket.bucket_at, 0);
        assert_eq!(bucket.price, 5.0, "close is the last stored close");
        assert_eq!(bucket.low, Some(0.5), "low is the bucket minimum");
        assert_eq!(bucket.high, Some(6.0), "high is the bucket maximum");
    }

    #[test]
    fn bucketing_leaves_minute_resolution_untouched() {
        let points: Vec<PriceSeriesPoint> = (0..3)
            .map(|index| point(index * PRICE_BUCKET_MS, 1.0))
            .collect();
        assert_eq!(bucket_series(&points, PRICE_BUCKET_MS).len(), 3);
    }

    #[test]
    fn folding_to_a_limit_never_exceeds_it() {
        let minute = PRICE_BUCKET_MS;
        // 60 minutes starting mid-bucket is the case a plain width cannot cap.
        let points: Vec<PriceSeriesPoint> = (0..60)
            .map(|index| point(150_000 + index * minute, 1.0))
            .collect();
        let (folded, bucket_ms) = fold_to_limit(&points, 10);
        assert!(folded.len() <= 10, "got {} points", folded.len());
        assert!(bucket_ms >= minute, "never below the stored resolution");
        // No cap asked for keeps the raw series.
        let (raw, width) = fold_to_limit(&points, 0);
        assert_eq!(raw.len(), 60);
        assert_eq!(width, minute);
    }

    #[test]
    fn the_limit_picker_never_drops_below_a_minute() {
        // A one-hour span asked for 10 points would want 6-minute buckets.
        assert_eq!(
            bucket_for_limit(0, 60 * PRICE_BUCKET_MS, 10),
            6 * PRICE_BUCKET_MS
        );
        // Nothing asked for keeps the stored resolution.
        assert_eq!(
            bucket_for_limit(0, 60 * PRICE_BUCKET_MS, 0),
            PRICE_BUCKET_MS
        );
        // A span shorter than the limit keeps the stored resolution too.
        assert_eq!(
            bucket_for_limit(0, 5 * PRICE_BUCKET_MS, 100),
            PRICE_BUCKET_MS
        );
    }
}
