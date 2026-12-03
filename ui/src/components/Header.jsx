import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./ModalShell.jsx";
import { ModeMenu } from "./ModeMenu.jsx";
import { WalletChip } from "./WalletChip.jsx";
import { useNow } from "../lib/hooks.js";
import { modeOf } from "../lib/constants.js";
import {
  fixedPrice,
  formatCountdown,
  formatInt,
  formatMs,
  formatRlt,
  formatTime,
  formatUptime,
  latencyChannelLabel,
  latencyClass,
  relTime,
  runtimeHot,
  shortId,
  winRatePct
} from "../lib/format.js";
import { winrateClass } from "../lib/report.js";

/** Header chip text per trading mode. */
const MODE_CHIP = { off: "PAUSED", shadow: "SHADOW", live: "ARMED" };
const MODE_CHIP_CLASS = { off: "chip-paused", shadow: "chip-dry", live: "chip-armed" };

/**
 * Per-page-load dismissal for the desktop docs hint.
 *
 * Module scope survives a Header remount (reconnect, snapshot swap) but resets
 * on a real page load, which is exactly "show on every initial load, close for
 * the rest of this load".
 */
let docsHintDismissedThisLoad = false;

/**
 * Below `sm` the header has room for the brand, the mode picker, the link chip
 * and the menu trigger — not for six more buttons. They move into this menu
 * instead of overflowing the row (which pushed the wordmark under the mode
 * trigger on a 390px phone). Desktop keeps the direct buttons: they are one
 * click away and a phone is the only surface where the row runs out of width.
 */
