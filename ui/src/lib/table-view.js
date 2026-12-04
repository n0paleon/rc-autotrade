/**
 * Table views: the rule/sort pair a table remembers, and the pure helpers the
 * panels use to apply it.
 *
 * The language itself lives in `cel.js` and is shared with the Rust evaluator
 * (`docs/filter-rules.md`). This module only owns the deck-side details: which
 * fields each browser-evaluated table publishes, which columns can sort, and
 * how a row is prepared before either happens.
 *
 * Sorting is not part of the rule (CEL has no ordering operator). It is the
 * second half of the saved view: a column key plus a direction, or `null` for
 * the deck's natural order.
 */

import { effectiveTargetPrice, lootMarginPct } from "./format.js";
import { reportWinRate } from "./report.js";

/** A table with no rule and the deck's natural order. */
export const EMPTY_TABLE_VIEW = Object.freeze({
  expression: "",
  sortKey: null,
  sortDir: null
});

const SORT_DIRECTIONS = new Set(["asc", "desc"]);

/**
 * A saved view from the worker, made safe for rendering.
 *
 * `snapshot.filters[table]` comes from JSON, so a missing entry, a hand-edited
 * database or an older build can produce anything. A sort key without a usable
 * direction is dropped rather than half-applied.
 */
export function normalizeTableView(value) {
  const expression = typeof value?.expression === "string" ? value.expression.trim() : "";
  const candidate = typeof value?.sortKey === "string" ? value.sortKey.trim() : "";
  const dir = SORT_DIRECTIONS.has(value?.sortDir) ? value.sortDir : null;
  const sortKey = candidate && dir ? candidate : null;
  return {
    expression,
    sortKey,
    sortDir: sortKey ? dir : null
  };
}

/** Stable string identity for a view, used to detect an external save. */
export function tableViewKey(view) {
  return `${view?.expression ?? ""}\u0000${view?.sortKey ?? ""}\u0000${view?.sortDir ?? ""}`;
}

/**
 * Cycles a column's sort: default direction → reverse → natural order.
 *
 * Same contract as the item monitor's headers, so "click a header again"
 * means the same thing in every table.
 */
export function nextSort(sort, column) {
  if (!column?.key || !column.defaultDir) return null;
  if (!sort || sort.key !== column.key) {
    return { key: column.key, dir: column.defaultDir };
  }
  if (sort.dir !== column.defaultDir) return null;
  return { key: column.key, dir: column.defaultDir === "asc" ? "desc" : "asc" };
}

/**
 * The `{ key, dir }` sort a header works with, from a saved view.
 *
 * A saved view stores `sortKey`/`sortDir` (the wire shape); the sort helpers
 * take a compact `{ key, dir }`. Keeping the conversion here means a panel can
 * never hand a view to a helper that expects a sort (which silently reads
 * `undefined` and always starts from the default direction).
 */
export function viewSort(view) {
  if (!view?.sortKey || !view?.sortDir) return null;
  return { key: view.sortKey, dir: view.sortDir };
}

/**
 * Sorts a copy of `rows` by a published column.
 *
 * Rows without a value (a null margin, an unknown timestamp) sink to the
 * bottom in both directions, which is what makes "sort by profit" still put
 * products with no margin last instead of first on ascending. Ties keep their
 * natural order: `Array.prototype.sort` is stable.
 *
 * `accessor` maps the row handed to the panel to the object a column reads; the
 * fleet passes `{ config, view }` pairs so the card keeps the original config
 * identity while filtering and sorting use the enriched view.
 */
export function sortRows(rows, sort, columns, accessor = (row) => row) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const column = Array.isArray(columns) ? columns.find((entry) => entry.key === sort?.key) : null;
  if (!column || !sort?.dir) return list;
  const sign = sort.dir === "asc" ? 1 : -1;
  list.sort((a, b) => {
    const aValue = column.value(accessor(a));
    const bValue = column.value(accessor(b));
    const aMissing = aValue === null || aValue === undefined;
    const bMissing = bValue === null || bValue === undefined;
    if (aMissing || bMissing) {
      if (aMissing && bMissing) return 0;
      return aMissing ? 1 : -1;
    }
    const comparison =
      typeof aValue === "string" || typeof bValue === "string"
        ? String(aValue).localeCompare(String(bValue))
        : Number(aValue) - Number(bValue);
    return comparison === 0 ? 0 : comparison * sign;
  });
  return list;
}

/** Rows that pass a compiled rule; without a rule, everything passes. */
export function filterRows(rows, program, accessor = (row) => row) {
  const list = Array.isArray(rows) ? rows : [];
  if (!program) return list;
  return list.filter((row) => program.matches(accessor(row)));
}

