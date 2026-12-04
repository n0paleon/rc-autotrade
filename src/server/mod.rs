//! HTTP control plane and control WebSocket for the deck.
//!
//! Routes read and mutate the in-memory store and engine, serve the static
//! deck from `dist/`, and push state to every open `rcw.v1` control socket.

use std::sync::atomic::{AtomicI64, AtomicU16, Ordering};
use std::sync::{Arc, Mutex};

use axum::body::Bytes;
use serde::Serialize;
use serde_json::Value;
use tokio::sync::broadcast;

use crate::api::ApiClient;
use crate::balance::BalanceService;
use crate::clock::now_ms;
use crate::config::Config;
use crate::engine::{Engine, MarketTick};
use crate::feed::FeedHandle;
use crate::item_info::ItemInfoService;
use crate::keepalive::KeepaliveService;
use crate::latency::LatencyTracker;
use crate::lock::lock;
use crate::logger::Logger;
use crate::mock::MockHandle;
use crate::store::Store;
use crate::system::SystemMonitor;

mod analytics;
mod auth;
mod backup;
mod balance;
mod configs;
mod error;
mod filters;
mod history;
mod item_info;
mod router;
mod sessions;
mod settings;
mod system;
mod views;
mod watch;
mod ws;

use watch::WatchRegistry;

#[cfg(test)]
mod tests;

pub use auth::Auth;
pub use router::router;

pub struct AppState {
    pub store: Mutex<Store>,
    pub engine: Mutex<Engine>,
    /// Read-only replica of the database.
    ///
    /// The chart, loot-log and benchmark endpoints read through this connection
    /// instead of `store`, so decoding history never waits on — or blocks — the
    /// writer that the market frame path needs for every frame.
    pub read_db: Arc<crate::db::ReadDb>,
    /// Purchase requests already in flight, so shutdown can wait for them.
    pub tasks: Arc<crate::tasks::TaskTracker>,
    pub api: Arc<ApiClient>,
    pub item_info: Arc<ItemInfoService>,
    /// Memory-only RLT wallet snapshot; never persisted.
    pub balance: Arc<BalanceService>,
    pub latency: Arc<Mutex<LatencyTracker>>,
    pub gateway: Mutex<Option<FeedHandle>>,
    pub mock: Mutex<Option<MockHandle>>,
    pub keepalive: Mutex<Option<Arc<KeepaliveService>>>,
    pub system: Arc<Mutex<SystemMonitor>>,
    pub logger: Arc<Logger>,
    pub config: Config,
    pub started_at: i64,
    pub port: AtomicU16,
    /// Receive time of the newest upstream frame, in ms. The price sampler uses
    /// it to tell a quiet item (frames still arriving for others) apart from a
    /// feed that is actually down.
    pub last_frame_at: AtomicI64,
    /// Every control-socket frame, already serialised into its envelope. The
    /// buffer is shared (`Bytes`) so each socket clones a handle instead of
    /// re-encoding the payload.
    pub hub: broadcast::Sender<Bytes>,
    /// Items a control socket asked to follow for the target form. Kept out of
    /// `hub` frames until a frame for that exact id arrives.
    watched: Mutex<WatchRegistry>,
    /// Queue into the market coalescer. `None` before the worker starts.
    pub market: Mutex<Option<tokio::sync::mpsc::Sender<Box<MarketTick>>>>,
    /// Bumped when the worker access key is rotated so open control sockets
    /// can be closed with code 4003 (the deck reconnects with the new key).
    pub auth_epoch: tokio::sync::watch::Sender<u64>,
    /// Coalesces concurrent session refreshes (feed 401 + scheduled tick).
    pub refresh_lock: tokio::sync::Mutex<()>,
}

/// One control-socket frame: `{"type": ..., "data": ..., "at": ...}`.
///
/// Serialising the envelope directly avoids building the payload string first
/// and copying it into a second buffer on every broadcast.
#[derive(Serialize)]
struct Envelope<'a, T: ?Sized> {
    #[serde(rename = "type")]
    kind: &'a str,
    data: &'a T,
    at: i64,
}

