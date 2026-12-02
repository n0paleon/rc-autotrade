//! Raw tick capture storage: the table exists so a replay can see intra-minute
//! timing, so the round trip has to preserve every field the replay reads.

use super::*;
use crate::model::PriceTick;

fn tick(at: i64, price: f64) -> PriceTick {
    PriceTick {
        item_id: "6319f7baa8ce530569ed16b9".into(),
        at,
        price,
        stock: 10,
        total_count: Some(42),
        healthy: true,
        base_target: 0.1,
        auto_price: true,
        discount_pct: 40.0,
        cap: Some(0.25),
    }
}

#[test]
fn stores_ticks_and_reads_them_back_in_order() {
    let mut store = store("ticks");
    store.upsert_config(target("6319f7baa8ce530569ed16b9"), None);
    let ticks = vec![tick(1_000, 0.09), tick(2_000, 0.08), tick(3_000, 0.07)];
    store.append_price_ticks(&ticks).unwrap();

    let loaded = store
        .load_price_ticks("6319f7baa8ce530569ed16b9", 0)
        .unwrap();
    assert_eq!(loaded, ticks);

    // The replay window is a lower bound on `at`.
    let since = store
        .load_price_ticks("6319f7baa8ce530569ed16b9", 2_000)
        .unwrap();
    assert_eq!(since.len(), 2);
    assert_eq!(store.tick_item_ids(0).unwrap().len(), 1);

    // Upserting the same (item, at) replaces instead of duplicating: a retried
    // flush must not corrupt the stream.
    store.append_price_ticks(&[tick(2_000, 0.081)]).unwrap();
    let loaded = store
        .load_price_ticks("6319f7baa8ce530569ed16b9", 0)
        .unwrap();
    assert_eq!(loaded.len(), 3);
    assert_eq!(loaded[1].price, 0.081);
}

#[test]
fn prunes_ticks_outside_the_retention_window() {
    let store = store("ticks-prune");
    store
        .append_price_ticks(&[tick(1_000, 0.09), tick(5_000, 0.08), tick(9_000, 0.07)])
        .unwrap();
    let removed = store.prune_price_ticks(5_000).unwrap();
    assert_eq!(removed, 1);
    assert_eq!(
        store.tick_item_ids(0).unwrap(),
        vec!["6319f7baa8ce530569ed16b9"]
    );
    let left = store
        .load_price_ticks("6319f7baa8ce530569ed16b9", 0)
        .unwrap();
    assert_eq!(left.len(), 2);
}
