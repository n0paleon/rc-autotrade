import { useEffect, useRef, useState } from "react";
import { Icon } from "./ModalShell.jsx";
import { ModeMenu } from "./ModeMenu.jsx";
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

export function Header({ snapshot, status, latency, soundOn, onSound, onLogout, onSetMode, modeBusy, onReconnect, reconnecting, onMonitor }) {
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

  return (
    <header className="deck-enter sticky top-0 z-40 border-b-2 border-line bg-night-950 pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex min-h-14 w-full max-w-[1600px] items-center gap-3 px-3 max-[359px]:gap-2 max-[359px]:px-2 sm:px-4 lg:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[#05030f] bg-gold text-[#1a1000] shadow-[0_0_0_2px_var(--color-line-strong),3px_3px_0_#05030f] max-[359px]:hidden">
            <svg viewBox="0 0 16 16" className="h-5 w-5" aria-hidden="true"><use href="#i-coin" /></svg>
          </div>
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 leading-none">
              <span className="brand-wordmark text-[24px] leading-none text-ink max-[359px]:text-[20px]">TURU.RC</span>
              <span className="hidden border border-pink/60 bg-pink/15 px-1 py-0.5 font-mono text-[12px] font-bold text-pink sm:inline">1P</span>
              <span className="hidden truncate font-mono text-[12px] font-bold uppercase tracking-[0.08em] text-pink sm:inline">Market Sniper</span>
            </h1>
            <p className="mt-1 hidden font-mono text-[12px] uppercase tracking-[0.08em] text-faint sm:block">
              Arcade control deck
            </p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1 sm:gap-1.5">
          <ModeMenu mode={mode} busy={modeBusy} onChange={onSetMode} />
          <button
            className="btn btn-ghost btn-sm max-sm:w-11 max-sm:justify-center max-sm:px-0"
            type="button"
            onClick={onReconnect}
            disabled={reconnecting}
            data-busy={reconnecting ? "true" : undefined}
            aria-busy={reconnecting}
            aria-label="Reconnect market feed"
            title="Reconnect the market feed"
          >
            <Icon name="i-refresh" className="h-3 w-3" />
            <span className="hidden sm:inline">{reconnecting ? "Reconnecting…" : "Reconnect"}</span>
          </button>
          <span id="trading-state" className={`${tradingClass} hidden sm:inline-flex`}>
            <span className="led led-pulse" />{trading}
          </span>
          <span id="conn-chip" className={`chip ${connClass}`} title={snapshot.gateway?.lastError || "Control-plane link status"}>
            <span className="led" />{connLabel}
          </span>
          <button
            className="hidden items-center gap-1 font-mono text-[12px] text-info hover:text-ink md:inline-flex"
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
            className="icon-btn h-10 w-10 sm:h-8 sm:w-8"
            type="button"
            aria-label={soundOn ? "Mute sound" : "Enable sound"}
            aria-pressed={soundOn}
            title="Sound effects"
            onClick={onSound}
          >
            <Icon name={soundOn ? "i-sound" : "i-mute"} />
          </button>
          <button className="icon-btn icon-btn-danger h-10 w-10 sm:h-8 sm:w-8" type="button" aria-label="Lock control deck" title="Lock deck" onClick={onLogout}>
            <Icon name="i-power" />
          </button>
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

export function Hud({ snapshot, epm, marketEvents }) {
  const now = useNow(1000);
  const stats = snapshot.stats || {};
  const configs = snapshot.configs || [];
  const latency = snapshot.latency || {};
  const fresh = latency.freshest || null;
  const hot = configs.filter((config) => runtimeHot(config)).length;
  const armed = configs.filter((config) => config.active).length;
  const session = sessionSummary(snapshot.session, snapshot.settings, snapshot.worker, now);
  const profit = Number(stats.profitRlt) || 0;
  // Winrate uses completed orders as the denominator and counts wins
  // (non-negative profit, zero included).
  const completed = (Number(stats.filled) || 0) + (Number(stats.failed) || 0);
  const winrate = winRatePct(stats.wins, completed);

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
      <article data-accent="gold" className="stat-tile col-span-2 sm:col-span-1 xl:col-span-2">
        <div className="flex items-center justify-between gap-2">
          <span className="label">Profit</span>
          <Icon name="i-coin" className="stat-icon h-4 w-4 max-sm:hidden" />
        </div>
        <div key={profitPulse} className={`stat-hero mt-1 text-[26px] leading-none [text-shadow:2px_2px_0_#05030f] sm:text-[36px] ${profit > 0 ? "text-gold" : "text-ink"}${profitPulse ? " stat-pulse" : ""}`} id="stat-profit">
          {formatRlt(stats.profitRlt)}
        </div>
        <div className="mt-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-faint sm:mt-2 sm:text-[12px]" id="stat-profit-sub">
          RLT · {formatInt(stats.bought)} items looted
        </div>
      </article>
      <article data-accent="lime" className="stat-tile">
        <div className="flex items-center justify-between gap-2">
          <span className="label">Loot secured</span>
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
        data-accent="pink"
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
      <article data-accent="cyan" className="stat-tile">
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
        data-accent="pink"
        className="stat-tile"
        title="Marketplace listing/price updates and fulfillment results seen since this worker started. Prediction-market, reward and exchange-rate channels are excluded."
      >
        <div className="flex items-center justify-between gap-2">
          <span className="label">Market events</span>
          <Icon name="i-wifi" className="stat-icon h-4 w-4 max-sm:hidden" />
        </div>
        <div className="mt-1.5 font-mono text-[20px] font-bold leading-none tabular-nums text-ink" id="stat-events">
          {formatInt(marketEvents)}
        </div>
        <div className="mt-2 font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
          <span id="stat-epm">{epm.toFixed(1)}</span>/min · <span id="stat-uptime">{formatUptime(now - (snapshot.startedAt || now))}</span>
        </div>
      </article>
      <article data-accent="violet" className="stat-tile col-span-2 sm:col-span-1">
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
      <article data-accent="orange" className="stat-tile col-span-2 sm:col-span-2 xl:col-span-1">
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
    </section>
  );
}
