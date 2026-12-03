import { useEffect, useRef, useState } from "react";

import { ModalShell } from "./ModalShell.jsx";
import {
  fixedPrice,
  formatInt,
  formatPreciseMs,
  formatSignedRlt,
  formatTime,
  lootMarginText,
  lootMarginTone,
  lootProfitTone,
  shortId
} from "../lib/format.js";
import { ttfbAt } from "../lib/timings.js";

const STAGE_COLORS = [
  "bg-info",
  "bg-violet",
  "bg-pink",
  "bg-gold",
  "bg-warn",
  "bg-signal",
  "bg-danger"
];

function mark(timings, key) {
  const value = Number(timings?.[key]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function delta(from, to) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  return to - from;
}

function clockMs(ts) {
  if (!Number.isFinite(ts)) return "—";
  const date = new Date(ts);
  const time = date.toLocaleTimeString("en-GB", { hour12: false });
  return `${time}.${String(date.getMilliseconds()).padStart(3, "0")}`;
}

function socketLabel(t) {
  if (t?.socketMode === "new") return "NEW";
  if (t?.socketMode === "reused") return "KEEP-ALIVE";
  if (t?.socketMode === "unknown") return "UNKNOWN";
  return null;
}

function socketHint(t) {
  if (t?.socketMode === "new") {
    return "Fresh connection: this request resolved the host and opened a socket (DNS + TCP + TLS)";
  }
  if (t?.socketMode === "reused") {
    return "Pooled keep-alive socket reused — no DNS, TCP or TLS on this request";
  }
  if (t?.socketMode === "unknown") {
    return "Not observable: IP upstream, proxied client, transport failure, or an ambiguous lookup";
  }
  return "No sample (mock or an older row)";
}

function ttfbValue(t) {
  const value = Number(t?.ttfbMs);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function ttfbHint(t) {
  const base =
    t?.socketMode === "reused"
      ? "Time To First Byte. Keep-alive socket: server processing plus one round-trip, no DNS/TCP/TLS"
      : t?.socketMode === "new"
        ? "Time To First Byte. Fresh socket: includes DNS, TCP and TLS before the first byte"
        : "Time To First Byte, measured client side until the response head arrives";
  return Number(t?.attempts) > 1
    ? `${base}. Final attempt only — the 401 retry and refresh are excluded`
    : base;
}

function Metric({ label, value, text, hint, tone = "text-ink" }) {
  return (
    <div className="border-2 border-line/70 bg-night-950/60 px-3 py-2.5">
      <p className="font-mono text-micro font-bold uppercase tracking-[0.08em] text-faint">{label}</p>
      <p className={`mt-1 font-mono text-[18px] tabular-nums ${tone}`}>
        {text ?? (value == null ? "—" : formatPreciseMs(value))}
      </p>
      {hint ? <p className="mt-0.5 text-meta leading-snug text-faint">{hint}</p> : null}
    </div>
  );
}

function RawEventPayload({ label, payload, missingText }) {
  return (
    <details className="border-2 border-line/60">
      <summary className="sum-disclosure">
        {label}
      </summary>
      <div className="border-t border-line/60 px-3 py-2">
        {payload ? (
          <>
            {payload.__truncatedForStorage ? (
              <p className="mb-2 text-meta text-warn">
                Payload was {formatInt(payload.originalBytes)} bytes; showing a bounded preview.
              </p>
            ) : null}
            <pre
              tabIndex={0}
              aria-label={`${label} payload`}
              className="max-h-[320px] overflow-auto whitespace-pre-wrap break-all font-mono text-micro leading-relaxed text-ink-dim"
            >
              {payload.__truncatedForStorage
                ? payload.preview || "No preview available."
                : JSON.stringify(payload, null, 2)}
            </pre>
          </>
        ) : (
          <p className="text-body leading-relaxed text-faint">{missingText}</p>
        )}
      </div>
    </details>
  );
}

function buildStages(t) {
  if (!t) return [];
  const signalAt = mark(t, "signalAt");
  const stages = [
    {
      key: "delivery",
      label: "Feed delivery → engine",
      hint: "WebSocket frame received until the engine handler starts",
      from: signalAt,
      to: mark(t, "handleAt"),
      color: STAGE_COLORS[0]
    },
    {
      key: "decision",
      label: "Signal evaluated",
      hint: "Target match, depth pricing, safety gates and cooldown checks",
      from: mark(t, "handleAt"),
      to: mark(t, "orderAt"),
      color: STAGE_COLORS[1]
    },
    {
      key: "commit",
      label: "Order commit & broadcast",
      hint: "Counter update, SQLite write and UI order event",
      from: mark(t, "orderAt"),
      to: mark(t, "dispatchAt"),
      color: STAGE_COLORS[2]
    },
    {
      key: "submit",
      label: "Submit → fetch",
      hint: "Purchase payload built and the HTTP request dispatched",
      from: mark(t, "dispatchAt"),
      to: mark(t, "sendAt"),
      color: STAGE_COLORS[0]
    },
    {
      key: "ttfb",
      label: "Purchase Request → TTFB",
      hint:
        Number(t.attempts) > 1
          ? "Time To First Byte of the final attempt; this span also covers the 401 refresh and retried request"
          : "Time To First Byte: client dispatch until the first response byte (the headers) arrives",
      from: mark(t, "sendAt"),
      to: mark(t, "responseAt"),
      color: STAGE_COLORS[3]
    },
    {
      key: "body",
      label: "First byte → body parsed",
      hint: "Rollercoin response body read and JSON parsed",
      from: mark(t, "responseAt"),
      to: mark(t, "completeAt"),
      color: STAGE_COLORS[4]
    }
  ];

  const acceptedAt = mark(t, "acceptedAt");
  const fillAt = mark(t, "fillAt");
  const fillHandledAt = mark(t, "fillHandledAt");
  const failedAt = mark(t, "failedAt");
  const ttfbAnchor = ttfbAt(t);

  if (acceptedAt != null) {
    stages.push(
      {
        key: "accepted",
        label: "Engine accepted order",
        hint: "Order id stored, pending confirmation registered and broadcast",
        from: mark(t, "completeAt"),
        to: acceptedAt,
        color: STAGE_COLORS[5]
      },
      {
        key: "fill-wait",
        label: "TTFB → fulfillment event",
        hint: "Purchase request TTFB until the fulfillment result frame arrives; includes body parsing, engine acceptance and marketplace matching",
        from: ttfbAnchor,
        to: fillAt,
        color: STAGE_COLORS[0]
      },
      {
        key: "fill-handle",
        label: "Fulfillment handled",
        hint: "Fill event processed and written to the loot log",
        from: fillAt,
        to: fillHandledAt,
        color: STAGE_COLORS[5]
      }
    );
  } else if (failedAt != null) {
    stages.push({
      key: "failed",
      label: "Rejection handled",
      hint: "Purchase rejection logged and the target backed off",
      from: mark(t, "completeAt"),
      to: failedAt,
      color: STAGE_COLORS[6]
    });
  }

  return stages.map((stage) => ({ ...stage, ms: delta(stage.from, stage.to) }));
}

export function LootDetailModal({ entry: summary, onClose, request }) {
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const timelineRef = useRef(null);

  // Retry replaces the focused button with a loading state; park focus on the
  // heading that survives both branches so the keyboard does not fall to body.
  const retryDetail = () => {
    setAttempt((value) => value + 1);
    timelineRef.current?.focus({ preventScroll: true });
  };

  // Lists only carry the columns a row renders. A live order event still
  // arrives with its frames inline, so only fetch when they are missing.
  useEffect(() => {
    setDetail(null);
    setDetailError(false);
    if (!request || !summary?.id || summary.rawEvents) {
      setLoadingDetail(false);
      return undefined;
    }
    let cancelled = false;
    setLoadingDetail(true);
    request(`/api/history/${encodeURIComponent(summary.id)}`)
      .then((result) => {
        if (!cancelled) setDetail(result?.entry || null);
      })
      .catch(() => {
        if (!cancelled) {
          setDetail(null);
          setDetailError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, summary?.id, summary?.rawEvents, request]);

  const entry =
    detail && detail.id === summary.id ? { ...summary, ...detail } : summary;
  const t = entry.timings || null;
  const signalAt = mark(t, "signalAt");
  const sendAt = mark(t, "sendAt");
  const responseAt = mark(t, "responseAt");
  const completeAt = mark(t, "completeAt");
  const fillAt = mark(t, "fillAt");
  const ttfbAnchor = ttfbAt(t);
  const fillHandledAt = mark(t, "fillHandledAt");
  const failedAt = mark(t, "failedAt");
  const rawEvents = entry.rawEvents || null;
  const timelineEnd =
    fillHandledAt ?? fillAt ?? failedAt ?? completeAt ?? responseAt ?? sendAt ?? null;
  const span = delta(signalAt, timelineEnd);
  const stages = buildStages(t).filter((stage) => stage.ms != null);
  const bottleneck = stages.reduce(
    (worst, stage) => (worst == null || stage.ms > worst.ms ? stage : worst),
    null
  );

  const rawMarks = t
    ? [
        ["Signal received", mark(t, "signalAt")],
        ["Engine handler", mark(t, "handleAt")],
        ["Order decided", mark(t, "orderAt")],
        ["Submit called", mark(t, "dispatchAt")],
        ["Fetch sent", mark(t, "sendAt")],
        ["Response headers", mark(t, "responseAt")],
        ["Response complete", mark(t, "completeAt")],
        ["Order accepted", mark(t, "acceptedAt")],
        ["Fulfillment event", mark(t, "fillAt")],
        ["Fulfillment handled", mark(t, "fillHandledAt")],
        ["Failure logged", mark(t, "failedAt")]
      ].filter(([, value]) => value != null)
    : [];

  return (
    <ModalShell
      title={`Loot · ${entry.label || shortId(entry.itemId)}`}
      onClose={onClose}
      wide
    >
      <div className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-sans text-[17px] font-bold text-ink">
              {entry.label || shortId(entry.itemId)}
            </p>
            <p className="mt-0.5 font-mono text-label uppercase tracking-[0.08em] text-faint">
              {formatTime(entry.at)} · order {entry.orderId ? shortId(entry.orderId) : "—"}
            </p>
            <p className="mt-0.5 break-all font-mono text-micro text-faint" title={entry.itemId}>
              item {entry.itemId || "—"}
            </p>
          </div>
          <span
            className={`status-pill shrink-0${entry.status === "failed" ? " is-failed" : ""}`}
          >
            {entry.status === "failed" ? "Failed" : "Filled"}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-2 border-line/70 bg-night-950/40 px-3 py-3 font-mono text-label sm:grid-cols-3">
          <div title="Quantity requested (sent to order)">
            <p className="text-micro uppercase tracking-[0.08em] text-faint">Sent</p>
            <p className="text-ink-dim">{formatInt(entry.requestedQty ?? entry.qty)}</p>
          </div>
          <div title="Quantity actually obtained">
            <p className="text-micro uppercase tracking-[0.08em] text-faint">Got</p>
            <p className="text-ink-dim">{formatInt(entry.qty)}</p>
          </div>
          <div
            title={
              entry.stockAtTrigger == null
                ? "Not recorded (this loot entry predates stock capture)"
                : entry.stockAtTrigger !== (entry.requestedQty ?? entry.qty)
                  ? `Ready ${formatInt(entry.stockAtTrigger)} differs from sent ${formatInt(entry.requestedQty ?? entry.qty)}`
                  : "Stock available when the signal triggered this order"
            }
          >
            <p className="text-micro uppercase tracking-[0.08em] text-faint">Ready</p>
            <p className={`font-bold ${entry.stockAtTrigger != null && entry.stockAtTrigger !== (entry.requestedQty ?? entry.qty) ? "text-warn" : "text-ink-dim"}`}>
              {entry.stockAtTrigger == null ? "—" : formatInt(entry.stockAtTrigger)}
            </p>
          </div>
          <div>
            <p className="text-micro uppercase tracking-[0.08em] text-faint">Unit</p>
            <p className="text-ink-dim">{fixedPrice(entry.unitPrice)} RLT</p>
          </div>
          <div>
            <p className="text-micro uppercase tracking-[0.08em] text-faint">Total</p>
            <p className="text-ink-dim">{fixedPrice(entry.totalPrice)} RLT</p>
          </div>
          <div>
            <p className="text-micro uppercase tracking-[0.08em] text-faint">Profit</p>
            <p className={lootProfitTone(entry.profitRlt)}>
              {entry.status === "failed" ? "0.000000" : formatSignedRlt(entry.profitRlt)}
            </p>
          </div>
          <div title="Profit as a share of the target price: (target − buy) ÷ target">
            <p className="text-micro uppercase tracking-[0.08em] text-faint">Margin</p>
            <p className={lootMarginTone(entry)}>{lootMarginText(entry)}</p>
          </div>
          <div>
            <p className="text-micro uppercase tracking-[0.08em] text-faint">Target</p>
            <p className="text-ink-dim">{fixedPrice(entry.targetPrice)} RLT</p>
          </div>
          <div>
            <p className="text-micro uppercase tracking-[0.08em] text-faint">Order id</p>
            <p className="break-all text-ink-dim" title={entry.orderId || undefined}>
              {entry.orderId || "—"}
            </p>
          </div>
        </div>

        {entry.status === "failed" ? (
          <div className="border-2 border-danger/50 bg-danger/10 px-3 py-2">
            <p className="font-mono text-micro font-bold uppercase tracking-[0.08em] text-danger">
              Failure reason
            </p>
            <p className="mt-0.5 text-body text-ink-dim">
              {entry.message || entry.note || "failed"}
            </p>
          </div>
        ) : null}

        <div className="border-2 border-line bg-night-950/50 p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 ref={timelineRef} tabIndex={-1} className="panel-title text-body">
              <span className="led bg-gold" /> Latency debugger
            </h3>
            <span className="font-mono text-label tabular-nums text-faint">
              {span == null ? "no timing data" : `${formatPreciseMs(span)} total span`}
            </span>
          </div>

          {t ? (
            <>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Metric
                  label="Signal → purchase sent"
                  value={delta(signalAt, sendAt)}
                  hint="Until fetch() is invoked; no response awaited"
                  tone="text-info"
                />
                <Metric
                  label="Signal → first byte"
                  value={delta(signalAt, ttfbAnchor)}
                  hint="Time To First Byte plus everything before dispatch on this order"
                  tone="text-gold"
                />
                <Metric
                  label="Purchase TTFB → fulfillment event"
                  value={delta(ttfbAnchor, fillAt)}
                  hint="From the purchase request's TTFB mark (first response byte) until the order result event frame arrives; body, acceptance and matching included"
                  tone="text-warn"
                />
                <Metric
                  label="Signal → fulfillment event"
                  value={delta(signalAt, fillAt)}
                  hint="The marketplace result frame, not the purchase HTTP reply"
                  tone="text-signal"
                />
                <Metric
                  label="Purchase Request → TTFB"
                  value={ttfbValue(t)}
                  hint={ttfbHint(t)}
                  tone="text-violet"
                />
                <Metric
                  label="Connection"
                  text={socketLabel(t)}
                  hint={socketHint(t)}
                  tone="text-info"
                />
              </div>

              {bottleneck ? (
                <p className="mt-3 border-l-2 border-warn bg-warn/5 px-2.5 py-1.5 text-meta leading-relaxed text-muted">
                  Largest stage: <span className="text-warn">{bottleneck.label}</span>{" "}
                  <span className="font-mono tabular-nums">
                    {formatPreciseMs(bottleneck.ms)}
                  </span>
                  {span > 0 ? (
                    <span className="font-mono tabular-nums text-faint">
                      {" "}({Math.round((bottleneck.ms / span) * 100)}% of the span)
                    </span>
                  ) : null}
                </p>
              ) : null}

              {span > 0 ? (
                <div className="mt-3 flex h-2.5 w-full overflow-hidden border border-line bg-night-900">
                  {stages.map((stage) => (
                    <span
                      key={stage.key}
                      className={stage.color}
                      style={{ width: `${Math.max(0, (stage.ms / span) * 100)}%` }}
                      title={`${stage.label}: ${formatPreciseMs(stage.ms)}`}
                    />
                  ))}
                </div>
              ) : null}

              <ul className="mt-3 space-y-2">
                {stages.map((stage) => (
                  <li
                    key={stage.key}
                    className="grid grid-cols-[10px_minmax(0,1fr)_auto] items-start gap-2.5"
                  >
                    <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 ${stage.color}`} aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-body leading-snug text-ink-dim">{stage.label}</p>
                      <p className="text-meta leading-snug text-faint">{stage.hint}</p>
                    </div>
                    <div className="text-right">
                      <p
                        className={`font-mono text-meta tabular-nums ${
                          bottleneck && stage.key === bottleneck.key ? "text-warn" : "text-ink-dim"
                        }`}
                      >
                        {formatPreciseMs(stage.ms)}
                      </p>
                      <p className="font-mono text-micro tabular-nums text-faint">
                        {span > 0 ? `${Math.round((stage.ms / span) * 100)}%` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>

              <details className="mt-3 border-2 border-line/60">
                <summary className="sum-disclosure">
                  Raw timestamps
                </summary>
                <div className="border-t border-line/60 px-3 py-2">
                  <dl className="grid gap-x-5 gap-y-1 font-mono text-label sm:grid-cols-2">
                    {rawMarks.map(([label, value]) => (
                      <div className="flex justify-between gap-3" key={label}>
                        <dt className="text-faint">{label}</dt>
                        <dd className="tabular-nums text-ink-dim">{clockMs(value)}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-2 border-t border-line/40 pt-2 font-mono text-micro leading-relaxed text-faint">
                    Frame: {t.signalCmd || "—"} · attempt{t.attempts === 1 ? "" : "s"}:{" "}
                    {t.attempts || "—"}
                    {t.unauthorized ? " · 401 refresh" : ""}
                    {t.ttfbMs != null ? ` · TTFB ${formatPreciseMs(t.ttfbMs)}` : ""}
                  </p>
                </div>
              </details>

              <p className="mt-3 max-w-[65ch] text-meta leading-relaxed text-faint">
                TTFB is Time To First Byte: measured inside the HTTP client from dispatch until
                the first response byte arrives. For an HTTP response that first byte is the
                response head, so the TTFB tile and the TTFB stage describe the same instant;
                the tile prints the monotonic per-attempt value, while the stage measures it on
                the wall-clock timeline. The fill wait is anchored to that same monotonic TTFB
                mark, never to the completed response. The body read and JSON parse are charged
                to the next stage. The Connection tile explains why TTFB varies: a pooled
                KEEP-ALIVE socket skips DNS, TCP and TLS, while NEW pays for all three.
              </p>
            </>
          ) : loadingDetail ? (
            <div className="mt-3 border-2 border-line/60 bg-night-900/50 px-3 py-3">
              <p className="text-body text-muted">Loading latency marks…</p>
            </div>
          ) : detailError ? (
            <div className="mt-3 border-2 border-line/60 bg-night-900/50 px-3 py-3">
              <p className="text-body text-muted">
                Could not load this entry&apos;s telemetry from the worker.
              </p>
              <button
                className="btn btn-ghost btn-sm mt-2"
                type="button"
                onClick={retryDetail}
              >
                Retry
              </button>
            </div>
          ) : (
            <div className="mt-3 border-2 border-line/60 bg-night-900/50 px-3 py-3">
              <p className="text-body text-muted">
                This loot entry predates the latency debugger, so only the end-to-end number is
                available.
              </p>
              <p className="mt-1 font-mono text-meta tabular-nums text-ink-dim">
                Signal → fulfillment: {entry.latencyMs != null ? `${Math.round(entry.latencyMs)}ms` : "—"}
              </p>
            </div>
          )}
        </div>
      </div>

      <section className="border-2 border-line bg-night-950/50 p-3 sm:p-4">
        <h3 className="panel-title text-body">
          <span className="led bg-info" /> Raw payloads
        </h3>
        <div className="mt-3 space-y-2">
          <RawEventPayload
            label="Purchase request payload"
            payload={rawEvents?.purchaseRequest}
            missingText={
              loadingDetail
                ? "Loading raw payloads…"
                : detailError
                  ? "Could not load the raw payloads."
                  : rawEvents
                    ? "No purchase request payload was recorded for this loot entry."
                    : "Raw payload capture was not available when this loot entry was recorded."
            }
          />
          <RawEventPayload
            label="Price change event"
            payload={rawEvents?.priceEvent}
            missingText={
              loadingDetail
                ? "Loading raw event payloads…"
                : detailError
                  ? "Could not load the raw event payloads."
                  : rawEvents
                    ? "No price change event was attached to this loot entry."
                    : "Raw event capture was not available when this loot entry was recorded."
            }
          />
          <RawEventPayload
            label="Order result event"
            payload={rawEvents?.resultEvent}
            missingText={
              loadingDetail
                ? "Loading raw event payloads…"
                : detailError
                  ? "Could not load the raw event payloads."
                  : rawEvents
                    ? "No order result event was received for this loot entry."
                    : "Raw event capture was not available when this loot entry was recorded."
            }
          />
        </div>
      </section>
    </ModalShell>
  );
}
