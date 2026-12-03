/**
 * Pure maths behind the field manual's labs.
 *
 * These mirror the worker's own rules (`src/rules.rs`, `src/autoprice.rs`) so a
 * reader can explore a decision without touching a live worker. The worker is
 * still the only thing that spends money; this module is documentation that
 * happens to be executable.
 *
 * Every function is pure and dependency-free so it can be unit-tested with
 * plain numbers, including the exact edge cases the Rust tests pin down.
 */

/** RLT precision: six decimals, the smallest unit the marketplace quotes. */
const PRICE_SCALE = 1_000_000;

/** Hard quantity ceiling (`Limits::QTY_MAX`). */
export const QTY_MAX = 10_000;

/** Human-readable reason codes, matching the worker's wire values. */
export const REASONS = Object.freeze({
  paused: {
    label: "paused",
    title: "Mode OFF",
    text: "Trading sedang off. Tidak ada yang dihitung dan budget cooldown tidak terpakai."
  },
  inactive: {
    label: "inactive",
    title: "Target tidak di-arm",
    text: "Target tersimpan, tetapi saklar arm-nya mati."
  },
  "below-market-floor": {
    label: "below-market-floor",
    title: "Di bawah market floor",
    text: "Level pasar yang dilacak jatuh di bawah minMarketPrice, jadi pembelian baru dihentikan."
  },
  "invalid-price": {
    label: "invalid-price",
    title: "Harga tidak valid",
    text: "Listing termurah tidak punya harga yang bisa dipakai (kosong, nol, atau bukan angka)."
  },
  "no-stock": {
    label: "no-stock",
    title: "Tidak ada stok",
    text: "Level termurah menyediakan kurang dari satu unit."
  },
  "price-above-target": {
    label: "price-above-target",
    title: "Di atas ceiling",
    text: "Harga unit termurah berada di atas ceiling efektif lebih dari 1e-9."
  },
  "stock-below-minimum": {
    label: "stock-below-minimum",
    title: "Stok di bawah minimum",
    text: "Stok di bawah desiredQty dan partial dimatikan, atau stok berada di bawah minAcceptableQty."
  }
});

/**
 * JavaScript `Math.round` semantics, matching the worker's `js_round` helper.
 * Prices are positive, so the epsilon nudge only protects halves that float
 * representation would otherwise drop a hair under.
 */
export function roundPrice(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return number;
  return Math.round((number + Number.EPSILON) * PRICE_SCALE) / PRICE_SCALE;
}

