//! Structured rule errors.
//!
//! The deck renders `message` under the rule field and underlines `position`, so
//! both are part of the wire contract. `kind` is stable enough to test on (the
//! parity fixture pins it) while `message` is free to be reworded.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ErrorKind {
    Syntax,
    UnknownField,
    Type,
    Method,
    UnknownFunction,
    TooLong,
}

impl ErrorKind {
    fn label(self) -> &'static str {
        match self {
            ErrorKind::Syntax => "syntax",
            ErrorKind::UnknownField => "unknown field",
            ErrorKind::Type => "type",
            ErrorKind::Method => "method",
            ErrorKind::UnknownFunction => "unknown function",
            ErrorKind::TooLong => "rule too long",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterError {
    pub kind: ErrorKind,
    pub message: String,
    /// Zero-based character index into the rule source.
    pub position: usize,
}

impl FilterError {
    pub(crate) fn new(kind: ErrorKind, position: usize, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            position,
        }
    }

    pub(crate) fn syntax(position: usize, message: impl Into<String>) -> Self {
        Self::new(ErrorKind::Syntax, position, message)
    }

    pub(crate) fn too_long() -> Self {
        Self::new(
            ErrorKind::TooLong,
            super::MAX_RULE_CHARS,
            format!(
                "The rule is longer than {} characters.",
                super::MAX_RULE_CHARS
            ),
        )
    }
}

impl std::fmt::Display for FilterError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "{} at column {}: {}",
            self.kind.label(),
            self.position + 1,
            self.message
        )
    }
}
