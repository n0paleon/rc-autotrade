//! The order-log table: its published field catalogue, sort columns and the
//! row-to-CEL-value adapter the worker evaluates.

use std::sync::Arc;

use cel_interpreter::Value;

use crate::model::OrderEntry;

use super::catalog::{DefaultSort, FieldSpec, FieldType, SortColumn, SortDir, TableSchema};

const fn field(
    name: &'static str,
    ty: FieldType,
    nullable: bool,
    description: &'static str,
) -> FieldSpec {
    FieldSpec {
        name,
        ty,
        nullable,
        description,
    }
}

static LOG_FIELDS: &[FieldSpec] = &[
    field(
        "at",
        FieldType::Number,
        false,
        "Order time, epoch milliseconds",
    ),
    field(
        "ageMs",
        FieldType::Number,
        false,
        "Milliseconds since the order (now minus at)",
    ),
    field("status", FieldType::Text, false, "filled or failed"),
    field(
        "label",
        FieldType::Text,
        false,
        "Product name as shown in the deck",
    ),
    field("itemId", FieldType::Text, false, "Marketplace item id"),
    field("id", FieldType::Text, false, "Loot row id"),
    field(
        "orderId",
        FieldType::Text,
        true,
        "Upstream order id, when reported",
    ),
    field("qty", FieldType::Number, false, "Units actually obtained"),
    field(
        "requestedQty",
        FieldType::Number,
        true,
        "Units the order asked for",
    ),
    field(
        "stockAtTrigger",
        FieldType::Number,
        true,
        "Stock available when the signal fired",
    ),
    field(
        "unitPrice",
        FieldType::Number,
        false,
        "Price per unit, in RLT",
    ),
    field(
        "totalPrice",
        FieldType::Number,
        false,
        "Order total, in RLT",
    ),
    field(
        "targetPrice",
        FieldType::Number,
        false,
        "Target ceiling in effect when the order ran",
    ),
    field(
        "profitRlt",
        FieldType::Number,
        false,
        "Profit in RLT at the target price",
    ),
    field(
        "marginPct",
        FieldType::Number,
        true,
        "profitRlt ÷ (targetPrice × qty) × 100; null for a failed order",
    ),
    field(
        "latencyMs",
        FieldType::Number,
        true,
        "Signal-to-fill time in milliseconds",
    ),
    field("note", FieldType::Text, true, "Operator note"),
    field("message", FieldType::Text, true, "Failure message"),
];

static LOG_SORT: &[SortColumn] = &[
    SortColumn {
        key: "at",
        label: "Time",
        default_dir: SortDir::Desc,
    },
    SortColumn {
        key: "label",
        label: "Item",
        default_dir: SortDir::Asc,
    },
    SortColumn {
        key: "requestedQty",
        label: "Sent",
        default_dir: SortDir::Desc,
    },
    SortColumn {
        key: "stockAtTrigger",
        label: "Ready",
        default_dir: SortDir::Desc,
    },
    SortColumn {
        key: "qty",
        label: "Got",
        default_dir: SortDir::Desc,
    },
    SortColumn {
        key: "unitPrice",
        label: "Unit",
        default_dir: SortDir::Desc,
    },
    SortColumn {
        key: "totalPrice",
        label: "Total",
        default_dir: SortDir::Desc,
    },
    SortColumn {
        key: "targetPrice",
        label: "Target",
        default_dir: SortDir::Desc,
    },
    SortColumn {
        key: "profitRlt",
        label: "Profit",
        default_dir: SortDir::Desc,
    },
    SortColumn {
        key: "marginPct",
        label: "Margin",
        default_dir: SortDir::Desc,
    },
    SortColumn {
        key: "latencyMs",
        label: "Latency",
        default_dir: SortDir::Desc,
    },
    // Status sits at the end, next to the non-sortable Message column, which
    // keeps the deck's table layout unchanged after the sort controls landed.
    SortColumn {
        key: "status",
        label: "Status",
        default_dir: SortDir::Asc,
    },
];

static LOG_EXAMPLES: &[&str] = &[
    "status == \"filled\" && profitRlt > 0.05",
    "marginPct >= 20 && label.contains(\"Hashboard\")",
    "at > now() - hours(24)",
    "latencyMs != null && latencyMs > 900",
    "status in [\"failed\"] && message.contains(\"stock\")",
];

pub static LOG_SCHEMA: TableSchema = TableSchema {
    id: "order-log",
    title: "Order log",
    fields: LOG_FIELDS,
    sort: LOG_SORT,
    examples: LOG_EXAMPLES,
    default_sort: Some(DefaultSort {
        key: "at",
        dir: SortDir::Desc,
    }),
};

/// Margin of one loot row, as a percentage of the order's value at the ceiling.
///
/// Same definition as the deck's `lootMarginPct` (`ui/src/lib/format.js`), and
/// therefore the same value a saved rule sees in the browser and in the worker.
/// A failed order obtained nothing, so it has no ratio.
pub fn margin_pct(entry: &OrderEntry) -> Option<f64> {
    if entry.status == "failed" {
        return None;
    }
    if entry.target_price <= 0.0 || entry.qty <= 0 {
        return None;
    }
    Some((entry.profit_rlt / (entry.target_price * entry.qty as f64)) * 100.0)
}

/// One catalogue field as a CEL value.
///
/// Every number is a `Float`: CEL refuses mixed `int`/`double` arithmetic, and
/// the rule compiler rewrites integer literals to doubles so a rule such as
/// `qty + 1 > 2` keeps working.
pub fn log_field_value(entry: &OrderEntry, field: &str, now: i64) -> Value {
    match field {
        "at" => Value::Float(entry.at as f64),
        "ageMs" => Value::Float((now - entry.at) as f64),
        "status" => text(&entry.status),
        "label" => text(&entry.label),
        "itemId" => text(&entry.item_id),
        "id" => text(&entry.id),
        "orderId" => optional_text(entry.order_id.as_deref()),
        "qty" => Value::Float(entry.qty as f64),
        "requestedQty" => optional_number(entry.requested_qty.map(|value| value as f64)),
        "stockAtTrigger" => optional_number(entry.stock_at_trigger.map(|value| value as f64)),
        "unitPrice" => Value::Float(entry.unit_price),
        "totalPrice" => Value::Float(entry.total_price),
        "targetPrice" => Value::Float(entry.target_price),
        "profitRlt" => Value::Float(entry.profit_rlt),
        "marginPct" => optional_number(margin_pct(entry)),
        "latencyMs" => optional_number(entry.latency_ms.map(|value| value as f64)),
        "note" => optional_text(entry.note.as_deref()),
        "message" => optional_text(entry.message.as_deref()),
        _ => Value::Null,
    }
}

fn text(value: &str) -> Value {
    Value::String(Arc::new(value.to_string()))
}

fn optional_number(value: Option<f64>) -> Value {
    match value {
        Some(number) if number.is_finite() => Value::Float(number),
        _ => Value::Null,
    }
}

fn optional_text(value: Option<&str>) -> Value {
    match value {
        Some(value) => Value::String(Arc::new(value.to_string())),
        None => Value::Null,
    }
}