function finite(value) {
  // `Number(null)` and `Number("")` are both 0, which would silently turn an
  // empty optional field into a real floor or cap. Optional inputs must stay
  // absent instead.
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * Auto ceiling: `level × (1 − discount / 100)`, clamped to an optional cap.
 * Returns `null` when no usable level exists, which callers treat as "fall
 * back to the stored targetPrice". A discount outside 0–90 is clamped rather
 * than rejected, exactly like the worker's `auto_target`.
 */
export function autoTarget(level, discountPct, cap = null) {
  const market = finite(level);
  const discount = finite(discountPct);
  if (market === null || market <= 0 || discount === null) return null;
  const clamped = Math.min(90, Math.max(0, discount));
  let price = market * (1 - clamped / 100);
  const limit = finite(cap);
  if (limit !== null && limit > 0) price = Math.min(price, limit);
  const rounded = roundPrice(price);
  return rounded > 0 && Number.isFinite(rounded) ? rounded : null;
}

/** The ceiling the planner actually compares a listing against. */
export function effectiveCeiling(input = {}) {
  if (!input.autoPrice) return Number(input.targetPrice) || 0;
  const derived = autoTarget(input.level, input.autoPriceDiscountPct, input.autoPriceCap);
  return derived ?? (Number(input.targetPrice) || 0);
}

/** Whether auto price is on but still waiting for a tracked level. */
export function autoCeilingPending(input = {}) {
  return Boolean(input.autoPrice) && autoTarget(input.level, input.autoPriceDiscountPct, input.autoPriceCap) === null;
}

/**
 * The worker's buy planner, step for step (`plan_order()` in `src/rules.rs`).
 *
 * `input.blocked` is the mode OFF gate: it short-circuits before price and
 * stock are read, which is why OFF costs no cooldown. `level` is the tracked
 * market level used by the floor guard (the auto level when auto price is on,
 * otherwise the duration-weighted minute close). The frame's cheapest ask is
 * passed separately as `unitPrice`; they are deliberately not the same number.
 *
 * Returns the decision, the first failing check, and the numbers the deck
 * would record. `trace` is ordered exactly like the worker so the manual can
 * highlight where a simulated frame stopped.
 */
export function planOrder(input = {}, unitPrice, available) {
  const unit = Number(unitPrice);
  const stock = Number(available);
  const price = Number(input.targetPrice) || 0;
  const ceiling = effectiveCeiling(input);
  const floor = finite(input.minMarketPrice);
  const level = finite(input.level);
  const desired = Math.max(1, Math.floor(Number(input.desiredQty) || 0));
  const high = Math.max(0, Math.floor(Number(input.highStockThreshold) || 0));
  const minimum = Math.max(1, Math.floor(Number(input.minAcceptableQty) || 1));
  const trace = [];

  if (input.blocked) {
    trace.push({ key: "mode", state: "fail", label: "Mode trading OFF" });
    return finish("skip", "paused", { ceiling, trace });
  }
  trace.push({ key: "mode", state: "pass", label: "Mode mengizinkan planning" });

  if (input.active === false) {
    trace.push({ key: "active", state: "fail", label: "Target tidak di-arm" });
    return finish("skip", "inactive", { ceiling, trace });
  }
  trace.push({ key: "active", state: "pass", label: "Target di-arm" });

  if (floor !== null && floor > 0 && level !== null && level < floor) {
    trace.push({ key: "floor", state: "fail", label: "Level pasar di bawah floor" });
    return finish("skip", "below-market-floor", { ceiling, trace });
  }
  trace.push({
    key: "floor",
    state: floor !== null && floor > 0 && level !== null ? "pass" : "na",
    label: floor !== null && floor > 0 ? "Market floor aman" : "Tidak ada market floor"
  });

  if (!Number.isFinite(unit) || unit <= 0) {
    trace.push({ key: "price", state: "fail", label: "Harga tidak bisa dipakai" });
    return finish("skip", "invalid-price", { ceiling, trace });
  }
  trace.push({ key: "price", state: "pass", label: "Harga adalah angka positif" });

  if (!Number.isFinite(stock) || stock < 1) {
    trace.push({ key: "stock", state: "fail", label: "Level tidak punya stok" });
    return finish("skip", "no-stock", { ceiling, trace });
  }
  trace.push({ key: "stock", state: "pass", label: "Level punya minimal satu unit" });

  if (unit > ceiling + 1e-9) {
    trace.push({ key: "ceiling", state: "fail", label: "Ask di atas ceiling" });
    return finish("skip", "price-above-target", { ceiling, trace });
  }
  trace.push({
    key: "ceiling",
    state: "pass",
    label: "Ask di atau di bawah ceiling",
    detail: `${formatRltNumber(unit)} ≤ ${formatRltNumber(ceiling)} RLT`
  });

  let qty;
  let doubled = false;
  if (stock >= desired) {
    doubled = high > 0 && stock >= high;
    qty = doubled ? desired * 2 : desired;
    trace.push({
      key: "quantity",
      state: "match",
      label: doubled ? "Stok menumpuk: qty dasar digandakan" : "Qty normal",
      detail: doubled
        ? `stok ${formatInt(stock)} ≥ high-stock ${formatInt(high)} → ${formatInt(qty)}`
        : `stok ${formatInt(stock)} ≥ desired ${formatInt(desired)} → ${formatInt(qty)}`
    });
  } else if (input.allowPartialOrder !== false && stock >= minimum) {
    qty = Math.floor(stock);
    trace.push({
      key: "quantity",
      state: "match",
      label: "Order partial",
      detail: `stok ${formatInt(stock)} < desired ${formatInt(desired)}, partial diizinkan → ${formatInt(qty)}`
    });
  } else {
    trace.push({ key: "quantity", state: "fail", label: "Stok tidak mencapai minimum" });
    return finish("skip", "stock-below-minimum", { ceiling, trace });
  }

  const clamped = Math.max(1, qty);
  const finalQty = Math.min(clamped, Math.floor(stock), QTY_MAX);
  const notional = roundPrice(unit * finalQty);
  trace.push({
    key: "clamp",
    state: "pass",
    label: "Qty di-clamp",
    detail: `${formatInt(qty)} → ${formatInt(finalQty)} (stok ${formatInt(stock)}, maks ${formatInt(QTY_MAX)})`
  });

  return finish("buy", null, {
    ceiling,
    trace,
    qty: finalQty,
    requestedQtyBeforeClamp: qty,
    doubled,
    notional
  });
}

function finish(decision, reason, extra = {}) {
  return {
    decision,
    reason,
    ceiling: extra.ceiling,
    qty: extra.qty ?? null,
    requestedQtyBeforeClamp: extra.requestedQtyBeforeClamp ?? null,
    doubled: extra.doubled ?? false,
    notional: extra.notional ?? null,
    trace: extra.trace || []
  };
}

/**
 * Adds the fulfillment headroom to a total, in RLT.
 * Mirrors `apply_total_price_markup` (raw micro-RLT rounding happens server-side;
 * the visible total is still six decimals).
 */
export function totalPriceMarkup(total, markupPct) {
  const base = Number(total);
  const pct = Number(markupPct);
  if (!Number.isFinite(base) || base <= 0) return base;
  if (!Number.isFinite(pct) || pct <= 0) return base;
  const scaled = base * (1 + pct / 100);
  return Number.isFinite(scaled) ? roundPrice(scaled) : base;
}

/**
 * UI-only worst case shown in the target form:
 * `ceiling × desiredQty × 2 × (1 + markup / 100)`.
 * The factor 2 is always included, even when the high-stock threshold is so
 * high that doubling would not trigger today.
 */
export function maxSpendPerFill(ceiling, desiredQty, markupPct = 0) {
  const price = Number(ceiling);
  const qty = Number(desiredQty);
  if (!(price > 0 && qty > 0)) return null;
  return totalPriceMarkup(price * qty * 2, markupPct);
}

/** Profit booked for a fill: `(reference − unit price) × filled quantity`. */
export function profitForFill(reference, unitPrice, qty) {
  return roundPrice((Number(reference) - Number(unitPrice)) * Number(qty));
}

/**
 * Loot-log margin: how far under the order's target/ceiling the fill landed,
 * `(target − buy) ÷ target`. Stays below 100% for a positive buy price.
 */
export function lootMarginPct(profit, target, qty) {
  const p = Number(profit);
  const t = Number(target);
  const q = Number(qty);
  if (![p, t, q].every(Number.isFinite) || t <= 0 || q <= 0) return null;
  return Math.round((p / (t * q)) * 1000) / 10;
}

/** Report margin: the return on money spent, `profit ÷ spend`. */
export function reportMarginPct(profit, spend) {
  const p = Number(profit);
  const s = Number(spend);
  if (![p, s].every(Number.isFinite) || s <= 0) return null;
  return Math.round((p / s) * 1000) / 10;
}

/** Winrate: non-negative-profit fills over completed orders. Zero is a win. */
export function winratePct(wins, completed) {
  const w = Number(wins);
  const c = Number(completed);
  if (![w, c].every(Number.isFinite) || c <= 0) return null;
  return Math.round((w / c) * 100);
}

/** Average buy price per unit from spend and quantity. */
export function avgBuyPrice(spend, qty) {
  const s = Number(spend);
  const q = Number(qty);
  if (![s, q].every(Number.isFinite) || q <= 0) return 0;
  return roundPrice(s / q);
}

/** Item-monitor spread: the min/max distance as a share of the minimum. */
export function spreadPct(min, max) {
  const low = Number(min);
  const high = Number(max);
  if (![low, high].every(Number.isFinite) || low <= 0 || high < low) return null;
  return Math.round(((high - low) / low) * 1000) / 10;
}

/* ── number helpers used by the labs and their traces ───────────────── */

export function formatInt(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "-";
  return Math.round(number).toLocaleString("en-US");
}

/** Compact RLT text without trailing zeros, for inline formulas. */
export function formatRltNumber(value, digits = 6) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "-";
  const fixed = number.toFixed(digits);
  if (fixed === (0).toFixed(digits)) return "0";
  return fixed.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
}

