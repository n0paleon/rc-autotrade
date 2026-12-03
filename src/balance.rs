//! In-memory RLT wallet balance.
//!
//! The profile endpoint is the only authoritative source. This service keeps
//! the last fetched amount in memory (never SQLite), folds every confirmed fill
//! into it immediately so the deck does not wait for the next sync, and lets a
//! fetch that started before a fill correct itself instead of overwriting the
//! debit with a stale upstream snapshot.
//!
//! Refresh cadence is five minutes; the deck also exposes a manual trigger.

use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use tokio::sync::Mutex as AsyncMutex;

use crate::api::{ApiClient, Credentials};
use crate::clock::now_ms;
use crate::constants::PRICE_SCALE;
use crate::lock::lock;
use crate::logger::Logger;

/// Automatic resync cadence. The worker also fetches once at startup.
pub const AUTO_REFRESH_MS: i64 = 5 * 60_000;

/// One account snapshot, ready for the JSON state, the balance broadcast and
/// the manual-refresh response.
#[derive(Debug, Clone, PartialEq)]
pub struct BalanceSnapshot {
    pub revision: u64,
    pub available: bool,
    pub rlt_raw: Option<i64>,
    pub fetched_at: Option<i64>,
    pub attempted_at: Option<i64>,
    pub updated_at: Option<i64>,
    pub fetching: bool,
    pub error: Option<String>,
    pub last_source: Option<String>,
}

impl BalanceSnapshot {
    /// The balance in RLT, for display; `rltRaw` stays the source of truth.
    pub fn rlt(&self) -> Option<f64> {
        self.rlt_raw.map(|raw| raw as f64 / PRICE_SCALE)
    }

    pub fn to_json(&self) -> Value {
        json!({
            "revision": self.revision,
            "available": self.available,
            "rltRaw": self.rlt_raw,
            "rlt": self.rlt(),
            "fetchedAt": self.fetched_at,
            "attemptedAt": self.attempted_at,
            "updatedAt": self.updated_at,
            "fetching": self.fetching,
            "lastError": self.error,
            "lastSource": self.last_source,
            "autoIntervalMs": AUTO_REFRESH_MS,
        })
    }
}

#[derive(Debug, Default)]
struct Inner {
    /// Monotonic change counter. The deck keeps the newest revision so an
    /// HTTP refresh response cannot overwrite a fill broadcast that arrived
    /// later but left the worker earlier.
    revision: u64,
    rlt_raw: Option<i64>,
    fetched_at: Option<i64>,
    attempted_at: Option<i64>,
    updated_at: Option<i64>,
    fetching: bool,
    error: Option<String>,
    last_source: Option<String>,
    /// Every micro-RLT debited in this process, monotonic. A refresh captures
    /// this at dispatch so fills landing while the request is in flight are
    /// subtracted from the returned upstream balance.
    total_debits: i64,
    /// Bumped when the linked account/session is invalidated, so a fetch that
    /// belongs to the previous session can be discarded when it lands.
    epoch: u64,
}

impl Inner {
    fn snapshot(&self) -> BalanceSnapshot {
        BalanceSnapshot {
            revision: self.revision,
            available: self.rlt_raw.is_some(),
            rlt_raw: self.rlt_raw,
            fetched_at: self.fetched_at,
            attempted_at: self.attempted_at,
            updated_at: self.updated_at,
            fetching: self.fetching,
            error: self.error.clone(),
            last_source: self.last_source.clone(),
        }
    }
}

/// Applies one successful fetch to `inner`.
///
/// `start_debits` is `total_debits` when the request left, so only fills that
/// landed during the exchange are subtracted. Fills from before the dispatch
/// are already reflected by the upstream balance; subtracting them again would
/// double-count them.
fn apply_fetched(inner: &mut Inner, fetched_raw: i64, start_debits: i64, now: i64) {
    let pending = inner.total_debits.saturating_sub(start_debits);
    inner.rlt_raw = Some(fetched_raw.saturating_sub(pending).max(0));
    inner.fetched_at = Some(now);
    inner.updated_at = Some(now);
    inner.error = None;
}

pub struct BalanceService {
    api: Arc<ApiClient>,
    logger: Arc<Logger>,
    state: Mutex<Inner>,
    /// One upstream read at a time. `try_lock` makes a manual click while the
    /// five-minute sync is running a no-op instead of a second HTTP call.
    refresh_lock: AsyncMutex<()>,
}

impl BalanceService {
    pub fn new(api: Arc<ApiClient>, logger: Arc<Logger>) -> Self {
        Self {
            api,
            logger,
            state: Mutex::new(Inner::default()),
            refresh_lock: AsyncMutex::new(()),
        }
    }

