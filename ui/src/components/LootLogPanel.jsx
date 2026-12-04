import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./ModalShell.jsx";
import { LootDetailModal } from "./LootDetailModal.jsx";
import { CollapseToggle } from "./CollapseToggle.jsx";
import { FilterBar } from "./FilterBar.jsx";
import { SortHeader, SortPicker } from "./SortControl.jsx";
import { useCollapsed, useMediaQuery } from "../lib/hooks.js";
import { useTableView } from "../lib/use-table-view.js";
import { viewSort } from "../lib/table-view.js";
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

/** Stable empty catalogue for a snapshot from a worker that predates rules. */
const NO_FIELDS = Object.freeze([]);
const NO_EXAMPLES = Object.freeze([]);
const NO_COLUMNS = Object.freeze([]);

/** Shown in the rule help: the order log runs standard CEL on the worker. */
const CEL_NOTE =
  "Order-log rules are compiled and run as standard CEL by the worker. A comparison against a nullable field (marginPct, latencyMs, requestedQty, …) is an evaluation error, so guard it with `field != null && …` when it sits next to `||`. The worker validates the rule and returns any error here.";

/**
 * Cell renderer and header classes for the order-log columns the worker
 * publishes. Keyed by the same column keys the sort API uses, so a header and
 * its cell can never drift apart.
 */
const LOG_COLUMN_CLASS = {
  at: "px-2 py-2 font-medium",
  label: "px-2 py-2 font-medium",
  requestedQty: "px-2 py-2 font-medium",
  stockAtTrigger: "px-2 py-2 font-medium",
  qty: "px-2 py-2 font-medium",
  unitPrice: "px-2 py-2 font-medium",
  totalPrice: "px-2 py-2 font-medium",
  targetPrice: "px-2 py-2 font-medium",
  profitRlt: "px-2 py-2 font-medium",
  marginPct: "px-2 py-2 font-medium",
  latencyMs: "px-2 py-2 font-medium max-[1439px]:hidden",
  status: "px-2 py-2 font-medium"
};

const LOG_COLUMN_TITLES = {
  requestedQty: "Quantity requested (sent to order)",
  stockAtTrigger: "Stock available when the signal triggered this order",
  qty: "Quantity actually obtained",
  profitRlt: "Profit in RLT at the target price: (target − buy) × qty",
  marginPct: "Profit as a share of the target price: (target − buy) ÷ target",
  latencyMs: "Signal-to-fill time"
};

