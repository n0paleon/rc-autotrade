import { lazy, memo, Suspense, useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./ModalShell.jsx";
import { ItemMonitor } from "./ItemMonitor.jsx";
import TrendPanel from "./TrendPanel.jsx";
import { FeedPanel } from "./FeedPanel.jsx";
import { LinkPanel } from "./LinkPanel.jsx";
import { RuntimeConfigPanel } from "./RuntimeConfigPanel.jsx";
import { tabKeyDown } from "../lib/hooks.js";
import { formatInt } from "../lib/format.js";

const EventChart = lazy(() => import("./EventChart.jsx"));

function PanelSkeleton({ height = 300 }) {
  return (
    <section className="panel" aria-hidden="true">
      <div className="panel-head">
        <span className="skeleton block h-4 w-40" />
      </div>
      <div className="p-4">
        <div className="skeleton border-2 border-line" style={{ height }} />
      </div>
    </section>
  );
}

/** Memoised Suspense boundary: a market tick must not redraw the activity chart. */
const MemoActivityChart = memo(function ActivityChart({ request, onSummary }) {
  return (
    <Suspense fallback={<PanelSkeleton height={220} />}>
      <EventChart request={request} onSummary={onSummary} />
    </Suspense>
  );
});

// These panels are expensive to reconcile and only change when their own data
// does; memoising them keeps a market tick or a toast from redrawing the deck.
const MemoTrendPanel = memo(TrendPanel);
const MemoFeedPanel = memo(FeedPanel);
// The item monitor owns its own polling and filter state; a market tick must not
// re-render it (nor reset an in-flight name lookup).
const MemoItemMonitor = memo(ItemMonitor);

export function SidePanel({ tab, setTab, snapshot, logs, feedEpm, worker, notify, onEditSession, onBridge, onClearSession, onRotate, onReset, onBackup, baseUrl, onSetMode }) {
  const tabs = [
    { id: "feed", label: "FEED" },
    { id: "link", label: "LINK" },
    { id: "config", label: "CONFIG" }
  ];
  return (
    <aside className="flex min-w-0 flex-col gap-3 max-lg:order-4 lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1 lg:row-span-3 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto">
      <div className="tab-rail" role="tablist" aria-label="Control panels">
        {tabs.map((item) => (
          <button
            key={item.id}
            id={`deck-tab-${item.id}`}
            className="pixel-tab"
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            aria-controls="deck-tab-panel"
            tabIndex={tab === item.id ? 0 : -1}
            onClick={() => setTab(item.id)}
            onKeyDown={tabKeyDown}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        key={tab}
        id="deck-tab-panel"
        role="tabpanel"
        aria-labelledby={`deck-tab-${tab}`}
        className="tab-panel flex min-w-0 flex-col gap-3"
      >
        {tab === "feed" ? <MemoFeedPanel logs={logs} onClear={worker.clearLogs} notify={notify} epm={feedEpm} logLevel={snapshot.worker?.logLevel} /> : null}
        {tab === "link" ? (
          <LinkPanel
            snapshot={snapshot}
            worker={worker}
            notify={notify}
            onEditSession={onEditSession}
            onBridge={onBridge}
            onClearSession={onClearSession}
            onRotate={onRotate}
          />
        ) : null}
        {tab === "config" ? (
          <RuntimeConfigPanel
            snapshot={snapshot}
            worker={worker}
            notify={notify}
            onReset={onReset}
            onBackup={onBackup}
            baseUrl={baseUrl}
            onSetMode={onSetMode}
          />
        ) : null}
      </div>
    </aside>
  );
}

export function ToastStack({ toasts, onDismiss }) {
  const previousFocus = useRef(null);
  const dismissFrom = (event, id) => {
    const hadFocus = document.activeElement === event.currentTarget;
    onDismiss(id);
    if (!hadFocus) return;
    const target = previousFocus.current;
    requestAnimationFrame(() => {
      if (target instanceof HTMLElement && target.isConnected && target !== document.body) {
        target.focus({ preventScroll: true });
      } else {
        document.getElementById("deck-main")?.focus({ preventScroll: true });
      }
    });
  };
  return createPortal(
    <div
      className="pointer-events-none fixed left-[max(0.75rem,env(safe-area-inset-left))] right-[max(0.75rem,env(safe-area-inset-right))] bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-[60] flex flex-col items-end gap-2 sm:left-auto sm:right-[max(1rem,env(safe-area-inset-right))] sm:bottom-[max(1rem,env(safe-area-inset-bottom))] sm:w-[360px]"
      aria-live="polite"
      role="region"
      aria-label="Notifications"
      onFocusCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          previousFocus.current = event.relatedTarget;
        }
      }}
    >
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.kind} w-full${toast.leaving ? " is-leaving" : ""}`}>
          <Icon
            name={toast.kind === "success" ? "i-check" : toast.kind === "error" || toast.kind === "warn" ? "i-alert" : "i-bolt"}
            className={`mt-0.5 h-3.5 w-3.5 ${
              toast.kind === "success"
                ? "text-signal"
                : toast.kind === "error"
                  ? "text-danger"
                  : toast.kind === "warn"
                    ? "text-gold"
                    : "text-info"
            }`}
          />
          <div className="min-w-0 flex-1">
            <span className="block font-sans text-[12px] font-semibold uppercase tracking-[0.08em] text-ink">{toast.title}</span>
            <span className="mt-0.5 block text-body leading-relaxed text-muted">{toast.message}</span>
          </div>
          <button
            className="toast-close"
            type="button"
            aria-label={`Dismiss ${toast.title}`}
            title="Dismiss"
            onClick={(event) => dismissFrom(event, toast.id)}
          >
            <Icon name="i-x" className="h-3 w-3" />
          </button>
        </div>
      ))}
    </div>,
    document.body
  );
}

const INSIGHT_TABS = [
  { id: "market", label: "Market", title: "Market activity" },
  { id: "items", label: "Items", title: "Item activity" },
  { id: "trends", label: "Trends", title: "Trend watch" }
];

/** The phone's screens. One deck panel is visible at a time below `lg`. */
const SCREENS = [
  { id: "loot", label: "Loot" },
  { id: "fleet", label: "Fleet" },
  { id: "report", label: "Report" },
  { id: "intel", label: "Intel" },
  { id: "log", label: "Log" }
];

/**
 * Phone-only screen selector. The deck stacks five full panels on a narrow
 * viewport, which is several screens of scrolling before the operator reaches
 * the one they opened the page for; this turns the stack into a cabinet with
 * one screen lit at a time. Desktop keeps every panel visible.
 */
export function ScreenRail({ screen, onScreen }) {
  return (
    <div className="screen-rail lg:hidden" role="group" aria-label="Deck screens">
      {SCREENS.map((item) => (
        <button
          key={item.id}
          className="pixel-tab"
          type="button"
          aria-pressed={screen === item.id}
          onClick={() => onScreen(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The three market-intelligence panels answer the same question at different
 * zoom levels, so they share one slot instead of stacking three full-width
 * panels above the working deck. Only the active peer stays mounted, so its
 * polling stops when another tab takes the slot.
 *
 * The tab rail hugs its content instead of stretching across the deck: it is a
 * content selector, and the equal-width version competed with the control rail
 * beside the feed. Each cartridge carries the count its panel reports, so the
 * rail says how much is behind a tab before it is opened.
 */
export function InsightTabs({ request, configs, notify, onEdit, onDeploy }) {
  const [tab, setTab] = useState("market");
  const [counts, setCounts] = useState({});

  // The panels own their data, so they report their size up instead of the rail
  // fetching the same numbers a second time.
  const noteCount = useCallback((id, value) => {
    setCounts((previous) => (previous[id] === value ? previous : { ...previous, [id]: value }));
  }, []);
  const reportMarket = useCallback((value) => noteCount("market", value), [noteCount]);
  const reportItems = useCallback((value) => noteCount("items", value), [noteCount]);
  const reportTrends = useCallback((value) => noteCount("trends", value), [noteCount]);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="tab-rail tab-rail-fit" role="tablist" aria-label="Market intelligence">
        {INSIGHT_TABS.map((item) => (
          <button
            key={item.id}
            id={`insight-tab-${item.id}`}
            className="pixel-tab"
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            aria-controls="insight-tab-panel"
            tabIndex={tab === item.id ? 0 : -1}
            title={item.title}
            onClick={() => setTab(item.id)}
            onKeyDown={tabKeyDown}
          >
            {item.label}
            {/* A dash, not a missing slot: only the open tab is mounted, so the
                other counts arrive once that panel has read them. */}
            <span
              className="tab-count"
              title={counts[item.id] == null ? "Not read yet — open this tab to count it" : undefined}
            >
              {counts[item.id] == null ? "—" : formatInt(counts[item.id])}
            </span>
          </button>
        ))}
      </div>
      <div
        key={tab}
        id="insight-tab-panel"
        role="tabpanel"
        aria-labelledby={`insight-tab-${tab}`}
        className="tab-panel min-w-0"
      >
        {tab === "market" ? <MemoActivityChart request={request} onSummary={reportMarket} /> : null}
        {tab === "items" ? (
          <MemoItemMonitor request={request} notify={notify} onDeploy={onDeploy} onSummary={reportItems} />
        ) : null}
        {tab === "trends" ? (
          <MemoTrendPanel configs={configs} onEdit={onEdit} onSummary={reportTrends} />
        ) : null}
      </div>
    </div>
  );
}
