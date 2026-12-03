use std::sync::{Arc, Mutex};

use serde_json::Value;

use rollercoin_worker::logger::Logger;
use rollercoin_worker::store::Store;
use rollercoin_worker::validation::SessionPatch;

use crate::{TOKEN, spawn_upstream, spawn_worker, temp_dir};

#[tokio::test]
async fn manual_balance_refresh_reads_the_profile_endpoint() {
    let dir = temp_dir();
    let upstream_calls = Arc::new(Mutex::new(0));
    let upstream = spawn_upstream(upstream_calls).await;

    // The worker hydrates the linked session from SQLite at boot, exactly like
    // a restarted deployment. The upstream profile route rejects anything but
    // this Bearer token.
    {
        let logger = Arc::new(Logger::new("error"));
        let mut store = Store::open(dir.clone(), logger).expect("store");
        store
            .apply_session_patch(SessionPatch {
                access_token: Some("linked-token".into()),
                cookie: Some("cf_clearance=abc".into()),
                ..Default::default()
            })
            .expect("session");
    }

    let base = spawn_worker(dir.clone(), upstream).await;
    let client = reqwest::Client::new();

    let unauthorized = client
        .get(format!("{base}/api/balance"))
        .send()
        .await
        .unwrap();
    assert_eq!(unauthorized.status(), 401);

    let initial: Value = client
        .get(format!("{base}/api/balance"))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(initial["ok"], true);
    assert_eq!(initial["balance"]["available"], false);

    let refreshed: Value = client
        .post(format!("{base}/api/balance/refresh"))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(refreshed["ok"], true);
    assert_eq!(refreshed["balance"]["available"], true);
    assert_eq!(refreshed["balance"]["rltRaw"], 1_035_346_630_i64);
    let rlt = refreshed["balance"]["rlt"]
        .as_f64()
        .expect("the deck receives the amount already scaled to RLT");
    assert!((rlt - 1035.34663).abs() < 1e-9, "got {rlt}");
    assert_eq!(refreshed["balance"]["autoIntervalMs"], 300_000);
    assert!(refreshed["balance"]["lastError"].is_null());
    assert_eq!(refreshed["balance"]["lastSource"], "manual");

    let readback: Value = client
        .get(format!("{base}/api/balance"))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(readback["balance"]["rltRaw"], 1_035_346_630_i64);
    assert_eq!(readback["balance"]["fetching"], false);

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn manual_balance_refresh_without_a_session_reports_why() {
    let dir = temp_dir();
    let upstream_calls = Arc::new(Mutex::new(0));
    let upstream = spawn_upstream(upstream_calls).await;
    let base = spawn_worker(dir.clone(), upstream).await;
    let client = reqwest::Client::new();

    let refreshed: Value = client
        .post(format!("{base}/api/balance/refresh"))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(refreshed["ok"], true);
    assert_eq!(refreshed["balance"]["available"], false);
    assert_eq!(refreshed["balance"]["fetching"], false);
    assert_eq!(
        refreshed["balance"]["lastError"],
        "No Rollercoin session is linked."
    );

    let _ = std::fs::remove_dir_all(&dir);
}
