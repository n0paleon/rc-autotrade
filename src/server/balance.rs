//! Wallet balance read and its manual refresh trigger.

use std::sync::Arc;

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use serde_json::json;

use super::AppState;
use super::auth::Auth;

pub(super) async fn balance_view(_auth: Auth, State(state): State<Arc<AppState>>) -> Response {
    Json(json!({
        "ok": true,
        "balance": state.balance.snapshot_json(),
    }))
    .into_response()
}

pub(super) async fn refresh_balance_endpoint(
    _auth: Auth,
    State(state): State<Arc<AppState>>,
) -> Response {
    state
        .logger
        .debug("balance", "manual balance refresh requested from the deck");
    let balance = crate::runtime::refresh_balance(&state, "manual").await;
    Json(json!({
        "ok": true,
        "balance": balance.to_json(),
    }))
    .into_response()
}