function LootCell({ column, entry }) {
  switch (column.key) {
    case "at":
      return <td className="whitespace-nowrap px-2 py-2 text-faint">{formatTime(entry.at)}</td>;
    case "label":
      return (
        <td className="max-w-[180px] truncate px-2 py-2 text-ink-dim">
          {entry.label || shortId(entry.itemId)}
        </td>
      );
    case "requestedQty":
      return (
        <td className="px-2 py-2 text-ink-dim">
          {formatInt(entry.requestedQty ?? entry.qty)}
        </td>
      );
    case "stockAtTrigger": {
      const differs =
        entry.stockAtTrigger != null && entry.stockAtTrigger !== (entry.requestedQty ?? entry.qty);
      return (
        <td
          className={`px-2 py-2 ${differs ? "font-bold text-warn" : "text-ink-dim"}`}
          title={
            entry.stockAtTrigger == null
              ? "Not recorded (this loot entry predates stock capture)"
              : differs
                ? `Ready ${formatInt(entry.stockAtTrigger)} differs from sent ${formatInt(entry.requestedQty ?? entry.qty)}`
                : "Stock available when the signal triggered"
          }
        >
          {entry.stockAtTrigger == null ? "—" : formatInt(entry.stockAtTrigger)}
        </td>
      );
    }
    case "qty":
      return <td className="px-2 py-2 text-ink-dim">{formatInt(entry.qty)}</td>;
    case "unitPrice":
      return <td className="px-2 py-2 text-ink-dim">{fixedPrice(entry.unitPrice)}</td>;
    case "totalPrice":
      return <td className="px-2 py-2 text-ink-dim">{fixedPrice(entry.totalPrice)}</td>;
    case "targetPrice":
      return (
        <td className="px-2 py-2 text-muted" title="Target price in effect when this order was executed">
          {entry.targetPrice > 0 ? fixedPrice(entry.targetPrice) : "—"}
        </td>
      );
    case "profitRlt":
      return (
        <td className={`px-2 py-2 ${lootProfitTone(entry.profitRlt)}`}>
          {entry.status === "failed" ? "0.000000" : formatSignedRlt(entry.profitRlt)}
        </td>
      );
    case "marginPct":
      return (
        <td
          className={`px-2 py-2 ${lootMarginTone(entry)}`}
          title="Margin below the target price: (target − buy) ÷ target"
        >
          {lootMarginText(entry)}
        </td>
      );
    case "latencyMs":
      return (
        <td className="px-2 py-2 text-muted max-[1439px]:hidden">
          {entry.latencyMs != null ? `${Math.round(entry.latencyMs)}ms` : "—"}
        </td>
      );
    case "status":
      return (
        <td className="px-2 py-2">
          <span className={`status-pill${entry.status === "failed" ? " is-failed" : ""}`}>
            {entry.status === "failed" ? "Failed" : "Filled"}
          </span>
        </td>
      );
    default:
      return <td className="px-2 py-2 text-faint">—</td>;
  }
}

