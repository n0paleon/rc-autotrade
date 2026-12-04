//! Field catalogues and the parts of a table description the deck needs.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum FieldType {
    Number,
    Text,
    Boolean,
}

fn is_false(value: &bool) -> bool {
    !*value
}

/// One field a rule may read.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldSpec {
    pub name: &'static str,
    #[serde(rename = "type")]
    pub ty: FieldType,
    #[serde(skip_serializing_if = "is_false")]
    pub nullable: bool,
    pub description: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SortDir {
    Asc,
    Desc,
}

impl SortDir {
    pub fn as_str(self) -> &'static str {
        match self {
            SortDir::Asc => "asc",
            SortDir::Desc => "desc",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SortColumn {
    pub key: &'static str,
    pub label: &'static str,
    pub default_dir: SortDir,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultSort {
    pub key: &'static str,
    pub dir: SortDir,
}

/// What the deck needs to know about one table's rule language.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableSchema {
    pub id: &'static str,
    pub title: &'static str,
    pub fields: &'static [FieldSpec],
    /// Server-side sort columns. Empty for tables the deck sorts in the browser.
    pub sort: &'static [SortColumn],
    pub examples: &'static [&'static str],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_sort: Option<DefaultSort>,
}

impl TableSchema {
    pub fn field(&self, path: &str) -> Option<&FieldSpec> {
        self.fields.iter().find(|field| field.name == path)
    }

    pub fn sort_column(&self, key: &str) -> Option<&SortColumn> {
        self.sort.iter().find(|column| column.key == key)
    }
}
