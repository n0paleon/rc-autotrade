export const priceFmt = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 6,
  maximumFractionDigits: 6
});

export function fixedPrice(value) {
  const number = Number(value);
  return Number.isFinite(number) ? priceFmt.format(number) : "—";
}

const trimFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });

/**
 * Same precision as fixedPrice, but trailing zeros are dropped. Nullish and
 * non-numeric values render as an em dash like the other display formatters.
 */
export function trimPrice(value) {
  const number = Number(value);
  if (value === null || value === undefined || !Number.isFinite(number)) return "—";
  return trimFmt.format(number);
}

/**
 * Decimal places in a price string. Trailing zeros do not count (`1.500000`
 * is one decimal), and exponent notation is expanded first (`1e-3` is three
 * decimals, not an error). Shared by the target form's numeric validation so
 * the auto-price and market-floor fields agree on what "at most 6 decimals"
 * means.
 */
export function decimalPlaces(text) {
  const lower = String(text).trim().toLowerCase();
  const [mantissa, exponentText] = lower.split("e");
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  if (!Number.isFinite(exponent)) return 7;
  const fraction = (mantissa.split(".")[1] || "").replace(/0+$/, "");
  return Math.max(0, fraction.length - exponent);
}

export function formatRlt(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(6) : "0.000000";
}

/**
 * Same RLT precision as `formatRlt`, but the whole part is grouped
 * (`1,127.841753`). A wallet balance can run to thousands of RLT, where six
 * unbroken digits are hard to scan at a glance.
 */
export function formatRltGrouped(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "0.000000";
  const sign = number < 0 ? "-" : "";
  const [whole, fraction] = Math.abs(number).toFixed(6).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${grouped}.${fraction}`;
}

/**
 * Splits a grouped RLT figure so the fraction can be rendered smaller than the
 * whole part. The digits and separators stay exactly those of
 * `formatRltGrouped`; callers join both halves back with no extra styling when
 * they only need the text.
 */
export function rltParts(value) {
  const text = formatRltGrouped(value);
  const index = text.indexOf(".");
  return index < 0
    ? { whole: text, fraction: "", text }
    : { whole: text.slice(0, index), fraction: text.slice(index), text };
}

export function formatSignedRlt(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "0.000000";
  return `${number >= 0 ? "+" : "-"}${Math.abs(number).toFixed(6)}`;
}

/**
 * The signed RLT figure at two decimals, for surfaces narrower than a full
 * six-decimal column can hold: the compact target row on a phone, where
 * "+19.616610" used to wrap between "19.6166" and "10". The headline figures
 * (HUD profit, report totals) keep the full precision — this is a layout
 * fallback, not a new rounding rule for the data.
 */
export function formatSignedShortRlt(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "0.00";
  return `${number >= 0 ? "+" : "-"}${Math.abs(number).toFixed(2)}`;
}

/**
 * Mirrors `rules::apply_total_price_markup` at display precision: the worker
 * scales the request's `totalPrice` by `1 + pct / 100` and rounds the raw
 * micro-RLT result. The deck only needs the same factor for a preview, so it
 * keeps 6 decimals of RLT instead of rounding to whole micro-units.
 */
export function applyTotalPriceMarkup(total, markupPct) {
  const base = Number(total);
  const pct = Number(markupPct);
  if (!Number.isFinite(base) || base <= 0) return base;
  if (!Number.isFinite(pct) || pct <= 0) return base;
  const scaled = base * (1 + pct / 100);
  return Number.isFinite(scaled) ? Math.round(scaled * 1e6) / 1e6 : base;
}

export function formatInt(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)).toLocaleString("en-US") : "0";
}

export function shortId(value) {
  return value ? `${String(value).slice(0, 6)}…${String(value).slice(-4)}` : "—";
}

/**
 * Normalises the free-text item field to the id the worker matches against.
 *
 * A raw id is trimmed and kept as-is. A marketplace URL is reduced to its last
 * non-empty path segment, mirroring `normalize_item_id` in the backend. A URL
 * that cannot be parsed falls back to the raw text so the form still has
 * something to validate and the worker can reject it with a proper message.
 */
export function normalizeItemId(value) {
  const text = String(value ?? "").trim();
  if (!/^https?:\/\//i.test(text)) return text;
  try {
    const url = new URL(text);
    const path = url.pathname.split("/").filter(Boolean).at(-1);
    return path || text;
  } catch {
    return text;
  }
}

export const ITEM_TYPE_LABELS = Object.freeze({
  miner: "miners",
  mutation_component: "parts",
  battery: "batteries",
  rack: "racks",
  utility_item: "other"
});

export const ITEM_TYPE_ORDER = Object.freeze(Object.keys(ITEM_TYPE_LABELS));

export function itemTypeOf(config) {
  return String(config?.itemType || config?.runtime?.itemType || "").toLowerCase();
}

export function itemTypeLabel(itemType) {
  const key = String(itemType || "").trim().toLowerCase();
  if (!key) return ITEM_TYPE_LABELS.utility_item;
  return ITEM_TYPE_LABELS[key] || key.replace(/_/g, " ");
}

export function marketplaceUrl(itemType, itemId) {
  const type = String(itemType || "mutation_component").toLowerCase();
  return `https://rollercoin.com/marketplace/buy/${encodeURIComponent(type)}/${encodeURIComponent(itemId)}`;
}

