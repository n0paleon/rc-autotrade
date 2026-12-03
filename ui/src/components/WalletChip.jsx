import { balanceAge, balanceView } from "../lib/balance.js";
import { formatRltGrouped, rltParts } from "../lib/format.js";
import { Icon } from "./ModalShell.jsx";

const TONE_CLASS = {
  signal: "text-signal",
  warn: "text-gold",
  danger: "text-danger",
  info: "text-info",
  muted: "text-faint"
};

const LAMP_CLASS = {
  signal: "bg-signal",
  warn: "bg-gold",
  danger: "bg-danger",
  info: "bg-info",
  muted: "bg-muted"
};

/** `SYNCED` / `STALE` / `SYNC FAILED` … — the one word the tooltip leads with. */
function stateWord({ view, mock, session }) {
  if (mock) return "MOCK MODE";
  if (view.fetching) return "SYNCING…";
  if (!session?.hasAccessToken) return "LINK A SESSION";
  if (view.lastError) return "SYNC FAILED";
  if (!view.hasValue) return "NO READING YET";
  return view.stale ? "STALE" : "SYNCED";
}

/**
 * The account RLT balance as a header instrument.
 *
 * It is the same height as the mode button and reads left to right: sync lamp,
 * coin, amount, unit, refresh button. The figure is plain text: clicking it
 * must not spend a read or hide the number behind a hit area. Only the
 * refresh glyph is a button, with its own square target beside the figure.
 *
 * The sync state is a lamp (the same tone language as `.chip`), and the age —
 * or the error that stopped the last read — lives in a tooltip that only
 * opens on hover or keyboard focus. That keeps the header on one row instead
 * of reserving a status line above the money.
 *
 * A balance is money, so the figure never animates through intermediate
 * values: every change lands on the exact amount the worker holds.
 */
export function WalletChip({ balance, session, mock, now, onRefresh, notify }) {
  const view = balanceView(balance, { session, mock, now });
  const parts = view.hasValue ? rltParts(view.rlt) : null;
  const state = stateWord({ view, mock, session });
  const age = view.fetchedAt ? balanceAge(view.ageMs) : "";
  const linked = Boolean(session?.hasAccessToken);

  const syncedAt = view.fetchedAt
    ? `Last sync ${new Date(view.fetchedAt).toLocaleTimeString("en-GB", { hour12: false })} · ${age}`
    : "";
  const detail = mock
    ? "Mock mode has no live account to read."
    : !linked
      ? "Link a Rollercoin session to read the wallet."
      : view.fetching
        ? "Reading the Rollercoin profile now."
        : syncedAt || "The wallet has not been read yet.";
  // A failed read still has a last good sync worth showing, so the error is a
  // second line instead of replacing that timestamp.
  const problem = !mock && linked && view.lastError ? view.lastError : "";

  const hint = mock
    ? "Live reading is off in mock mode."
    : !linked
      ? "A session token enables the wallet."
      : view.fetching
        ? "Another sync is already in flight."
        : "Refresh syncs now · auto every 5 min";

  const refresh = async () => {
    if (!view.canRefresh) return;
    try {
      const result = await onRefresh();
      const next = result?.balance;
      if (next?.fetching) {
        // Another sync was already in flight; its broadcast will report the
        // result, so the click did not make a new read.
        return;
      }
      if (next?.lastError) {
        notify?.("warn", "WALLET SYNC FAILED", next.lastError);
      } else if (next?.available) {
        notify?.("success", "WALLET SYNCED", `${formatRltGrouped(next.rlt)} RLT`);
      }
    } catch (error) {
      notify?.("error", "WALLET SYNC FAILED", error.message);
    }
  };

  return (
    <span
      className="wallet-chip"
      data-busy={view.fetching ? "true" : undefined}
      data-tone={view.tone}
    >
      <span
        className={`led wallet-chip-lamp ${LAMP_CLASS[view.tone] || "bg-muted"}`}
        aria-hidden="true"
      />
      {/* The figure is a live region so a fill that lands is announced once,
          without the refresh control claiming to be a status display. */}
      <span className="wallet-chip-reading" aria-live="polite" aria-atomic="true">
        {/* The currency mark is a font glyph, not an SVG: at chip size a
            pixel-art dollar smears into a blob, while the mono `$` stays crisp
            and sits on the same baseline as the figure. */}
        <span className="wallet-chip-currency" aria-hidden="true">
          $
        </span>
        <span
          className={`wallet-chip-value tabular-nums ${view.hasValue ? "text-gold" : "text-faint"}`}
          id="wallet-rlt"
        >
          {parts ? (
            <>
              {/* The decimals stay at full precision but read as secondary,
                  so the whole part is what an operator scans. */}
              <span>{parts.whole}</span>
              <span className="wallet-chip-fraction">{parts.fraction}</span>
            </>
          ) : (
            "—"
          )}
        </span>
        <span className="wallet-chip-unit">RLT</span>
      </span>
      <button
        className="wallet-chip-refresh"
        type="button"
        onClick={refresh}
        disabled={!view.canRefresh}
        aria-busy={view.fetching}
        aria-label="Refresh wallet balance"
        aria-describedby="wallet-chip-tip"
      >
        <Icon name="i-refresh" className="wallet-chip-action" />
      </button>
      <span className="wallet-chip-tip" role="tooltip" id="wallet-chip-tip">
        <span className={`wallet-chip-tip-state ${TONE_CLASS[view.tone] || "text-faint"}`}>
          {state}
        </span>
        <span className="wallet-chip-tip-line">{detail}</span>
        {problem ? (
          <span className="wallet-chip-tip-line wallet-chip-tip-error">{problem}</span>
        ) : null}
        <span className="wallet-chip-tip-hint">{hint}</span>
      </span>
    </span>
  );
}
