//! Saved per-table rules and sorts (`/api/filters`).
//!
//! The rule itself is validated by [`crate::filter::validate`]: the order-log
//! rule against the full field catalogue (the worker runs it), the fleet and
//! profit rules against their syntax only (the deck owns their catalogues).
//! Saving is write-through and pushed to every open deck, so two tabs stay in
//! step and a reload or a worker restart restores the same view.

use std::collections::BTreeMap;
use std::sync::Arc;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

use super::AppState;
use super::auth::Auth;
use super::error::error_body;
use crate::filter::{self, FilterError, FilterIssue, TableFilter};
use crate::lock::lock;
use crate::validation::FieldErrors;

/// Field catalogues the deck renders in the rule editor.
pub(super) fn filter_schema() -> Value {
    json!({ "order-log": &crate::filter::LOG_SCHEMA })
}

pub(super) async fn get_filters(_auth: Auth, State(state): State<Arc<AppState>>) -> Response {
    let filters = lock(&state.store).state.filters.clone();
    Json(json!({
        "ok": true,
        "filters": filters,
        "filterSchema": filter_schema(),
    }))
    .into_response()
}

pub(super) async fn put_filter(
    _auth: Auth,
    State(state): State<Arc<AppState>>,
    Path(table): Path<String>,
    Json(body): Json<Value>,
) -> Response {
    if !filter::is_known_table(&table) {
        return error_body(StatusCode::NOT_FOUND, &format!("Unknown table `{table}`."));
    }
    let incoming: TableFilter = match serde_json::from_value(body) {
        Ok(filter) => filter,
        Err(error) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                &format!("That rule could not be read: {error}"),
            );
        }
    };
    let saved = match filter::validate(&table, incoming) {
        Ok(filter) => filter,
        Err(issue) => return filter_issue_response(issue),
    };

    let filters: BTreeMap<String, TableFilter> = {
        let mut store = lock(&state.store);
        if let Err(message) = store.save_table_filter(&table, saved.clone()) {
            state.logger.error("store", message);
            return error_body(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not save the rule.",
            );
        }
        store.state.filters.clone()
    };

    state.logger.debug_lazy("config", || {
        format!(
            "saved the {table} rule ({} characters, sort {:?} {:?})",
            saved.expression.chars().count(),
            saved.sort_key,
            saved.sort_dir
        )
    });
    state.broadcast(
        "filters",
        serde_json::to_value(&filters).unwrap_or(Value::Null),
    );
    Json(json!({ "ok": true, "filters": filters, "filter": saved })).into_response()
}

/// A `422` in the shape the deck's field errors expect, plus the rule position
/// so the editor can underline the exact character.
pub(super) fn filter_issue_response(issue: FilterIssue) -> Response {
    let mut fields = FieldErrors::new();
    fields.insert(issue.field.to_string(), issue.message.clone());
    let mut body = json!({
        "ok": false,
        "error": "That rule was not saved.",
        "fields": fields,
    });
    if let Some(kind) = issue.kind {
        body["kind"] = serde_json::to_value(kind).unwrap_or(Value::Null);
        body["position"] = json!(issue.position);
    }
    (StatusCode::UNPROCESSABLE_ENTITY, Json(body)).into_response()
}

/// A rule that failed to compile while serving the order log itself.
pub(super) fn rule_error_response(error: FilterError) -> Response {
    filter_issue_response(FilterIssue::from(error))
}