function HeaderMenu({ soundOn, onSound, onReconnect, reconnecting, onMonitor, onManual, onLogout }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const [anchor, setAnchor] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    const place = () => {
      // Above `sm` the trigger is display:none and the direct buttons are back;
      // a menu left open across that breakpoint would float over the deck.
      if (!triggerRef.current?.getClientRects().length) {
        setOpen(false);
        return;
      }
      const rect = triggerRef.current.getBoundingClientRect();
      if (!rect) return;
      const width = 232;
      setAnchor({
        top: rect.bottom + 6,
        left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
        width
      });
    };
    place();
    const onPointerDown = (event) => {
      if (menuRef.current?.contains(event.target)) return;
      if (triggerRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  // The menu is portalled to the end of <body>, so a Tab from its last row
  // would leave the page. Send focus back to the trigger instead.
  useEffect(() => {
    if (!open || !anchor) return;
    menuRef.current?.querySelector('[role="menuitem"]')?.focus();
  }, [open, anchor]);

  const run = (action) => {
    setOpen(false);
    action();
  };

  const itemClass =
    "flex min-h-11 w-full items-center gap-2 px-3 py-2.5 text-left font-mono text-[12px] font-bold uppercase tracking-[0.08em] text-ink-dim hover:bg-night-850 hover:text-ink focus-visible:bg-night-850";

  return (
    <>
      <button
        ref={triggerRef}
        className="icon-btn h-10 w-10 sm:hidden"
        type="button"
        aria-label="Deck menu"
        title="Deck menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="i-menu" />
      </button>
      {open && anchor
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label="Deck menu"
              className="panel mode-menu fixed z-[80] overflow-hidden py-1"
              style={{ top: `${anchor.top}px`, left: `${anchor.left}px`, width: `${anchor.width}px` }}
              onKeyDown={(event) => {
                if (event.key !== "Tab") return;
                event.preventDefault();
                setOpen(false);
                triggerRef.current?.focus();
              }}
            >
              <button
                className={itemClass}
                type="button"
                role="menuitem"
                disabled={reconnecting}
                aria-busy={reconnecting}
                onClick={() => run(onReconnect)}
              >
                <Icon name="i-refresh" className="h-3.5 w-3.5 shrink-0 text-info" />
                {reconnecting ? "Reconnecting…" : "Reconnect feed"}
              </button>
              <button className={itemClass} type="button" role="menuitem" onClick={() => run(onMonitor)}>
                <Icon name="i-pulse" className="h-3.5 w-3.5 shrink-0 text-signal" />
                Monitor window
              </button>
              <button className={itemClass} type="button" role="menuitem" onClick={() => run(onManual)}>
                <Icon name="i-book" className="h-3.5 w-3.5 shrink-0 text-gold" />
                Docs
              </button>
              <button className={itemClass} type="button" role="menuitem" onClick={() => run(onSound)}>
                <Icon name={soundOn ? "i-sound" : "i-mute"} className="h-3.5 w-3.5 shrink-0 text-gold" />
                {soundOn ? "Mute sound" : "Enable sound"}
              </button>
              <button className={`${itemClass} text-danger hover:text-danger`} type="button" role="menuitem" onClick={() => run(onLogout)}>
                <Icon name="i-power" className="h-3.5 w-3.5 shrink-0" />
                Lock deck
              </button>
            </div>,
            document.body
          )
        : null}
    </>
  );
}

function sessionSummary(session = {}, settings = {}, worker = {}, now = Date.now()) {
  const remaining = session.expiresAt ? session.expiresAt - now : null;
  let value = "NO TOKEN";
  let sub = "PASTE A TOKEN TO GO LIVE";
  let width = 0;
  let cls = "";

  if (session.hasAccessToken) {
    if (session.lastError) {
      value = "TOKEN ERROR";
      sub = "PASTE A FRESH SESSION";
      width = 100;
      cls = "bg-danger";
    } else if (session.expiresAt && remaining <= 0) {
      value = "EXPIRED";
      sub = "PASTE A FRESH SESSION";
      width = 100;
      cls = "bg-danger";
    } else if (worker.mock && session.source === "mock") {
      value = "SIMULATED";
      sub = "MOCK TOKEN ACTIVE";
      width = 100;
      cls = "bg-signal";
    } else {
      const expiring = remaining != null && remaining <= 10 * 60_000;
      value = expiring ? "EXPIRING" : "LINKED";
      sub = remaining != null ? `REFRESH IN ${formatCountdown(remaining)}` : "AUTO REFRESH ON";
      width = remaining != null ? Math.max(2, Math.min(100, (remaining / 3_600_000) * 100)) : 100;
      cls = expiring ? "bg-warn" : "bg-signal";
    }
    if (!settings.autoRefresh && !session.lastError) {
      sub = remaining != null ? `REFRESH IN ${formatCountdown(remaining)} · AUTO OFF` : "AUTO REFRESH OFF";
    }
  }

  return { value, sub, width, cls, remaining };
}

export function Header({ snapshot, status, latency, soundOn, onSound, onLogout, onSetMode, modeBusy, onReconnect, reconnecting, onMonitor, onManual, onRefreshBalance, notify }) {
  const now = useNow(1000);
  const gateway = snapshot.gateway?.status;
  let connLabel = "LINK LOST";
  let connClass = "chip-offline";
  if (status === "online") {
    if (gateway === "online") {
      connLabel = "ONLINE";
      connClass = "chip-online";
    } else if (gateway === "connecting") {
      connLabel = "SYNCING";
      connClass = "chip-warn";
    } else if (gateway === "auth-missing") {
      connLabel = "NO TOKEN";
      connClass = "chip-warn";
    } else if (gateway === "auth-error") {
      connLabel = "AUTH ERR";
      connClass = "chip-offline";
    } else {
      connLabel = "FEED DOWN";
      connClass = "chip-offline";
    }
  } else if (status === "connecting") {
    connLabel = "LINKING";
    connClass = "chip-warn";
  }

  const settings = snapshot.settings || {};
  const mode = modeOf(settings);
  const trading = MODE_CHIP[mode];
  const tradingClass = `chip ${MODE_CHIP_CLASS[mode]}`;
  const [showDocsHint, setShowDocsHint] = useState(() => !docsHintDismissedThisLoad);
  const docsButtonRef = useRef(null);

  const dismissDocsHint = () => {
    docsHintDismissedThisLoad = true;
    setShowDocsHint(false);
  };

  const openDocs = () => {
    dismissDocsHint();
    onManual();
  };

  return (
    <header className="deck-enter sticky top-0 z-40 border-b-2 border-line bg-night-950 pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex min-h-14 w-full max-w-[1600px] items-center gap-3 px-3 max-[359px]:gap-2 max-[359px]:px-2 sm:px-4 lg:px-6">
        <div className="flex min-w-0 shrink items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[#05030f] bg-gold text-[#1a1000] shadow-[0_0_0_2px_var(--color-line-strong),3px_3px_0_#05030f] max-[479px]:hidden">
            <svg viewBox="0 0 16 16" className="h-5 w-5" aria-hidden="true"><use href="#i-coin" /></svg>
          </div>
          {/* The wordmark never wraps and never forces the row wider: once the
              wallet chip shares the bar it is clipped from the tail ("TURU.RC"
              → "TURU…") and the readable tail comes back as the row grows. */}
          <div className="min-w-0 whitespace-nowrap">
            <h1 className="flex items-center gap-2 leading-none">
              {/* `whitespace-nowrap` and `overflow-hidden` belong to the
                  utilities, not `.brand-wordmark`: its base `nowrap` is not
                  layered, so layering them could not override it in the wrong
                  order. */}
              <span className="brand-wordmark max-w-full overflow-hidden whitespace-nowrap text-ellipsis text-[24px] leading-none text-ink max-[359px]:text-[20px]">
                TURU.RC
              </span>
              <span className="hidden border border-pink/60 bg-pink/15 px-1 py-0.5 font-mono text-[12px] font-bold text-pink xl:inline">1P</span>
              <span className="hidden truncate font-mono text-[12px] font-bold uppercase tracking-[0.08em] text-pink xl:inline">Market Sniper</span>
            </h1>
            <p className="mt-1 hidden font-mono text-[12px] uppercase tracking-[0.08em] text-faint lg:block">
              Arcade control deck
            </p>
          </div>
        </div>
        <div className="relative hidden h-8 shrink-0 items-center border-l-2 border-line pl-3 sm:flex">
          <button
            ref={docsButtonRef}
            className="inline-flex h-8 items-center gap-1.5 font-mono text-[12px] font-bold uppercase tracking-[0.08em] text-gold hover:text-ink"
            type="button"
            onClick={openDocs}
            title="Field manual: targets, prices and formulas"
          >
            <Icon name="i-book" className="h-3.5 w-3.5" />
            Docs
          </button>
          {showDocsHint ? (
            <div className="docs-hint" role="note" aria-label="Petunjuk tombol dokumentasi">
              <p className="docs-hint-copy">Klik <b>DOCS</b> untuk membuka halaman dokumentasi.</p>
              <button
                className="docs-hint-close"
                type="button"
                onClick={() => {
                  dismissDocsHint();
                  docsButtonRef.current?.focus({ preventScroll: true });
                }}
                aria-label="Tutup petunjuk dokumentasi"
                title="Tutup petunjuk"
              >
                <Icon name="i-x" className="h-2.5 w-2.5" />
              </button>
            </div>
          ) : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
          {/* The account wallet sits beside the trading mode: both answer
              "can I buy right now?", and the chip is also its own refresh
              control. On a phone its reading drops (the button stays, the
              accessible name and the tooltip keep it legible). */}
          <WalletChip
            balance={snapshot.balance}
            session={snapshot.session}
            mock={Boolean(snapshot.worker?.mock)}
            now={now}
            onRefresh={onRefreshBalance}
            notify={notify}
          />
          <ModeMenu mode={mode} busy={modeBusy} onChange={onSetMode} />
          <button
            className="btn btn-ghost btn-sm hidden sm:inline-flex"
            type="button"
            onClick={onReconnect}
            disabled={reconnecting}
            data-busy={reconnecting ? "true" : undefined}
            aria-busy={reconnecting}
            aria-label="Reconnect market feed"
            title="Reconnect the market feed"
          >
            <Icon name="i-refresh" className="h-3 w-3" />
            <span className="hidden lg:inline">{reconnecting ? "Reconnecting…" : "Reconnect"}</span>
          </button>
          <span id="trading-state" className={`${tradingClass} hidden lg:inline-flex`}>
            <span className="led led-pulse" />{trading}
          </span>
          <span id="conn-chip" className={`chip ${connClass}`} title={snapshot.gateway?.lastError || "Control-plane link status"}>
            <span className="led" />{connLabel}
          </span>
          <button
            className="hidden items-center gap-1 font-mono text-[12px] text-info hover:text-ink lg:inline-flex"
            type="button"
            title="Open the monitor window — order benchmark, latency and system"
            aria-label={`Open monitor window, current upstream latency ${latency != null ? `${latency} milliseconds` : "unknown"}`}
            onClick={onMonitor}
          >
            <Icon name="i-wifi" className="h-3 w-3" />
            <span className="tabular-nums">{latency != null ? `${latency}ms` : "--"}</span>
          </button>
          <span className="hidden items-center gap-1 font-mono text-[12px] text-violet lg:inline-flex" title="Local time">
            <Icon name="i-clock" className="h-3 w-3" />
            <span className="tabular-nums">{formatTime(now)}</span>
          </span>
          <button
            className="icon-btn hidden h-8 w-8 sm:inline-flex"
            type="button"
            aria-label="Open monitor window"
            title="Monitor — order benchmark, latency and system"
            onClick={onMonitor}
          >
            <Icon name="i-pulse" />
          </button>
          <button
            className="icon-btn hidden sm:inline-flex sm:h-8 sm:w-8"
            type="button"
            aria-label={soundOn ? "Mute sound" : "Enable sound"}
            aria-pressed={soundOn}
            title="Sound effects"
            onClick={onSound}
          >
            <Icon name={soundOn ? "i-sound" : "i-mute"} />
          </button>
          <button className="icon-btn icon-btn-danger hidden sm:inline-flex sm:h-8 sm:w-8" type="button" aria-label="Lock control deck" title="Lock deck" onClick={onLogout}>
            <Icon name="i-power" />
          </button>
          <HeaderMenu
            soundOn={soundOn}
            onSound={onSound}
            onReconnect={onReconnect}
            reconnecting={reconnecting}
            onMonitor={onMonitor}
            onManual={openDocs}
            onLogout={onLogout}
          />
        </div>
      </div>
      <div className="pixel-stripe" aria-hidden="true" />
    </header>
  );
}

export function Ticker({ configs, mock }) {
  return (
    <section className="deck-enter deck-enter-1 hidden border-b-2 border-line bg-night-900/70 sm:block" aria-label="Market wire">
      <div className="mx-auto flex h-9 w-full max-w-[1600px] items-center gap-3 px-3 sm:px-4 lg:px-6">
        <div className="flex shrink-0 items-center gap-1.5 font-mono text-[12px] font-bold uppercase tracking-[0.08em] text-gold">
          <span className="led bg-gold" />Market wire
        </div>
        <div className="ticker-track min-w-0 flex-1">
          <div className="ticker-content">
            {configs.length === 0 ? (
              <span className="px-4 font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
                No targets deployed. The market is quiet.
              </span>
            ) : (
              configs.map((config) => {
                const runtime = config.runtime || {};
                const hot = runtimeHot(config);
                return (
                  <span className="flex shrink-0 items-center gap-2 border-r-2 border-line/70 px-3 font-mono text-[12px]" key={config.itemId}>
                    <span className="text-ink-dim">{config.label || `ITEM ${shortId(config.itemId)}`}</span>
                    <span className={hot ? "text-gold" : "text-info"}>
                      {Number.isFinite(runtime.lastPrice) ? `${fixedPrice(runtime.lastPrice)} RLT` : "—"}
                    </span>
                    <span className="text-[12px] uppercase tracking-[0.08em] text-violet">
                      {Number.isFinite(runtime.lastStock) ? `Book ${formatInt(runtime.lastStock)}` : "Waiting"}
                    </span>
                    <span className="text-line-strong" aria-hidden="true">◆</span>
                  </span>
                );
              })
            )}
          </div>
        </div>
        <div className={`chip h-5 shrink-0 max-[359px]:hidden ${mock ? "chip-warn" : "chip-online"}`}>
          {mock ? "Mock" : "Live"}
        </div>
      </div>
    </section>
  );
}

/** Lamp colour for the session tile, keyed by the meter class `sessionSummary`
 *  picked. A tile whose lamp has nothing to report stays muted, not lit. */
const SESSION_LAMP = {
  "bg-signal": "signal",
  "bg-warn": "warn",
  "bg-danger": "danger",
  "": "muted"
};

/** Freshness budget for the "signals" readout: a signal is "hot" for 6s. */
const SIGNAL_HOT_MS = 6000;

export function Hud({ snapshot, epm, marketEvents, signals }) {
  const now = useNow(1000);
  const stats = snapshot.stats || {};
  const configs = snapshot.configs || [];
  const latency = snapshot.latency || {};
  const fresh = latency.freshest || null;
  const hot = configs.filter((config) => runtimeHot(config)).length;
  const armed = configs.filter((config) => config.active).length;
  const session = sessionSummary(snapshot.session, snapshot.settings, snapshot.worker, now);
  const feedLive = snapshot.gateway?.status === "online";
  const signalCount = Number(signals?.count) || 0;
  const signalHot = Boolean(signals?.lastAt) && now - signals.lastAt < SIGNAL_HOT_MS;
  const profit = Number(stats.profitRlt) || 0;
  // Winrate uses completed orders as the denominator and counts wins
  // (non-negative profit, zero included).
  const completed = (Number(stats.filled) || 0) + (Number(stats.failed) || 0);
  const winrate = winRatePct(stats.wins, completed);

  // Lamp colours are status, not decoration: a tile reports whether the thing
  // it measures is healthy right now. The rails stay structural (only profit
  // keeps a lit rail), so the deck reads as one instrument plate whose small
  // indicator lamps happen to change colour.
  const lamp = {
    loot: (Number(stats.filled) || 0) > 0 ? "signal" : "muted",
    winrate: winrate == null ? "muted" : winrate >= 80 ? "signal" : winrate >= 50 ? "gold" : "danger",
    targets: armed > 0 ? "info" : "muted",
    events: feedLive ? "info" : "danger",
    session: SESSION_LAMP[session.cls] || "muted",
    upstream: !fresh || !Number.isFinite(Number(fresh.last))
      ? "muted"
      : Number(fresh.last) < 100
        ? "signal"
        : Number(fresh.last) < 300
          ? "gold"
          : "danger"
  };

  // A confirmed fill is the headline event on this surface: pulse the profit
  // figure when it rises, and stay still for every other telemetry tick.
  const lastProfit = useRef(profit);
  const [profitPulse, setProfitPulse] = useState(0);
  useEffect(() => {
    if (profit === lastProfit.current) return;
    const gained = profit > lastProfit.current;
    lastProfit.current = profit;
    if (gained) setProfitPulse((value) => value + 1);
  }, [profit]);

  return (
    <section
      className="grid grid-cols-2 gap-[3px] overflow-hidden border-2 border-line bg-line p-[3px] sm:grid-cols-4 xl:grid-cols-9"
      aria-label="Session stats"
    >
      {/* The money tile spans two cells at every width: at one cell it had less
          room than the six-decimal figure needs and the number was clipped at
          640–1023px. Below `xl` the remaining six tiles fill two rows of four;
          on `xl` the signals bay completes the ninth cell, so the strip never
          ends in an empty bay. */}
      <article data-accent="gold" className="stat-tile col-span-2">
        <div className="flex items-center justify-between gap-2">
          <span className="label">Profit</span>
          <Icon name="i-coin" className="stat-icon h-4 w-4 max-sm:hidden" />
        </div>
        <div key={profitPulse} className={`stat-hero mt-1 whitespace-nowrap text-[26px] leading-none [text-shadow:2px_2px_0_#05030f] sm:text-[34px] xl:text-[36px] ${profit > 0 ? "text-gold" : "text-ink"}${profitPulse ? " stat-pulse" : ""}`} id="stat-profit">
          {formatRlt(stats.profitRlt)}
        </div>
        <div className="mt-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-faint sm:mt-2 sm:text-[12px]" id="stat-profit-sub">
          RLT · {formatInt(stats.bought)} items looted
        </div>
      </article>
      <article data-accent={lamp.loot} className="stat-tile">
        <div className="flex items-center justify-between gap-2">
          <span className="label" title="Fills secured this session">Loot</span>
          <Icon name="i-target" className="stat-icon h-4 w-4 max-sm:hidden" />
        </div>
        <div className="mt-1.5 font-mono text-[20px] font-bold leading-none tabular-nums text-ink" id="stat-filled">
          {formatInt(stats.filled)}
        </div>
        <div className="mt-2 font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
          <span id="stat-failed">{formatInt(stats.failed)}</span> missed
        </div>
      </article>
      <article
        data-accent={lamp.winrate}
        className="stat-tile"
        title="Fills that broke even or made profit divided by completed orders (filled + failed). Zero profit is a win; losses and failed orders stay in the denominator."
      >
        <div className="flex items-center justify-between gap-2">
          <span className="label">Winrate</span>
          <Icon name="i-check" className="stat-icon h-4 w-4 max-sm:hidden" />
        </div>
        <div
          id="stat-winrate"
          className={`mt-1.5 font-mono text-[20px] font-bold leading-none tabular-nums ${winrateClass(winrate)}`}
        >
          {winrate == null ? "—" : `${winrate}%`}
        </div>
        <div className="mt-2 font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
          <span id="stat-winrate-wins">{formatInt(stats.wins)}</span> won / <span id="stat-winrate-completed">{formatInt(completed)}</span> completed
        </div>
      </article>
      <article data-accent={lamp.targets} className="stat-tile">
        <div className="flex items-center justify-between gap-2">
          <span className="label">Targets</span>
          <Icon name="i-bolt" className="stat-icon h-4 w-4 max-sm:hidden" />
        </div>
        <div className="mt-1.5 font-mono text-[20px] font-bold leading-none tabular-nums text-ink" id="stat-targets">
          {formatInt(configs.length)}
        </div>
        <div className="mt-2 font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
          <span id="stat-armed">{formatInt(armed)}</span> armed · <span id="stat-hot">{formatInt(hot)}</span> in range
        </div>
      </article>
      <article
        data-accent={lamp.events}
        className="stat-tile"
        title="Marketplace listing/price updates and fulfillment results seen since this worker started. Prediction-market, reward and exchange-rate channels are excluded."
      >
        <div className="flex items-center justify-between gap-2">
          <span className="label" title="Market events on the wire">Events</span>
          <Icon name="i-wifi" className="stat-icon h-4 w-4 max-sm:hidden" />
        </div>
        <div className="mt-1.5 font-mono text-[20px] font-bold leading-none tabular-nums text-ink" id="stat-events">
          {formatInt(marketEvents)}
        </div>
        <div className="mt-2 font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
          <span id="stat-epm">{epm.toFixed(1)}</span>/min · <span id="stat-uptime">{formatUptime(now - (snapshot.startedAt || now))}</span>
        </div>
      </article>
      <article data-accent={lamp.session} className="stat-tile">
        <div className="flex items-center justify-between gap-2">
          <span className="label">Session</span>
          <Icon name="i-link" className="stat-icon h-4 w-4 max-sm:hidden" />
        </div>
        <div className={`mt-1.5 font-mono text-[14px] font-bold leading-none ${session.cls === "bg-danger" ? "text-danger" : "text-ink"}`} id="stat-session">
          {session.value}
        </div>
        <div className="meter meter-thin mt-2.5">
          <i id="stat-session-meter" className={session.cls} style={{ "--meter-value": `${session.width}%` }} />
        </div>
        <div className="mt-2 font-mono text-[12px] uppercase tracking-[0.08em] text-faint" id="stat-session-sub">
          {session.sub}
        </div>
      </article>
      <article data-accent={lamp.upstream} className="stat-tile">
        <div className="flex items-center justify-between gap-2">
          <span className="label">Upstream</span>
          <Icon name="i-wifi" className="stat-icon h-4 w-4 max-sm:hidden" />
        </div>
        <div className={`mt-1.5 font-mono text-[20px] font-bold leading-none tabular-nums ${fresh ? latencyClass(fresh.last) : "text-muted"}`} id="stat-upstream">
          {fresh ? formatMs(fresh.last) : "—"}
        </div>
        <div
          className="mt-2 truncate font-mono text-[12px] uppercase tracking-[0.08em] text-faint"
          id="stat-upstream-sub"
          title={fresh ? `${latencyChannelLabel(fresh.channel)} · ${relTime(fresh.lastAt)}` : "No samples yet"}
        >
          {fresh ? `${latencyChannelLabel(fresh.channel)} · ${relTime(fresh.lastAt)}` : "No samples yet"}
        </div>
      </article>
      {/* The ninth bay only exists on a wide desktop, where the strip has room
          for it: the HUD's other eight cells already fill the row below `xl`. */}
      <article
        data-accent={signalHot ? "gold" : "violet"}
        className={`stat-tile hidden xl:block${signalHot ? " stat-hot" : ""}`}
        title="Signals the engine priced and would have bought, but did not send because shadow mode is armed. Counted in this tab since it opened; a live run sends them instead."
      >
        <div className="flex items-center justify-between gap-2">
          <span className="label">Signals</span>
          <Icon name="i-pulse" className="stat-icon h-4 w-4" />
        </div>
        <div
          key={signalCount}
          className={`mt-1.5 font-mono text-[20px] font-bold leading-none tabular-nums ${signalHot ? "text-gold" : "text-ink"}${signalHot ? " stat-pulse" : ""}`}
          id="stat-signals"
        >
          {formatInt(signalCount)}
        </div>
        <div className="mt-2 truncate font-mono text-[12px] uppercase tracking-[0.08em] text-faint" id="stat-signals-sub">
          {signals?.lastAt ? relTime(signals.lastAt) : "—"}
        </div>
      </article>
    </section>
  );
}
