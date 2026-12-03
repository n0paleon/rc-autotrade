import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./ModalShell.jsx";
import { LootDetailModal } from "./LootDetailModal.jsx";
import { CollapseToggle } from "./CollapseToggle.jsx";
import { useCollapsed, useMediaQuery } from "../lib/hooks.js";
import {
  fixedPrice,
  formatInt,
  formatMs,
  formatSignedRlt,
  formatTime,
  isRecent,
  lootMarginText,
  lootMarginTone,
  lootProfitTone,
  matchesLootFilter,
  shortId
} from "../lib/format.js";

const LOOT_PAGE_SIZE = 50;
const LOOT_MAX_ROWS = 500;
const LOOT_SEARCH_DEBOUNCE_MS = 250;

export function LootLog({ history, historyTotal, historyRevision, onReset, request, onMonitor, recentAvg, recentOrders }) {
  const [collapsed, setCollapsed] = useCollapsed("loot-log");
  const panelRef = useRef(null);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [profitFilter, setProfitFilter] = useState("");
  // The unfiltered live view: while no filter/search is active we can prepend
  // socket entries and keep paging from the optimistic snapshot. Any active
  // filter forces a server query, like search does.
  const filtered = Boolean(query || statusFilter || profitFilter);
  const [entries, setEntries] = useState([]);
  const [total, setTotal] = useState(Number(historyTotal) || 0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState(null);
  // Retrying a failed filtered query needs a new dependency: the search effect
  // otherwise has no reason to run again and the error state is a dead end.
  const [reloadToken, setReloadToken] = useState(0);
  const idsRef = useRef(new Set());
  // The mobile list and the desktop table are the same data: render only the
  // one that fits, instead of mounting both and hiding one with CSS.
  const wide = useMediaQuery("(min-width: 1280px)");

  // Typing updates the box immediately; the server query is debounced so a
  // search over the permanent log is not re-run on every keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(draft.trim()), LOOT_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draft]);

  // Leaving filtered mode always falls back to the newest live page.
  useEffect(() => {
    if (filtered) return;
    const seed = (Array.isArray(history) ? history : []).filter(Boolean);
    idsRef.current = new Set(seed.map((entry) => entry.id));
    setEntries(seed);
    setError("");
    setLoading(false);
    setHasMore(idsRef.current.size < (Number(historyTotal) || 0));
  }, [filtered]);

  // A reset or backup restore replaces the permanent history. Re-seed this
  // locally paged view from the optimistic snapshot as soon as that mutation
  // starts, and again if it rolls back.
  useEffect(() => {
    const seed = (Array.isArray(history) ? history : []).filter(Boolean);
    idsRef.current = new Set(seed.map((entry) => entry.id));
    setDraft("");
    setQuery("");
    setStatusFilter("");
    setProfitFilter("");
    setEntries(seed);
    setTotal(Number(historyTotal) || 0);
    setHasMore(idsRef.current.size < (Number(historyTotal) || 0));
    setLoading(false);
    setError("");
  }, [historyRevision]);

  // Keep the counter in sync with the worker (new fills bump it; a reset
  // drops it to zero and clears whatever was loaded, search included).
  // While filtered, `total` is the filtered match count: unfiltered bumps
  // are handled by the live-prepend effect above, so only a reset to zero
  // needs the clear here.
  useEffect(() => {
    const nextTotal = Number(historyTotal);
    if (!Number.isFinite(nextTotal)) return;
    if (filtered) {
      if (nextTotal !== 0) return;
      idsRef.current = new Set();
      setEntries([]);
      setTotal(0);
      setHasMore(false);
      setError("");
      return;
    }
    setTotal(nextTotal);
    if (nextTotal === 0 && idsRef.current.size > 0) {
      idsRef.current = new Set();
      setEntries([]);
      setHasMore(false);
      setError("");
      return;
    }
    setHasMore(idsRef.current.size < nextTotal);
  }, [historyTotal, filtered]);

  // Live socket entries are prepended so the newest loot stays on screen even
  // while older pages are loaded below it. While a filter/search is active
  // only entries that pass the filter are prepended (mirroring the server
  // query), and the match count grows with each prepend — otherwise the
  // filtered view would freeze until the user re-ran the search.
  useEffect(() => {
    const list = Array.isArray(history) ? history : [];
    if (list.length === 0) return;
    const fresh = list.filter(
      (entry) =>
        entry &&
        !idsRef.current.has(entry.id) &&
        (!filtered ||
          matchesLootFilter(entry, {
            q: query,
            status: statusFilter,
            profit: profitFilter
          }))
    );
    for (const entry of fresh) idsRef.current.add(entry.id);
    const latestById = new Map(list.filter(Boolean).map((entry) => [entry.id, entry]));
    setEntries((previous) => {
      const updated = previous.map((entry) => {
        const latest = latestById.get(entry.id);
        return latest ? { ...entry, ...latest } : entry;
      });
      return [...fresh, ...updated].slice(0, LOOT_MAX_ROWS);
    });
    if (filtered && fresh.length > 0) {
      setTotal((previous) => previous + fresh.length);
    }
  }, [history, filtered, query, statusFilter, profitFilter]);

  // Server-side search/filter over the whole permanent log (product name / item
  // id, status, profit sign). Runs whenever the debounced search text or either
  // filter select changes.
  useEffect(() => {
    if (!filtered) return;
    let cancelled = false;
    idsRef.current = new Set();
    setEntries([]);
    setTotal(0);
    setHasMore(false);
    setError("");
    setLoading(true);
    const params = new URLSearchParams({ limit: String(LOOT_PAGE_SIZE) });
    if (query) params.set("q", query);
    if (statusFilter) params.set("status", statusFilter);
    if (profitFilter) params.set("profit", profitFilter);
    request(`/api/history?${params.toString()}`)
      .then((data) => {
        if (cancelled) return;
        const list = (Array.isArray(data.entries) ? data.entries : []).filter(Boolean);
        for (const entry of list) idsRef.current.add(entry.id);
        setEntries(list.slice(0, LOOT_MAX_ROWS));
        setTotal(Number(data.total) || 0);
        setHasMore(Boolean(data.hasMore));
      })
      .catch((failure) => {
        if (!cancelled) setError(failure?.message || "Search failed.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filtered, query, statusFilter, profitFilter, reloadToken, request]);

  const loadOlder = useCallback(async () => {
    if (loading || !hasMore) return;
    const oldest = entries[entries.length - 1];
    const params = new URLSearchParams({ limit: String(LOOT_PAGE_SIZE) });
    if (query) params.set("q", query);
    if (statusFilter) params.set("status", statusFilter);
    if (profitFilter) params.set("profit", profitFilter);
    if (oldest) {
      params.set("beforeAt", String(oldest.at));
      params.set("beforeId", String(oldest.id));
    }
    setLoading(true);
    setError("");
    try {
      const data = await request(`/api/history?${params.toString()}`);
      const list = (Array.isArray(data.entries) ? data.entries : []).filter(
        (entry) => entry && !idsRef.current.has(entry.id)
      );
      for (const entry of list) idsRef.current.add(entry.id);
      // Older pages are user-requested, so let them accumulate instead of
      // trimming rows the user just asked for.
      setEntries((previous) => [...previous, ...list]);
      setTotal(Number(data.total) || 0);
      setHasMore(Boolean(data.hasMore));
    } catch (failure) {
      setError(failure?.message || "Could not load older loot.");
    } finally {
      setLoading(false);
    }
  }, [entries, hasMore, loading, query, statusFilter, profitFilter, request]);

  const resetLog = async () => {
    const didReset = await onReset();
    if (didReset === false) return;
    setDraft("");
    setQuery("");
    setStatusFilter("");
    setProfitFilter("");
    idsRef.current = new Set();
    setEntries([]);
    setTotal(0);
    setHasMore(false);
    setError("");
  };

  const shown = entries.length;
  const trimmed = shown < total;
  const emptyTitle = error ? "Loot log unavailable" : filtered ? "No matching loot" : "No loot yet";
  const emptyHint = error
    ? error
    : filtered
      ? "Nothing in the permanent log matches the current search/filter."
      : "Confirmed fills will drop here with profit and latency.";
  const latestDetail = detail
    ? entries.find((entry) => entry.id === detail.id) || detail
    : null;
  // `Number(null)` is 0, which used to turn "no data" into a fake 0ms.
  const avg =
    recentAvg == null || !Number.isFinite(Number(recentAvg)) ? null : Number(recentAvg);
  const recentCount =
    recentOrders == null || !Number.isFinite(Number(recentOrders))
      ? 0
      : Number(recentOrders);

  return (
    <>
    <section
      ref={panelRef}
      className={`panel flex min-w-0 flex-col max-lg:order-1 lg:col-start-1 lg:row-start-1 ${
        collapsed ? "panel-collapsed" : "h-[clamp(17rem,52dvh,24rem)] md:h-[380px]"
      }`}
      data-accent="gold"
    >
      <div className="panel-head shrink-0 flex-wrap gap-y-2">
        {/* `grow`, not `flex-1`: a zero basis would shrink the title below its
            own text and wrap "LOOT LOG" into two lines beside the controls. */}
        <h2 className="panel-title order-1 min-w-0 grow">
          <Icon name="i-coin" className="h-4 w-4 text-gold" /> Loot log
          <span
            className="border-2 border-[#05030f] bg-gold px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#1a1000]"
            title={trimmed ? `${formatInt(shown)} of ${formatInt(total)} stored entries shown` : `${formatInt(total)} stored entries`}
          >
            {formatInt(shown)}{trimmed ? ` / ${formatInt(total)}` : ""}
          </span>
        </h2>
        {/* On a phone the disclosure sits on the title row; from `sm` it moves
            to the far right, after the controls it belongs to. */}
        <div className="order-2 shrink-0 sm:order-4">
          <CollapseToggle
            expanded={!collapsed}
            label="loot log"
            panelRef={panelRef}
            controls="loot-log-body"
            onToggle={() => setCollapsed((value) => !value)}
          />
        </div>
        <button
          className={`monitor-counter order-3 w-full sm:order-2 sm:w-auto ${collapsed ? "hidden" : ""}`}
          type="button"
          onClick={onMonitor}
          aria-haspopup="dialog"
          title={
            avg == null
              ? "No timed orders yet — open the monitor window"
              : `Average order latency over the last 50 orders (${formatInt(recentCount)} timed orders) — open the monitor window`
          }
        >
          <span className="monitor-counter-icon" aria-hidden="true">
            <Icon name="i-pulse" className="h-3.5 w-3.5" />
          </span>
          <span className="monitor-counter-label">Avg 50 orders</span>
          <b className="monitor-counter-value">{avg == null ? "—" : formatMs(avg)}</b>
          <Icon name="i-chevron" className="monitor-counter-chevron" />
        </button>
        <div className={`order-4 flex w-full flex-wrap items-center gap-2 sm:order-3 sm:w-auto sm:flex-nowrap ${collapsed ? "hidden" : ""}`}>
          <div className="relative min-w-0 flex-1 sm:w-44 sm:flex-none">
            <Icon name="i-search" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
            <input
              className="input input-sm pl-8"
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setDraft("");
              }}
              placeholder="Search product"
              aria-label="Search loot log by product name"
            />
          </div>
          <select
            className="input input-sm w-auto shrink-0 px-2"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            aria-label="Filter loot log by status"
            title="Filter by status: success (filled) or failed"
          >
            <option value="">Status: All</option>
            <option value="filled">Status: Success</option>
            <option value="failed">Status: Failed</option>
          </select>
          <select
            className="input input-sm w-auto shrink-0 px-2"
            value={profitFilter}
            onChange={(event) => setProfitFilter(event.target.value)}
            aria-label="Filter loot log by profit"
            title="Filter by profit sign: positive or negative"
          >
            <option value="">Profit: All</option>
            <option value="positive">Profit: Positive (+)</option>
            <option value="negative">Profit: Negative (−)</option>
          </select>
          <button className="btn btn-ghost btn-sm" type="button" onClick={resetLog}>
            <Icon name="i-trash" className="h-3 w-3" /> Reset
          </button>
        </div>
      </div>
      <div
        className="collapse-frame min-h-0 flex-1"
        id="loot-log-body"
        inert={collapsed || undefined}
      >
        <div className="collapse-body flex min-h-0 flex-col">
      {entries.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <Icon name="i-coin" className="h-6 w-6 text-faint" />
          <p className="font-mono text-body uppercase tracking-[0.14em] text-ink-dim">
            {loading ? "Searching…" : emptyTitle}
          </p>
          <p className="text-body text-faint">{loading ? "Reading the permanent loot log." : emptyHint}</p>
        </div>
      ) : (
        <>
          {wide ? null : (
          <ul className="min-h-0 flex-1 divide-y divide-line/40 overflow-y-auto overscroll-contain">
            {entries.map((entry) => (
              <li
                className={`loot-row flex cursor-pointer items-start justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-night-850/60 ${isRecent(entry.at, 6000) ? "loot-entry" : ""}`}
                key={entry.id || `${entry.orderId}-${entry.at}`}
                data-status={entry.status}
                title={`${entry.note || (entry.orderId ? `order ${entry.orderId}` : "loot entry")} · click for latency details`}
                role="button"
                tabIndex={0}
                aria-label={`Open latency details for ${entry.label || shortId(entry.itemId)}`}
                onClick={() => setDetail(entry)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setDetail(entry);
                  }
                }}
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] text-ink-dim">{entry.label || shortId(entry.itemId)}</p>
                  <p className="mt-0.5 font-mono text-[13px] uppercase tracking-[0.08em] text-faint">
                    {formatTime(entry.at)} · sent {formatInt(entry.requestedQty ?? entry.qty)} · ready{" "}
                    <span className={entry.stockAtTrigger != null && entry.stockAtTrigger !== (entry.requestedQty ?? entry.qty) ? "font-bold text-warn" : undefined}>
                      {entry.stockAtTrigger == null ? "—" : formatInt(entry.stockAtTrigger)}
                    </span>{" "}
                    · got {formatInt(entry.qty)} × {fixedPrice(entry.unitPrice)} RLT
                  </p>
                  <p className="mt-0.5 font-mono text-[13px] text-muted">
                    Target {entry.targetPrice > 0 ? fixedPrice(entry.targetPrice) : "—"}
                  </p>
                  {entry.status === "failed" ? (
                    <p className="mt-0.5 truncate font-mono text-[13px] text-danger/80" title={entry.message || entry.note || undefined}>
                      {entry.message || entry.note || "failed"}
                    </p>
                  ) : null}
                </div>
                <div className="shrink-0 text-right">
                  <p className={`font-mono text-[13px] tabular-nums ${lootProfitTone(entry.profitRlt)}`}>
                    {entry.status === "failed" ? "0.000000" : formatSignedRlt(entry.profitRlt)}
                  </p>
                  <p
                    className={`mt-0.5 font-mono text-[12px] tabular-nums ${lootMarginTone(entry)}`}
                    title="Margin below the target price: (target − buy) ÷ target"
                  >
                    {lootMarginText(entry)} <span className="text-faint">margin</span>
                  </p>
                  <span className={`status-pill mt-1${entry.status === "failed" ? " is-failed" : ""}`}>
                    {entry.status === "failed" ? "Failed" : "Filled"}
                  </span>
                </div>
              </li>
            ))}
          </ul>
          )}
          {wide ? (
          <div className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain">
            <table className="w-full min-w-[800px] border-collapse text-left font-mono text-[13px] tabular-nums">
              <thead className="sticky top-0 z-10 bg-night-900">
                <tr className="border-b-2 border-line text-[12px] uppercase tracking-[0.08em] text-faint">
                  <th scope="col" className="px-2 py-2 font-medium">Time</th>
                  <th scope="col" className="px-2 py-2 font-medium">Item</th>
                  <th scope="col" className="px-2 py-2 font-medium" title="Quantity requested (sent to order)">Sent</th>
                  <th scope="col" className="px-2 py-2 font-medium" title="Stock available when the signal triggered this order">Ready</th>
                  <th scope="col" className="px-2 py-2 font-medium" title="Quantity actually obtained">Got</th>
                  <th scope="col" className="px-2 py-2 font-medium">Unit</th>
                  <th scope="col" className="px-2 py-2 font-medium">Total</th>
                  <th scope="col" className="px-2 py-2 font-medium">Target</th>
                  <th
                    scope="col"
                    className="px-2 py-2 font-medium"
                    title="Profit in RLT at the target price: (target − buy) × qty"
                  >
                    Profit
                  </th>
                  <th
                    scope="col"
                    className="px-2 py-2 font-medium"
                    title="Profit as a share of the target price: (target − buy) ÷ target"
                  >
                    Margin
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium max-[1439px]:hidden">Latency</th>
                  <th scope="col" className="px-2 py-2 font-medium">Status</th>
                  <th scope="col" className="px-2 py-2 font-medium max-2xl:hidden">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/40">
                {entries.map((entry) => (
                  <tr
                    className={`loot-row cursor-pointer transition-colors hover:bg-night-850/60 ${isRecent(entry.at, 6000) ? "loot-entry" : ""}`}
                    key={entry.id || `${entry.orderId}-${entry.at}`}
                    data-status={entry.status}
                    title={`${entry.note || (entry.orderId ? `order ${entry.orderId}` : "loot entry")} · click for latency details`}
                    tabIndex={0}
                    aria-label={`Open latency details for ${entry.label || shortId(entry.itemId)}`}
                    onClick={() => setDetail(entry)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setDetail(entry);
                      }
                    }}
                  >
                    <td className="whitespace-nowrap px-2 py-2 text-faint">{formatTime(entry.at)}</td>
                    <td className="max-w-[180px] truncate px-2 py-2 text-ink-dim">{entry.label || shortId(entry.itemId)}</td>
                    <td className="px-2 py-2 text-ink-dim">{formatInt(entry.requestedQty ?? entry.qty)}</td>
                    <td
                      className={`px-2 py-2 ${entry.stockAtTrigger != null && entry.stockAtTrigger !== (entry.requestedQty ?? entry.qty) ? "font-bold text-warn" : "text-ink-dim"}`}
                      title={
                        entry.stockAtTrigger == null
                          ? "Not recorded (this loot entry predates stock capture)"
                          : entry.stockAtTrigger !== (entry.requestedQty ?? entry.qty)
                            ? `Ready ${formatInt(entry.stockAtTrigger)} differs from sent ${formatInt(entry.requestedQty ?? entry.qty)}`
                            : "Stock available when the signal triggered"
                      }
                    >
                      {entry.stockAtTrigger == null ? "—" : formatInt(entry.stockAtTrigger)}
                    </td>
                    <td className="px-2 py-2 text-ink-dim">{formatInt(entry.qty)}</td>
                    <td className="px-2 py-2 text-ink-dim">{fixedPrice(entry.unitPrice)}</td>
                    <td className="px-2 py-2 text-ink-dim">{fixedPrice(entry.totalPrice)}</td>
                    <td
                      className="px-2 py-2 text-muted"
                      title="Target price in effect when this order was executed"
                    >
                      {entry.targetPrice > 0 ? fixedPrice(entry.targetPrice) : "—"}
                    </td>
                    <td className={`px-2 py-2 ${lootProfitTone(entry.profitRlt)}`}>
                      {entry.status === "failed" ? "0.000000" : formatSignedRlt(entry.profitRlt)}
                    </td>
                    <td
                      className={`px-2 py-2 ${lootMarginTone(entry)}`}
                      title="Margin below the target price: (target − buy) ÷ target"
                    >
                      {lootMarginText(entry)}
                    </td>
                    <td className="px-2 py-2 text-muted max-[1439px]:hidden">{entry.latencyMs != null ? `${Math.round(entry.latencyMs)}ms` : "—"}</td>
                    <td className="px-2 py-2">
                      <span className={`status-pill${entry.status === "failed" ? " is-failed" : ""}`}>
                        {entry.status === "failed" ? "Failed" : "Filled"}
                      </span>
                    </td>
                    <td
                      className="max-w-[220px] truncate px-2 py-2 text-muted max-2xl:hidden"
                      title={entry.status === "failed" ? entry.message || entry.note || undefined : undefined}
                    >
                      {entry.status === "failed" ? entry.message || entry.note || "failed" : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          ) : null}
        </>
      )}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t-2 border-line bg-night-900/70 px-3 py-3">
        <span role="status" className="min-w-0 truncate font-mono text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-dim">
          {filtered
            ? `${formatInt(shown)} match${shown === 1 ? "" : "es"}`
            : trimmed
              ? `Showing ${formatInt(shown)} of ${formatInt(total)}`
              : `${formatInt(total)} stored`}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {error ? (
            <>
              <span className="max-w-[220px] truncate text-[12px] text-danger" title={error}>
                {error}
              </span>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                onClick={() => setReloadToken((value) => value + 1)}
              >
                Retry
              </button>
            </>
          ) : null}
          {hasMore ? (
            <button
              className="btn btn-signal btn-sm font-bold"
              type="button"
              onClick={loadOlder}
              disabled={loading}
              data-busy={loading ? "true" : undefined}
              aria-busy={loading}
            >
              {loading ? "Loading…" : "Load older"}
            </button>
          ) : null}
        </div>
      </div>
        </div>
      </div>
    </section>
    {latestDetail ? (
      <LootDetailModal entry={latestDetail} onClose={() => setDetail(null)} request={request} />
    ) : null}
    </>
  );
}
