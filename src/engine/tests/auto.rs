//! Auto target price on the frame path.
//!
//! The unit tests in `crate::autoprice` cover the maths; these cover the part
//! that only exists inside the engine: the short bucket, the lazy bootstrap, the
//! order the ceiling is computed in, and the wire fields the deck reads.

use super::*;

const ITEM: &str = "6319f7baa8ce530569ed16b9";
const ITEM_ID_UPPER: &str = "6319F7BAA8CE530569ED16B9";

/// Turns auto price on for the harness target. `base` is left at 0.1 so a test
/// can prove the derived ceiling is what decides, not the stored fallback.
fn enable_auto(h: &mut Harness, discount: f64, cap: Option<f64>) -> Target {
    let mut config = h.store.find_config(ITEM).cloned().expect("harness target");
    config.auto_price = true;
    config.auto_price_discount_pct = discount;
    config.auto_price_cap = cap;
    let config = h.store.upsert_config(config, None);
    h.store.flush().expect("flush target");
    config
}

fn frame(item_id: &str, price_raw: i64, quantity: i64) -> Value {
    json!({
        "cmd": "marketplace_orders_update",
        "value": {
            "item_id": item_id,
            "currency": "RLT",
            "item_type": "miner",
            "data": { "list": [{ "price": price_raw, "quantity": quantity }] }
        }
    })
}

/// Feeds one frame at `at`, moving the harness clock with it.
fn feed(h: &mut Harness, at: i64, price_raw: i64, quantity: i64) -> Vec<EngineEvent> {
    h.now.store(at, Ordering::SeqCst);
    h.engine.handle_frame(
        &mut h.store,
        &frame(ITEM_ID_UPPER, price_raw, quantity),
        at,
        true,
    )
}

fn last_market(events: &[EngineEvent]) -> Option<Value> {
    events.iter().rev().find_map(|event| match event {
        EngineEvent::Market(tick) => serde_json::to_value(tick.as_ref()).ok(),
        _ => None,
    })
}

#[test]
fn auto_price_derives_its_ceiling_and_records_it_on_the_order() {
    let mut h = harness();
    enable_auto(&mut h, 50.0, None);

    // 0.09 RLT. The first frame seeds the tracker from the minute close, so the
    // very first ceiling is already derived (0.045 at -50 %) instead of the
    // typed fallback.
    let events = feed(&mut h, 1_000_000, 90_000, 10);
    assert!(submissions(&events).is_empty(), "0.09 is above the ceiling");
    let tick = last_market(&events).expect("tick");
    assert_eq!(tick["autoPrice"], true);
    assert_eq!(tick["baseTargetPrice"], 0.1);
    assert!((tick["autoLevel"].as_f64().unwrap() - 0.09).abs() < 1e-6);
    assert!((tick["targetPrice"].as_f64().unwrap() - 0.045).abs() < 1e-6);

    // A bucket closes at the 15 s boundary and confirms the level at 0.09.
    let events = feed(&mut h, 1_020_000, 90_000, 10);
    let tick = last_market(&events).expect("tick");
    assert!((tick["autoLevel"].as_f64().unwrap() - 0.09).abs() < 1e-6);
    assert!((tick["targetPrice"].as_f64().unwrap() - 0.045).abs() < 1e-6);

    // An accident at 0.04 is under that ceiling: buy, and the intent records
    // the derived ceiling rather than the typed 0.1.
    let events = feed(&mut h, 1_035_000, 40_000, 10);
    let intents = submissions(&events);
    assert_eq!(intents.len(), 1, "the accident is inside the auto ceiling");
    assert!(
        (intents[0].target_price - 0.045).abs() < 1e-6,
        "intent must carry the derived ceiling, got {}",
        intents[0].target_price
    );
    assert_eq!(
        h.engine.runtime_snapshot(&h.store)[ITEM]
            .get("effectiveTargetPrice")
            .and_then(|value| value.as_f64()),
        Some(0.045)
    );
}

#[test]
fn an_accident_under_the_ceiling_never_moves_the_level() {
    let mut h = harness();
    enable_auto(&mut h, 50.0, None);
    feed(&mut h, 1_000_000, 90_000, 10);
    feed(&mut h, 1_015_000, 90_000, 10);

    // Two minutes of the same accident price, frame after frame. It is bought
    // once (the buy removes the listing upstream, but this mock keeps quoting
    // it), and the level must stay at 0.09 the whole time.
    for step in 0..9 {
        let at = 1_030_000 + step * 15_000;
        // Two frames per bucket so the accident actually holds for half of it;
        // a single frame at the bucket start only covers the first 5 s and the
        // median correctly keeps the old level.
        feed(&mut h, at, 40_000, 10);
        let events = feed(&mut h, at + 7_000, 40_000, 10);
        if let Some(tick) = last_market(&events) {
            let level = tick["autoLevel"].as_f64().expect("level");
            assert!(
                (level - 0.09).abs() < 0.01,
                "level moved to {level} on a passing accident"
            );
            // The current accident bucket has not closed on the first frame
            // after the accident appeared, so `pending` only turns true once a
            // bucket containing it has been reduced to its median.
            if step > 0 {
                assert_eq!(
                    tick["autoPending"], true,
                    "the print is waiting, not accepted"
                );
            }
            assert!(
                (tick["targetPrice"].as_f64().unwrap() - 0.045).abs() < 1e-6,
                "ceiling must stay put while the accident is pending"
            );
        }
    }
}

