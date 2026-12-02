use std::sync::Arc;
use std::time::Duration;

use rusqlite::params;

use crate::constants::{EVENT_BUCKET_MS, PRICE_PRUNE_CHUNK_MS, PRICE_RETENTION_DAYS};
use crate::logger::Logger;
use crate::model::{MarketSnapshot, PriceBand, PriceSeriesPoint};
use crate::store::state::MARKET_EVENT_SCOPE_KEY;
use crate::store::{Store, event_bucket_at, now_ms};

use super::{store, target, temp_dir};

/// A flat band around `price`, for the price-point writes the sweep tests use.
fn flat_band(price: f64) -> PriceBand {
    PriceBand {
        low: price,
        high: price,
        raw_low: price,
        raw_high: price,
    }
}

#[test]
fn stores_market_snapshots_and_price_points() {
    let mut store = store("market");
    let item_id = "6319f7baa8ce530569ed16b9";
    store.upsert_config(target(item_id), None);

    store
        .save_market_snapshot(&MarketSnapshot {
            item_id: item_id.into(),
            last_price: Some(0.09),
            last_stock: Some(12),
            allowed_price_min: Some(0.05),
            allowed_price_max: Some(0.9),
            allowed_at: Some(now_ms()),
            item_type: Some("miner".into()),
            auto_level: None,
            auto_level_at: None,
            seen_at: now_ms(),
        })
        .unwrap();
    assert_eq!(store.load_market_snapshots().len(), 1);

    store
        .record_price_point(
            item_id,
            1_700_000_000_000,
            0.09,
            PriceBand {
                low: 0.085,
                high: 0.095,
                raw_low: 0.07,
                raw_high: 0.11,
            },
            Some((0.0905, 10.0, false)),
        )
        .unwrap();
    store
        .record_price_point(
            item_id,
            1_700_000_060_000,
            0.095,
            PriceBand {
                low: 0.093,
                high: 0.097,
                raw_low: 0.092,
                raw_high: 0.098,
            },
            None,
        )
        .unwrap();
    let points = store.load_price_history(item_id, 10, 0);
    assert_eq!(points.len(), 2);
    assert_eq!(points[0].bucket_at, 1_700_000_000_000);
    assert_eq!(points[0].low_price, Some(0.085));
    assert_eq!(points[0].high_price, Some(0.095));
    assert_eq!(points[0].raw_low_price, Some(0.07));
    assert_eq!(points[0].raw_high_price, Some(0.11));
    assert_eq!(points[0].fill_price, Some(0.0905));
    assert_eq!(points[1].fill_price, None);

    // The long-range series skips the live window cap and reads the whole
    // retained range for the chart's 3d/7d periods.
    assert_eq!(
        store.price_series(item_id, 1_700_000_000_000),
        vec![
            PriceSeriesPoint {
                bucket_at: 1_700_000_000_000,
                price: 0.09,
                low: Some(0.085),
                high: Some(0.095),
                raw_low: Some(0.07),
                raw_high: Some(0.11),
            },
            PriceSeriesPoint {
                bucket_at: 1_700_000_060_000,
                price: 0.095,
                low: Some(0.093),
                high: Some(0.097),
                raw_low: Some(0.092),
                raw_high: Some(0.098),
            },
        ]
    );
    assert_eq!(
        store.price_series(item_id, 1_700_000_030_000),
        vec![PriceSeriesPoint {
            bucket_at: 1_700_000_060_000,
            price: 0.095,
            low: Some(0.093),
            high: Some(0.097),
            raw_low: Some(0.092),
            raw_high: Some(0.098),
        }]
    );
    assert!(store.price_series("other-item", 0).is_empty());
}

#[test]
fn prunes_price_points_outside_the_retention_window() {
    let mut store = store("prune-price");
    let item_id = "6319f7baa8ce530569ed16b9";
    let old = now_ms() - (PRICE_RETENTION_DAYS + 1) * 86_400_000;
    let recent = now_ms() - 86_400_000;
    let flat = |price: f64| PriceBand {
        low: price,
        high: price,
        raw_low: price,
        raw_high: price,
    };
    store
        .record_price_point(item_id, old, 0.1, flat(0.1), None)
        .unwrap();
    store
        .record_price_point(item_id, recent, 0.2, flat(0.2), None)
        .unwrap();

    assert_eq!(store.prune_price_history().unwrap(), 1);
    let points = store.load_price_history(item_id, 10, 0);
    assert_eq!(points.len(), 1);
    assert_eq!(points[0].bucket_at, recent);
    // A passive checkpoint is always safe to run on a live database.
    store.checkpoint_wal().unwrap();
}

