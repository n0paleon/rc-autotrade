//! Persistence for the per-table rule/sort pair.

use std::collections::BTreeMap;

use rusqlite::params;

use crate::clock::now_ms;
use crate::filter::{SortDir, TableFilter, is_known_table};

use super::Store;

impl Store {
    /// Stores one table's rule and sort and updates the in-memory copy the deck
    /// snapshot serves from.
    ///
    /// The row is written immediately instead of during `flush()`: this is a
    /// display preference, and a crash between the click and the next flush
    /// would bring back an old rule on the next reload.
    pub fn save_table_filter(&mut self, table: &str, filter: TableFilter) -> Result<(), String> {
        let updated_at = now_ms();
        self.db
            .execute(
                "INSERT INTO table_filters (id, expression, sort_key, sort_dir, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                   expression = excluded.expression,
                   sort_key = excluded.sort_key,
                   sort_dir = excluded.sort_dir,
                   updated_at = excluded.updated_at",
                params![
                    table,
                    filter.expression,
                    filter.sort_key,
                    filter.sort_dir.map(SortDir::as_str),
                    updated_at
                ],
            )
            .map_err(|error| format!("could not save the {table} rule: {error}"))?;
        self.state.filters.insert(table.to_string(), filter);
        Ok(())
    }

    /// Reads every saved rule at boot (and after a backup restore).
    ///
    /// Unknown table ids are ignored instead of rejected: a database written by
    /// another build may carry a table this build no longer has, and that must
    /// not stop the worker from booting.
    pub(super) fn read_table_filters(&self) -> Result<BTreeMap<String, TableFilter>, String> {
        let mut statement = self
            .db
            .prepare("SELECT id, expression, sort_key, sort_dir FROM table_filters")
            .map_err(|error| format!("could not prepare the rule read: {error}"))?;
        let rows = statement
            .query_map([], |row| {
                let id: String = row.get(0)?;
                let expression: String = row.get(1)?;
                let sort_key: Option<String> = row.get(2)?;
                let sort_dir: Option<String> = row.get(3)?;
                Ok((
                    id,
                    TableFilter {
                        expression,
                        sort_key,
                        sort_dir: sort_dir.as_deref().and_then(parse_dir),
                    },
                ))
            })
            .map_err(|error| format!("could not read the saved rules: {error}"))?;

        let mut filters = BTreeMap::new();
        for row in rows {
            let (id, filter) = row.map_err(|error| format!("could not decode a rule: {error}"))?;
            if is_known_table(&id) {
                filters.insert(id, filter);
            }
        }
        Ok(filters)
    }
}

fn parse_dir(value: &str) -> Option<SortDir> {
    match value {
        "asc" => Some(SortDir::Asc),
        "desc" => Some(SortDir::Desc),
        _ => None,
    }
}
