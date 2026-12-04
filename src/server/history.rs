//! Loot log pages, per-order detail and the reset endpoint.

use std::collections::HashMap;
use std::sync::Arc;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

use super::AppState;
use super::auth::Auth;
use super::error::error_body;
use super::filters::rule_error_response;
use crate::constants::{LOOT_LOG_MAX_PAGE_SIZE, LOOT_LOG_PAGE_SIZE, STATE_HISTORY_LIMIT};
use crate::filter::{LOG_SCHEMA, Program, SortDir};
use crate::lock::lock;
use crate::store::HistoryQuery;

pub(super) async fn history(
    _auth: Auth,
    State(state): State<Arc<AppState>>,
    Query(params): Query<HashMap<String, String>>,
) -> Response {
    let limit = params
        .get("limit")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(LOOT_LOG_PAGE_SIZE)
        .min(LOOT_LOG_MAX_PAGE_SIZE);
    let offset = params
        .get("offset")
        .and_then(|value| value.parse::<i64>().ok())
        .unwrap_or(0)
        .max(0);

    // A rule is sent by the deck's filter bar on every page request. It is
    // compiled here, before any row is read, so a broken rule costs one error
    // response instead of a full-table scan.
    let expression = params.get("expr").cloned().unwrap_or_default();
    let expression = expression.trim().to_string();
    let filter = if expression.is_empty() {
        None
    } else {
        match Program::compile(&expression, &LOG_SCHEMA) {
            Ok(program) => Some(Arc::new(program)),
            Err(error) => return rule_error_response(error),
        }
    };

    // Sorting is independent of the rule: the deck's column headers send a
    // column key, and only keys published in the schema reach the SQL layer.
    let sort = params
        .get("sort")
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let sort = match sort {
        Some(key) => {
            if LOG_SCHEMA.sort_column(&key).is_none() {
                return error_body(
                    StatusCode::BAD_REQUEST,
                    &format!("`{key}` is not a sortable column of the order log."),
                );
            }
            Some(key)
        }
        None => None,
    };
    let direction = params
        .get("dir")
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| !value.is_empty());
    let sort_dir = match direction.as_deref() {
        Some("asc") => Some(SortDir::Asc),
        Some("desc") => Some(SortDir::Desc),
        Some(other) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                &format!("Sort direction must be `asc` or `desc`, not `{other}`."),
            );
        }
        None => None,
    };

    let q = params.get("q").cloned().unwrap_or_default();
    let status = params.get("status").cloned().unwrap_or_default();
    let profit = params.get("profit").cloned().unwrap_or_default();
    // A plain page uses the in-memory row count; a filtered search still has to
    // count its matches.
    let total_hint = if q.trim().is_empty()
        && !matches!(status.as_str(), "filled" | "failed")
        && !matches!(profit.as_str(), "positive" | "negative")
    {
        Some(lock(&state.store).state.history_total)
    } else {
        None
    };
    let query = HistoryQuery {
        q,
        status,
        profit,
        limit: Some(limit),
        offset,
        before_at: params
            .get("beforeAt")
            .and_then(|value| value.parse::<i64>().ok())
            .unwrap_or(0),
        before_id: params.get("beforeId").cloned().unwrap_or_default(),
        total_hint,
        filter,
        sort,
        sort_dir,
    };

    // The page is read from the replica, so the scan never waits on — or
    // blocks — the writer that records a fill. An unfiltered page reports the
    // cached row count instead of counting the whole log.
    let page = {
        let read_db = state.read_db.clone();
        crate::blocking::run(move || read_db.history_page(query))
    };
    match page {
        Ok(page) => Json(json!({
            "ok": true,
            "entries": page.entries,
            "total": page.total,
            "limit": page.limit,
            "offset": page.offset,
            "hasMore": page.has_more,
        }))
        .into_response(),
        Err(message) => error_body(StatusCode::INTERNAL_SERVER_ERROR, &message),
    }
}

/// The two heavy JSON columns for one loot row.
///
/// The list endpoints stay lean on purpose (see `Store::order_detail`); the
/// detail modal calls this for the single entry it is showing.
pub(super) async fn history_detail(
    _auth: Auth,
    State(state): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> Response {
    let entry = {
        let read_db = state.read_db.clone();
        crate::blocking::run(move || read_db.order_detail(&id))
    };
    match entry {
        Ok(Some(entry)) => Json(json!({ "ok": true, "entry": entry })).into_response(),
        Ok(None) => error_body(StatusCode::NOT_FOUND, "Unknown order id."),
        Err(message) => error_body(StatusCode::INTERNAL_SERVER_ERROR, &message),
    }
}

pub(super) async fn report(_auth: Auth, State(state): State<Arc<AppState>>) -> Response {
    let store = lock(&state.store);
    Json(json!({ "ok": true, "report": store.report_view() })).into_response()
}

pub(super) async fn delete_history(_auth: Auth, State(state): State<Arc<AppState>>) -> Response {
    let (stats, report, configs, latency, benchmark) = {
        let mut store = lock(&state.store);
        store.reset_stats();
        let stats = store.state.stats;
        let report = store.report_view();
        let mut engine = lock(&state.engine);
        engine.reset_counters();
        let configs = state.configs_view_limited(&store, &engine, Some(STATE_HISTORY_LIMIT));
        drop(engine);
        let mut tracker = lock(&state.latency);
        tracker.reset();
        let latency = tracker.snapshot();
        let benchmark = state.benchmark_snapshot();
        (stats, report, configs, latency, benchmark)
    };

    state.logger.info(
        "stats",
        "lifetime stats, per-target winrates and loot log reset",
    );
    state.broadcast("stats", serde_json::to_value(stats).unwrap_or(Value::Null));
    state.broadcast(
        "report",
        serde_json::to_value(report).unwrap_or(Value::Null),
    );
    state.broadcast("latency", latency);
    state.broadcast("benchmark", benchmark);
    state.broadcast("configs", Value::Array(configs));
    state.broadcast("history-cleared", json!({}));
    Json(json!({ "ok": true, "stats": stats })).into_response()
}
