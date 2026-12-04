use std::sync::{Arc, Mutex};

use serde_json::{Value, json};

use rollercoin_worker::logger::Logger;
use rollercoin_worker::store::{Store, make_entry, now_ms};

use crate::{ITEM_ID, TOKEN, spawn_upstream, spawn_worker, temp_dir};

/// Builds a `/api/history` URL from pairs, percent-encoding them the way the
/// deck's `URLSearchParams` does. `reqwest`'s `.query()` helper is behind a
/// feature this build does not enable.
fn history_url(base: &str, params: &[(&str, &str)]) -> String {
    let mut serializer = url::form_urlencoded::Serializer::new(String::new());
    serializer.extend_pairs(params);
    format!("{base}/api/history?{}", serializer.finish())
}

#[tokio::test]
async fn saved_rules_round_trip_through_the_api_and_validate() {
    let dir = temp_dir();
    let upstream_calls = Arc::new(Mutex::new(0));
    let upstream = spawn_upstream(upstream_calls).await;
    let base = spawn_worker(dir.clone(), upstream).await;
    let client = reqwest::Client::new();

    let unauthorized = client
        .get(format!("{base}/api/filters"))
        .send()
        .await
        .unwrap();
    assert_eq!(unauthorized.status(), 401);

    let empty: Value = client
        .get(format!("{base}/api/filters"))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(empty["ok"], true);
    assert_eq!(empty["filters"], json!({}));
    let fields = empty["filterSchema"]["order-log"]["fields"]
        .as_array()
        .expect("the order-log catalogue is published");
    assert!(
        fields.iter().any(|field| field["name"] == "profitRlt"),
        "the catalogue must name the profit field"
    );
    assert!(
        fields
            .iter()
            .any(|field| field["name"] == "marginPct" && field["nullable"] == true),
        "nullable fields are flagged for the editor"
    );
    let sort = empty["filterSchema"]["order-log"]["sort"]
        .as_array()
        .expect("the order-log sort columns are published");
    assert!(sort.iter().any(|column| column["key"] == "profitRlt"));

    // A valid rule is saved, echoed and pushed into the state snapshot.
    let saved: Value = client
        .put(format!("{base}/api/filters/order-log"))
        .bearer_auth(TOKEN)
        .json(&json!({
            "expression": "status == \"filled\" && profitRlt > 0.05",
            "sortKey": "profitRlt",
            "sortDir": "desc"
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(saved["ok"], true);
    assert_eq!(
        saved["filter"]["expression"],
        "status == \"filled\" && profitRlt > 0.05"
    );
    assert_eq!(saved["filters"]["order-log"]["sortKey"], "profitRlt");
    assert_eq!(saved["filters"]["order-log"]["sortDir"], "desc");

    let state: Value = client
        .get(format!("{base}/api/state?compact=1"))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        state["filters"]["order-log"]["expression"], "status == \"filled\" && profitRlt > 0.05",
        "a reload restores the saved rule from the snapshot"
    );
    assert_eq!(state["filterSchema"]["order-log"]["id"], "order-log");

    // The deck owns the fleet catalogue: an unknown name there is fine, a
    // broken syntax is not.
    let fleet: Value = client
        .put(format!("{base}/api/filters/target-fleet"))
        .bearer_auth(TOKEN)
        .json(&json!({
            "expression": "runtime.lastPrice <= effectiveTargetPrice",
            "sortKey": "report.profitRlt",
            "sortDir": "asc"
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        fleet["filters"]["target-fleet"]["sortKey"],
        "report.profitRlt"
    );

    // A rule the worker cannot evaluate is refused with its position, so the
    // deck can underline the mistake.
    let invalid = client
        .put(format!("{base}/api/filters/order-log"))
        .bearer_auth(TOKEN)
        .json(&json!({ "expression": "profitRTL > 1" }))
        .send()
        .await
        .unwrap();
    assert_eq!(invalid.status(), 422);
    let body: Value = invalid.json().await.unwrap();
    assert_eq!(body["kind"], "unknown-field");
    assert_eq!(body["position"], 0);
    assert!(
        body["fields"]["expression"]
            .as_str()
            .unwrap_or("")
            .contains("profitRTL")
    );
    // The saved rule did not change.
    let unchanged: Value = client
        .get(format!("{base}/api/filters"))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        unchanged["filters"]["order-log"]["expression"],
        "status == \"filled\" && profitRlt > 0.05"
    );

    let bad_sort = client
        .put(format!("{base}/api/filters/order-log"))
        .bearer_auth(TOKEN)
        .json(&json!({ "expression": "", "sortKey": "nope", "sortDir": "asc" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_sort.status(), 422);
    let body: Value = bad_sort.json().await.unwrap();
    assert!(body["fields"]["sortKey"].as_str().is_some());

    let missing_dir = client
        .put(format!("{base}/api/filters/order-log"))
        .bearer_auth(TOKEN)
        .json(&json!({ "expression": "", "sortKey": "profitRlt" }))
        .send()
        .await
        .unwrap();
    assert_eq!(missing_dir.status(), 422);

    let unknown_table = client
        .put(format!("{base}/api/filters/nope"))
        .bearer_auth(TOKEN)
        .json(&json!({ "expression": "true" }))
        .send()
        .await
        .unwrap();
    assert_eq!(unknown_table.status(), 404);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn the_order_log_accepts_a_rule_and_a_sort() {
    let dir = temp_dir();
    let upstream_calls = Arc::new(Mutex::new(0));

    // Seed six rows before the worker boots: profits 0.0 ..= 5.0.
    {
        let logger = Arc::new(Logger::new("error"));
        let mut store = Store::open(dir.clone(), logger).expect("store");
        let at = now_ms();
        for index in 0..6 {
            let mut entry = make_entry(
                &format!("o{index}"),
                ITEM_ID,
                if index % 2 == 0 { "Alpha" } else { "Beta" },
                if index % 2 == 0 { "filled" } else { "failed" },
                1,
                at + index,
            );
            entry.profit_rlt = index as f64;
            store.add_history(entry).expect("seed row");
        }
    }

    let upstream = spawn_upstream(upstream_calls).await;
    let base = spawn_worker(dir.clone(), upstream).await;
    let client = reqwest::Client::new();

    // A rule filters the whole log; `total` counts the matches, and paging
    // switches to offset.
    let first: Value = client
        .get(history_url(
            &base,
            &[
                ("limit", "2"),
                ("expr", "profitRlt >= 3"),
                ("sort", "profitRlt"),
                ("dir", "asc"),
            ],
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(first["ok"], true);
    assert_eq!(first["total"], 3);
    assert_eq!(first["entries"][0]["id"], "o3");
    assert_eq!(first["entries"][1]["id"], "o4");
    assert_eq!(first["hasMore"], true);
    assert_eq!(first["offset"], 0);

    let second: Value = client
        .get(history_url(
            &base,
            &[
                ("limit", "2"),
                ("offset", "2"),
                ("expr", "profitRlt >= 3"),
                ("sort", "profitRlt"),
                ("dir", "asc"),
            ],
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(second["entries"][0]["id"], "o5");
    assert_eq!(second["hasMore"], false);
    assert_eq!(second["total"], 3);
    assert_eq!(second["offset"], 2);

    // Sorting works without a rule too, and descending puts the newest first.
    let sorted: Value = client
        .get(history_url(
            &base,
            &[("limit", "2"), ("sort", "profitRlt"), ("dir", "desc")],
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(sorted["entries"][0]["id"], "o5");
    assert_eq!(sorted["entries"][1]["id"], "o4");

    // The existing text/status filters compose with a rule.
    let composed: Value = client
        .get(history_url(
            &base,
            &[
                ("expr", "profitRlt >= 2"),
                ("status", "filled"),
                ("limit", "10"),
            ],
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(composed["total"], 2, "Alpha/filled rows with profit >= 2");
    assert!(
        composed["entries"]
            .as_array()
            .unwrap()
            .iter()
            .all(|entry| entry["status"] == "filled")
    );

    // A broken rule is a 422 with the compile error attached, not an empty page.
    let broken = client
        .get(history_url(&base, &[("expr", "profitRlt >")]))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(broken.status(), 422);
    let body: Value = broken.json().await.unwrap();
    assert_eq!(body["kind"], "syntax");
    assert!(body["fields"]["expression"].as_str().is_some());

    let bad_sort = client
        .get(history_url(&base, &[("sort", "nope")]))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(bad_sort.status(), 400);

    let bad_dir = client
        .get(history_url(
            &base,
            &[("sort", "profitRlt"), ("dir", "sideways")],
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(bad_dir.status(), 400);

    let _ = std::fs::remove_dir_all(&dir);
}
