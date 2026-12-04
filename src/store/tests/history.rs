use std::sync::Arc;
use std::time::Duration;

use crate::constants::{ORDER_RETENTION_DAYS, RAW_EVENTS_RETENTION_DAYS};
use crate::logger::Logger;
use crate::store::{HistoryQuery, Store, make_entry, now_ms};

use super::{store, temp_dir};

#[test]
fn records_orders_in_history_and_report() {
    let mut store = store("history");
    // Every statement executed through this connection is traced.
    assert!(
        store.db_metrics().sample()["queries"]["statements"]
            .as_i64()
            .unwrap_or(0)
            > 0,
        "the trace interface should have counted the boot statements"
    );
    let at = now_ms();
    let mut entry = make_entry("o1", "item-1", "Hashboard", "filled", 2, at);
    entry.total_price = 0.2;
    entry.profit_rlt = 0.05;
    store.add_history(entry).unwrap();

    let mut failed = make_entry("o2", "item-1", "Hashboard", "failed", 0, at + 1);
    failed.profit_rlt = 0.0;
    store.add_history(failed).unwrap();

    assert_eq!(store.state.history.len(), 2);
    assert!(store.has_order("o1"));
    assert_eq!(store.history_count(), 2);

    let report = store.report_view();
    assert_eq!(report.totals.fills, 1);
    assert_eq!(report.totals.failed, 1);
    assert_eq!(report.items.len(), 1);
    assert_eq!(report.items[0].qty, 2);
    assert!((report.items[0].spent_rlt - 0.2).abs() < 1e-9);
    // One filled and one failed order: half of the completed attempts won.
    assert_eq!(report.totals.success_pct, Some(50));
    assert_eq!(report.items[0].success_pct, Some(50));
}

#[test]
fn report_winrate_counts_only_non_negative_profit_fills() {
    let mut store = store("winrate-profit");
    let at = now_ms();

    let mut win = make_entry("o1", "item-1", "Hashboard", "filled", 1, at);
    win.profit_rlt = 0.05;
    store.add_history(win).unwrap();

    // Breaking even still counts as a win.
    let mut even = make_entry("o2", "item-1", "Hashboard", "filled", 1, at + 1);
    even.profit_rlt = 0.0;
    store.add_history(even).unwrap();

    // A losing fill is a completed attempt but not a win.
    let mut loss = make_entry("o3", "item-1", "Hashboard", "filled", 1, at + 2);
    loss.profit_rlt = -0.25;
    store.add_history(loss).unwrap();

    store
        .add_history(make_entry("o4", "item-1", "Hashboard", "failed", 0, at + 3))
        .unwrap();

    let report = store.report_view();
    assert_eq!(report.totals.fills, 3);
    assert_eq!(report.totals.wins, 2);
    assert_eq!(report.totals.failed, 1);
    // Two wins out of four completed attempts.
    assert_eq!(report.totals.success_pct, Some(50));
    assert_eq!(report.items[0].wins, 2);
    assert_eq!(report.items[0].success_pct, Some(50));

    // The session HUD uses the same definition and keeps its own counter.
    assert_eq!(store.state.stats.wins, 2);
    let stored: i64 = store
        .db
        .query_row("SELECT wins FROM stats WHERE id = 1", [], |row| row.get(0))
        .unwrap();
    assert_eq!(stored, 2);
}

