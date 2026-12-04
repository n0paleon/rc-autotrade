//! Rule engine tests.
//!
//! The order-log evaluator is the `cel-interpreter` crate with a catalogue and
//! numeric normalization layered on top; the deck's tables have their own
//! evaluator (`ui/src/lib/cel.js`) and their own tests. These tests pin the
//! worker-side contract: validation, positions, normalization and the null
//! behaviour the CEL implementation gives us.

use serde_json::json;

use super::catalog::SortDir;
use super::log::{LOG_SCHEMA, margin_pct};
use super::table::{self, TableFilter};
use super::{ErrorKind, FilterError, FilterIssue, Program};
use crate::model::OrderEntry;

fn row(value: serde_json::Value) -> OrderEntry {
    serde_json::from_value(value).expect("test row decodes")
}

fn filled() -> OrderEntry {
    row(json!({
        "id": "o1",
        "orderId": "abc",
        "itemId": "item-1",
        "label": "Hashboard",
        "qty": 4,
        "requestedQty": 5,
        "stockAtTrigger": 8,
        "unitPrice": 0.08,
        "totalPrice": 0.32,
        "targetPrice": 0.1,
        "profitRlt": 0.08,
        "status": "filled",
        "at": 1_000,
        "latencyMs": 850,
        "note": null,
        "message": null
    }))
}

fn failed_without_latency() -> OrderEntry {
    row(json!({
        "id": "o2",
        "itemId": "item-2",
        "label": "Server Rack",
        "qty": 0,
        "unitPrice": 0.0,
        "totalPrice": 0.0,
        "targetPrice": 0.1,
        "profitRlt": 0.0,
        "status": "failed",
        "at": 2_000,
        "message": "stock below minimum"
    }))
}

fn compiles(source: &str) -> Program {
    Program::compile(source, &LOG_SCHEMA)
        .unwrap_or_else(|error| panic!("rule should compile: {source}\n{error}"))
}

fn matches(source: &str, entry: &OrderEntry, now: i64) -> bool {
    compiles(source).evaluator(now).matches(entry)
}

#[test]
fn valid_rules_evaluate_over_the_log_fields() {
    let entry = filled();
    assert!(matches("status == \"filled\"", &entry, 5_000));
    // Integer literals are normalized to doubles, so arithmetic with the float
    // fields just works.
    assert!(matches(
        "qty + 1 > 2 && qty / 2 == 2 && qty * unitPrice > 0.3",
        &entry,
        5_000
    ));
    assert!(matches("marginPct >= 20", &entry, 5_000));
    assert!(matches(
        "label.lowerAscii().contains(\"hash\")",
        &entry,
        5_000
    ));
    assert!(matches(
        "label.size() == 9 && label.trim() == \"Hashboard\"",
        &entry,
        5_000
    ));
    assert!(matches("status in [\"filled\", \"failed\"]", &entry, 5_000));
    assert!(matches("at > now() - hours(24)", &entry, 61_000));
    assert!(matches("ageMs > 1000", &entry, 5_000));
    assert!(matches("true", &entry, 5_000));
    assert!(!matches("false", &entry, 5_000));
}

#[test]
fn line_breaks_are_whitespace() {
    let entry = filled();
    assert!(matches(
        "status == \"filled\"\n  && profitRlt > 0.05\n  && label.contains(\"Hash\")",
        &entry,
        5_000
    ));
    Program::compile_loose("runtime.lastPrice\n  > effectiveTargetPrice").expect("valid syntax");

    // The parser reports a line/column pair; the validator maps it back to the
    // character position in the original (newline-preserving) source.
    let source = "status == \"filled\"\n&& profitRTL > 1";
    let error = Program::compile(source, &LOG_SCHEMA).unwrap_err();
    assert_eq!(error.kind, ErrorKind::UnknownField);
    assert_eq!(error.position, 22);
}

