//! CEL rules for the deck's tables.
//!
//! A rule is a boolean expression over one table's fields, for example
//! `status == "filled" && profitRlt > 0.05`. It filters rows; it never sorts
//! them (CEL has no ordering operator), so a table's sort is stored beside the
//! rule and controlled by its column headers.
//!
//! The rule language and every field name are documented in
//! `docs/filter-rules.md`. Two evaluators implement it, one per execution
//! environment:
//!
//! * this module, for the permanent order log, so a rule can filter the whole
//!   log instead of the rows the deck happens to have paged in. It uses the
//!   standard [`cel_interpreter`] crate, with the log's field catalogue and a
//!   numeric normalization layered on top (see `program.rs`);
//! * `ui/src/lib/cel.js`, for the target fleet and profit-by-product tables,
//!   whose rows are already in the browser and update on market frames.
//!
//! The deck-owned tables have their own field catalogues because the worker
//! never evaluates them; the deck validates their rules before saving, and the
//! worker only rejects syntax it can prove wrong.

mod catalog;
mod error;
mod log;
mod program;
mod table;

#[cfg(test)]
mod tests;

pub use catalog::{DefaultSort, FieldSpec, FieldType, SortColumn, SortDir, TableSchema};
pub use error::{ErrorKind, FilterError};
pub use log::{LOG_SCHEMA, margin_pct};
pub use program::{Evaluator, Program};
pub use table::{FilterIssue, TABLES, TableFilter, is_known_table, schema_for, validate};

/// Rules longer than this cannot be saved. A rule is evaluated per row, so the
/// cap is what keeps a hand-edited database from turning a page request into a
/// CPU loop.
pub(crate) const MAX_RULE_CHARS: usize = 2000;