export function LootLog({ history, historyTotal, historyRevision, onReset, request, onMonitor, recentAvg, recentOrders, tableFilters, filterSchema, setTableFilter }) {
  const [collapsed, setCollapsed] = useCollapsed("loot-log");
  const panelRef = useRef(null);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [profitFilter, setProfitFilter] = useState("");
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
  // Newest history id when the current page set was loaded. A rule is refreshed
  // from the worker only when a newer fill arrives, not on every snapshot.
  // `undefined` = not initialised yet (mount); `null` = initialised with an
  // empty view, which must still accept the first new fill.
  const latestIdRef = useRef(undefined);
  // The mobile list and the desktop table are the same data: render only the
  // one that fits, instead of mounting both and hiding one with CSS.
  const wide = useMediaQuery("(min-width: 1280px)");

  const logSchema = filterSchema?.["order-log"];
  const fields = logSchema?.fields ?? NO_FIELDS;
  const examples = logSchema?.examples ?? NO_EXAMPLES;
  const columns = logSchema?.sort ?? NO_COLUMNS;

  const table = useTableView({
    table: "order-log",
    saved: tableFilters?.["order-log"],
    fields,
    setTableFilter,
    // The worker owns the order-log rule language (CEL); local JS validation
    // would reject constructs CEL accepts and accept ones CEL rejects.
    localValidation: false
  });
  const rule = table.view.expression;
  const sort = viewSort(table.view);
  // A rule or a sort both need the permanent log, not the 50 rows the snapshot
  // happens to hold, and both switch paging from the (at, id) cursor to offsets.
  const offsetPaging = Boolean(rule || sort);
  const serverQuery = Boolean(query || statusFilter || profitFilter || rule || sort);
  const isFiltered = Boolean(query || statusFilter || profitFilter || rule);

  // Typing updates the box immediately; the server query is debounced so a
  // search over the permanent log is not re-run on every keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(draft.trim()), LOOT_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draft]);

  // Leaving the server-backed view always falls back to the newest live page.
  useEffect(() => {
    if (serverQuery) return;
    const seed = (Array.isArray(history) ? history : []).filter(Boolean);
    idsRef.current = new Set(seed.map((entry) => entry.id));
    latestIdRef.current = seed[0]?.id ?? null;
    setEntries(seed);
    setError("");
    setLoading(false);
    setHasMore(idsRef.current.size < (Number(historyTotal) || 0));
  }, [serverQuery]);

  // A reset or backup restore replaces the permanent history. Re-seed this
  // locally paged view from the optimistic snapshot as soon as that mutation
  // starts, and again if it rolls back. The saved rule is a view preference, so
  // it stays applied across a reset.
  useEffect(() => {
    const seed = (Array.isArray(history) ? history : []).filter(Boolean);
    idsRef.current = new Set(seed.map((entry) => entry.id));
    latestIdRef.current = seed[0]?.id ?? null;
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
  // While a server query is active, `total` is the filtered match count:
  // unfiltered bumps are handled by the live-prepend effect below, so only a
  // reset to zero needs the clear here.
  useEffect(() => {
    const nextTotal = Number(historyTotal);
    if (!Number.isFinite(nextTotal)) return;
    if (serverQuery) {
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
  }, [historyTotal, serverQuery]);

  // Live socket entries are prepended so the newest loot stays on screen even
  // while older pages are loaded below it. Without a rule, the local match is
  // the same filter the server applies. With a rule, only the worker can decide
  // correctly (CEL null handling), so the refresh effect below asks it instead.
  // A sorted view never prepends: the new row belongs somewhere else in the
  // order.
  useEffect(() => {
    if (sort || rule) return;
    const list = Array.isArray(history) ? history : [];
    if (list.length === 0) return;
    // The deck-side twin of the server query: the legacy search/status/profit
    // filters, so a live fill that would not be on the filtered page is not
    // prepended here either.
    const matchesActiveView = (entry) =>
      matchesLootFilter(entry, {
        q: query,
        status: statusFilter,
        profit: profitFilter
      });
    const fresh = list.filter(
      (entry) =>
        entry && !idsRef.current.has(entry.id) && (!serverQuery || matchesActiveView(entry))
    );
    for (const entry of fresh) idsRef.current.add(entry.id);
    if (list[0]?.id) latestIdRef.current = list[0].id;
    const latestById = new Map(list.filter(Boolean).map((entry) => [entry.id, entry]));
    setEntries((previous) => {
      const updated = previous.map((entry) => {
        const latest = latestById.get(entry.id);
        return latest ? { ...entry, ...latest } : entry;
      });
      return [...fresh, ...updated].slice(0, LOOT_MAX_ROWS);
    });
    if (serverQuery && fresh.length > 0) {
      setTotal((previous) => previous + fresh.length);
    }
  }, [history, serverQuery, query, statusFilter, profitFilter, sort?.key, sort?.dir, rule]);

  // While a rule is active the worker decides whether a new fill belongs on the
  // filtered page, so a new fill triggers one quiet fetch of the first page and
  // only the rows it reports are prepended. That keeps the live log and the
  // permanent query from disagreeing about CEL semantics.
  useEffect(() => {
    const newest = Array.isArray(history) ? history.find(Boolean) : null;
    const newestId = newest?.id ?? null;
    if (latestIdRef.current === undefined) {
      latestIdRef.current = newestId;
      return undefined;
    }
    if (!rule || sort || loading) {
      latestIdRef.current = newestId;
      return undefined;
    }
    if (!newestId || newestId === latestIdRef.current) {
      latestIdRef.current = newestId;
      return undefined;
    }
    latestIdRef.current = newestId;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled) return;
      const params = new URLSearchParams({ limit: String(LOOT_PAGE_SIZE) });
      if (query) params.set("q", query);
      if (statusFilter) params.set("status", statusFilter);
      if (profitFilter) params.set("profit", profitFilter);
      params.set("expr", rule);
      request(`/api/history?${params.toString()}`)
        .then((data) => {
          if (cancelled) return;
          const list = (Array.isArray(data.entries) ? data.entries : []).filter(Boolean);
          const freshEntries = list.filter((entry) => !idsRef.current.has(entry.id));
          for (const entry of freshEntries) idsRef.current.add(entry.id);
          if (freshEntries.length > 0) {
            setEntries((previous) => [...freshEntries, ...previous]);
          }
          const matched = Number(data.total) || 0;
          setTotal(matched);
          setHasMore(matched > idsRef.current.size);
        })
        .catch(() => {
          /* the page query already reports failures; a live refresh is optional */
        });
    }, 800);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [history, rule, sort?.key, sort?.dir, loading, query, statusFilter, profitFilter, request]);

  // Server-side search/filter over the whole permanent log (product name / item
  // id, status, profit sign, the rule, and the sort). Runs whenever the
  // debounced search text, a dropdown, the rule or the sort changes.
  useEffect(() => {
    if (!serverQuery) return;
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
    if (rule) params.set("expr", rule);
    if (sort) {
      params.set("sort", sort.key);
      params.set("dir", sort.dir);
    }
    request(`/api/history?${params.toString()}`)
      .then((data) => {
        if (cancelled) return;
        const list = (Array.isArray(data.entries) ? data.entries : []).filter(Boolean);
        for (const entry of list) idsRef.current.add(entry.id);
        latestIdRef.current = list[0]?.id ?? null;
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
  }, [serverQuery, query, statusFilter, profitFilter, rule, sort?.key, sort?.dir, reloadToken, request]);

  const loadOlder = useCallback(async () => {
    if (loading || !hasMore) return;
    const oldest = entries[entries.length - 1];
    const params = new URLSearchParams({ limit: String(LOOT_PAGE_SIZE) });
    if (query) params.set("q", query);
    if (statusFilter) params.set("status", statusFilter);
    if (profitFilter) params.set("profit", profitFilter);
    if (rule) params.set("expr", rule);
    if (sort) {
      params.set("sort", sort.key);
      params.set("dir", sort.dir);
    }
    if (offsetPaging) {
      // Offset paging over matches: every distinct row already loaded is one
      // match the server has passed. Live prepends are covered even after the
      // display trimmed their oldest siblings.
      params.set("offset", String(idsRef.current.size));
    } else if (oldest) {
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
  }, [entries, hasMore, loading, query, statusFilter, profitFilter, rule, sort?.key, sort?.dir, offsetPaging, request]);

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
  const emptyTitle = error ? "Loot log unavailable" : serverQuery ? "No matching loot" : "No loot yet";
  const emptyHint = error
    ? error
    : serverQuery
      ? "Nothing in the permanent log matches the current search, filters or rule."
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
            title="Filter by status: success (filled) or failed. Composes with the rule."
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
            title="Filter by profit sign: positive or negative. Composes with the rule."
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
      <FilterBar
        tableId="order-log"
        title="order log"
        placeholder='status == "filled" && latencyMs > 500'
        rule={table.view}
        error={table.error}
        fields={fields}
        examples={examples}
        count={isFiltered ? `${formatInt(total)} match${total === 1 ? "" : "es"}` : `${formatInt(total)} stored`}
        saving={table.saving}
        saveError={table.saveError}
        onApply={table.applyExpression}
        onClear={table.clearExpression}
        localValidation={false}
        note={CEL_NOTE}
        extra={
          <SortPicker
            className="xl:hidden"
            columns={columns}
            sort={sort}
            onSort={table.applySort}
            label="Sort"
          />
        }
      />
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
                  {columns.map((column) => (
                    <SortHeader
                      key={column.key}
                      column={column}
                      sort={sort}
                      onSort={(key) => table.toggleSort(key, columns)}
                      title={LOG_COLUMN_TITLES[column.key]}
                      className={LOG_COLUMN_CLASS[column.key] || "px-2 py-2 font-medium"}
                    />
                  ))}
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
                    {columns.map((column) => (
                      <LootCell key={column.key} column={column} entry={entry} />
                    ))}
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
          {isFiltered
            ? `${formatInt(total)} match${total === 1 ? "" : "es"}`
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
