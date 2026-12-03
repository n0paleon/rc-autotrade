//! Market floor guard on the frame path: the engine must stop opening orders
//! once the tracked market level falls under the operator's minimum, and the
//! deck must be able to see that it did.

use super::*;

const ITEM: &str = "6319f7baa8ce530569ed16b9";
const ITEM_ID_UPPER: &str = "6319F7BAA8CE530569ED16B9";

fn set_floor(h: &mut Harness, floor: Option<f64>) {
    let mut config = h.store.find_config(ITEM).cloned().expect("harness target");
    config.min_market_price = floor;
    h.store.upsert_config(config, None);
    h.store.flush().expect("flush target");
}

fn set_target(h: &mut Harness, target: f64) {
    let mut config = h.store.find_config(ITEM).cloned().expect("harness target");
    config.target_price = target;
    h.store.upsert_config(config, None);
    h.store.flush().expect("flush target");
}

fn frame(price_raw: i64, quantity: i64) -> Value {
    json!({
        "cmd": "marketplace_orders_update",
        "value": {
            "item_id": ITEM_ID_UPPER,
            "currency": "RLT",
            "item_type": "miner",
            "data": { "list": [{ "price": price_raw, "quantity": quantity }] }
        }
    })
}

fn feed(h: &mut Harness, at: i64, price_raw: i64, quantity: i64) -> Vec<EngineEvent> {
    h.now.store(at, Ordering::SeqCst);
    h.engine
        .handle_frame(&mut h.store, &frame(price_raw, quantity), at, true)
}

fn last_market(events: &[EngineEvent]) -> Option<Value> {
    events.iter().rev().find_map(|event| match event {
        EngineEvent::Market(tick) => serde_json::to_value(tick.as_ref()).ok(),
        _ => None,
    })
}

#[test]
fn a_market_under_the_floor_stops_buys_and_marks_the_card() {
    let mut h = harness();
    // Level 0.09 would be a valid buy zone for a 0.1 target, but the operator
    // set the minimum allowed market at 0.12.
    set_floor(&mut h, Some(0.12));

    let events = feed(&mut h, 1_000_000, 90_000, 10);
    assert!(
        submissions(&events).is_empty(),
        "no order while the market is under the floor"
    );
    let tick = last_market(&events).expect("tick");
    assert_eq!(tick["minMarketPrice"], 0.12);
    assert!((tick["marketLevel"].as_f64().unwrap() - 0.09).abs() < 1e-9);
    assert_eq!(tick["atMarketFloor"], true);
    assert_eq!(tick["belowMarketFloor"], true);

    // Even an accident under the ceiling must not bypass the guard.
    feed(&mut h, 1_020_000, 90_000, 10);
    let events = feed(&mut h, 1_035_000, 40_000, 10);
    assert!(
        submissions(&events).is_empty(),
        "a falling market is exactly what the floor exists to avoid"
    );

    // The deck runtime view carries the same verdict.
    let runtime = h.engine.runtime_snapshot(&h.store);
    assert_eq!(runtime[ITEM]["minMarketPrice"], 0.12);
    assert_eq!(runtime[ITEM]["atMarketFloor"], true);
    assert_eq!(runtime[ITEM]["belowMarketFloor"], true);
}

#[test]
fn touching_the_floor_does_not_block_a_valid_buy() {
    let mut h = harness();
    // A ceiling under the frame price keeps the first frame from buying normally,
    // so the assertion is about the floor, not about 0.09 being cheap.
    set_target(&mut h, 0.05);
    set_floor(&mut h, Some(0.09));

    let events = feed(&mut h, 1_000_000, 90_000, 10);
    let tick = last_market(&events).expect("tick");
    assert_eq!(tick["atMarketFloor"], true, "the level reached the floor");
    assert_eq!(
        tick["belowMarketFloor"], false,
        "at the floor is still allowed"
    );
    assert!(
        submissions(&events).is_empty(),
        "0.09 is above the 0.1 ceiling"
    );

    // An accident under the ceiling is buyable because the market is *at* the
    // floor, not under it.
    let events = feed(&mut h, 1_015_000, 40_000, 10);
    assert_eq!(submissions(&events).len(), 1);
}

#[test]
fn a_market_above_the_floor_keeps_trading_normally() {
    let mut h = harness();
    set_floor(&mut h, Some(0.05));
    // 0.09 against the harness's 0.1 ceiling is an ordinary valid buy.
    let events = feed(&mut h, 1_000_000, 90_000, 10);
    assert_eq!(submissions(&events).len(), 1);
    assert_eq!(
        last_market(&events).expect("tick")["belowMarketFloor"],
        false
    );
}

#[test]
fn clearing_the_floor_restores_trading_under_the_old_level() {
    let mut h = harness();
    set_floor(&mut h, Some(0.12));
    feed(&mut h, 1_000_000, 90_000, 10);
    set_floor(&mut h, None);
    let events = feed(&mut h, 1_015_000, 40_000, 10);
    let tick = last_market(&events).expect("tick");
    assert!(tick["minMarketPrice"].is_null());
    assert_eq!(tick["belowMarketFloor"], false);
}
