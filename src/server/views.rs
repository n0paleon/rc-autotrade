//! Read-only views derived from the store, engine and sidecar services.

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::Query;
use axum::response::{IntoResponse, Response};
use axum::{Json, extract::State};
use serde_json::{Value, json};

use super::AppState;
use super::auth::Auth;
use crate::benchmark;
use crate::clock::now_ms;
use crate::constants::{APP_NAME, APP_VERSION, LOOT_LOG_PAGE_SIZE, Limits, STATE_HISTORY_LIMIT};
use crate::engine::Engine;
use crate::lock::lock;
use crate::store::Store;

impl AppState {
    /// Full per-target view, complete price series included.
    pub fn configs_view(&self, store: &Store, engine: &Engine) -> Vec<Value> {
        self.configs_view_limited(store, engine, None)
    }

    /// Per-target view with each target's price series cut to its newest
    /// `history_limit` points before serialisation.
    ///
    /// The deck boot snapshot, every config mutation response and the config
    /// broadcast use the limited form: a full 24 h series per target is
    /// `CONFIGS_MAX × PRICE_HISTORY_LIMIT` points, and building that JSON while
    /// holding the store + engine guards stalls the market frame path.
    pub fn configs_view_limited(
        &self,
        store: &Store,
        engine: &Engine,
        history_limit: Option<usize>,
    ) -> Vec<Value> {
        let mut runtime = engine.runtime_snapshot_limited(store, history_limit);
        let mut runtime_entries = runtime.as_object_mut();
        store
            .state
            .configs
            .iter()
            .map(|config| {
                let mut value = serde_json::to_value(config).unwrap_or(Value::Null);
                if let Some(object) = value.as_object_mut() {
                    let key = config.item_id.to_ascii_lowercase();
                    // Move the entry out of the temporary map instead of
                    // cloning the whole history for every target on each view.
                    let entry = runtime_entries
                        .as_mut()
                        .and_then(|entries| entries.remove(&key))
                        .unwrap_or(Value::Null);
                    object.insert("runtime".to_string(), entry);
                }
                value
            })
            .collect()
    }

    /// Rolling order-pipeline benchmark rebuilt from the loot log.
    ///
    /// The read-only replica serves this: it is the only part of the snapshot
    /// that touches SQLite, and keeping it off the writer means the frame path
    /// never waits for it.
    pub fn benchmark_snapshot(&self) -> Value {
        let now = now_ms();
        // `benchmark_samples` returns newest-first, so the Loot Log counter
        // can average the newest 30 orders straight from this slice — no
        // separate time-bounded query is needed any more.
        // A failed read is logged rather than silently reported as "no orders":
        // the rest of the snapshot still has to ship.
        let samples = match self.read_db.benchmark_samples(benchmark::CAPACITY) {
            Ok(samples) => samples,
            Err(message) => {
                self.logger
                    .warn("benchmark", format!("benchmark read failed: {message}"));
                Vec::new()
            }
        };
        let mut snapshot = benchmark::snapshot(&samples, now);
        snapshot["recent"] = benchmark::recent(&samples, benchmark::RECENT_ORDERS);
        snapshot
    }

    pub fn snapshot(&self, store: &Store, engine: &Engine) -> Value {
        self.snapshot_with(store, engine, false)
    }

    /// Lighter variant for the boot/resync HTTP response. WebSocket snapshots
    /// and backups keep the full series: they have no HTTP deadline to beat.
    pub fn compact_snapshot(&self, store: &Store, engine: &Engine) -> Value {
        self.snapshot_with(store, engine, true)
    }