#[test]
fn null_fields_do_not_match_a_comparison() {
    let entry = failed_without_latency();
    assert!(!matches("latencyMs > 500", &entry, 5_000));
    // CEL reports a comparison against null as an error; the worker reads that
    // as "this row does not match", so an OR cannot rescue the row. A saved
    // rule that wants that behaviour must guard the nullable field explicitly.
    assert!(!matches(
        "marginPct >= 20 || status == \"failed\"",
        &entry,
        5_000
    ));
    assert!(matches(
        "(marginPct != null && marginPct >= 20) || status == \"failed\"",
        &entry,
        5_000
    ));
    assert!(matches("marginPct == null", &entry, 5_000));
}

#[test]
fn a_saved_rule_is_rejected_when_it_cannot_be_true_or_false() {
    let error = Program::compile("qty", &LOG_SCHEMA).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Type);
    assert_eq!(error.position, 0);

    let error = Program::compile("label > 5", &LOG_SCHEMA).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Type);
    assert!(error.message.contains("compared") || error.message.contains("operator"));
}

#[test]
fn unknown_fields_and_functions_point_at_their_identifier() {
    let error = Program::compile("profitRTL > 1", &LOG_SCHEMA).unwrap_err();
    assert_eq!(error.kind, ErrorKind::UnknownField);
    assert_eq!(error.position, 0);
    assert!(error.message.contains("profitRTL"));

    let error = Program::compile("status == filled", &LOG_SCHEMA).unwrap_err();
    assert_eq!(error.kind, ErrorKind::UnknownField);
    assert_eq!(error.position, 10);

    let error = Program::compile("label.foo()", &LOG_SCHEMA).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Method);
    assert_eq!(error.position, 6);

    let error = Program::compile("foo(1)", &LOG_SCHEMA).unwrap_err();
    assert_eq!(error.kind, ErrorKind::UnknownFunction);
    assert_eq!(error.position, 0);
}

#[test]
fn parse_errors_are_syntax_errors_with_a_position() {
    for source in ["profitRlt >", "profitRlt > 2 &&", "(profitRlt > 2"] {
        let error = Program::compile(source, &LOG_SCHEMA).unwrap_err();
        assert_eq!(error.kind, ErrorKind::Syntax, "{source}");
        assert!(
            error.position <= source.chars().count(),
            "position {} is past the end of {source}",
            error.position
        );
        assert!(!error.message.is_empty());
    }
}

#[test]
fn the_remainder_operator_is_rejected_with_a_targeted_message() {
    let error = Program::compile("qty % 2 == 0", &LOG_SCHEMA).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Type);
    assert_eq!(error.position, 4);
    assert!(error.message.contains('%'));
}

#[test]
fn empty_and_overlong_rules_are_rejected_before_parsing() {
    for source in ["", "   ", "\n\t "] {
        let error = Program::compile(source, &LOG_SCHEMA).unwrap_err();
        assert_eq!(error.kind, ErrorKind::Syntax);
        assert_eq!(error.position, 0);
    }
    let source = "a".repeat(super::MAX_RULE_CHARS + 1);
    let error = Program::compile_loose(&source).unwrap_err();
    assert_eq!(error.kind, ErrorKind::TooLong);
    assert_eq!(error.position, super::MAX_RULE_CHARS);
}

#[test]
fn loose_compilation_accepts_unknown_fields_but_not_broken_syntax() {
    Program::compile_loose("runtime.lastPrice > effectiveTargetPrice").expect("valid syntax");
    assert!(Program::compile_loose("runtime.lastPrice >").is_err());
    // The deck's tables may use `%`; the worker only checks their syntax.
    Program::compile_loose("qty % 2 == 0").expect("the deck validates the rest");
}

#[test]
fn the_rule_reports_the_fields_it_reads() {
    let program = compiles("profitRlt > 0 && label.contains(\"Hash\")");
    let mut fields = program.fields().to_vec();
    fields.sort();
    assert_eq!(fields, ["label", "profitRlt"]);
    assert_eq!(
        program.source(),
        "profitRlt > 0 && label.contains(\"Hash\")"
    );
}