    pub fn snapshot(&self) -> BalanceSnapshot {
        lock(&self.state).snapshot()
    }

    pub fn snapshot_json(&self) -> Value {
        self.snapshot().to_json()
    }

    /// Forgets the cached account value, e.g. when the session is cleared or
    /// replaced. Any fetch already in flight is discarded on arrival.
    pub fn clear(&self, message: &str) -> BalanceSnapshot {
        let mut inner = lock(&self.state);
        inner.epoch = inner.epoch.wrapping_add(1);
        inner.revision = inner.revision.wrapping_add(1);
        inner.rlt_raw = None;
        inner.fetched_at = None;
        inner.updated_at = Some(now_ms());
        inner.fetching = false;
        inner.error = Some(message.to_string());
        inner.snapshot()
    }

    /// Invalidates a fetch that belongs to a token which has since changed,
    /// while keeping the cached amount (a normal refresh keeps the same account).
    pub fn invalidate_in_flight(&self) {
        let mut inner = lock(&self.state);
        inner.epoch = inner.epoch.wrapping_add(1);
    }

    /// Records the cost of one confirmed fill. Returns `None` while no balance
    /// has ever been fetched: there is nothing meaningful to decrement yet and
    /// the next fetch will already include the spend.
    pub fn record_spend(&self, rlt_raw: f64) -> Option<BalanceSnapshot> {
        if !rlt_raw.is_finite() || rlt_raw <= 0.0 {
            return None;
        }
        let spent = rlt_raw.round().min(i64::MAX as f64) as i64;
        let mut inner = lock(&self.state);
        inner.total_debits = inner.total_debits.saturating_add(spent);
        let current = inner.rlt_raw?;
        inner.revision = inner.revision.wrapping_add(1);
        inner.rlt_raw = Some(current.saturating_sub(spent).max(0));
        inner.updated_at = Some(now_ms());
        Some(inner.snapshot())
    }

    /// One balance read that yields to an already-running sync.
    ///
    /// `emit` receives the "fetching" snapshot before the HTTP call and the
    /// final snapshot afterwards, so the deck can show the spinner over the
    /// websocket without polling.
    pub async fn refresh<F>(
        &self,
        credentials: &Credentials,
        trigger: &str,
        emit: F,
    ) -> BalanceSnapshot
    where
        F: Fn(&BalanceSnapshot),
    {
        self.refresh_with(credentials, trigger, false, emit).await
    }

    /// A read that waits for an in-flight sync instead of yielding.
    ///
    /// Session rotation uses this: the running read may belong to the token
    /// that was just replaced, and skipping would leave the wallet stale until
    /// the next five-minute tick.
    pub async fn refresh_after_session_change<F>(
        &self,
        credentials: &Credentials,
        trigger: &str,
        emit: F,
    ) -> BalanceSnapshot
    where
        F: Fn(&BalanceSnapshot),
    {
        self.invalidate_in_flight();
        self.refresh_with(credentials, trigger, true, emit).await
    }