    fn snapshot_with(&self, store: &Store, engine: &Engine, compact: bool) -> Value {
        let now = now_ms();
        let gateway = match lock(&self.gateway).as_ref() {
            Some(handle) => handle.stats_json(),
            None => json!({
                "status": "idle",
                "connectedAt": null,
                "lastMessageAt": null,
                "lastError": null,
                "attempts": 0,
                "reconnects": 0,
                "disconnects": 0,
                "eventCount": 0,
                "marketEventCount": 0,
                "parseErrors": 0,
                "commands": [],
                "upstream": super::router::upstream_host(&self.config.ws_url),
                "uptimeMs": 0,
                "lastPingMs": null,
                "connectionLog": [],
            }),
        };
        let latency = lock(&self.latency).snapshot();
        let pending = engine.pending_snapshot();

        json!({
            "now": now,
            "name": APP_NAME,
            "version": APP_VERSION,
            "startedAt": self.started_at,
            "uptimeMs": now - self.started_at,
            "worker": {
                "host": self.config.host,
                "port": self.actual_port(),
                "mock": self.config.mock,
                "logLevel": self.config.log_level,
            },
            "gateway": gateway,
            "session": store.session_status(),
            "balance": self.balance.snapshot_json(),
            "latency": latency,
            "benchmark": self.benchmark_snapshot(),
            "keepalive": self
                .keepalive_service()
                .map(|service| service.stats_json())
                .unwrap_or(Value::Null),
            "system": lock(&self.system).snapshot(),
            "settings": store.state.settings,
            // The compact path must not serialise a full 24 h series per target
            // only to throw the older points away afterwards.
            "configs": self.configs_view_limited(
                store,
                engine,
                compact.then_some(STATE_HISTORY_LIMIT),
            ),
            "stats": store.state.stats,
            "report": store.report_view(),
            // Saved rule + sort per table, and the field catalogue for the
            // tables the worker evaluates. The deck restores its filter bars
            // from here on every boot, so a reload never retypes a rule.
            "filters": &store.state.filters,
            "filterSchema": super::filters::filter_schema(),
            "history": store
                .state
                .history
                .iter()
                .take(LOOT_LOG_PAGE_SIZE)
                .map(|entry| entry.lite())
                .collect::<Vec<_>>(),
            "historyTotal": store.state.history_total,
            "pending": pending,
            "workerTokenPreview": store.state.worker_token_preview,
            "accessKeyPinned": !self.config.worker_token.is_empty(),
            "limits": {
                "delayMin": Limits::DELAY_MIN,
                "delayMax": Limits::DELAY_MAX,
                "qtyMax": Limits::QTY_MAX,
                "configsMax": Limits::CONFIGS_MAX,
                "ordersPerMinuteMax": Limits::ORDERS_PER_MINUTE_MAX,
            },
        })
    }
}

pub(super) async fn state_view(
    _auth: Auth,
    State(state): State<Arc<AppState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    // `compact=1` trims the per-target price series. Omitting the parameter (or
    // sending `compact=0`) keeps the full snapshot for API consumers that need
    // the complete history in one call.
    let compact = params
        .get("compact")
        .is_some_and(|value| !matches!(value.as_str(), "0" | "false" | "no"));
    let mut body = if compact {
        current_compact_snapshot(&state)
    } else {
        current_snapshot(&state)
    };
    body["ok"] = Value::Bool(true);
    Json(body).into_response()
}

/// Full snapshot: every target's complete price series.
///
/// Only the explicit non-compact `GET /api/state` needs this. Sockets and
/// internal broadcasts use [`current_compact_snapshot`].
pub(super) fn current_snapshot(state: &AppState) -> Value {
    let store = lock(&state.store);
    let engine = lock(&state.engine);
    state.snapshot(&store, &engine)
}

/// Bounded snapshot for control sockets: the same payload, with each target's
/// price series cut to its newest [`STATE_HISTORY_LIMIT`] points before it is
/// serialised.
pub(super) fn current_compact_snapshot(state: &AppState) -> Value {
    let store = lock(&state.store);
    let engine = lock(&state.engine);
    state.compact_snapshot(&store, &engine)
}

pub(super) fn gateway_snapshot(state: &AppState) -> Option<Value> {
    lock(&state.gateway)
        .as_ref()
        .map(|gateway| gateway.stats_json())
}

pub(super) fn system_snapshot(state: &AppState) -> Value {
    lock(&state.system).snapshot()
}

pub(super) fn latency_snapshot(state: &AppState) -> Value {
    lock(&state.latency).snapshot()
}

pub(super) fn benchmark_snapshot(state: &AppState) -> Value {
    state.benchmark_snapshot()
}