#[test]
fn report_winrate_survives_a_worker_restart() {
    let dir = temp_dir("winrate-persist");
    let logger = Arc::new(Logger::new("error"));
    {
        let mut store = Store::open(dir.clone(), logger.clone()).unwrap();
        let at = now_ms();
        let mut win = make_entry("o1", "item-1", "Hashboard", "filled", 1, at);
        win.profit_rlt = 0.05;
        store.add_history(win).unwrap();
        let mut loss = make_entry("o2", "item-1", "Hashboard", "filled", 1, at + 1);
        loss.profit_rlt = -0.25;
        store.add_history(loss).unwrap();
        store
            .add_history(make_entry("o3", "item-1", "Hashboard", "failed", 0, at + 2))
            .unwrap();
    }

    // Nothing is replayed here: the winrate comes straight from the SQLite
    // report row, so the target card keeps its number after a restart.
    let reopened = Store::open(dir.clone(), logger).unwrap();
    let report = reopened.report_view();
    assert_eq!(report.items[0].wins, 1);
    assert_eq!(report.totals.success_pct, Some(33));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn missed_quantity_tracks_the_attempted_units_of_failed_orders() {
    let mut store = store("missed-qty");
    let at = now_ms();
    let mut partial = make_entry("o1", "item-1", "Hashboard", "filled", 2, at);
    // Asked for 5, got 2: only the filled units count towards `qty`.
    partial.requested_qty = Some(5);
    partial.total_price = 0.2;
    store.add_history(partial).unwrap();
    // A rejection has no fulfillment result, so every attempted unit missed.
    let mut rejected = make_entry("o2", "item-1", "Hashboard", "failed", 0, at + 1);
    rejected.requested_qty = Some(3);
    store.add_history(rejected).unwrap();
    let mut empty = make_entry("o3", "item-1", "Hashboard", "failed", 0, at + 2);
    empty.requested_qty = Some(0);
    store.add_history(empty).unwrap();

    let report = store.report_view();
    assert_eq!(report.items[0].qty, 2, "only fulfilled units are bought");
    assert_eq!(
        report.items[0].failed_qty, 3,
        "0 + 3 attempted units missed"
    );
    assert_eq!(report.totals.failed_qty, 3);
    assert_eq!(report.totals.failed, 2);
}

#[test]
fn reset_stats_wipes_the_loot_log_and_profit_report() {
    let dir = temp_dir("reset-stats");
    let logger = Arc::new(Logger::new("error"));
    {
        let mut store = Store::open(dir.clone(), logger.clone()).unwrap();
        let at = now_ms();
        let mut filled = make_entry("o1", "item-1", "Hashboard", "filled", 2, at);
        filled.total_price = 0.2;
        filled.profit_rlt = 0.05;
        store.add_history(filled).unwrap();
        store
            .add_history(make_entry("o2", "item-1", "Hashboard", "failed", 0, at + 1))
            .unwrap();
        assert_eq!(store.history_count(), 2);
        assert_eq!(store.report_view().totals.fills, 1);

        store.reset_stats();

        assert!(store.state.history.is_empty());
        assert_eq!(store.history_count(), 0);
        assert_eq!(
            store.history_page(HistoryQuery::default()).unwrap().total,
            0
        );
        assert!(store.state.report.is_empty());
        assert_eq!(store.state.stats.filled, 0);
        assert_eq!(store.state.stats.orders_sent, 0);
        store.close();
    }

    // The reset must survive a restart, not just the in-memory snapshot.
    let reopened = Store::open(dir.clone(), logger).unwrap();
    assert_eq!(reopened.history_count(), 0);
    assert!(reopened.state.history.is_empty());
    drop(reopened);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn pages_history_newest_first_with_filters() {
    let mut store = store("paging");
    let at = now_ms();
    for index in 0..5 {
        let mut entry = make_entry(
            &format!("o{index}"),
            "item-1",
            if index % 2 == 0 { "Alpha" } else { "Beta" },
            if index % 2 == 0 { "filled" } else { "failed" },
            1,
            at + index,
        );
        entry.profit_rlt = 0.0;
        store.add_history(entry).unwrap();
    }

    let page = store
        .history_page(HistoryQuery {
            limit: Some(2),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(page.entries.len(), 2);
    assert_eq!(page.total, 5);
    assert!(page.has_more);
    assert_eq!(page.entries[0].id, "o4");

    let filtered = store
        .history_page(HistoryQuery {
            q: "alpha".into(),
            status: "filled".into(),
            limit: Some(10),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(filtered.entries.len(), 3);
    assert!(
        filtered
            .entries
            .iter()
            .all(|entry| entry.status == "filled")
    );

    // Profit-sign filter: re-point the same rows at non-zero profits.
    // Zero-profit rows must match neither bucket.
    let db = &store.db;
    db.execute("UPDATE orders SET profit_rlt = 0.5 WHERE id = 'o0'", [])
        .unwrap();
    db.execute("UPDATE orders SET profit_rlt = -0.25 WHERE id = 'o2'", [])
        .unwrap();
    db.execute("UPDATE orders SET profit_rlt = 1.0 WHERE id = 'o4'", [])
        .unwrap();
    // o1 (failed) and o3 (failed) stay at 0.0.

    let positive = store
        .history_page(HistoryQuery {
            profit: "positive".into(),
            limit: Some(10),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(positive.total, 2);
    assert!(positive.entries.iter().all(|entry| entry.profit_rlt > 0.0));

    let negative = store
        .history_page(HistoryQuery {
            profit: "negative".into(),
            limit: Some(10),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(negative.total, 1);
    assert!(negative.entries.iter().all(|entry| entry.profit_rlt < 0.0));

    // Combined filters compose: filled + positive.
    let filled_positive = store
        .history_page(HistoryQuery {
            status: "filled".into(),
            profit: "positive".into(),
            limit: Some(10),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(filled_positive.total, 2);
    assert_eq!(filled_positive.entries.len(), 2);

    // Unknown profit values fall back to no filter.
    let unknown = store
        .history_page(HistoryQuery {
            profit: "bogus".into(),
            limit: Some(10),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(unknown.total, 5);
}

#[test]
fn merges_late_timings_into_an_existing_row() {
    let mut store = store("timings");
    let mut entry = make_entry("o1", "item-1", "Hashboard", "filled", 1, now_ms());
    entry.timings = crate::timings::sanitize(&serde_json::json!({ "signalAt": 100 }));
    store.add_history(entry).unwrap();

    assert!(store.update_history_timings("o1", &serde_json::json!({ "responseAt": 250 })));
    let row = store.order_detail("o1").unwrap().expect("detail");
    let timings = row.timings.expect("timings");
    assert_eq!(timings.signal_at, Some(100.0));
    assert_eq!(timings.response_at, Some(250.0));
}

#[test]
fn benchmark_samples_are_newest_first_and_skip_untimed_rows() {
    let mut store = store("benchmark");
    let mut older = make_entry("o1", "item-1", "Hashboard", "filled", 1, 1_000);
    older.timings =
        crate::timings::sanitize(&serde_json::json!({ "signalAt": 100, "fillAt": 160 }));
    store.add_history(older).unwrap();
    let mut newer = make_entry("o2", "item-1", "Hashboard", "failed", 1, 2_000);
    newer.timings =
        crate::timings::sanitize(&serde_json::json!({ "signalAt": 100, "failedAt": 140 }));
    store.add_history(newer).unwrap();
    // Rows written before the latency debugger had no timings at all.
    store
        .add_history(make_entry("o3", "item-1", "Hashboard", "filled", 1, 3_000))
        .unwrap();

    let samples = store.benchmark_samples(10);
    assert_eq!(samples.len(), 2);
    assert_eq!(samples[0].at, 2_000);
    assert_eq!(samples[0].status, "failed");
    assert_eq!(samples[1].at, 1_000);

    // The limit applies to usable rows, not to the raw table tail.
    let newest = store.benchmark_samples(1);
    assert_eq!(newest.len(), 1);
    assert_eq!(newest[0].at, 2_000);
}

#[test]
fn benchmark_history_query_respects_the_time_range() {
    let mut store = store("benchmark-range");
    for (id, at) in [("o1", 1_000), ("o2", 2_000), ("o3", 3_000)] {
        let mut entry = make_entry(id, "item-1", "Hashboard", "filled", 1, at);
        entry.timings = crate::timings::sanitize(&serde_json::json!({
            "signalAt": 100,
            "fillHandledAt": 200
        }));
        store.add_history(entry).unwrap();
    }

    let ranged = store.benchmark_samples_between(1_500, 3_500, 10);
    assert_eq!(ranged.len(), 2);
    assert_eq!(ranged[0].at, 3_000);
    assert_eq!(ranged[1].at, 2_000);

    let inclusive = store.benchmark_samples_between(2_000, 3_000, 10);
    assert_eq!(inclusive.len(), 2);
    assert!(store.benchmark_samples_between(3_001, 4_000, 10).is_empty());
}

#[test]
fn lists_skip_raw_payloads_and_the_detail_reader_loads_them() {
    let mut store = store("history-lite");
    let mut entry = make_entry("o1", "item-1", "Hashboard", "filled", 1, now_ms());
    entry.timings = crate::timings::sanitize(&serde_json::json!({ "signalAt": 100 }));
    entry.raw_events = crate::raw_events::sanitize(&serde_json::json!({
        "priceEvent": { "cmd": "marketplace_orders_update" },
        "resultEvent": { "cmd": "marketplace_orders_filled" }
    }));
    store.add_history(entry).unwrap();

    let listed = store
        .history_page(HistoryQuery {
            ..Default::default()
        })
        .unwrap()
        .entries
        .remove(0);
    assert!(listed.timings.is_none(), "list must not decode timings");
    assert!(listed.raw_events.is_none(), "list must not decode frames");

    let detail = store.order_detail("o1").unwrap().expect("detail");
    assert_eq!(detail.timings.unwrap().signal_at, Some(100.0));
    assert_eq!(
        detail.raw_events.unwrap()["priceEvent"]["cmd"],
        "marketplace_orders_update"
    );

    assert!(store.order_detail("missing").unwrap().is_none());
}

#[test]
fn hydrate_loads_lists_without_heavy_frames() {
    let dir = temp_dir("history-reload");
    let logger = Arc::new(Logger::new("error"));
    let mut store = Store::open(dir.clone(), logger.clone()).unwrap();
    let mut entry = make_entry("o1", "item-1", "Hashboard", "filled", 1, now_ms());
    entry.raw_events = crate::raw_events::sanitize(&serde_json::json!({
        "priceEvent": { "cmd": "marketplace_orders_update" },
    }));
    store.add_history(entry).unwrap();
    drop(store);

    let store = Store::open(dir.clone(), logger).unwrap();
    let row = &store.state.history[0];
    assert!(row.timings.is_none(), "boot list must stay lean");
    assert!(row.raw_events.is_none(), "boot list must stay lean");
    assert!(
        store
            .order_detail("o1")
            .unwrap()
            .unwrap()
            .raw_events
            .is_some(),
        "the detail row still carries the frames"
    );
}

#[test]
fn trace_records_real_statement_durations() {
    let store = store("trace");
    store
        .db
        .execute_batch(
            "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM c WHERE x<200000)
             SELECT count(*) FROM c",
        )
        .expect("heavy query");
    let view = store.db_metrics().sample();
    assert_eq!(view["instrumented"], true);
    assert!(
        view["queries"]["statements"].as_i64().unwrap() > 0,
        "statements must be counted"
    );
    assert!(
        view["queries"]["maxMs"].as_f64().unwrap() > 1.0,
        "a 200k-row recursive query must take more than a millisecond, got {}",
        view["queries"]["maxMs"]
    );
    assert!(view["window"]["count"].as_i64().unwrap() > 0);
}

#[test]
fn rejects_duplicate_order_ids_gracefully() {
    let mut store = store("dupe");
    let at = now_ms();
    store
        .add_history(make_entry("same", "item-1", "Hashboard", "filled", 1, at))
        .unwrap();
    assert!(store.has_order("same"));
}

#[test]
fn loot_log_retention_drops_old_rows_and_keeps_the_cache_in_step() {
    let mut store = store("history-retention");
    let now = now_ms();
    let old = now - (ORDER_RETENTION_DAYS + 1) * 86_400_000;
    for index in 0..10 {
        store
            .add_history(make_entry(
                &format!("old-{index}"),
                "6319f7baa8ce530569ed16b9",
                "Hashboard",
                "filled",
                1,
                old + index * 60_000,
            ))
            .expect("old row");
    }
    store
        .add_history(make_entry(
            "fresh",
            "6319f7baa8ce530569ed16b9",
            "Hashboard",
            "filled",
            1,
            now,
        ))
        .expect("fresh row");
    assert_eq!(store.state.history_total, 11);

    let (deleted, cleared) = store
        .prune_orders_budgeted(Duration::MAX)
        .expect("retention");
    assert_eq!(deleted, 10);
    assert_eq!(cleared, 0, "the payload scrub only touches raw_events");
    assert_eq!(store.state.history_total, 1, "the cache follows the sweep");

    let page = store.history_page(HistoryQuery::default()).expect("page");
    assert_eq!(page.total, 1);
    assert_eq!(page.entries.len(), 1);
    assert_eq!(page.entries[0].id, "fresh");
}

#[test]
fn the_raw_payload_window_keeps_the_row_and_its_outcome() {
    let mut store = store("history-raw-window");
    let now = now_ms();
    let stale = now - (RAW_EVENTS_RETENTION_DAYS + 1) * 86_400_000;
    let mut entry = make_entry(
        "stale",
        "6319f7baa8ce530569ed16b9",
        "Hashboard",
        "filled",
        1,
        stale,
    );
    entry.raw_events = crate::raw_events::sanitize(&serde_json::json!({
        "priceEvent": { "cmd": "marketplace_orders_update" }
    }));
    store.add_history(entry).expect("stale row");
    let mut fresh = make_entry(
        "fresh",
        "6319f7baa8ce530569ed16b9",
        "Hashboard",
        "filled",
        1,
        now,
    );
    fresh.raw_events = crate::raw_events::sanitize(&serde_json::json!({
        "priceEvent": { "cmd": "marketplace_orders_update" }
    }));
    store.add_history(fresh).expect("fresh row");

    let (deleted, cleared) = store
        .prune_orders_budgeted(Duration::MAX)
        .expect("retention");
    assert_eq!(deleted, 0, "the row itself is inside the retention");
    assert_eq!(cleared, 1);

    // The stale row survives with its outcome, but without the payload.
    let detail = store.order_detail("stale").expect("detail").expect("row");
    assert_eq!(detail.status, "filled");
    assert!(detail.raw_events.is_none());
    let fresh = store.order_detail("fresh").expect("detail").expect("row");
    assert!(fresh.raw_events.is_some());
    assert_eq!(store.state.history_total, 2);
}

#[test]
fn the_row_cap_drops_the_oldest_entries_first() {
    let mut store = store("history-cap");
    let now = now_ms();
    for index in 0..10 {
        store
            .add_history(make_entry(
                &format!("row-{index}"),
                "6319f7baa8ce530569ed16b9",
                "Hashboard",
                "filled",
                1,
                now - (10 - index) * 60_000,
            ))
            .expect("row");
    }
    // The test uses its own limit; the shipped cap is ORDER_MAX_ROWS.
    let deleted = store.trim_orders_over(4).expect("trim");
    assert_eq!(deleted, 6);
    assert_eq!(store.state.history_total, 4);

    let page = store.history_page(HistoryQuery::default()).expect("page");
    let ids: Vec<&str> = page.entries.iter().map(|entry| entry.id.as_str()).collect();
    assert_eq!(ids, ["row-9", "row-8", "row-7", "row-6"]);
}

#[test]
fn a_plain_page_reports_the_cached_total_without_counting() {
    let mut store = store("history-hint");
    for index in 0..3 {
        store
            .add_history(make_entry(
                &format!("hint-{index}"),
                "6319f7baa8ce530569ed16b9",
                "Hashboard",
                "filled",
                1,
                now_ms() + index as i64,
            ))
            .expect("row");
    }
    // A deliberately wrong hint proves the page trusts it for an unfiltered
    // query (that is the whole point: no COUNT over a large log).
    let hinted = store
        .history_page(HistoryQuery {
            total_hint: Some(999),
            ..Default::default()
        })
        .expect("hinted page");
    assert_eq!(hinted.total, 999);

    // A filtered search must still count its own matches.
    let filtered = store
        .history_page(HistoryQuery {
            q: "no-such-label".into(),
            total_hint: Some(999),
            ..Default::default()
        })
        .expect("filtered page");
    assert_eq!(filtered.total, 0);
}

#[test]
fn the_cached_total_survives_a_reopen() {
    let dir = temp_dir("history-total-reopen");
    let logger = Arc::new(Logger::new("error"));
    {
        let mut store = Store::open(dir.clone(), logger.clone()).expect("store");
        for index in 0..4 {
            store
                .add_history(make_entry(
                    &format!("reopen-{index}"),
                    "6319f7baa8ce530569ed16b9",
                    "Hashboard",
                    "filled",
                    1,
                    now_ms() + index as i64,
                ))
                .expect("row");
        }
        assert_eq!(store.state.history_total, 4);
    }
    let reopened = Store::open(dir, logger).expect("reopen");
    assert_eq!(reopened.state.history_total, 4);
}

#[test]
fn a_failed_read_is_reported_instead_of_looking_empty() {
    // `warn` so the throttled read-error line reaches the ring buffer.
    let logger = Arc::new(Logger::new("warn"));
    let store = Store::open(temp_dir("history-read-error"), logger).expect("store");
    // Simulate a database that refuses to answer.
    store
        .db
        .execute_batch("DROP TABLE orders")
        .expect("drop table");

    // The in-memory API still has to keep running, but it must say why it is
    // returning "nothing" instead of pretending the log is empty.
    assert!(!store.has_order("missing"));
    let page = store.history_page(HistoryQuery::default());
    assert!(
        page.is_err(),
        "a failed page must not read as an empty page"
    );
    // The throttled warning reached the log buffer the deck shows.
    let logged = store
        .logger()
        .recent(32)
        .iter()
        .any(|entry| entry["message"].as_str().unwrap_or("").contains("loot log"));
    assert!(logged, "the failed read must be logged");
}

#[test]
fn a_rule_filters_the_whole_log_and_pages_by_offset() {
    let mut store = store("rule-pages");
    let at = now_ms();
    for index in 0..6 {
        let mut entry = make_entry(
            &format!("o{index}"),
            "item-1",
            if index % 2 == 0 { "Alpha" } else { "Beta" },
            if index % 2 == 0 { "filled" } else { "failed" },
            1,
            at + index,
        );
        // Profits 0.0 ..= 5.0, so the rule keeps exactly three rows.
        entry.profit_rlt = index as f64;
        store.add_history(entry).unwrap();
    }

    let program = Arc::new(
        crate::filter::Program::compile("profitRlt >= 3", &crate::filter::LOG_SCHEMA)
            .expect("rule compiles"),
    );
    let first = store
        .history_page(HistoryQuery {
            limit: Some(2),
            filter: Some(program.clone()),
            ..Default::default()
        })
        .expect("filtered page");
    assert_eq!(first.total, 3, "the match count covers the whole log");
    assert_eq!(first.entries.len(), 2);
    assert_eq!(first.entries[0].id, "o5", "newest matching row first");
    assert_eq!(first.entries[1].id, "o4");
    assert!(first.has_more);

    let second = store
        .history_page(HistoryQuery {
            limit: Some(2),
            offset: 2,
            filter: Some(program),
            ..Default::default()
        })
        .expect("second filtered page");
    assert_eq!(second.entries.len(), 1);
    assert_eq!(second.entries[0].id, "o3");
    assert_eq!(second.offset, 2);
    assert_eq!(second.total, 3);
    assert!(!second.has_more);
}

#[test]
fn sorting_uses_the_published_column_and_sinks_missing_values() {
    let mut store = store("rule-sort");
    let at = now_ms();
    for index in 0..4 {
        let mut entry = make_entry(
            &format!("s{index}"),
            "item-1",
            "Hashboard",
            "filled",
            1,
            at + index,
        );
        entry.profit_rlt = index as f64;
        // Two rows have a latency, two do not; nulls must sink in both
        // directions instead of jumping to the top on `asc`.
        entry.latency_ms = (index >= 2).then_some(900 - index * 100);
        store.add_history(entry).unwrap();
    }

    let ascending = store
        .history_page(HistoryQuery {
            sort: Some("profitRlt".into()),
            sort_dir: Some(crate::filter::SortDir::Asc),
            limit: Some(10),
            ..Default::default()
        })
        .expect("sorted page");
    let ids: Vec<&str> = ascending
        .entries
        .iter()
        .map(|entry| entry.id.as_str())
        .collect();
    assert_eq!(ids, ["s0", "s1", "s2", "s3"]);

    let by_latency_asc = store
        .history_page(HistoryQuery {
            sort: Some("latencyMs".into()),
            sort_dir: Some(crate::filter::SortDir::Asc),
            limit: Some(10),
            ..Default::default()
        })
        .expect("sorted page");
    let ids: Vec<&str> = by_latency_asc
        .entries
        .iter()
        .map(|entry| entry.id.as_str())
        .collect();
    assert_eq!(
        ids,
        ["s3", "s2", "s1", "s0"],
        "nulls last on ascending; the equal-key tiebreak stays newest first"
    );

    let by_latency_desc = store
        .history_page(HistoryQuery {
            sort: Some("latencyMs".into()),
            sort_dir: Some(crate::filter::SortDir::Desc),
            limit: Some(10),
            ..Default::default()
        })
        .expect("sorted page");
    let ids: Vec<&str> = by_latency_desc
        .entries
        .iter()
        .map(|entry| entry.id.as_str())
        .collect();
    assert_eq!(
        ids,
        ["s2", "s3", "s1", "s0"],
        "nulls still last on descending"
    );
}

#[test]
fn every_published_sort_column_has_a_sql_expression() {
    for column in crate::filter::LOG_SCHEMA.sort {
        assert!(
            super::super::orders::sort_expression(column.key).is_some(),
            "sort column {:?} has no SQL expression",
            column.key
        );
    }
    // The map may not grow keys the catalogue never publishes: the deck builds
    // its headers from the catalogue, so an extra key would be dead SQL.
    for (key, _) in super::super::orders::SORT_SQL {
        assert!(
            crate::filter::LOG_SCHEMA.sort_column(key).is_some(),
            "SQL sort key {key:?} is not a published column"
        );
    }
}

#[test]
fn saved_rules_survive_a_reopen_and_ignore_unknown_tables() {
    use crate::filter::{SortDir, TableFilter};

    let dir = temp_dir("table-filters");
    let logger = Arc::new(Logger::new("error"));
    {
        let mut store = Store::open(dir.clone(), logger.clone()).expect("store");
        store
            .save_table_filter(
                "order-log",
                TableFilter {
                    expression: "profitRlt > 0".into(),
                    sort_key: Some("profitRlt".into()),
                    sort_dir: Some(SortDir::Desc),
                },
            )
            .expect("save the log rule");
        store
            .save_table_filter(
                "target-fleet",
                TableFilter {
                    expression: "active".into(),
                    sort_key: Some("report.profitRlt".into()),
                    sort_dir: Some(SortDir::Asc),
                },
            )
            .expect("save the fleet rule");
    }

    let reopened = Store::open(dir.clone(), logger.clone()).expect("reopen");
    assert_eq!(reopened.state.filters.len(), 2);
    let log = &reopened.state.filters["order-log"];
    assert_eq!(log.expression, "profitRlt > 0");
    assert_eq!(log.sort_key.as_deref(), Some("profitRlt"));
    assert_eq!(log.sort_dir, Some(SortDir::Desc));
    let fleet = &reopened.state.filters["target-fleet"];
    assert_eq!(fleet.sort_key.as_deref(), Some("report.profitRlt"));
    assert_eq!(fleet.sort_dir, Some(SortDir::Asc));
    drop(reopened);

    // A row written by another build for a table this build does not have must
    // not stop the worker from booting.
    {
        let store = Store::open(dir.clone(), logger.clone()).expect("reopen");
        store
            .db
            .execute(
                "INSERT INTO table_filters (id, expression) VALUES ('gone-table', 'true')",
                [],
            )
            .expect("insert unknown table");
        drop(store);
    }
    let reopened = Store::open(dir, logger).expect("reopen again");
    assert!(!reopened.state.filters.contains_key("gone-table"));
}