#[test]
fn the_log_catalogue_reports_a_stable_row() {
    let entry = filled();
    assert_eq!(margin_pct(&entry), Some(20.0));
    let failed = failed_without_latency();
    assert_eq!(margin_pct(&failed), None);
    assert!(matches("marginPct == null", &failed, 5_000));
    assert!(matches("message.contains(\"stock\")", &failed, 5_000));
    assert!(!matches("orderId != null", &failed, 5_000));
    assert!(matches("orderId != null", &entry, 5_000));
}

#[test]
fn every_sort_column_is_a_known_field_and_unique() {
    let mut keys = std::collections::BTreeSet::new();
    for column in LOG_SCHEMA.sort {
        assert!(
            keys.insert(column.key),
            "duplicate sort column {:?}",
            column.key
        );
        assert!(
            LOG_SCHEMA.field(column.key).is_some(),
            "sort column {:?} is not a field",
            column.key
        );
    }
    let default = LOG_SCHEMA.default_sort.expect("the log has a default sort");
    assert!(LOG_SCHEMA.sort_column(default.key).is_some());
}

#[test]
fn validation_owns_the_log_catalogue_and_passes_other_tables_through() {
    let log = table::validate(
        "order-log",
        TableFilter {
            expression: "profitRTL > 1".into(),
            ..Default::default()
        },
    )
    .unwrap_err();
    assert_eq!(log.field, "expression");
    assert_eq!(log.kind, Some(ErrorKind::UnknownField));
    assert_eq!(log.position, 0);

    let fleet = table::validate(
        "target-fleet",
        TableFilter {
            expression: "runtime.lastPrice > effectiveTargetPrice".into(),
            sort_key: Some("report.profitRlt".into()),
            sort_dir: Some(SortDir::Desc),
        },
    )
    .expect("the deck owns the fleet catalogue");
    assert_eq!(fleet.sort_key.as_deref(), Some("report.profitRlt"));
    assert_eq!(fleet.sort_dir, Some(SortDir::Desc));

    let broken = table::validate(
        "target-fleet",
        TableFilter {
            expression: "runtime.lastPrice >".into(),
            ..Default::default()
        },
    )
    .unwrap_err();
    assert_eq!(broken.kind, Some(ErrorKind::Syntax));
}

#[test]
fn validation_rejects_unknown_tables_and_bad_sorts() {
    let unknown = table::validate("nope", TableFilter::default()).unwrap_err();
    assert_eq!(unknown.field, "table");

    let bad_key = table::validate(
        "order-log",
        TableFilter {
            sort_key: Some("bogus".into()),
            sort_dir: Some(SortDir::Asc),
            ..Default::default()
        },
    )
    .unwrap_err();
    assert_eq!(bad_key.field, "sortKey");

    let missing_dir = table::validate(
        "order-log",
        TableFilter {
            sort_key: Some("profitRlt".into()),
            ..Default::default()
        },
    )
    .unwrap_err();
    assert_eq!(missing_dir.field, "sortDir");

    let natural = table::validate(
        "order-log",
        TableFilter {
            sort_key: Some("   ".into()),
            sort_dir: Some(SortDir::Desc),
            expression: "  status == \"filled\"  ".into(),
        },
    )
    .expect("natural order is valid");
    assert_eq!(natural.sort_key, None);
    assert_eq!(natural.sort_dir, None);
    assert_eq!(natural.expression, "status == \"filled\"");
}

#[test]
fn filter_issues_stay_attached_to_the_rule_error() {
    let error = FilterError::syntax(4, "boom");
    let issue = FilterIssue::from(error);
    assert_eq!(issue.field, "expression");
    assert_eq!(issue.kind, Some(ErrorKind::Syntax));
    assert_eq!(issue.position, 4);
}
