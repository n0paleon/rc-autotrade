//! CEL rules for the order log, compiled and executed by `cel-interpreter`.
//!
//! The worker evaluates the rule over the *permanent* log, so this side uses the
//! standard CEL implementation instead of a hand-written subset. Three things
//! had to be bridged:
//!
//! * **Field names and types.** CEL is dynamically typed, so a rule is validated
//!   by resolving every referenced variable against the published catalogue and
//!   then executing it against a probe context whose fields all have a
//!   representative value. That catches unknown fields, unknown functions,
//!   type mismatches and "the rule is not a boolean" at save time instead of
//!   silently matching nothing on every row.
//! * **Numbers.** Every log field is a double, but CEL distinguishes `int` from
//!   `double` and refuses `int + double`. Integer literals are therefore
//!   normalized to doubles (`2` → `2.0`) before compilation, which keeps the
//!   language (and every existing rule such as `qty + 1 > 2`) working.
//! * **Nulls.** CEL reports a comparison against `null` as an error; the worker
//!   treats any per-row evaluation error as "this row does not match". A rule
//!   that compares a nullable field inside `||` therefore needs the explicit
//!   guard (`field != null && …`), exactly like CEL in any other engine.

use std::sync::Arc;

use cel_interpreter::extractors::This;
use cel_interpreter::{Context, ExecutionError, ParseErrors, Program as CelProgram, Value};

use super::catalog::{FieldSpec, FieldType, TableSchema};
use super::error::{ErrorKind, FilterError};
use super::log::log_field_value;
use crate::model::OrderEntry;

/// A saved rule that has been parsed and, when a catalogue is known, checked.
pub struct Program {
    source: String,
    program: CelProgram,
    /// Field paths the rule reads. Empty for a catalogue-free (syntax-only)
    /// compile, which is what the deck-owned tables use.
    fields: Vec<String>,
}

impl Program {
    /// Compiles a rule for a table the worker evaluates.
    pub fn compile(source: &str, schema: &'static TableSchema) -> Result<Self, FilterError> {
        let mut program = Self::parse(source)?;
        reject_remainder(source)?;

        let references = program.program.references();
        let mut fields = Vec::new();
        for name in references.variables() {
            if schema.field(name).is_none() {
                return Err(unknown_field(source, name));
            }
            fields.push(name.to_string());
        }
        program.fields = fields;

        let context = probe_context(schema);
        // `cel-parser` has a few known crash paths on malformed input (an
        // `unreachable!()` in its ANTLR tree walk), and a probe executes the
        // parsed tree. A rule comes from an HTTP request, so a parser or
        // interpreter bug must become a rejected rule, never a panic that takes
        // the worker down.
        let value = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            program.program.execute(&context)
        })) {
            Ok(Ok(value)) => value,
            Ok(Err(error)) => return Err(execution_error(source, &error)),
            Err(_) => {
                return Err(FilterError::new(
                    ErrorKind::Type,
                    0,
                    "That rule cannot be evaluated; simplify it and try again.",
                ));
            }
        };
        if !matches!(value, Value::Bool(_)) {
            return Err(FilterError::new(
                ErrorKind::Type,
                0,
                "The rule must evaluate to true or false.",
            ));
        }
        Ok(program)
    }

    /// Parses a rule without resolving fields or types.
    ///
    /// Used for the tables the deck evaluates itself: the worker can still
    /// reject a syntactically broken saved rule, while the deck owns the field
    /// names.
    pub fn compile_loose(source: &str) -> Result<Self, FilterError> {
        Self::parse(source)
    }

    fn parse(source: &str) -> Result<Self, FilterError> {
        if source.chars().count() > super::MAX_RULE_CHARS {
            return Err(FilterError::too_long());
        }
        if source.trim().is_empty() {
            return Err(FilterError::syntax(0, "The rule is empty."));
        }
        let normalized = normalize_literals(source);
        // See the comment above the probe: parsing malformed input can panic
        // inside the generated parser, so it is caught and reported as a syntax
        // error instead.
        let compiled = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            CelProgram::compile(&normalized.source)
        }));
        let program = match compiled {
            Ok(Ok(program)) => program,
            Ok(Err(errors)) => return Err(parse_error(source, &normalized, errors)),
            Err(_) => {
                return Err(FilterError::syntax(
                    0,
                    "The rule could not be parsed; check the syntax and try again.",
                ));
            }
        };
        Ok(Self {
            source: source.to_string(),
            program,
            fields: Vec::new(),
        })
    }

    /// Builds a per-request evaluator.
    ///
    /// The function context is created once; each row only gets a child context
    /// holding the fields the rule references, which keeps a full-log scan from
    /// rebuilding the function table 200 000 times.
    pub fn evaluator(&self, now: i64) -> Evaluator<'_> {
        Evaluator {
            program: &self.program,
            fields: &self.fields,
            base: base_context(now),
            now,
        }
    }

    pub fn source(&self) -> &str {
        &self.source
    }

    /// Fields the rule reads, in reference order. Empty for a loose compile.
    pub fn fields(&self) -> &[String] {
        &self.fields
    }
}