#[test]
fn a_crash_the_engine_could_not_buy_reprises_after_the_regime_window() {
    let mut h = harness();
    enable_auto(&mut h, 50.0, None);
    feed(&mut h, 1_000_000, 90_000, 10);
    feed(&mut h, 1_015_000, 90_000, 10);

    // Make the engine unable to act, the way a failure backoff does. A cheap
    // price it cannot buy must not reprice the target immediately.
    {
        let runtime = h.engine.runtime_for(ITEM, 10);
        runtime.blocked_until = 1_120_000;
    }
    let mut at = 1_030_000;
    while at < 1_100_000 {
        feed(&mut h, at, 40_000, 10);
        let events = feed(&mut h, at + 7_000, 40_000, 10);
        at += 15_000;
        assert!(
            submissions(&events).is_empty(),
            "a blocked engine must not buy the crash either"
        );
        if let Some(tick) = last_market(&events)
            && let Some(level) = tick["autoLevel"].as_f64()
        {
            assert!(
                (level - 0.09).abs() < 0.01,
                "a blocked engine must not reprice, got {level}"
            );
        }
    }

    // Backoff over, the price is still there: the regime window has passed, so
    // this really is the new level. The first frame buys the cheap listing and
    // goes in flight (that is the feature working); settlement then lets the
    // next bucket close and reprice.
    let events = feed(&mut h, 1_130_000, 40_000, 10);
    let intents = submissions(&events);
    assert_eq!(intents.len(), 1, "a recovered engine buys the crash price");
    accept(&mut h, intents[0], "crash-order", 1_130_000);

    let events = feed(&mut h, 1_145_000, 40_000, 10);
    let tick = last_market(&events).expect("tick");
    assert!(
        (tick["autoLevel"].as_f64().unwrap() - 0.04).abs() < 1e-6,
        "regime change must be accepted after the window"
    );
    let events = feed(&mut h, 1_160_000, 40_000, 10);
    let tick = last_market(&events).expect("tick");
    assert!((tick["targetPrice"].as_f64().unwrap() - 0.02).abs() < 1e-6);
}

#[test]
fn the_optional_cap_lowers_the_derived_ceiling() {
    let mut h = harness();
    enable_auto(&mut h, 50.0, Some(0.03));
    feed(&mut h, 1_000_000, 90_000, 10);
    let events = feed(&mut h, 1_020_000, 90_000, 10);
    let tick = last_market(&events).expect("tick");
    assert_eq!(tick["targetPrice"], 0.03);
    assert_eq!(tick["autoPriceCap"], 0.03);

    // 0.03 exactly is at the cap: buyable; 0.031 is above it: skipped.
    let events = feed(&mut h, 1_035_000, 31_000, 10);
    assert!(submissions(&events).is_empty(), "above the cap");
    let events = feed(&mut h, 1_050_000, 30_000, 10);
    assert_eq!(submissions(&events).len(), 1, "at the cap is inside");
}

#[test]
fn a_sparse_feed_still_moves_the_level() {
    let mut h = harness();
    enable_auto(&mut h, 40.0, None);
    feed(&mut h, 1_000_000, 90_000, 10);
    feed(&mut h, 1_020_000, 90_000, 10);

    // Frames 20 s apart: each lands in a different bucket, so the close-time
    // dwell promotion is the only thing that can adopt a price here. A slow
    // miner quoted once a minute must not keep its boot level forever.
    feed(&mut h, 1_040_000, 120_000, 10);
    feed(&mut h, 1_060_000, 120_000, 10);
    feed(&mut h, 1_080_000, 120_000, 10);
    let events = feed(&mut h, 1_100_000, 120_000, 10);
    let tick = last_market(&events).expect("tick");
    let level = tick["autoLevel"].as_f64().expect("level");
    assert!(
        (0.115..=0.12).contains(&level),
        "the level must follow a sparse feed, got {level}"
    );
    let ceiling = tick["targetPrice"].as_f64().expect("ceiling");
    assert!(
        // One bucket of lag is by design: this frame was decided against the
        // level that existed before its own observation.
        (0.065..=0.072).contains(&ceiling),
        "the ceiling follows the level, got {ceiling}"
    );
}