    async fn refresh_with<F>(
        &self,
        credentials: &Credentials,
        trigger: &str,
        wait: bool,
        emit: F,
    ) -> BalanceSnapshot
    where
        F: Fn(&BalanceSnapshot),
    {
        let _guard = if wait {
            self.refresh_lock.lock().await
        } else {
            match self.refresh_lock.try_lock() {
                Ok(guard) => guard,
                Err(_) => {
                    self.logger.debug(
                        "balance",
                        "refresh skipped: a balance read is already in flight",
                    );
                    return self.snapshot();
                }
            }
        };

        if credentials.access_token.is_empty() {
            let snapshot = self.clear("No Rollercoin session is linked.");
            emit(&snapshot);
            return snapshot;
        }

        let (start_epoch, start_debits, attempted_at) = {
            let mut inner = lock(&self.state);
            inner.revision = inner.revision.wrapping_add(1);
            inner.fetching = true;
            inner.attempted_at = Some(now_ms());
            inner.last_source = Some(trigger.to_string());
            // Never surface a previous account's balance while a new login is
            // being read; keep the error visible instead.
            (inner.epoch, inner.total_debits, inner.attempted_at)
        };
        emit(&self.snapshot());
        self.logger
            .debug_lazy("balance", || format!("reading RLT balance ({trigger})"));

        let result = self.api.fetch_balance(credentials).await;
        let now = now_ms();
        let applied = {
            let mut inner = lock(&self.state);
            inner.revision = inner.revision.wrapping_add(1);
            inner.fetching = false;
            inner.attempted_at = Some(now);
            if inner.epoch != start_epoch {
                self.logger.debug(
                    "balance",
                    "discarding a balance read from a replaced session",
                );
                None
            } else {
                if result.ok {
                    if let Some(raw) = result.rlt_raw {
                        apply_fetched(&mut inner, raw, start_debits, now);
                        Some(true)
                    } else {
                        inner.error =
                            Some("Balance read did not return an RLT amount.".to_string());
                        Some(false)
                    }
                } else {
                    let reason = result
                        .error
                        .clone()
                        .unwrap_or_else(|| "Balance read failed.".to_string());
                    inner.error = Some(if result.unauthorized {
                        format!("Session rejected by Rollercoin (401): {reason}")
                    } else {
                        reason
                    });
                    Some(false)
                }
            }
        };

        let snapshot = self.snapshot();
        match applied {
            Some(true) => self.logger.debug_lazy("balance", || {
                format!(
                    "RLT balance {} ({}ms after dispatch, {trigger})",
                    match snapshot.rlt_raw {
                        Some(raw) => format!("{:.6}", raw as f64 / PRICE_SCALE),
                        None => "-".to_string(),
                    },
                    now.saturating_sub(attempted_at.unwrap_or(now))
                )
            }),
            Some(false) => {
                let message = snapshot
                    .error
                    .clone()
                    .unwrap_or_else(|| "balance read failed".to_string());
                let status = result.status;
                self.logger.warn(
                    "balance",
                    format!("balance sync failed ({trigger}, HTTP {status}): {message}"),
                );
            }
            None => {}
        }
        emit(&snapshot);
        snapshot
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::logger::Logger;
    use std::sync::Arc;

    fn service() -> BalanceService {
        BalanceService::new(
            Arc::new(ApiClient::with_default_timeout("http://127.0.0.1:1")),
            Arc::new(Logger::new("error")),
        )
    }

    #[test]
    fn a_confirmed_fill_reduces_the_cached_balance() {
        let service = service();
        {
            let mut inner = lock(&service.state);
            inner.rlt_raw = Some(100_000_000);
            inner.fetched_at = Some(1);
        }
        let snapshot = service.record_spend(12_345_678.0).expect("a debit");
        assert_eq!(snapshot.rlt_raw, Some(87_654_322));
        assert_eq!(snapshot.rlt(), Some(87.654322));
        assert!(snapshot.updated_at.is_some_and(|at| at > 0));
        assert_eq!(snapshot.fetched_at, Some(1), "the sync time must not move");
    }

    #[test]
    fn a_debit_never_goes_below_zero() {
        let service = service();
        {
            let mut inner = lock(&service.state);
            inner.rlt_raw = Some(900_000);
        }
        let snapshot = service.record_spend(1_000_000.0).expect("a debit");
        assert_eq!(snapshot.rlt_raw, Some(0));
    }

    #[test]
    fn a_fill_during_a_fetch_is_subtracted_from_the_fetched_balance() {
        let mut inner = Inner {
            rlt_raw: Some(50_000_000),
            ..Default::default()
        };
        // A fill lands after the request was dispatched: the upstream answer
        // predates it and must not undo the local debit.
        inner.total_debits = 900_000;
        apply_fetched(&mut inner, 40_000_000, 0, 123);
        assert_eq!(inner.rlt_raw, Some(39_100_000));
        assert_eq!(inner.fetched_at, Some(123));

        // A fill from before the dispatch is already in the fetched value; it
        // must not be subtracted a second time.
        let mut inner = Inner {
            total_debits: 900_000,
            ..Default::default()
        };
        apply_fetched(&mut inner, 40_000_000, 900_000, 456);
        assert_eq!(inner.rlt_raw, Some(40_000_000));
    }

    #[test]
    fn a_spend_during_the_first_fetch_is_not_lost() {
        let service = service();
        assert!(service.record_spend(50_000.0).is_none());
        let mut inner = lock(&service.state);
        // The first fetch was already in flight when that fill landed, so its
        // snapshot predates the charge and is corrected by the pending debit.
        apply_fetched(&mut inner, 10_000_000, 0, 1);
        assert_eq!(inner.rlt_raw, Some(9_950_000));
    }

    #[test]
    fn the_snapshot_keeps_the_wire_names_the_deck_reads() {
        let service = service();
        {
            let mut inner = lock(&service.state);
            inner.rlt_raw = Some(1_035_346_630);
            inner.fetched_at = Some(42);
        }
        let snapshot = service.snapshot_json();
        assert_eq!(snapshot["available"], true);
        assert_eq!(snapshot["rltRaw"], 1_035_346_630_i64);
        let rlt = snapshot["rlt"].as_f64().expect("scaled balance");
        assert!((rlt - 1035.34663).abs() < 1e-9, "got {rlt}");
        assert_eq!(snapshot["fetchedAt"], 42);
        assert_eq!(snapshot["autoIntervalMs"], 300_000);
        assert!(snapshot["lastError"].is_null());
    }
}