impl std::fmt::Debug for Program {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("Program")
            .field("source", &self.source)
            .field("fields", &self.fields)
            .finish_non_exhaustive()
    }
}

/// Runs one compiled rule against rows of a request.
pub struct Evaluator<'a> {
    program: &'a CelProgram,
    fields: &'a [String],
    base: Context<'static>,
    now: i64,
}

impl Evaluator<'_> {
    /// True when the row matches. A CEL evaluation error (a comparison against
    /// null, most commonly) means the row does not match; a rule that has a
    /// persistent type error was already rejected when it was saved.
    pub fn matches(&self, entry: &OrderEntry) -> bool {
        let mut context = self.base.new_inner_scope();
        for field in self.fields {
            context
                .add_variable_from_value(field.as_str(), log_field_value(entry, field, self.now));
        }
        // One odd row must not panic a whole-log scan; see the comment in
        // `compile` about the interpreter's crash paths.
        matches!(
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self
                .program
                .execute(&context))),
            Ok(Ok(Value::Bool(true)))
        )
    }
}

/* ── catalogue-free validation helpers ─────────────────────────────────── */

fn unknown_field(source: &str, name: &str) -> FilterError {
    let position = identifier_position(source, name);
    match reference_shape(source, name, position) {
        ReferenceShape::Method => FilterError::new(
            ErrorKind::Method,
            position,
            format!(
                "Unknown method `{name}()`. Available: contains, startsWith, endsWith, size, lowerAscii, upperAscii, trim."
            ),
        ),
        ReferenceShape::Function => FilterError::new(
            ErrorKind::UnknownFunction,
            position,
            format!(
                "Unknown function `{name}()`. Available: now, seconds, minutes, hours, days, abs, size, contains, startsWith, endsWith, max, min, string, int, double, uint, bytes."
            ),
        ),
        ReferenceShape::Field => FilterError::new(
            ErrorKind::UnknownField,
            position,
            format!("Unknown field `{name}`."),
        ),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ReferenceShape {
    Field,
    Function,
    Method,
}

/// Classifies an unresolved identifier by how it is written: `name(` is a call,
/// `.name(` is a method, and a bare `name` is a field.
fn reference_shape(source: &str, name: &str, position: usize) -> ReferenceShape {
    let chars: Vec<char> = source.chars().collect();
    let mut after = position + name.chars().count();
    while after < chars.len() && chars[after].is_whitespace() {
        after += 1;
    }
    let called = chars.get(after) == Some(&'(');
    if !called {
        return ReferenceShape::Field;
    }
    let mut before = position as isize - 1;
    while before >= 0 && chars[before as usize].is_whitespace() {
        before -= 1;
    }
    if before >= 0 && chars[before as usize] == '.' {
        ReferenceShape::Method
    } else {
        ReferenceShape::Function
    }
}

fn identifier_position(source: &str, name: &str) -> usize {
    let chars: Vec<char> = source.chars().collect();
    let target: Vec<char> = name.chars().collect();
    if target.is_empty() {
        return 0;
    }
    let boundary = |character: char| character.is_alphanumeric() || character == '_';
    for start in 0..=chars.len().saturating_sub(target.len()) {
        if chars[start..start + target.len()] != target[..] {
            continue;
        }
        let before_ok = start == 0 || !boundary(chars[start - 1]);
        let after_ok =
            start + target.len() == chars.len() || !boundary(chars[start + target.len()]);
        if before_ok && after_ok {
            return start;
        }
    }
    0
}

fn execution_error(source: &str, error: &ExecutionError) -> FilterError {
    match error {
        ExecutionError::UndeclaredReference(name) => unknown_field(source, name.as_str()),
        ExecutionError::NoSuchKey(name) => unknown_field(source, name.as_str()),
        ExecutionError::NotSupportedAsMethod { method, .. } => FilterError::new(
            ErrorKind::Method,
            identifier_position(source, method),
            format!(
                "Unknown method `{method}()`. Available: contains, startsWith, endsWith, size, lowerAscii, upperAscii, trim."
            ),
        ),
        ExecutionError::UnsupportedBinaryOperator(operator, left, right) => type_error(format!(
            "The `{}` operator cannot be used with {} and {}.",
            friendly_operator(operator),
            value_type(left),
            value_type(right)
        )),
        ExecutionError::ValuesNotComparable(left, right) => type_error(format!(
            "Those two values cannot be compared ({} and {}).",
            value_type(left),
            value_type(right)
        )),
        ExecutionError::UnexpectedType { got, want } => {
            type_error(format!("Expected {want}, got {got}."))
        }
        ExecutionError::DivisionByZero(_) => type_error("The rule divides by zero."),
        ExecutionError::RemainderByZero(_) => type_error("The rule takes a remainder by zero."),
        ExecutionError::FunctionError { function, message } => {
            type_error(format!("`{function}` failed: {message}."))
        }
        other => type_error(other.to_string()),
    }
}

fn type_error(message: impl Into<String>) -> FilterError {
    FilterError::new(ErrorKind::Type, 0, message)
}

fn friendly_operator(operator: &str) -> &str {
    match operator {
        "add" => "+",
        "sub" => "-",
        "mul" => "*",
        "div" => "/",
        "rem" => "%",
        other => other,
    }
}

fn value_type(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "a boolean",
        Value::Int(_) | Value::UInt(_) | Value::Float(_) => "a number",
        Value::String(_) => "text",
        Value::Bytes(_) => "bytes",
        Value::List(_) => "a list",
        Value::Map(_) => "a map",
        _ => "a value",
    }
}

/* ── numeric literal normalization ─────────────────────────────────────── */

/// A source with integer literals rewritten to doubles, plus where the rewrite
/// happened so a parser position can be mapped back to the original rule.
struct Normalized {
    source: String,
    /// Char offsets in `source` where ".0" was appended.
    insertions: Vec<usize>,
}

impl Normalized {
    fn original_position(&self, normalized: usize) -> usize {
        let inserted = self
            .insertions
            .iter()
            .filter(|position| **position < normalized)
            .count();
        normalized.saturating_sub(inserted * 2)
    }
}

/// Rewrites integer literals outside string literals: `2` becomes `2.0`.
///
/// CEL has separate `int` and `double` types and its arithmetic is not mixed, so
/// without this every arithmetic rule (`qty + 1 > 2`) would fail against the
/// float fields. Literals that already have a decimal point or an exponent are
/// left alone.
fn normalize_literals(source: &str) -> Normalized {
    let chars: Vec<char> = source.chars().collect();
    let mut source_out = String::with_capacity(source.len() + 8);
    let mut insertions = Vec::new();
    let mut at = 0usize;

    while at < chars.len() {
        let character = chars[at];
        if character == '\'' || character == '"' {
            let quote = character;
            source_out.push(character);
            at += 1;
            while at < chars.len() {
                let current = chars[at];
                source_out.push(current);
                at += 1;
                if current == '\\' && at < chars.len() {
                    source_out.push(chars[at]);
                    at += 1;
                } else if current == quote {
                    break;
                }
            }
            continue;
        }

        let starts_number = character.is_ascii_digit()
            || (character == '.' && at + 1 < chars.len() && chars[at + 1].is_ascii_digit());
        let inside_identifier = at > 0 && (chars[at - 1].is_alphanumeric() || chars[at - 1] == '_');
        if !starts_number || inside_identifier {
            source_out.push(character);
            at += 1;
            continue;
        }

        let start = at;
        let mut has_dot = false;
        let mut has_exponent = false;
        while at < chars.len() {
            let current = chars[at];
            if current.is_ascii_digit() {
                at += 1;
                continue;
            }
            if current == '.' && !has_dot && !has_exponent {
                has_dot = true;
                at += 1;
                continue;
            }
            if (current == 'e' || current == 'E') && !has_exponent {
                let mut next = at + 1;
                if next < chars.len() && (chars[next] == '+' || chars[next] == '-') {
                    next += 1;
                }
                if next < chars.len() && chars[next].is_ascii_digit() {
                    has_exponent = true;
                    at = next;
                    continue;
                }
            }
            break;
        }
        let token: String = chars[start..at].iter().collect();
        source_out.push_str(&token);
        if !has_dot && !has_exponent {
            insertions.push(source_out.chars().count());
            source_out.push_str(".0");
        }
    }

    Normalized {
        source: source_out,
        insertions,
    }
}

fn parse_error(source: &str, normalized: &Normalized, errors: ParseErrors) -> FilterError {
    let Some(first) = errors.errors.into_iter().next() else {
        return FilterError::syntax(0, "The rule could not be parsed.");
    };
    let normalized_position = line_column_offset(&normalized.source, first.pos.0, first.pos.1);
    FilterError::syntax(
        normalized
            .original_position(normalized_position)
            .min(source.chars().count()),
        first.msg,
    )
}

/// Converts the parser's 1-based `(line, column)` into a char offset.
fn line_column_offset(source: &str, line: isize, column: isize) -> usize {
    let line = line.max(1) as usize;
    let column = column.max(1) as usize;
    let mut offset = 0usize;
    for (index, text) in source.split('\n').enumerate() {
        if index + 1 == line {
            return offset + column.saturating_sub(1);
        }
        offset += text.chars().count() + 1;
    }
    source.chars().count()
}

/// CEL has no remainder operator for doubles; every field literal is a double,
/// so `%` can only ever fail. Reject it with a rule-specific message instead of
/// letting the probe report an operator type error.
fn reject_remainder(source: &str) -> Result<(), FilterError> {
    let chars: Vec<char> = source.chars().collect();
    let mut at = 0usize;
    while at < chars.len() {
        let character = chars[at];
        if character == '\'' || character == '"' {
            let quote = character;
            at += 1;
            while at < chars.len() {
                let current = chars[at];
                at += 1;
                if current == '\\' && at < chars.len() {
                    at += 1;
                } else if current == quote {
                    break;
                }
            }
            continue;
        }
        if character == '%' {
            return Err(FilterError::new(
                ErrorKind::Type,
                at,
                "`%` is not supported: CEL numbers here are doubles, which have no remainder operator.",
            ));
        }
        at += 1;
    }
    Ok(())
}

/* ── contexts ──────────────────────────────────────────────────────────── */

fn probe_context(schema: &'static TableSchema) -> Context<'static> {
    let mut context = base_context(crate::clock::now_ms());
    for field in schema.fields {
        context.add_variable_from_value(field.name, probe_value(*field));
    }
    context
}

fn probe_value(field: FieldSpec) -> Value {
    // Nullable fields get a non-null sample so a legitimate `field > x` rule is
    // not rejected for the rows where the field happens to be missing.
    match field.ty {
        FieldType::Number => Value::Float(1.0),
        FieldType::Text => Value::String(Arc::new("probe".to_string())),
        FieldType::Boolean => Value::Bool(true),
    }
}

fn base_context(now: i64) -> Context<'static> {
    let mut context = Context::default();
    // `now()` is a number, like every other numeric field; a float keeps it
    // arithmetic-compatible with `at` and `hours()`.
    context.add_function("now", move || now as f64);
    context.add_function("seconds", |value: f64| value * 1_000.0);
    context.add_function("minutes", |value: f64| value * 60_000.0);
    context.add_function("hours", |value: f64| value * 3_600_000.0);
    context.add_function("days", |value: f64| value * 86_400_000.0);
    context.add_function("abs", absolute);
    context.add_function("lowerAscii", lower_ascii);
    context.add_function("upperAscii", upper_ascii);
    context.add_function("trim", trim_text);
    // The crate counts bytes for strings; CEL (and the deck's engine) counts
    // characters, so the override keeps a non-ASCII label the same size in both.
    context.add_function("size", size_in_characters);
    context
}

fn absolute(value: Value) -> Result<f64, ExecutionError> {
    match value {
        Value::Int(value) => Ok((value as f64).abs()),
        Value::UInt(value) => Ok((value as f64).abs()),
        Value::Float(value) => Ok(value.abs()),
        other => Err(ExecutionError::UnexpectedType {
            got: format!("{other:?}"),
            want: "number".into(),
        }),
    }
}

fn lower_ascii(This(text): This<Arc<String>>) -> String {
    text.to_ascii_lowercase()
}

fn upper_ascii(This(text): This<Arc<String>>) -> String {
    text.to_ascii_uppercase()
}

fn trim_text(This(text): This<Arc<String>>) -> String {
    text.trim().to_string()
}

fn size_in_characters(This(this): This<Value>) -> Result<f64, ExecutionError> {
    match this {
        Value::String(text) => Ok(text.chars().count() as f64),
        Value::List(items) => Ok(items.len() as f64),
        Value::Map(map) => Ok(map.map.len() as f64),
        Value::Bytes(bytes) => Ok(bytes.len() as f64),
        other => Err(ExecutionError::UnexpectedType {
            got: format!("{other:?}"),
            want: "text or a list".into(),
        }),
    }
}