#[test]
fn switching_auto_off_restores_the_stored_ceiling() {
    let mut h = harness();
    enable_auto(&mut h, 50.0, None);
    feed(&mut h, 1_000_000, 90_000, 10);
    feed(&mut h, 1_020_000, 90_000, 10);

    let mut config = h.store.find_config(ITEM).cloned().expect("target");
    config.auto_price = false;
    h.store.upsert_config(config, None);
    h.store.flush().expect("flush");

    let events = feed(&mut h, 1_035_000, 40_000, 10);
    let tick = last_market(&events).expect("tick");
    assert_eq!(tick["targetPrice"], 0.1, "fallback ceiling comes back");
    assert_eq!(tick["autoPrice"], false);
    assert!(
        tick["autoLevel"].is_null(),
        "tracker is cleared when parked"
    );
}

#[test]
fn hydrated_auto_level_resumes_the_ceiling_without_a_frame() {
    let mut h = harness();
    let config = enable_auto(&mut h, 40.0, None);
    h.store
        .save_market_snapshot(&crate::model::MarketSnapshot {
            item_id: config.item_id.clone(),
            last_price: Some(0.09),
            last_stock: Some(10),
            allowed_price_min: None,
            allowed_price_max: None,
            allowed_at: None,
            item_type: Some("miner".into()),
            auto_level: Some(0.09),
            auto_level_at: Some(1_000_000),
            seen_at: 1_000_000,
        })
        .expect("snapshot");

    let restored = h.engine.hydrate_market(&h.store).expect("hydrate");
    assert_eq!(restored, 1);
    let runtime = h.engine.runtime_snapshot(&h.store);
    let item = &runtime[ITEM];
    assert!((item["autoLevel"].as_f64().unwrap() - 0.09).abs() < 1e-9);
    assert!((item["effectiveTargetPrice"].as_f64().unwrap() - 0.054).abs() < 1e-6);
}

#[test]
fn a_disabled_target_pays_nothing_and_keeps_the_old_wire_shape() {
    let mut h = harness();
    let events = feed(&mut h, 1_000_000, 90_000, 10);
    let tick = last_market(&events).expect("tick");
    assert_eq!(tick["autoPrice"], false);
    assert_eq!(tick["targetPrice"], 0.1);
    assert_eq!(tick["baseTargetPrice"], 0.1);
    assert!(tick["autoLevel"].is_null());
    let runtime = h.engine.runtime_snapshot(&h.store);
    assert_eq!(runtime[ITEM]["effectiveTargetPrice"], 0.1);
}

#[test]
fn captures_one_tick_per_handled_frame_when_enabled() {
    let mut h = harness();
    // Capture is opt-in; a worker that never asked for it keeps no buffer.
    assert!(h.engine.take_ticks().is_empty());

    h.engine.set_tick_capture(true);
    feed(&mut h, 1_000_000, 90_000, 10);
    let ticks = h.engine.take_ticks();
    assert_eq!(ticks.len(), 1);
    assert_eq!(ticks[0].item_id, ITEM);
    assert_eq!(ticks[0].at, 1_000_000);
    assert!((ticks[0].price - 0.09).abs() < 1e-12);
    assert_eq!(ticks[0].stock, 10);
    assert_eq!(ticks[0].total_count, None);
    assert!(ticks[0].healthy, "live mode with nothing in flight can act");
    assert!((ticks[0].base_target - 0.1).abs() < 1e-12);
    assert!(!ticks[0].auto_price);
    assert_eq!(ticks[0].discount_pct, 40.0);
    assert_eq!(ticks[0].cap, None);

    // A frame that never matched a target is not captured: the replay only
    // needs the stream the decision path actually saw.
    h.now.store(1_000_001, Ordering::SeqCst);
    h.engine.handle_frame(
        &mut h.store,
        &frame("65aa0001d3e4f5061728394a", 90_000, 10),
        1_000_001,
        true,
    );
    assert!(h.engine.take_ticks().is_empty());
}

#[test]
fn captured_ticks_carry_the_auto_config_of_that_frame() {
    let mut h = harness();
    enable_auto(&mut h, 35.0, Some(0.2));
    h.engine.set_tick_capture(true);
    feed(&mut h, 1_000_000, 90_000, 10);
    let ticks = h.engine.take_ticks();
    assert_eq!(ticks.len(), 1);
    assert!(ticks[0].auto_price);
    assert_eq!(ticks[0].discount_pct, 35.0);
    assert_eq!(ticks[0].cap, Some(0.2));
}