impl AppState {
    /// Lock order is always `store` → `engine` (both are std mutexes, so this
    /// ordering is what keeps the two guards from deadlocking).
    ///
    /// The read replica is opened here rather than in the caller so every
    /// runtime — the binary and both test harnesses — gets the same connection
    /// topology. It is fallible because a replica that cannot open would leave
    /// the deck without charts; failing at boot is better than serving empty
    /// history.
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        config: Config,
        store: Store,
        engine: Engine,
        api: Arc<ApiClient>,
        item_info: Arc<ItemInfoService>,
        latency: Arc<Mutex<LatencyTracker>>,
        system: Arc<Mutex<SystemMonitor>>,
        logger: Arc<Logger>,
    ) -> Result<Self, String> {
        let read_db = Arc::new(crate::db::ReadDb::open(
            &store.data_dir,
            Some(store.db_metrics()),
        )?);
        let (hub, _) = broadcast::channel(1_024);
        let (auth_epoch, _) = tokio::sync::watch::channel(0u64);
        let balance = Arc::new(BalanceService::new(api.clone(), logger.clone()));
        let state = Self {
            store: Mutex::new(store),
            engine: Mutex::new(engine),
            read_db,
            tasks: Arc::new(crate::tasks::TaskTracker::new()),
            api,
            item_info,
            balance,
            latency,
            gateway: Mutex::new(None),
            mock: Mutex::new(None),
            keepalive: Mutex::new(None),
            system,
            logger: logger.clone(),
            started_at: now_ms(),
            port: AtomicU16::new(config.port),
            last_frame_at: AtomicI64::new(0),
            config,
            hub,
            watched: Mutex::new(WatchRegistry::default()),
            market: Mutex::new(None),
            auth_epoch,
            refresh_lock: tokio::sync::Mutex::new(()),
        };
        // Every log line also reaches connected decks, like `logger.setSink`.
        let sink_hub = state.hub.clone();
        logger.set_sink(Arc::new(move |entry| {
            if sink_hub.receiver_count() == 0 {
                return;
            }
            let Ok(frame) = serde_json::to_string(&Envelope {
                kind: "log",
                data: &entry,
                at: now_ms(),
            }) else {
                return;
            };
            let _ = sink_hub.send(Bytes::from(frame));
        }));
        Ok(state)
    }

    /// Data directory of the open store, cheap to clone.
    pub fn data_dir(&self) -> std::path::PathBuf {
        lock(&self.store).data_dir.clone()
    }

    /// True while at least one control socket is connected.
    pub fn has_control_clients(&self) -> bool {
        self.hub.receiver_count() > 0
    }

    /// Registers one live-quote subscriber for `item_id`.
    pub fn watch_item(&self, item_id: &str) {
        lock(&self.watched).watch(item_id);
    }

    /// Releases one live-quote subscriber for `item_id`.
    pub fn unwatch_item(&self, item_id: &str) {
        lock(&self.watched).unwatch(item_id);
    }

    /// True while any item on any socket is being watched. The frame path uses
    /// this to skip the extra normalisation entirely on a headless worker.
    pub fn has_item_watchers(&self) -> bool {
        !lock(&self.watched).is_empty()
    }

    pub fn is_item_watched(&self, item_id: &str) -> bool {
        lock(&self.watched).contains(item_id)
    }

    /// True when a quote for `item_id` may be sent at `at`.
    pub fn quote_is_due(&self, item_id: &str, at: i64) -> bool {
        lock(&self.watched).quote_is_due(item_id, at)
    }

    pub fn set_port(&self, port: u16) {
        self.port.store(port, Ordering::Relaxed);
    }

    pub fn actual_port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    pub fn keepalive_service(&self) -> Option<Arc<KeepaliveService>> {
        lock(&self.keepalive).clone()
    }

    pub fn wake_keepalive(&self, reason: &str) {
        if let Some(service) = self.keepalive_service() {
            service.wake(reason);
        }
    }

    /// Serialises one envelope and hands the same buffer to every socket.
    ///
    /// Serialising per receiver meant a deep `Value` clone plus a `to_string`
    /// per client per frame. With no socket connected nothing is built at all.
    pub fn broadcast_serialized<T: Serialize + ?Sized>(&self, kind: &str, data: &T) {
        if self.hub.receiver_count() == 0 {
            return;
        }
        let Ok(frame) = serde_json::to_string(&Envelope {
            kind,
            data,
            at: now_ms(),
        }) else {
            return;
        };
        let _ = self.hub.send(Bytes::from(frame));
    }

    /// Convenience wrapper for callers that already hold a `Value`.
    pub fn broadcast(&self, kind: &str, data: Value) {
        self.broadcast_serialized(kind, &data);
    }
}

/// Reopens the market feed after a credential change.
///
/// `force` mirrors the `mustReplace` rule: manual/bridge session changes
/// always reconnect (the open socket still uses the old token), while a
/// scheduled refresh only reconnects a feed that is already down.
pub async fn reconnect_gateway(state: &Arc<AppState>, reason: &str, force: bool) {
    let gateway = lock(&state.gateway).clone();
    if let Some(gateway) = gateway
        && (force || gateway.status() != "online")
    {
        gateway.reconnect(reason).await;
    }
}
