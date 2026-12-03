//! Balance sync orchestration: session credentials in, deck broadcast out.

use std::sync::Arc;

use crate::balance::BalanceSnapshot;
use crate::lock::lock;
use crate::server::AppState;
use crate::session;

/// Reads the linked account's RLT balance and broadcasts the result.
///
/// A manual request with no linked session reports that error so the button
/// has an answer; the automatic tick stays quiet instead of repeating the same
/// warning every five minutes while the worker is unlinked.
pub async fn refresh_balance(state: &Arc<AppState>, trigger: &str) -> BalanceSnapshot {
    if state.config.mock {
        return state.balance.snapshot();
    }
    let credentials = {
        let store = lock(&state.store);
        session::credentials(&store.state.session)
    };
    if credentials.access_token.is_empty() {
        if trigger == "manual" {
            let snapshot = state.balance.clear("No Rollercoin session is linked.");
            state.broadcast("balance", snapshot.to_json());
            return snapshot;
        }
        return state.balance.snapshot();
    }

    state
        .balance
        .refresh(&credentials, trigger, |snapshot| {
            state.broadcast("balance", snapshot.to_json());
        })
        .await
}

/// Same read, but waits for a sync that is already using the previous token.
/// Session rotation uses this so the wallet converges on the new account now,
/// not at the next five-minute tick.
pub async fn refresh_balance_after_session_change(
    state: &Arc<AppState>,
    trigger: &str,
) -> BalanceSnapshot {
    if state.config.mock {
        return state.balance.snapshot();
    }
    let credentials = {
        let store = lock(&state.store);
        session::credentials(&store.state.session)
    };
    if credentials.access_token.is_empty() {
        let snapshot = state.balance.clear("No Rollercoin session is linked.");
        state.broadcast("balance", snapshot.to_json());
        return snapshot;
    }

    state
        .balance
        .refresh_after_session_change(&credentials, trigger, |snapshot| {
            state.broadcast("balance", snapshot.to_json());
        })
        .await
}

/// Fire-and-forget sync for session changes. The session handler should not
/// block its response on an upstream profile read.
pub fn spawn_balance_refresh(state: &Arc<AppState>, trigger: &'static str) {
    let state = state.clone();
    tokio::spawn(async move {
        refresh_balance(&state, trigger).await;
    });
}

/// Fire-and-forget sync for a replaced token. It waits for any read that
/// started under the old token, then reads again with the new one.
pub fn spawn_balance_refresh_after_session_change(state: &Arc<AppState>, trigger: &'static str) {
    // Bump the epoch now, not when the task first runs: a read that belongs to
    // the replaced token may still be waiting on the network.
    state.balance.invalidate_in_flight();
    let state = state.clone();
    tokio::spawn(async move {
        refresh_balance_after_session_change(&state, trigger).await;
    });
}