#[test]
fn reads_a_legacy_price_row_as_a_zero_width_band() {
    let store = store("legacy-band");
    let item_id = "6319f7baa8ce530569ed16b9";
    // Rows written before the band columns existed have NULL edges.
    store
        .db
        .execute(
            "INSERT INTO price_points (item_id, bucket_at, price) VALUES (?1, ?2, ?3)",
            params![item_id, 1_700_000_000_000_i64, 0.25],
        )
        .unwrap();

    assert_eq!(
        store.price_series(item_id, 0),
        vec![PriceSeriesPoint {
            bucket_at: 1_700_000_000_000,
            price: 0.25,
            low: Some(0.25),
            high: Some(0.25),
            raw_low: Some(0.25),
            raw_high: Some(0.25),
        }],
        "an old close must read as low = high = price, never a hole"
    );
}

#[test]
fn counts_market_events_into_five_minute_buckets_across_a_reopen() {
    let dir = temp_dir("events");
    let logger = Arc::new(Logger::new("error"));
    let now = now_ms();
    let current = event_bucket_at(now);
    let previous = current - EVENT_BUCKET_MS;

    {
        let mut store = Store::open(dir.clone(), logger.clone()).expect("store");
        store.note_market_event(previous + 1_000);
        store.note_market_event(previous + 4 * 60_000);
        store.note_market_event(current + 10);
        // Older than the retention window: the flush must drop it instead
        // of letting the chart query a stale row.
        store.note_market_event(now - 9 * 86_400_000);

        assert_eq!(
            store.event_series(previous),
            vec![(previous, 2), (current, 1)]
        );
        assert_eq!(store.flush_event_points().unwrap(), 3);
        assert_eq!(
            store.event_series(previous),
            vec![(previous, 2), (current, 1)]
        );
        let stored: i64 = store
            .db
            .query_row("SELECT COUNT(*) FROM event_points", [], |row| row.get(0))
            .unwrap();
        assert_eq!(stored, 2);
    }

    // The flusher's rows come back on boot, so the chart survives restarts.
    let store = Store::open(dir, logger).expect("reopen");
    assert_eq!(
        store.event_series(previous),
        vec![(previous, 2), (current, 1)]
    );
}

#[test]
fn marketplace_event_scope_is_stamped_once_and_survives_a_reopen() {
    let dir = temp_dir("event-scope");
    let logger = Arc::new(Logger::new("error"));
    let first = {
        let store = Store::open(dir.clone(), logger.clone()).expect("store");
        let scope = store.event_scope_at();
        assert_eq!(
            scope,
            event_bucket_at(scope),
            "scope starts on a bucket edge"
        );
        let stored: String = store
            .db
            .query_row(
                "SELECT value FROM meta WHERE key = ?1",
                params![MARKET_EVENT_SCOPE_KEY],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stored, scope.to_string());
        scope
    };

    std::thread::sleep(std::time::Duration::from_millis(2));
    let store = Store::open(dir, logger).expect("reopen");
    assert_eq!(
        store.event_scope_at(),
        first,
        "a restart must not move the scope and hide already-correct buckets"
    );
}

#[test]
fn event_buckets_align_to_the_five_minute_grid() {
    let at = 1_700_000_007_999;
    let bucket = event_bucket_at(at);
    assert_eq!(bucket % EVENT_BUCKET_MS, 0);
    assert!(bucket <= at && at < bucket + EVENT_BUCKET_MS);
    assert_eq!(event_bucket_at(bucket), bucket);
    assert_eq!(
        event_bucket_at(bucket + EVENT_BUCKET_MS),
        bucket + EVENT_BUCKET_MS
    );
}