/* ------------------------------------------------------------------------- *
 * Row preparation
 * ------------------------------------------------------------------------- */

/**
 * The order-log row as the rule sees it.
 *
 * `marginPct` and `ageMs` are derived, exactly like the worker's `LogRow`
 * (`src/filter/log.rs`), so the same saved rule filters the historical pages
 * (worker) and the live rows (deck) the same way.
 */
export function prepareLogRow(entry, now) {
  return {
    ...entry,
    marginPct: lootMarginPct(entry),
    ageMs: now - (Number(entry.at) || 0)
  };
}

/**
 * The target row as the rule and its sort columns see it.
 *
 * The original config is untouched: cards keep their identity and their
 * memoisation, while filtering and sorting read this enriched view.
 */
export function prepareFleetView(config, product) {
  return {
    ...config,
    effectiveTargetPrice: effectiveTargetPrice(config),
    report: product ? { ...product, winratePct: reportWinRate(product) } : null
  };
}

/* ------------------------------------------------------------------------- *
 * Profit by product
 * ------------------------------------------------------------------------- */

function numberOrNull(value) {
  // `Number(null)` and `Number("")` are 0, which would sort a missing margin as
  // a real zero instead of sinking it to the bottom.
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function textValue(value) {
  return String(value ?? "").toLowerCase();
}

export const PROFIT_FIELDS = Object.freeze([
  { name: "label", type: "text", description: "Product name shown in the deck" },
  { name: "itemId", type: "text", description: "Marketplace item id" },
  { name: "fills", type: "number", description: "Filled orders" },
  { name: "wins", type: "number", description: "Fills that broke even or made profit" },
  { name: "failed", type: "number", description: "Missed orders" },
  { name: "qty", type: "number", description: "Units actually obtained" },
  { name: "failedQty", type: "number", description: "Units asked for and never obtained" },
  { name: "spentRlt", type: "number", description: "RLT spent on filled orders" },
  { name: "profitRlt", type: "number", description: "All-time profit in RLT" },
  { name: "avgBuy", type: "number", description: "Average buy price per unit" },
  { name: "marginPct", type: "number", nullable: true, description: "Profit ÷ spend, percent" },
  { name: "successPct", type: "number", nullable: true, description: "Winrate: non-negative fills ÷ completed attempts" },
  { name: "firstAt", type: "number", description: "First order, epoch milliseconds" },
  { name: "lastAt", type: "number", description: "Last order, epoch milliseconds" }
]);

export const PROFIT_SORT_COLUMNS = Object.freeze([
  { key: "label", label: "Product", defaultDir: "asc", value: (row) => textValue(row?.label || row?.itemId) },
  { key: "fills", label: "Fills/qty", defaultDir: "desc", value: (row) => numberOrNull(row?.fills) },
  { key: "failed", label: "Missed/qty", defaultDir: "desc", value: (row) => numberOrNull(row?.failed) },
  { key: "spentRlt", label: "Spend", defaultDir: "desc", value: (row) => numberOrNull(row?.spentRlt) },
  { key: "avgBuy", label: "Avg buy", defaultDir: "desc", value: (row) => numberOrNull(row?.avgBuy) },
  { key: "profitRlt", label: "Profit", defaultDir: "desc", value: (row) => numberOrNull(row?.profitRlt) },
  { key: "marginPct", label: "Margin", defaultDir: "desc", value: (row) => numberOrNull(row?.marginPct) },
  { key: "successPct", label: "Winrate", defaultDir: "desc", value: (row) => numberOrNull(reportWinRate(row)) },
  { key: "lastAt", label: "Last", defaultDir: "desc", value: (row) => numberOrNull(row?.lastAt) }
]);

export const PROFIT_EXAMPLES = Object.freeze([
  "profitRlt > 0 && marginPct >= 25",
  "fills >= 10 && successPct >= 80",
  "lastAt > now() - days(7)",
  "failed > 0 && failedQty > qty"
]);

/* ------------------------------------------------------------------------- *
 * Target fleet
 * ------------------------------------------------------------------------- */

export const FLEET_FIELDS = Object.freeze([
  { name: "itemId", type: "text", description: "Marketplace item id" },
  { name: "label", type: "text", description: "Product name" },
  { name: "itemType", type: "text", description: "Marketplace item type" },
  { name: "active", type: "boolean", description: "Armed: the worker hunts the market for it" },
  { name: "targetPrice", type: "number", description: "Stored base ceiling" },
  { name: "effectiveTargetPrice", type: "number", description: "Ceiling the worker decides against (auto-price aware)" },
  { name: "autoPrice", type: "boolean", description: "Auto price is on" },
  { name: "autoPriceDiscountPct", type: "number", description: "Auto discount, percent below the tracked level" },
  { name: "autoPriceCap", type: "number", nullable: true, description: "Absolute cap on the auto ceiling" },
  { name: "minMarketPrice", type: "number", nullable: true, description: "Market-floor guard" },
  { name: "desiredQty", type: "number", description: "Units requested when the book is normal" },
  { name: "highStockThreshold", type: "number", description: "Stock level that doubles the order" },
  { name: "minAcceptableQty", type: "number", description: "Smallest partial fill accepted" },
  { name: "allowPartialOrder", type: "boolean", description: "Partial fills allowed" },
  { name: "createdAt", type: "number", nullable: true, description: "When the target was deployed, epoch milliseconds" },
  { name: "runtime.lastPrice", type: "number", nullable: true, description: "Latest market best ask" },
  { name: "runtime.lastStock", type: "number", nullable: true, description: "Latest market stock" },
  { name: "runtime.effectiveStock", type: "number", nullable: true, description: "Stock the worker may order against" },
  { name: "runtime.autoLevel", type: "number", nullable: true, description: "Tracked auto-price level" },
  { name: "runtime.allowedPriceMin", type: "number", nullable: true, description: "Lowest allowed marketplace price" },
  { name: "runtime.allowedPriceMax", type: "number", nullable: true, description: "Highest allowed marketplace price" },
  { name: "runtime.atMarketFloor", type: "boolean", description: "The tracked level reached the minimum price" },
  { name: "runtime.belowMarketFloor", type: "boolean", description: "The tracked level is below the minimum price" },
  { name: "runtime.inflight", type: "boolean", description: "An order is in flight for this target" },
  { name: "runtime.fills", type: "number", description: "Fills counted by this worker process" },
  { name: "runtime.failures", type: "number", description: "Missed orders counted by this worker process" },
  { name: "report.profitRlt", type: "number", nullable: true, description: "All-time profit for this product" },
  { name: "report.marginPct", type: "number", nullable: true, description: "Profit ÷ spend, percent" },
  { name: "report.winratePct", type: "number", nullable: true, description: "Non-negative fills ÷ completed attempts" },
  { name: "report.fills", type: "number", nullable: true, description: "Filled orders in the profit report" },
  { name: "report.failed", type: "number", nullable: true, description: "Missed orders in the profit report" },
  { name: "report.qty", type: "number", nullable: true, description: "Units obtained, per the profit report" }
]);

export const FLEET_SORT_COLUMNS = Object.freeze([
  { key: "label", label: "Product", defaultDir: "asc", value: (row) => textValue(row?.label || row?.itemId) },
  { key: "active", label: "Armed", defaultDir: "desc", value: (row) => (row?.active ? 1 : 0) },
  { key: "profitRlt", label: "Profit", defaultDir: "desc", value: (row) => numberOrNull(row?.report?.profitRlt) },
  { key: "marginPct", label: "Margin", defaultDir: "desc", value: (row) => numberOrNull(row?.report?.marginPct) },
  { key: "winratePct", label: "Winrate", defaultDir: "desc", value: (row) => numberOrNull(row?.report?.winratePct) },
  { key: "effectiveTargetPrice", label: "Target", defaultDir: "desc", value: (row) => numberOrNull(row?.effectiveTargetPrice) },
  { key: "marketPrice", label: "Market", defaultDir: "desc", value: (row) => numberOrNull(row?.runtime?.lastPrice) },
  { key: "stock", label: "Stock", defaultDir: "desc", value: (row) => numberOrNull(row?.runtime?.lastStock) },
  { key: "createdAt", label: "Added", defaultDir: "asc", value: (row) => numberOrNull(row?.createdAt) }
]);

/**
 * Sort keys that are not field names.
 *
 * The column set is the UI's own (the fleet is sorted in the browser), while
 * the field catalogue is what a rule may reference. These three columns read a
 * nested or derived field, so the picker can offer a short label without
 * inventing a field name the evaluator does not know.
 */
export const FLEET_SORT_FIELD_ALIASES = Object.freeze({
  profitRlt: "report.profitRlt",
  marginPct: "report.marginPct",
  marketPrice: "runtime.lastPrice",
  stock: "runtime.lastStock",
  winratePct: "report.winratePct"
});

export const FLEET_EXAMPLES = Object.freeze([
  "active && report.profitRlt > 0",
  "runtime.lastPrice <= effectiveTargetPrice",
  "runtime.atMarketFloor",
  "report.winratePct != null && report.winratePct >= 80",
  "autoPrice && runtime.autoLevel > minMarketPrice"
]);