export function formatTime(ts) {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  return date.toLocaleTimeString("en-GB", { hour12: false });
}

export function formatDate(ts) {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

export function formatUptime(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return [
    Math.floor(total / 3600),
    Math.floor((total % 3600) / 60),
    total % 60
  ]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

export function formatCountdown(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "EXPIRED";
  const total = Math.floor(ms / 1000);
  if (total >= 3600) {
    return `${Math.floor(total / 3600)}H ${String(Math.floor((total % 3600) / 60)).padStart(2, "0")}M`;
  }
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function relTime(ts) {
  if (!ts) return "—";
  const seconds = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (seconds < 3) return "JUST NOW";
  if (seconds < 60) return `${seconds}S AGO`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}M AGO`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}H AGO`;
  return `${Math.floor(seconds / 86_400)}D AGO`;
}

export function isRecent(ts, windowMs) {
  return Number.isFinite(ts) && Date.now() - ts < windowMs;
}

/**
 * The ceiling the worker actually decides against.
 *
 * With auto pricing on, the worker recomputes it from the tracked market level
 * and the discount, so the base `targetPrice` is only a fallback until a level
 * is known. `runtime.effectiveTargetPrice` is `null` while unknown; a
 * non-positive value is treated the same way because the card must keep
 * showing the base target instead of a placeholder.
 */
export function effectiveTargetPrice(config) {
  const runtime = config?.runtime || {};
  const effective = Number(runtime.effectiveTargetPrice);
  if (Number.isFinite(effective) && effective > 0) return effective;
  return Number(config?.targetPrice);
}

export function runtimeHot(config) {
  const runtime = config?.runtime || {};
  // Same stock the worker may order against: while a recent order or fill is
  // being reconciled a stale frame can still advertise the pre-purchase depth,
  // and showing that number as payable would light up a buy the engine refuses.
  const effective = runtimeEffectiveStock(config);
  const stock = Number.isFinite(effective) ? effective : runtime.lastStock;
  // Compare against the same auto ceiling the engine uses; a target in auto
  // mode is not "hot" while the market sits above its derived price.
  const ceiling = effectiveTargetPrice(config);
  return Boolean(
    config?.active &&
      Number.isFinite(runtime.lastPrice) &&
      runtime.lastPrice <= ceiling + 1e-9 &&
      Number.isFinite(stock) &&
      stock >= config.minAcceptableQty
  );
}

/**
 * True while the worker is reconciling a recent order or fill.
 *
 * Market frames carry no version, so for a short window after an order the
 * stock in a frame may still be the pre-purchase book. The worker keeps a local
 * floor for decisions in that window and marks the tick `reconciling`; a
 * hydrated snapshot carries the window deadline instead, which expires on its
 * own even if the item never sends another frame.
 */
export function runtimeReconciling(config) {
  const runtime = config?.runtime || {};
  if (runtime.reconciling === true) return true;
  const until = Number(runtime.reconcile?.until);
  return Number.isFinite(until) && until > Date.now();
}

/**
 * Stock the worker is allowed to order against: the frame's own depth, or the
 * local floor while a recent order or fill is being reconciled.
 */
export function runtimeEffectiveStock(config) {
  const runtime = config?.runtime || {};
  if (Number.isFinite(runtime.effectiveStock)) return runtime.effectiveStock;
  const floor = Number(runtime.reconcile?.floor);
  return Number.isFinite(floor) ? floor : null;
}

/* ── market floor ─────────────────────────────────────────────────── */

/**
 * A positive finite number from a wire/form value, or `null` for anything that
 * cannot be a market price. The worker rejects a floor <= 0, so the deck treats
 * such a value as "no floor" instead of rendering a guard that never matches.
 */
function positivePrice(value) {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/** A finite number from a runtime readout, or `null` while unknown. */
function finiteReadout(value) {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * The optional market-floor guard as the deck renders it.
 *
 * `minMarketPrice` is target policy and lives on the config; the runtime echoes
 * it with every market frame. The config copy is read first because an
 * optimistic save updates it before the worker's next frame arrives. The level
 * is the worker's tracked market level (the auto-price EMA for auto targets,
 * the minute close otherwise) and stays `null` until a frame arrives, so the
 * derived flags stay false rather than inventing a floor state. `distancePct`
 * is how far the level sits above (+) or below (−) the floor.
 */
export function marketFloorState(config) {
  const runtime = config?.runtime || {};
  const min = positivePrice(config?.minMarketPrice) ?? positivePrice(runtime.minMarketPrice);
  const level = finiteReadout(runtime.marketLevel);
  const atFloor = min !== null && level !== null && level <= min;
  const belowFloor = min !== null && level !== null && level < min;
  return {
    min,
    level,
    atFloor,
    belowFloor,
    distancePct: min !== null && level !== null ? ((level - min) / min) * 100 : null
  };
}

/**
 * True when a target has hit its market floor: the worker's own boolean when
 * present, or a comparison of the tracked level against the configured floor
 * for a runtime that predates the flags. The status filter, the chip count and
 * the card all read this, so "at floor" means exactly one thing on the deck.
 */
export function targetAtMarketFloor(config) {
  const runtime = config?.runtime || {};
  // An explicit boolean wins: the worker's guard decides whether buying is
  // paused, and a floor saved optimistically may not have reached it yet.
  if (typeof runtime.atMarketFloor === "boolean") return runtime.atMarketFloor;
  return marketFloorState(config).atFloor;
}

/**
 * Folds the market-floor readouts of one market frame into a target runtime.
 *
 * A worker from before the guard omits these fields; an absent field must keep
 * the previous value instead of blanking the card. Explicit `null` is
 * meaningful (`minMarketPrice`/`marketLevel` unknown) and `false` is a real
 * boolean, so both are preserved instead of being filtered out.
 */
export function mergeMarketFloorRuntime(runtime, data) {
  const next = { ...(runtime || {}) };
  if (!data) return next;

  for (const key of ["atMarketFloor", "belowMarketFloor"]) {
    if (typeof data[key] === "boolean") next[key] = data[key];
  }
  for (const key of ["minMarketPrice", "marketLevel"]) {
    if (data[key] === null) next[key] = null;
    else if (typeof data[key] === "number" && Number.isFinite(data[key])) next[key] = data[key];
  }
  return next;
}

/**
 * Initial value of the optional "Min market price" input: empty string for the
 * `null` default, so a target saved before the guard existed opens like a fresh
 * deploy instead of rendering "null".
 */
export function minMarketPriceFormValue(config) {
  const value = config?.minMarketPrice;
  return value === null || value === undefined ? "" : String(value);
}

/**
 * Wire value for the optional floor: `null` clears it, otherwise the typed
 * positive price. Callers validate the field first (`validateMinMarketPrice`);
 * this helper never invents a floor from a value it cannot parse.
 */
export function minMarketPricePayload(value) {
  const text = String(value ?? "").trim();
  if (text === "") return null;
  const number = Number(text);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/**
 * Field-level validation for the optional floor, mirroring the server rule:
 * empty means "no floor", otherwise a finite RLT price > 0 with at most six
 * decimals. Returns the error message (or `null` when valid) so the form can
 * merge it into its field-keyed error map.
 */
export function validateMinMarketPrice(value) {
  const text = String(value ?? "").trim();
  if (text === "") return null;
  const number = Number(text);
  // 0 means "no floor", exactly like the empty field; a negative price is
  // never meaningful.
  if (!Number.isFinite(number) || number < 0) {
    return "Enter 0 (no floor) or a positive market price, or leave it empty.";
  }
  if (decimalPlaces(text) > 6) return "Use at most 6 decimals.";
  return null;
}

export function cardState(config) {
  if (!config.active) return "off";
  const runtime = config.runtime || {};
  if (runtime.inflight) return "buying";
  const last = runtime.lastResult;
  if (last && isRecent(last.at, 8000)) {
    if (last.status === "filled") return "filled";
    if (last.status === "rejected") return "error";
  }
  if (runtimeHot(config)) return "hot";
  return "idle";
}

export function stateLabel(state) {
  return (
    {
      off: "OFF",
      buying: "BUYING",
      filled: "FILLED",
      error: "ERROR",
      hot: "HOT",
      idle: "HUNT"
    }[state] || "HUNT"
  );
}

export function lastText(config) {
  const runtime = config.runtime || {};
  const last = runtime.lastResult;
  if (last && Number.isFinite(last.at)) {
    const age = Date.now() - last.at;
    if (last.status === "filled" && age < 60_000) {
      return `LOOT ${formatSignedRlt(last.profit)} · ${relTime(last.at)}`;
    }
    if (last.status === "rejected" && age < 60_000) {
      return `REJECTED · ${relTime(last.at)}`;
    }
    if (last.status === "dry" && age < 60_000) {
      return `SHADOW ×${formatInt(last.qty)} · ${relTime(last.at)}`;
    }
    if ((last.status === "submitted" || last.status === "accepted") && age < 60_000) {
      return `${last.status.toUpperCase()} ×${formatInt(last.qty || 0)} · ${relTime(last.at)}`;
    }
  }
  if (Number.isFinite(runtime.lastSeenAt)) return `SEEN ${relTime(runtime.lastSeenAt)}`;
  return "WAITING FOR MARKET FRAME";
}

/**
 * Winrate for one target. The profit report row is the primary source: it
 * lives in SQLite and survives a worker restart. The runtime counters are
 * process-local, so they are only a fallback for a target that has no report
 * row yet (for example one whose row was trimmed from a very old database).
 */
export function successStats(config, product) {
  const runtime = config?.runtime || {};
  const source = product
    ? { fills: product.fills, wins: product.wins, failures: product.failed }
    : runtime;
  const fills = Math.max(0, Number(source.fills) || 0);
  const failures = Math.max(0, Number(source.failures) || 0);
  // An older worker or backup may have a report row without the win counter.
  // Treat its fills as wins so the winrate cell still has a value.
  const wins = source.wins == null
    ? fills
    : Math.max(0, Math.min(fills, Number(source.wins) || 0));
  const completed = fills + failures;
  return {
    fills,
    wins,
    failures,
    completed,
    // Non-negative-profit fills (zero profit included) over completed attempts.
    winRate: completed > 0 ? Math.round((wins / completed) * 100) : null
  };
}

/**
 * A ratio as a whole percentage of its denominator, clamped to 0–100 so a late
 * duplicate result can never print above 100%. Callers pass wins over
 * completed orders.
 */
export function winRatePct(filled, sent) {
  if (filled == null || sent == null) return null;
  const wins = Number(filled);
  const attempts = Number(sent);
  if (!Number.isFinite(wins) || !Number.isFinite(attempts) || attempts <= 0) return null;
  const rate = (Math.max(0, wins) / attempts) * 100;
  return Math.max(0, Math.min(100, Math.round(rate)));
}

export function drawPixelAvatar(canvas, seed, preferredColor) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const palette = ["#b8ff3c", "#55e6ff", "#ff5fc8", "#a78bfa", "#ffc857"];
  let hash = 0x811c9dc5;
  for (let index = 0; index < String(seed).length; index += 1) {
    hash ^= String(seed).charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash >>>= 0;
  const color = preferredColor ? `#${preferredColor}` : palette[hash % palette.length];
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, 8, 8);
  ctx.fillStyle = "#050910";
  ctx.fillRect(0, 0, 8, 8);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      const bit = (hash >>> ((x * 7 + y * 3) % 31)) & 1;
      const bit2 = (hash >>> ((x * 5 + y * 11 + 3) % 29)) & 1;
      if (bit ^ bit2) {
        ctx.fillStyle = color;
        ctx.fillRect(x, y, 1, 1);
        ctx.fillRect(7 - x, y, 1, 1);
      }
    }
  }
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(2, 3, 1, 1);
  ctx.fillRect(5, 3, 1, 1);
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.fillRect(1, 1, 2, 1);
}

/**
 * Client-side twin of the server-side loot-log filter in
 * `Store::history_page` (`src/store.rs`): the search term matches the
 * label or item id (case-insensitive substring, as SQLite `LIKE` does),
 * `status` narrows to filled/failed, and `profit` narrows by profit sign.
 * Empty criteria match everything. Used to keep the filtered loot log live:
 * a socket entry that passes the active filter is prepended without
 * waiting for a fresh `/api/history` page.
 */
export function matchesLootFilter(entry, { q = "", status = "", profit = "" } = {}) {
  if (!entry || typeof entry !== "object") return false;
  const term = String(q || "").trim().toLowerCase();
  if (term) {
    const haystacks = [entry.label, entry.itemId];
    if (!haystacks.some((value) => String(value || "").toLowerCase().includes(term))) {
      return false;
    }
  }
  if (status === "filled" || status === "failed") {
    if (entry.status !== status) return false;
  }
  if (profit === "positive") return Number(entry.profitRlt) > 0;
  if (profit === "negative") return Number(entry.profitRlt) < 0;
  return true;
}

/**
 * Margin for one loot entry: the profit as a share of the target value, i.e.
 * (target − buy) ÷ target, as a percentage with one decimal.
 *
 * This reads as "how far below the target the fill landed" and stays below
 * 100%, unlike the report's `marginPct` (`store::orders`), which divides by
 * spend and is therefore a return on cost. A failed order obtained nothing,
 * so the row has no ratio and this returns `null` instead of a fake 0%.
 */
export function lootMarginPct(entry) {
  if (!entry || entry.status === "failed") return null;
  const profit = Number(entry.profitRlt);
  const target = Number(entry.targetPrice);
  const qty = Number(entry.qty);
  if (!Number.isFinite(profit) || !Number.isFinite(target) || !Number.isFinite(qty)) {
    return null;
  }
  if (target <= 0 || qty <= 0) return null;
  // target × qty is the order's value at the ceiling; profit is how much of
  // that value the fill kept.
  return Math.round((profit / (target * qty)) * 1000) / 10;
}

/**
 * The margin readout for the loot log: "29.1%", or an em dash when the row
 * obtained nothing or has no target price to compare against.
 */
export function lootMarginText(entry) {
  const pct = lootMarginPct(entry);
  return pct == null ? "—" : `${pct.toFixed(1)}%`;
}

/**
 * Colour for the margin readout: the profit sign while a ratio exists, a
 * muted dash when there is nothing to compare against.
 */
export function lootMarginTone(entry) {
  return lootMarginPct(entry) == null ? "text-muted" : lootProfitTone(entry.profitRlt);
}

/**
 * Sign tone for a loot profit figure: green above zero, white at zero, red
 * below. Zero stays white instead of a failure colour so a break-even fill
 * and a failed order read calm next to the red losses. Unknown values are
 * treated as zero.
 */
export function lootProfitTone(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return "text-ink";
  return number > 0 ? "text-signal" : "text-danger";
}

export function mergeHistory(history, point, bucket, low, high, rawLow, rawHigh) {
  const next = Array.isArray(history) ? [...history] : [];
  const last = next[next.length - 1];
  const edge = (value, fallback) =>
    value != null && Number.isFinite(Number(value)) ? Number(value) : fallback;
  const inBucket = last != null && last.t === bucket;
  const previousLow = inBucket && Number.isFinite(last.l) ? last.l : point;
  const previousHigh = inBucket && Number.isFinite(last.h) ? last.h : point;
  const lowEdge = edge(low, point);
  const highEdge = edge(high, point);
  const previousRawLow = inBucket
    ? Number.isFinite(last.rl)
      ? last.rl
      : Number.isFinite(last.l)
        ? last.l
        : lowEdge
    : lowEdge;
  const previousRawHigh = inBucket
    ? Number.isFinite(last.rh)
      ? last.rh
      : Number.isFinite(last.h)
        ? last.h
        : highEdge
    : highEdge;
  const entry = {
    t: bucket,
    p: point,
    // A running minute's bands only grow; every tick widens them, and a
    // close-only tick can never narrow them.
    l: Math.min(previousLow, lowEdge, point),
    h: Math.max(previousHigh, highEdge, point),
    rl: Math.min(previousRawLow, edge(rawLow, lowEdge), lowEdge, point),
    rh: Math.max(previousRawHigh, edge(rawHigh, highEdge), highEdge, point)
  };
  if (!last || last.t < bucket) {
    next.push(entry);
    if (next.length > 1440) next.splice(0, next.length - 1440);
  } else {
    next[next.length - 1] = { ...last, ...entry };
  }
  return next;
}

/* ── latency ───────────────────────────────────────────────────────── */

export function formatMs(value) {
  const number = Number(value);
  if (value === null || value === undefined || !Number.isFinite(number) || number < 0) return "—";
  if (number < 1000) return `${Math.round(number)}ms`;
  return `${(number / 1000).toFixed(2)}s`;
}

/**
 * Millisecond formatter for sub-millisecond work such as SQLite statements:
 * 0.42ms stays visible instead of rounding to "0ms".
 */
export function formatPreciseMs(value) {
  const number = Number(value);
  if (value === null || value === undefined || !Number.isFinite(number) || number < 0) return "—";
  if (number < 10) return `${number.toFixed(2)}ms`;
  if (number < 1000) return `${number.toFixed(0)}ms`;
  return `${(number / 1000).toFixed(2)}s`;
}

const LATENCY_CHANNEL_LABELS = {
  http: "HTTP",
  keepalive: "Warm probe",
  wsHandshake: "WS handshake",
  wsPing: "WS ping"
};

/** Human-readable name for a latency channel key. */
export function latencyChannelLabel(channel) {
  return LATENCY_CHANNEL_LABELS[channel] || "—";
}

/** Color class for a latency value. */
export function latencyClass(value) {
  if (value === null || value === undefined) return "";
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  if (number <= 250) return "text-signal";
  if (number <= 800) return "text-ink-dim";
  if (number <= 2000) return "text-warn";
  return "text-danger";
}

/** Compact sparkline bars for the last N latency samples. */
export function sparkBars(values, count = 24) {
  const list = Array.isArray(values) ? values.slice(-count) : [];
  if (list.length === 0) return [];
  const max = Math.max(1, ...list);
  return list.map((value) => {
    const number = Number(value);
    const height = Number.isFinite(number) ? Math.max(12, Math.round((number / max) * 100)) : 12;
    return { value: number, height };
  });
}

/* ── worker health ─────────────────────────────────────────────────── */

/** Human-readable byte size. Binary units, one decimal under 100. */
export function formatBytes(value, digits = 1) {
  const number = Number(value);
  if (value === null || value === undefined || !Number.isFinite(number) || number < 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = number;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  if (index === 0) return `${Math.round(size)} ${units[index]}`;
  const fixed = size >= 100 ? size.toFixed(0) : size.toFixed(digits);
  return `${fixed} ${units[index]}`;
}

/** Percentage with a trailing %; null-safe like the rest of the formatters. */
export function formatPercent(value, digits = 0) {
  const number = Number(value);
  if (value === null || value === undefined || !Number.isFinite(number)) return "—";
  return `${number.toFixed(digits)}%`;
}

/**
 * Semantic color class for a 0..100 utilization value. Thresholds are the
 * same shape as the worker's health rules so the panel and the log agree.
 */
export function utilizationClass(value, warn = 80, danger = 92) {
  const number = Number(value);
  if (value === null || value === undefined || !Number.isFinite(number)) return "text-muted";
  if (number >= danger) return "text-danger";
  if (number >= warn) return "text-warn";
  return "text-signal";
}

/** Semantic color for any higher-is-worse metric with explicit brackets. */
export function thresholdClass(value, warn, danger) {
  const number = Number(value);
  if (value === null || value === undefined || !Number.isFinite(number)) return "text-muted";
  if (Number.isFinite(danger) && number >= danger) return "text-danger";
  if (Number.isFinite(warn) && number >= warn) return "text-warn";
  return "text-signal";
}
