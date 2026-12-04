//! Persisted per-table rule and sort, plus the validation every save goes
//! through.
//!
//! Validation is split by ownership: the worker evaluates the order-log rule,
//! so it checks that rule against the full field catalogue; the fleet and
//! profit rules are evaluated by the deck, so their field names are checked
//! there and the worker only rejects syntax it can prove wrong.

use serde::{Deserialize, Serialize};

use super::catalog::{SortDir, TableSchema};
use super::error::ErrorKind;
use super::log::LOG_SCHEMA;
use super::program::Program;

/// Tables that accept a saved rule.
pub const TABLES: &[&str] = &["order-log", "target-fleet", "profit-by-product"];

pub fn is_known_table(table: &str) -> bool {
    TABLES.contains(&table)
}

/// The field catalogue for a table the worker evaluates.
///
/// `None` means the deck owns the catalogue (fleet, profit).
pub fn schema_for(table: &str) -> Option<&'static TableSchema> {
    match table {
        "order-log" => Some(&LOG_SCHEMA),
        _ => None,
    }
}

/// One table's saved rule and sort.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableFilter {
    #[serde(default)]
    pub expression: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sort_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sort_dir: Option<SortDir>,
}

impl TableFilter {
    pub fn is_empty(&self) -> bool {
        self.expression.is_empty() && self.sort_key.is_none()
    }
}

/// A rejected save, in the shape the API and the deck's field errors use.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FilterIssue {
    /// Which input to highlight (`expression`, `sortKey`, `sortDir`).
    pub field: &'static str,
    pub message: String,
    pub kind: Option<ErrorKind>,
    /// Character position inside the expression, when the issue is one.
    pub position: usize,
}

impl FilterIssue {
    fn field(field: &'static str, message: impl Into<String>) -> Self {
        Self {
            field,
            message: message.into(),
            kind: None,
            position: 0,
        }
    }
}

impl From<crate::filter::FilterError> for FilterIssue {
    fn from(error: crate::filter::FilterError) -> Self {
        Self {
            field: "expression",
            message: error.message,
            kind: Some(error.kind),
            position: error.position,
        }
    }
}

/// Trims and validates one table's rule/sort before it is stored.
///
/// A sort direction without a column is dropped instead of rejected: older
/// clients may send a stale direction, and "natural order" is a valid state.
pub fn validate(table: &str, mut filter: TableFilter) -> Result<TableFilter, FilterIssue> {
    if !is_known_table(table) {
        return Err(FilterIssue::field(
            "table",
            format!("Unknown table `{table}`."),
        ));
    }

    filter.expression = filter.expression.trim().to_string();
    if !filter.expression.is_empty() {
        match schema_for(table) {
            Some(schema) => {
                Program::compile(&filter.expression, schema)?;
            }
            None => {
                Program::compile_loose(&filter.expression)?;
            }
        }
    }

    match filter.sort_key.take() {
        Some(key) => {
            let key = key.trim().to_string();
            if key.is_empty() {
                filter.sort_dir = None;
                return Ok(filter);
            }
            if let Some(schema) = schema_for(table) {
                if schema.sort_column(&key).is_none() {
                    return Err(FilterIssue::field(
                        "sortKey",
                        format!("`{key}` is not a sortable column of the {}.", schema.title),
                    ));
                }
            } else if !is_client_sort_key(&key) {
                return Err(FilterIssue::field(
                    "sortKey",
                    format!("`{key}` is not a valid sort column."),
                ));
            }
            if filter.sort_dir.is_none() {
                return Err(FilterIssue::field(
                    "sortDir",
                    "Choose `asc` or `desc` for the sort column.",
                ));
            }
            filter.sort_key = Some(key);
        }
        None => filter.sort_dir = None,
    }
    Ok(filter)
}

/// Sort keys the deck owns: a short, inert identifier. It is later used as an
/// object key by the browser, never interpolated into SQL.
fn is_client_sort_key(key: &str) -> bool {
    (1..=48).contains(&key.chars().count())
        && key
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-'))
}