#[test]
fn the_chunked_sweep_deletes_every_expired_point_and_resumes_after_a_budget() {
    let mut store = store("prune-chunks");
    let item_id = "6319f7baa8ce530569ed16b9";
    let cutoff = now_ms() - PRICE_RETENTION_DAYS * 86_400_000;
    // 12 hours of expired minutes, plus one row that must survive.
    let expired_from = cutoff - 12 * 3_600_000;
    for step in 0..720 {
        let at = expired_from + step * 60_000;
        store
            .record_price_point(item_id, at, 0.1, flat_band(0.1), None)
            .unwrap();
    }
    store
        .record_price_point(item_id, cutoff + 60_000, 0.2, flat_band(0.2), None)
        .unwrap();

    // One chunk is six hours of buckets; the cursor must leave the rest.
    let oldest = store.oldest_price_bucket().expect("oldest");
    let (first, done) = store
        .prune_price_history_chunk(cutoff, PRICE_PRUNE_CHUNK_MS, oldest)
        .unwrap();
    assert_eq!(first, 360, "six hours of one item");
    assert!(!done, "six of twelve expired hours remain");

    // Resuming continues where the previous chunk stopped.
    let (second, done) = store
        .prune_price_history_chunk(cutoff, PRICE_PRUNE_CHUNK_MS, oldest)
        .unwrap();
    assert_eq!(second, 360);
    assert!(done);

    let remaining = store.price_series(item_id, 0);
    assert_eq!(remaining.len(), 1, "only the live row survives");
    assert_eq!(remaining[0].bucket_at, cutoff + 60_000);
    assert_eq!(
        store.prune_price_history_budgeted(Duration::ZERO).unwrap(),
        0
    );
}

#[test]
fn a_budgeted_sweep_resumes_instead_of_restarting_at_the_cutoff() {
    let mut store = store("prune-resume");
    let item_id = "6319f7baa8ce530569ed16b9";
    let cutoff = now_ms() - PRICE_RETENTION_DAYS * 86_400_000;
    // Eighteen expired hours: three chunks of six.
    let expired_from = cutoff - 18 * 3_600_000;
    for step in 0..1_080 {
        store
            .record_price_point(
                item_id,
                expired_from + step * 60_000,
                0.1,
                flat_band(0.1),
                None,
            )
            .unwrap();
    }

    // A zero budget performs exactly one chunk per call, and each call must
    // make progress rather than re-deleting the same window.
    let mut total = 0;
    let mut per_round = Vec::new();
    loop {
        let removed = store.prune_price_history_budgeted(Duration::ZERO).unwrap();
        if removed == 0 {
            break;
        }
        per_round.push(removed);
        total += removed;
        assert!(per_round.len() <= 6, "the sweep stopped making progress");
    }
    assert_eq!(total, 1_080, "every expired point is deleted exactly once");
    // Three full chunks plus at most one boundary sliver: the chunk edges are
    // anchored to the cutoff, which is not aligned to a stored bucket.
    assert!(
        (3..=4).contains(&per_round.len()),
        "unexpected chunking: {per_round:?}"
    );
    assert!(
        per_round.iter().all(|removed| *removed > 0),
        "every resumed call must make progress: {per_round:?}"
    );
    assert!(
        per_round.iter().all(|removed| *removed <= 360),
        "a chunk never exceeds six hours of one item: {per_round:?}"
    );
    assert!(store.price_series(item_id, 0).is_empty());
}

#[test]
fn a_budgeted_sweep_with_no_expired_rows_does_no_work() {
    let mut store = store("prune-clean");
    store
        .record_price_point(
            "6319f7baa8ce530569ed16b9",
            now_ms() - 60_000,
            0.1,
            flat_band(0.1),
            None,
        )
        .unwrap();
    assert_eq!(
        store.prune_price_history_budgeted(Duration::ZERO).unwrap(),
        0
    );
    assert_eq!(store.price_series("6319f7baa8ce530569ed16b9", 0).len(), 1);
}

#[test]
fn an_incremental_database_reclaims_pages_freed_by_the_sweep() {
    let mut store = store("reclaim");
    let item_id = "6319f7baa8ce530569ed16b9";
    // A fresh database is created with `auto_vacuum=INCREMENTAL`, so pages
    // freed by a delete can be handed back to the filesystem.
    assert_eq!(crate::db::auto_vacuum_mode(&store.db), 2);
    let cutoff = now_ms() - PRICE_RETENTION_DAYS * 86_400_000;
    let expired_from = cutoff - 6 * 3_600_000;
    for step in 0..720 {
        store
            .record_price_point(
                item_id,
                expired_from + step * 60_000,
                0.1,
                flat_band(0.1),
                None,
            )
            .unwrap();
    }
    store.prune_price_history().unwrap();
    let before = crate::db::page_stats(&store.db);
    assert!(before.free > 0, "the sweep must leave free pages behind");
    let reclaimed = store.reclaim_free_pages(64).unwrap();
    let after = crate::db::page_stats(&store.db);
    assert!(reclaimed > 0, "incremental vacuum returned nothing");
    assert!(
        after.free < before.free,
        "free pages must shrink: {} -> {}",
        before.free,
        after.free
    );
}
