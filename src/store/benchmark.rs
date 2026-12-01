use rusqlite::{Connection, params};

use super::Store;

// ── read path ───────────────────────────────────────────────────────────────
//
// Free functions so the writer (tests, boot) and the read-only replica used by
// the HTTP endpoints share one statement.

/// Newest completed orders with their timing marks, for the benchmark window.
/// Rows without a decodable `timings` object are skipped: they predate the
/// latency debugger and have nothing to aggregate.
pub(crate) fn benchmark_samples(
    conn: &Connection,
    limit: usize,
) -> Result<Vec<crate::benchmark::Sample>, String> {
    let limit = limit.clamp(1, 1_000) as i64;
    let mut statement = conn
        .prepare(
            "SELECT at, status, timings FROM orders
         WHERE timings IS NOT NULL AND timings != ''
         ORDER BY at DESC, id DESC LIMIT ?1",
        )
        .map_err(|e| format!("could not read order timings: {e}"))?;
    let rows = statement
        .query_map(params![limit], |row| {
            let at: i64 = row.get(0)?;
            let status: String = row.get(1)?;
            let timings: Option<String> = row.get(2)?;
            Ok((at, status, timings))
        })
        .map_err(|e| format!("could not read order timings: {e}"))?;
    Ok(decode_samples(rows))
}

/// Completed orders with timing marks inside a time range, newest first.
/// Used by the bucketed history chart; the range is inclusive.
pub(crate) fn benchmark_samples_between(
    conn: &Connection,
    since: i64,
    until: i64,
    limit: usize,
) -> Result<Vec<crate::benchmark::Sample>, String> {
    let limit = limit.clamp(1, crate::benchmark::HISTORY_MAX_SAMPLES) as i64;
    let mut statement = conn
        .prepare(
            "SELECT at, status, timings FROM orders
         WHERE at >= ?1 AND at <= ?2
           AND timings IS NOT NULL AND timings != ''
         ORDER BY at DESC, id DESC LIMIT ?3",
        )
        .map_err(|e| format!("could not read order timings: {e}"))?;
    let rows = statement
        .query_map(params![since, until, limit], |row| {
            let at: i64 = row.get(0)?;
            let status: String = row.get(1)?;
            let timings: Option<String> = row.get(2)?;
            Ok((at, status, timings))
        })
        .map_err(|e| format!("could not read order timings: {e}"))?;
    Ok(decode_samples(rows))
}

fn decode_samples<F>(rows: rusqlite::MappedRows<'_, F>) -> Vec<crate::benchmark::Sample>
where
    F: FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<(i64, String, Option<String>)>,
{
    rows.flatten()
        .filter_map(|(at, status, text)| {
            let timings = crate::timings::decode(text.as_deref())?;
            Some(crate::benchmark::Sample {
                at,
                status,
                timings,
            })
        })
        .collect()
}

impl Store {
    pub fn benchmark_samples(&self, limit: usize) -> Vec<crate::benchmark::Sample> {
        match benchmark_samples(&self.db, limit) {
            Ok(samples) => samples,
            Err(error) => {
                self.report_read_error("could not rebuild the order benchmark", &error);
                Vec::new()
            }
        }
    }

    pub fn benchmark_samples_between(
        &self,
        since: i64,
        until: i64,
        limit: usize,
    ) -> Vec<crate::benchmark::Sample> {
        match benchmark_samples_between(&self.db, since, until, limit) {
            Ok(samples) => samples,
            Err(error) => {
                self.report_read_error("could not rebuild the order benchmark", &error);
                Vec::new()
            }
        }
    }
}
