import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MonitorWindow } from "./components/MonitorWindow.jsx";
import { BackupModal } from "./components/BackupModal.jsx";
import {
  BridgeModal,
  ConfirmModal,
  KeyModal,
  SessionModal,
  TargetModal
} from "./components/Modals.jsx";
import { BootScreen } from "./components/BootScreen.jsx";
import { Header, Hud, Ticker } from "./components/Header.jsx";
import { TargetsPanel } from "./components/TargetsPanel.jsx";
import { ReportPanel } from "./components/ReportPanel.jsx";
import { LootLog } from "./components/LootLogPanel.jsx";
import { InsightTabs, ScreenRail, SidePanel, ToastStack } from "./components/DashboardChrome.jsx";
import { useWorker } from "./useWorker.js";
import { useToasts } from "./useToasts.js";
import { useStoredChoice } from "./lib/hooks.js";
import { installNumberInputWheelGuard } from "./lib/number-input.js";
import { EVENT_RATE_STALE_MS, modeOf } from "./lib/constants.js";
import { shortId } from "./lib/format.js";
import { sound } from "./lib/sound.js";

/** Stable id for the manual-reconnect toast so it can be cleared on recovery. */
const RECONNECT_TOAST_ID = "reconnect-pending";

// The manual is a large, rarely-opened document; loading it on demand keeps the
// boot screen and the live deck free of its copy, labs, and screenshot plates.
const ManualPage = lazy(() =>
  import("./components/manual/ManualPage.jsx").then((module) => ({ default: module.ManualPage }))
);

/**
 * The manual is reachable before login, so it is a page overlay rather than a
 * protected route. `?manual=1` makes it bookmarkable and lets a fresh tab land
 * on the guide without a worker key.
 */
function manualRequested() {
  try {
    return new URLSearchParams(window.location.search).get("manual") === "1";
  } catch {
    return false;
  }
}

function setManualParam(open) {
  const url = new URL(window.location.href);
  if (open) url.searchParams.set("manual", "1");
  else {
    url.searchParams.delete("manual");
    // The document language belongs to the manual; the deck behind it is English.
    url.searchParams.delete("lang");
    // A chapter deep link belongs to the manual, not to the deck behind it.
    url.hash = "";
  }
  window.history.replaceState(null, "", url);
}

/** The screens the phone deck can show, in rail order. */
const SCREEN_IDS = ["loot", "fleet", "report", "intel", "log"];

