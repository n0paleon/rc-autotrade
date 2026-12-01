import { useState } from "react";
import { Icon } from "./ModalShell.jsx";
import { useNow } from "../lib/hooks.js";
import { formatCountdown, formatInt, relTime } from "../lib/format.js";

function sessionChip(session, now) {
  const remaining = session.expiresAt ? session.expiresAt - now : null;
  if (!session.hasAccessToken) return { text: "NO TOKEN", cls: "chip chip-warn" };
  if (session.lastError) return { text: "ERROR", cls: "chip chip-offline" };
  if (session.expiresAt && remaining <= 0) return { text: "EXPIRED", cls: "chip chip-offline" };
  if (session.needsRefresh || (remaining != null && remaining <= 10 * 60_000)) {
    return { text: "EXPIRING", cls: "chip chip-warn" };
  }
  return { text: "LINKED", cls: "chip chip-ok" };
}

export function LinkPanel({ snapshot, worker, notify, onEditSession, onBridge, onClearSession, onRotate }) {
  const now = useNow(1000);
  const session = snapshot.session || {};
  const settings = snapshot.settings || {};
  const [refreshing, setRefreshing] = useState(false);
  const [rotating, setRotating] = useState(false);
  const chip = sessionChip(session, now);
  const remaining = session.expiresAt ? session.expiresAt - now : null;
  let meterWidth = 100;
  let meterClass = "";
  let countdown = "OPAQUE";
  if (snapshot.worker?.mock && session.source === "mock") {
    countdown = "SIMULATED";
    meterClass = "bg-signal";
  } else if (!session.hasAccessToken) {
    meterWidth = 0;
    countdown = "--:--";
  } else if (session.expiresAt) {
    if (remaining <= 0) {
      countdown = "EXPIRED";
      meterWidth = 100;
      meterClass = "bg-danger";
    } else {
      countdown = formatCountdown(remaining);
      meterWidth = Math.max(2, Math.min(100, (remaining / 3_600_000) * 100));
      meterClass = remaining <= 10 * 60_000 ? "bg-danger" : remaining <= 30 * 60_000 ? "bg-warn" : "";
    }
  } else if (session.needsRefresh) {
    countdown = "REFRESH DUE";
    meterWidth = 50;
    meterClass = "bg-warn";
  }

  const refresh = async () => {
    setRefreshing(true);
    try {
      const result = await worker.refreshSession();
      if (result.refreshed) notify("success", "TOKEN RENEWED", "A fresh access token is live.");
      else notify("warn", "REFRESH FAILED", result.session?.lastError || "The worker could not renew the token.");
    } catch (error) {
      notify("error", "REFRESH FAILED", error.message);
    } finally {
      setRefreshing(false);
    }
  };

  const toggleAuto = async (value) => {
    try {
      await worker.saveSettings({ autoRefresh: value });
    } catch (error) {
      notify("error", "CONFIG FAILED", error.message);
    }
  };

  const rotate = async () => {
    try {
      await onRotate(() => setRotating(true));
    } finally {
      setRotating(false);
    }
  };

  return (
    <section className="panel" data-accent="violet">
      <div className="panel-head">
        <h2 className="panel-title"><Icon name="i-link" className="h-4 w-4 text-violet" /> Session link</h2>
        <span className={chip.cls}>{chip.text}</span>
      </div>
      <div className="panel-body">
        <div className="border-2 border-line bg-night-950/60 p-3">
          <div className="flex items-center justify-between gap-2 font-mono text-[13px] uppercase tracking-[0.12em] text-faint">
            <span>Access token</span>
            <span className="tabular-nums text-violet">{countdown}</span>
          </div>
          <div className="meter mt-2">
            <i id="token-meter" className={meterClass} style={{ "--meter-value": `${meterWidth}%` }} />
          </div>
          <p className="mt-2 text-meta leading-snug text-faint">
            {!session.hasAccessToken
              ? "No Rollercoin session linked. Paste a token or use the bridge."
              : session.lastError
                ? `${session.lastError} · source ${(session.source || "?").toUpperCase()}`
                : `Source ${(session.source || "?").toUpperCase()} · updated ${session.updatedAt ? relTime(session.updatedAt) : "—"} · ${formatInt(session.refreshCount)} refresh${session.refreshCount === 1 ? "" : "es"}`}
          </p>
        </div>

        <dl className="kv">
          <div>
            <dt>Refresh token</dt>
            <dd style={!session.hasRefreshToken ? { color: "var(--color-warn)" } : undefined}>
              {session.hasRefreshToken ? session.refreshPreview || "STORED" : "MISSING"}
            </dd>
          </div>
          <div><dt>Last refresh</dt><dd>{session.lastRefreshAt ? `${relTime(session.lastRefreshAt)} (${formatInt(session.refreshCount)}×)` : "NEVER"}</dd></div>
          <div><dt>Source</dt><dd>{(session.source || "—").toUpperCase()}</dd></div>
          <div><dt>Worker key</dt><dd>{snapshot.workerTokenPreview || "—"}{snapshot.accessKeyPinned ? " (env)" : ""}</dd></div>
        </dl>

        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-sm" type="button" onClick={refresh} disabled={!session.hasRefreshToken || refreshing} data-busy={refreshing ? "true" : undefined} aria-busy={refreshing}>
            <Icon name="i-refresh" className="h-3 w-3" /> {refreshing ? "Refreshing…" : "Refresh now"}
          </button>
          <button className="btn btn-primary btn-sm" type="button" onClick={onEditSession}>Edit tokens</button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-ghost btn-sm" type="button" onClick={onBridge}>Token bridge</button>
          <button className="btn btn-danger-ghost btn-sm" type="button" onClick={rotate} disabled={rotating} data-busy={rotating ? "true" : undefined} aria-busy={rotating}>
            {rotating ? "Rotating…" : "Rotate key"}
          </button>
        </div>
        <button
          className="btn btn-danger-ghost btn-sm btn-block"
          type="button"
          onClick={onClearSession}
          disabled={!session.hasAccessToken && !session.hasRefreshToken && !session.hasCookie}
        >
          <Icon name="i-trash" className="h-3 w-3" /> Clear session
        </button>

        <label className="toggle-row">
          <span>Auto refresh<small>Worker renews the session before expiry</small></span>
          <input type="checkbox" className="sr-only" checked={Boolean(settings.autoRefresh)} onChange={(event) => toggleAuto(event.target.checked)} />
          <span className="switch" aria-hidden="true" />
        </label>
        <p className="flex items-start gap-1.5 text-body leading-snug text-faint">
          <Icon name="i-alert" className="mt-0.5 h-3 w-3 text-warn/80" />
          <span>Tokens are stored in <code className="text-ink-dim">data/rollercoin.db</code> with owner-only permissions.</span>
        </p>
      </div>
    </section>
  );
}
