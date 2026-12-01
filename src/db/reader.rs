//! Read-only replica of the worker database.
//!
//! Every HTTP endpoint that reads history — the price chart, the loot log, the
//! order benchmark — goes through this connection instead of the writer. Two
//! properties matter:
//!
//! * **It never blocks the frame path.** The writer is behind the store mutex
//!   that `process_frame` needs for every market frame. Decoding a 10 080-point
//!   price series while holding that mutex stalls order decisions for tens of
//!   milliseconds; on this connection the same query only contends with other
//!   reads.
//! * **It cannot write.** The file is opened with `SQLITE_OPEN_READ_ONLY` and
//!   `PRAGMA query_only`, so a future handler bug cannot turn a GET into a
//!   mutation.
//!
//! WAL gives a reader a consistent snapshot per statement, so a series built
//! while the engine is writing price points is still internally coherent.

use std::path::Path;
use std::sync::Mutex;

use rusqlite::Connection;

use crate::lock::lock;
use crate::model::{OrderEntry, PriceSeriesPoint};
use crate::store::{
    HistoryPage, HistoryQuery, benchmark_samples, benchmark_samples_between, history_count,
    history_page, order_detail, price_series,
};

pub struct ReadDb {
    conn: Mutex<Connection>,
}

impl ReadDb {
    /// Opens the replica next to the writer's database file.
    ///
    /// The writer must have created the file first: `Store::open` runs before
    /// `AppState::new`, so by the time this is called the schema exists.
    pub fn open(
        data_dir: &Path,
        metrics: Option<std::sync::Arc<crate::db_metrics::DbMetrics>>,
    ) -> Result<Self, String> {
        Ok(Self {
            conn: Mutex::new(super::open_reader(data_dir, metrics)?),
        })
    }

    /// Runs `read` against the replica.
    ///
    /// Callers that do non-trivial work (decoding thousands of rows) wrap this
    /// in [`crate::blocking::run`] so the reactor thread is yielded while it
    /// runs.
    pub fn with<R>(&self, read: impl FnOnce(&Connection) -> R) -> R {
        read(&lock(&self.conn))
    }

    pub fn price_series(&self, item_id: &str, since: i64) -> Result<Vec<PriceSeriesPoint>, String> {
        self.with(|conn| price_series(conn, item_id, since))
    }

    pub fn history_count(&self) -> Result<i64, String> {
        self.with(history_count)
    }

    pub fn history_page(&self, query: HistoryQuery) -> Result<HistoryPage, String> {
        self.with(|conn| history_page(conn, query))
    }

    pub fn order_detail(&self, id: &str) -> Result<Option<OrderEntry>, String> {
        self.with(|conn| order_detail(conn, id))
    }

    pub fn benchmark_samples(&self, limit: usize) -> Result<Vec<crate::benchmark::Sample>, String> {
        self.with(|conn| benchmark_samples(conn, limit))
    }

    pub fn benchmark_samples_between(
        &self,
        since: i64,
        until: i64,
        limit: usize,
    ) -> Result<Vec<crate::benchmark::Sample>, String> {
        self.with(|conn| benchmark_samples_between(conn, since, until, limit))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "rc-reader-{tag}-{}-{}",
            std::process::id(),
            crate::store::now_ms()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn open_pair(tag: &str) -> (std::path::PathBuf, Store, ReadDb) {
        let dir = temp_dir(tag);
        let logger = std::sync::Arc::new(crate::logger::Logger::new("error"));
        let store = Store::open(dir.clone(), logger).expect("store");
        let reader = ReadDb::open(&dir, None).expect("reader");
        (dir, store, reader)
    }

    #[test]
    fn the_replica_reads_rows_the_writer_committed() {
        let (dir, store, reader) = open_pair("commit");
        store
            .record_price_point(
                "item-a",
                1_700_000_000_000,
                0.25,
                crate::model::PriceBand {
                    low: 0.25,
                    high: 0.25,
                    raw_low: 0.25,
                    raw_high: 0.25,
                },
                None,
            )
            .expect("write point");

        // A reader opened against the same file sees the committed row.
        let series = reader.price_series("item-a", 0).expect("series");
        assert_eq!(series.len(), 1);
        assert_eq!(series[0].price, 0.25);

        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_replica_rejects_writes() {
        let (dir, store, reader) = open_pair("readonly");
        let rejected = reader.with(|conn| conn.execute("DELETE FROM price_points", []).err());
        let error = rejected.expect("a write on the replica must fail");
        assert!(
            matches!(error, rusqlite::Error::ExecuteReturnedResults)
                || error.to_string().to_lowercase().contains("readonly")
                || error.to_string().to_lowercase().contains("read-only"),
            "unexpected error: {error}"
        );
        drop(store);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_loot_log_page_matches_the_writer() {
        let (dir, mut store, reader) = open_pair("history");
        let entry = crate::store::make_entry(
            "o1",
            "item-a",
            "Label A",
            "filled",
            2,
            crate::store::now_ms(),
        );
        store.add_history(entry).expect("history");

        let from_writer = store.history_page(HistoryQuery::default()).expect("page");
        let from_reader = reader.history_page(HistoryQuery::default()).expect("page");
        assert_eq!(from_reader.total, from_writer.total);
        assert_eq!(from_reader.entries.len(), from_writer.entries.len());
        assert!(reader.order_detail("o1").expect("detail").is_some());
        assert_eq!(
            reader.history_count().expect("count"),
            store.history_count()
        );
        drop(store);
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod error_tests {
    use super::*;
    use crate::store::Store;

    #[test]
    fn the_replica_reports_a_failed_read_instead_of_returning_empty_data() {
        let dir = std::env::temp_dir().join(format!(
            "rc-reader-error-{}-{}",
            std::process::id(),
            crate::store::now_ms()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let logger = std::sync::Arc::new(crate::logger::Logger::new("error"));
        let store = Store::open(dir.clone(), logger).expect("store");
        let reader = ReadDb::open(&dir, None).expect("reader");
        store
            .db
            .execute_batch("DROP TABLE price_points")
            .expect("drop table");
        assert!(
            reader.price_series("missing", 0).is_err(),
            "a broken read must surface as an error, not an empty series"
        );
        drop(store);
        let _ = std::fs::remove_dir_all(dir);
    }
}