/** Full six-decimal RLT, the same shape the deck prints for prices. */
export function formatRlt(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(6) : "-";
}

export function formatPct(value, digits = 1) {
  const number = Number(value);
  return Number.isFinite(number) ? `${number.toFixed(digits)}%` : "-";
}

/**
 * Default form state for the planner lab: a modest mid-market target that
 * makes every branch reachable by moving one slider.
 */
export const LAB_DEFAULTS = Object.freeze({
  mode: "shadow",
  active: true,
  targetPrice: 0.012,
  autoPrice: false,
  autoPriceDiscountPct: 40,
  autoPriceCap: "",
  minMarketPrice: "",
  desiredQty: 50,
  highStockThreshold: 100,
  minAcceptableQty: 5,
  allowPartialOrder: true,
  level: 0.014,
  unitPrice: 0.0115,
  available: 60,
  markupPct: 0
});

/** Preset frames that exercise the six outcomes in the README table. */
export const LAB_PRESETS = Object.freeze([
  {
    id: "normal",
    label: "Beli normal",
    note: "Harga di bawah target, stok cukup untuk desired qty.",
    input: { ...LAB_DEFAULTS, unitPrice: 0.0115, available: 60 }
  },
  {
    id: "double",
    label: "Stok menumpuk",
    note: "Stok menembus high stock threshold. Jumlahnya dikalikan dua.",
    input: { ...LAB_DEFAULTS, unitPrice: 0.0115, available: 120 }
  },
  {
    id: "partial",
    label: "Beli sebagian",
    note: "Stok di bawah desired qty tetapi masih di atas minimum.",
    input: { ...LAB_DEFAULTS, unitPrice: 0.0115, available: 40 }
  },
  {
    id: "too-small",
    label: "Stok terlalu kecil",
    note: "Stok di bawah minAcceptableQty. Sinyal dilewati.",
    input: { ...LAB_DEFAULTS, unitPrice: 0.0115, available: 4 }
  },
  {
    id: "too-expensive",
    label: "Harga kemahalan",
    note: "Ask termurah di atas ceiling. Tidak ada pembelian.",
    input: { ...LAB_DEFAULTS, unitPrice: 0.0125, available: 500 }
  },
  {
    id: "at-target",
    label: "Tepat di target",
    note: "Harga persis di ceiling tetap lolos. Stok memicu doubling.",
    input: { ...LAB_DEFAULTS, unitPrice: 0.012, available: 100 }
  }
]);