/** Smoothed event rate, in events per minute. */
function useEventRate(count) {
  const [rate, setRate] = useState(0);
  const reference = useRef({ count: 0, at: 0 });
  useEffect(() => {
    const now = Date.now();
    const previous = reference.current;
    if (previous.at && Number.isFinite(count) && count >= previous.count) {
      const dt = (now - previous.at) / 1000;
      if (dt >= 0.4) {
        const instant = ((count - previous.count) / dt) * 60;
        setRate((current) => (current ? current * 0.6 + instant * 0.4 : instant));
      }
    }
    reference.current = { count: Number(count) || 0, at: now };
  }, [count]);
  useEffect(() => {
    const timer = setInterval(() => {
      // The counter arrives in steps (one push per telemetry tick), so only
      // decay once the next step is clearly overdue.
      if (Date.now() - reference.current.at > EVENT_RATE_STALE_MS) {
        setRate((current) => (current > 0.05 ? current * 0.82 : 0));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return rate;
}

// These panels are expensive to reconcile and only change when their own data
// does; memoising them keeps a market tick or a toast from redrawing the deck.
const MemoLootLog = memo(LootLog);
const MemoReportPanel = memo(ReportPanel);
const MemoTargetsPanel = memo(TargetsPanel);

function Dashboard({ worker, notify, toasts, dismissToast, onManual }) {
  const { snapshot, logs, logCount, status, latency, shadowSignals } = worker;
  // One panel at a time below `lg`: the stacked deck is several phone screens
  // of scrolling before the operator reaches the panel they opened the page for.
  const [screen, setScreen] = useStoredChoice("deck-screen", "loot", SCREEN_IDS);
  const [tab, setTab] = useState("feed");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [modal, setModal] = useState(null);
  const [confirmState, setConfirmState] = useState(null);
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(sound.enabled);
  const [modeBusy, setModeBusy] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  // The manual reconnect is a *pending* status: its toast lives until the feed
  // actually comes back, not until a blind timeout expires.
  const reconnectPending = useRef(false);
  // Handlers stay referentially stable so memoised cards are not invalidated by
  // a new snapshot. The ref always points at the newest worker instance.
  const workerRef = useRef(worker);
  workerRef.current = worker;
  // `configs` changes on every market tick, but the activity bootstrap only
  // needs it at click time. Reading it through a ref keeps the callback stable
  // so a market frame does not redraw the item-activity table.
  const configsRef = useRef(snapshot.configs || []);
  configsRef.current = snapshot.configs || [];

  const openMonitor = useCallback(() => setMonitorOpen(true), []);
  const recentAverage = snapshot.benchmark?.recent?.avg;
  const recentAvg =
    recentAverage == null || !Number.isFinite(Number(recentAverage))
      ? null
      : Number(recentAverage);
  const recentOrderCount = snapshot.benchmark?.recent?.orders;
  const recentOrders =
    recentOrderCount == null || !Number.isFinite(Number(recentOrderCount))
      ? 0
      : Number(recentOrderCount);

  const marketEvents = Number(snapshot.gateway?.marketEventCount ?? snapshot.gateway?.eventCount ?? 0) || 0;
  const epm = useEventRate(marketEvents);
  // The feed readout tracks every line appended to the live system log (system
  // and market alike), not just the upstream marketplace event counter.
  const feedEpm = useEventRate(logCount);
  const baseUrl = worker.getConnection().baseUrl;
  const reportByItem = useMemo(() => {
    const map = {};
    for (const item of snapshot.report?.items || []) {
      const itemId = String(item.itemId || "").toLowerCase();
      if (itemId) map[itemId] = item;
    }
    return map;
  }, [snapshot.report]);

  const askConfirm = useCallback(
    (options) => new Promise((resolve) => setConfirmState({ ...options, resolve })),
    []
  );

  const closeConfirm = (value) => {
    confirmState?.resolve(value);
    setConfirmState(null);
  };

  const toggleTarget = useCallback(async (config, active) => {
    try {
      await workerRef.current.toggleTarget(config.itemId, active);
      notify("info", active ? "TARGET ARMED" : "TARGET DISARMED", config.label || shortId(config.itemId));
    } catch (error) {
      notify("error", "ARM FAILED", error.message);
    }
  }, [notify]);

  const setMode = useCallback(async (next) => {
    const current = modeOf(snapshot.settings);
    if (next === current) return;
    // Arming live is the only transition that can spend money, so it asks
    // first. Every other move (off, shadow) is immediate and safe.
    if (next === "live") {
      const confirmed = await askConfirm({
        title: "ARM LIVE TRADING",
        message:
          "Real orders will be sent to Rollercoin using your linked session. Every signal below its target price will spend RLT. Start in shadow if you have not watched the signals yet.",
        confirmLabel: "GO LIVE",
        danger: true
      });
      if (!confirmed) return;
    }
    setModeBusy(true);
    try {
      const result = await worker.control(next);
      const applied = modeOf(result?.settings);
      if (applied === "live") {
        notify("success", "LIVE TRADING ARMED", "The sniper is armed and hunting.");
      } else if (applied === "shadow") {
        notify("info", "SHADOW MODE", "Signals are logged; no orders will be sent.");
      } else {
        notify("warn", "TRADING OFF", "All buying is stopped; the market feed stays live.");
      }
    } catch (error) {
      notify("error", "MODE CHANGE FAILED", error.message);
    } finally {
      setModeBusy(false);
    }
  }, [askConfirm, notify, snapshot.settings, worker]);

  const clearSession = async () => {
    const confirmed = await askConfirm({
      title: "CLEAR ROLLERCOIN SESSION",
      message:
        "Remove the stored access token, refresh token and Cloudflare cookie? The market feed disconnects until you paste a new session. If the Token Bridge is running, stop it first or it will re-link within 30 seconds.",
      confirmLabel: "CLEAR SESSION",
      danger: true
    });
    if (!confirmed) return;
    try {
      await worker.clearSession();
      notify("warn", "SESSION CLEARED", "Stored Rollercoin credentials were removed.");
    } catch (error) {
      notify("error", "CLEAR FAILED", error.message);
    }
  };

  const deleteTarget = useCallback(async (config) => {
    const confirmed = await askConfirm({
      title: "DELETE TARGET",
      message: `Remove ${config.label || shortId(config.itemId)} from the hunt list? Open orders are not cancelled.`,
      confirmLabel: "DELETE TARGET",
      danger: true
    });
    if (!confirmed) return;
    try {
      await workerRef.current.deleteTarget(config.itemId);
      notify("warn", "TARGET REMOVED", config.label || shortId(config.itemId));
      /* Focus would otherwise fall back to <body> when the card disappears. */
      requestAnimationFrame(() => document.getElementById("target-fleet-title")?.focus());
    } catch (error) {
      notify("error", "DELETE FAILED", error.message);
    }
  }, [askConfirm, notify]);

  const openTargetModal = useCallback((config) => {
    setModal({ type: "target", config });
  }, []);

  const addTargetModal = useCallback(() => {
    setModal({ type: "target", config: null });
  }, []);

  /**
   * Opens the target form straight from an item-activity row. An item already on
   * the fleet opens its Edit form (the id is fixed after deployment); everything
   * else opens Deploy with the row's identity, cheapest observed price and the
   * conservative quantity defaults already filled in.
   */
  const deployFromActivity = useCallback((draft) => {
    const key = String(draft?.itemId || "").toLowerCase();
    const existing = (configsRef.current || []).find(
      (config) => String(config?.itemId || "").toLowerCase() === key
    );
    if (existing) {
      setModal({ type: "target", config: existing });
    } else {
      setModal({ type: "target", config: null, prefill: draft });
    }
  }, []);

  const resetStats = useCallback(async () => {
    const confirmed = await askConfirm({
      title: "RESET LIFETIME STATS",
      message: "Wipe profit, fill counters, per-target success rates and the entire loot log? Targets and sessions are not touched.",
      confirmLabel: "RESET STATS",
      danger: true
    });
    if (!confirmed) return false;
    try {
      await workerRef.current.resetStats();
      notify("warn", "STATS RESET", "Starting a fresh scoreboard.");
      return true;
    } catch (error) {
      notify("error", "RESET FAILED", error.message);
      return false;
    }
  }, [askConfirm, notify]);

  const rotateKey = async (onPending) => {
    if (snapshot.accessKeyPinned) {
      notify("warn", "KEY IS PINNED", "WORKER_TOKEN controls this key. Change the env var to rotate.");
      return;
    }
    const confirmed = await askConfirm({
      title: "ROTATE ACCESS KEY",
      message: "Generate a new key? Every other control socket is revoked and all tabs must log in again.",
      confirmLabel: "ROTATE KEY",
      danger: true
    });
    if (!confirmed) return;
    onPending?.();
    try {
      const result = await worker.rotateAccessKey();
      setModal({ type: "key", token: result.token });
      notify("success", "KEY ROTATED", "This tab will re-link automatically.");
    } catch (error) {
      notify("error", "ROTATION FAILED", error.message);
    }
  };

  // Clear the pending "Reconnecting…" toast once the upstream reports a
  // terminal state. `control("reconnect")` only queues the command, so the
  // gateway's online/auth status push is the real completion signal. The toast
  // also has a bounded TTL in useToasts as a fallback if no push ever arrives.
  useEffect(() => {
    if (!reconnectPending.current) return;
    const status = snapshot.gateway?.status;
    if (status === "online" || status === "auth-error" || status === "auth-missing") {
      reconnectPending.current = false;
      dismissToast(RECONNECT_TOAST_ID);
    }
  }, [snapshot.gateway?.status, dismissToast]);

  const reconnect = async () => {
    setReconnecting(true);
    reconnectPending.current = true;
    notify("info", "SIGNAL SENT", "Reconnecting the market feed…", 12000, RECONNECT_TOAST_ID);
    try {
      await worker.control("reconnect");
    } catch (error) {
      reconnectPending.current = false;
      dismissToast(RECONNECT_TOAST_ID);
      notify("error", "RECONNECT FAILED", error.message);
    } finally {
      setReconnecting(false);
    }
  };

  const toggleSound = () => {
    const next = !sound.enabled;
    sound.setEnabled(next);
    setSoundOn(next);
  };

  return (
    <>
      <a className="skip-link" href="#deck-main">Skip to control panels</a>
      <Header
        snapshot={snapshot}
        status={status}
        latency={latency}
        soundOn={soundOn}
        onSound={toggleSound}
        onLogout={worker.logout}
        onSetMode={setMode}
        modeBusy={modeBusy}
        onReconnect={reconnect}
        reconnecting={reconnecting}
        onMonitor={openMonitor}
        onManual={onManual}
        onRefreshBalance={worker.refreshBalance}
        notify={notify}
      />
      <Ticker configs={snapshot.configs || []} mock={snapshot.worker?.mock} />
      <div className="deck-enter deck-enter-2 mx-auto w-full max-w-[1600px] px-3 pt-4 sm:px-4 lg:px-6">
        <Hud snapshot={snapshot} epm={epm} marketEvents={marketEvents} signals={shadowSignals} />
      </div>
      {/* Its own row, not a child of the HUD: a sticky element can only travel
          inside its containing block, and the HUD wrapper is one screen tall. */}
      <div className="sticky top-[3.625rem] z-30 mx-auto w-full max-w-[1600px] bg-night-950 px-3 pt-3 sm:px-4 lg:hidden">
        <ScreenRail screen={screen} onScreen={setScreen} />
      </div>
      {/* On a phone the market-intelligence tabs are the third thing to read,
          not the second: they sat between the HUD and the working panels, so
          the loot log only started after a full chart. Below `lg` the deck
          reorders to working panels first; from `lg` the tabs keep their place
          above the grid. */}
      <div className="deck-enter deck-enter-3 relative mx-auto mt-4 flex w-full max-w-[1600px] flex-col gap-4 px-3 sm:px-4 lg:px-6">
        {/* An inactive screen is laid out but not painted instead of
            `display:none`: the charts inside it would otherwise measure 0×0 and
            warn on every market tick they re-render. */}
        <div className={`order-2 min-w-0 lg:order-1 ${screen === "intel" ? "" : "max-lg:absolute max-lg:inset-x-0 max-lg:h-0 max-lg:overflow-hidden max-lg:invisible"}`}>
          <InsightTabs
            request={worker.request}
            configs={snapshot.configs || []}
            notify={notify}
            onEdit={openTargetModal}
            onDeploy={deployFromActivity}
          />
        </div>
        <main
          id="deck-main"
          tabIndex={-1}
          className="relative order-1 grid w-full scroll-mt-28 gap-4 pb-10 lg:order-2 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start xl:grid-cols-[minmax(0,1fr)_380px]"
        >
          {/* One wrapper per screen: a plain block on a phone (hidden unless its
              screen is lit), `contents` from `lg` so the panel itself stays the
              grid item and its column placement is untouched. */}
          <div className={`min-w-0 lg:contents ${screen === "loot" ? "" : "max-lg:absolute max-lg:inset-x-0 max-lg:h-0 max-lg:overflow-hidden max-lg:invisible"}`}>
            <MemoLootLog
              history={snapshot.history || []}
              historyTotal={snapshot.historyTotal}
              historyRevision={worker.historyRevision}
              onReset={resetStats}
              request={worker.request}
              onMonitor={openMonitor}
              recentAvg={recentAvg}
              recentOrders={recentOrders}
              tableFilters={snapshot.filters}
              filterSchema={snapshot.filterSchema}
              setTableFilter={worker.setTableFilter}
            />
          </div>
          <div className={`min-w-0 lg:contents ${screen === "report" ? "" : "max-lg:absolute max-lg:inset-x-0 max-lg:h-0 max-lg:overflow-hidden max-lg:invisible"}`}>
            <MemoReportPanel
              report={snapshot.report}
              notify={notify}
              tableFilters={snapshot.filters}
              setTableFilter={worker.setTableFilter}
            />
          </div>
          <div className={`min-w-0 lg:contents ${screen === "fleet" ? "" : "max-lg:absolute max-lg:inset-x-0 max-lg:h-0 max-lg:overflow-hidden max-lg:invisible"}`}>
            <MemoTargetsPanel
              configs={snapshot.configs || []}
              reportByItem={reportByItem}
              search={search}
              typeFilter={typeFilter}
              statusFilter={statusFilter}
              onSearch={setSearch}
              onTypeFilter={setTypeFilter}
              onStatusFilter={setStatusFilter}
              onAdd={addTargetModal}
              onEdit={openTargetModal}
              onDelete={deleteTarget}
              onToggle={toggleTarget}
              notify={notify}
              request={worker.request}
              tableFilters={snapshot.filters}
              setTableFilter={worker.setTableFilter}
            />
          </div>
          <div className={`min-w-0 lg:contents ${screen === "log" ? "" : "max-lg:absolute max-lg:inset-x-0 max-lg:h-0 max-lg:overflow-hidden max-lg:invisible"}`}>
            <SidePanel
              tab={tab}
              setTab={setTab}
              snapshot={snapshot}
              logs={logs}
              feedEpm={feedEpm}
              worker={worker}
              notify={notify}
              onEditSession={() => setModal({ type: "session" })}
              onBridge={() => setModal({ type: "bridge" })}
              onClearSession={clearSession}
              onRotate={rotateKey}
              onReset={resetStats}
              onBackup={() => setModal({ type: "backup" })}
              baseUrl={baseUrl}
              onSetMode={setMode}
            />
          </div>
        </main>
      </div>
      <div className="pixel-stripe mt-8" aria-hidden="true" />
      <footer className="border-t-2 border-line bg-night-950/70">
        <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-1 px-3 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] font-mono text-[12px] uppercase tracking-[0.08em] text-faint sm:flex-row sm:items-center sm:justify-between sm:px-4 lg:px-6">
          <span>
            <span id="footer-mode" className="text-gold">{snapshot.worker?.mock ? "MOCK" : "LIVE"}</span> · WORKER v
            <span id="footer-version">{snapshot.version || "1.0.0"}</span>
          </span>
          <span className="text-violet">Original bot by @nopaleon.0f</span>
          <span className="flex items-center gap-3">
            <button
              className="font-mono text-[12px] uppercase tracking-[0.08em] text-info hover:text-gold"
              type="button"
              onClick={onManual}
            >
              Field manual
            </button>
            <span>Not affiliated with Rollercoin</span>
          </span>
        </div>
      </footer>

      <MonitorWindow
        open={monitorOpen}
        snapshot={snapshot}
        worker={worker}
        notify={notify}
        onClose={() => setMonitorOpen(false)}
      />
      {modal?.type === "target" ? (
        <TargetModal
          config={modal.config}
          prefill={modal.prefill}
          onClose={() => setModal(null)}
          worker={worker}
          notify={notify}
          markupPct={snapshot.settings?.totalPriceMarkupPct ?? 0}
        />
      ) : null}
      {modal?.type === "session" ? (
        <SessionModal
          session={snapshot.session || {}}
          onClose={() => setModal(null)}
          worker={worker}
          notify={notify}
        />
      ) : null}
      {modal?.type === "bridge" ? (
        <BridgeModal
          onClose={() => setModal(null)}
          getConnection={worker.getConnection}
          notify={notify}
        />
      ) : null}
      {modal?.type === "key" ? (
        <KeyModal token={modal.token} onClose={() => setModal(null)} notify={notify} />
      ) : null}
      {modal?.type === "backup" ? (
        <BackupModal
          snapshot={snapshot}
          worker={worker}
          notify={notify}
          onClose={() => setModal(null)}
        />
      ) : null}
      {confirmState ? (
        <ConfirmModal
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          danger={confirmState.danger}
          onCancel={() => closeConfirm(false)}
          onConfirm={() => closeConfirm(true)}
        />
      ) : null}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

export default function App() {
  const { toasts, push, dismiss } = useToasts();
  const worker = useWorker({ notify: push });
  const { snapshot, authError, busy } = worker;
  const [manualOpen, setManualOpen] = useState(manualRequested);

  // Numbers are typed, not stepped by the wheel. Installing the guard once at
  // the shell covers every form now and any numeric field added later.
  useEffect(() => installNumberInputWheelGuard(), []);

  const openManual = useCallback(() => {
    setManualParam(true);
    setManualOpen(true);
  }, []);
  const closeManual = useCallback(() => {
    setManualParam(false);
    setManualOpen(false);
  }, []);

  return (
    <div className="deck-bg min-h-dvh">
      {snapshot ? (
        <Dashboard worker={worker} notify={push} toasts={toasts} dismissToast={dismiss} onManual={openManual} />
      ) : (
        <BootScreen onLogin={worker.login} busy={busy} error={authError} onManual={openManual} />
      )}
      {!snapshot ? <ToastStack toasts={toasts} onDismiss={dismiss} /> : null}
      {manualOpen ? (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-[75] flex items-center justify-center bg-night-950">
              <div className="manual-boot" role="status">
                <span className="led led-pulse bg-gold" aria-hidden="true" />
                Loading field manual…
              </div>
            </div>
          }
        >
          <ManualPage onClose={closeManual} />
        </Suspense>
      ) : null}
    </div>
  );
}
