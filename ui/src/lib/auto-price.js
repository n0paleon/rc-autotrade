/**
 * Auto target-price maths shared by the target form, the fleet card and the
 * socket reducer.
 *
 * The worker derives its ceiling from the market level it is tracking:
 * `level * (1 - autoPriceDiscountPct / 100)`, optionally hard-capped by
 * `autoPriceCap`. These helpers mirror that formula for previews and local
 * validation only — the worker stays the source of truth and pushes the
 * resulting `effectiveTargetPrice` with every market frame.
 */

import { decimalPlaces } from "./format.js";

/** Defaults mirrored from the server-side target model. */
export const AUTO_PRICE_DEFAULT_DISCOUNT_PCT = 40;
export const AUTO_PRICE_DISCOUNT_MIN = 0;
export const AUTO_PRICE_DISCOUNT_MAX = 90;
export const AUTO_PRICE_SEED_MIN = 5;

/**
 * A card flags its auto level as stale once the item's last live frame is
 * older than this. The level itself is no longer frozen (the worker folds a
 * quiet bucket in on the clock), but it can still only describe the last quote
 * the feed delivered.
 */
export const AUTO_LEVEL_STALE_MS = 5 * 60_000;

/** A finite number, or `null` for anything the form cannot use yet. */
function toNumber(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (text === "") return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

/**
 * Seed value for the "Use current target" button: how far below the live
 * market level the operator's fixed target already sits, in whole tenths of a
 * percent. Clamped to the useful 5–90 band and `null` when the two numbers
 * cannot describe a discount (missing, non-positive, or target at/above the
 * market, where the target is no longer a discount at all).
 */
export function seedDiscountPct(targetPrice, marketPrice) {
  const target = toNumber(targetPrice);
  const market = toNumber(marketPrice);
  if (target === null || market === null) return null;
  if (!(target > 0) || !(market > 0) || !(target < market)) return null;
  const raw = 100 * (1 - target / market);
  const rounded = Math.round(raw * 10) / 10;
  return Math.min(
    AUTO_PRICE_DISCOUNT_MAX,
    Math.max(AUTO_PRICE_SEED_MIN, rounded)
  );
}

/**
 * The ceiling the auto rule would set for a given level and discount, with an
 * optional hard cap. Returns `null` while the level or the discount is not
 * usable, so previews never render a fake number mid-edit. An invalid cap is
 * ignored here (the form reports it separately) rather than suppressing the
 * uncapped preview.
 */
export function autoPreviewTarget(level, discountPct, cap = null) {
  const market = toNumber(level);
  const discount = toNumber(discountPct);
  if (market === null || !(market > 0)) return null;
  if (
    discount === null ||
    discount < AUTO_PRICE_DISCOUNT_MIN ||
    discount > AUTO_PRICE_DISCOUNT_MAX
  ) {
    return null;
  }
  const target = market * (1 - discount / 100);
  if (!Number.isFinite(target) || target <= 0) return null;
  const ceiling = toNumber(cap);
  if (ceiling !== null && ceiling > 0) return Math.min(target, ceiling);
  return target;
}

/**
 * Field-level validation for the auto-price block, keyed like the other form
 * errors so `validateTargetLocally` can merge the results and the inputs can
 * point at them. The fixed target price is validated separately: it stays the
 * fallback even while auto pricing is on, so it must remain valid.
 */
export function validateAutoPriceFields({ autoPrice, discount, cap } = {}) {
  const errors = {};
  if (!autoPrice) return errors;

  const discountText = discount === null || discount === undefined ? "" : String(discount).trim();
  const discountNumber = discountText === "" ? null : Number(discountText);
  if (
    discountNumber === null ||
    !Number.isFinite(discountNumber) ||
    discountNumber < AUTO_PRICE_DISCOUNT_MIN ||
    discountNumber > AUTO_PRICE_DISCOUNT_MAX
  ) {
    errors.autoPriceDiscountPct = "Enter a discount between 0 and 90.";
  } else if (decimalPlaces(discountText) > 2) {
    // The worker stores the discount with at most two decimals; rejecting it
    // here keeps that a field error instead of a 422 from the save request.
    errors.autoPriceDiscountPct = "Use at most 2 decimals.";
  }

  const capText = cap === null || cap === undefined ? "" : String(cap).trim();
  if (capText !== "") {
    const capNumber = Number(capText);
    // 0 is the explicit "no cap" spelling, the same as the empty field. Only a
    // negative or non-numeric value is an error.
    if (!Number.isFinite(capNumber) || capNumber < 0) {
      errors.autoPriceCap = "Enter 0 (no cap) or a positive ceiling, or leave it empty.";
    } else if (capNumber > 0 && decimalPlaces(capText) > 6) {
      errors.autoPriceCap = "Use at most 6 decimals.";
    }
  }

  return errors;
}

/**
 * Initial form values for the auto-price block. A target saved before the
 * feature existed has none of these fields; it must open with the same values
 * as a fresh deploy (off, 40%, no cap) rather than blank inputs.
 */
export function autoPriceDefaults(config) {
  const discount = toNumber(config?.autoPriceDiscountPct);
  return {
    autoPrice: Boolean(config?.autoPrice),
    discount: String(discount ?? AUTO_PRICE_DEFAULT_DISCOUNT_PCT),
    cap: config?.autoPriceCap == null ? "" : String(config.autoPriceCap)
  };
}

/**
 * Folds the auto-price readouts of one market frame into a target runtime.
 *
 * A worker without the feature omits these fields; an absent field must leave
 * the previous runtime value alone instead of blanking the card. An explicit
 * `null` is meaningful (`effectiveTargetPrice`/`autoLevel`/`autoPriceCap`
 * become unknown again) and is preserved.
 */
export function mergeAutoRuntime(runtime, data) {
  const next = { ...(runtime || {}) };
  if (!data) return next;

  for (const key of ["autoPrice", "autoPending"]) {
    if (typeof data[key] === "boolean") next[key] = data[key];
  }
  for (const key of ["autoPriceDiscountPct", "baseTargetPrice"]) {
    if (typeof data[key] === "number" && Number.isFinite(data[key])) next[key] = data[key];
  }
  for (const key of ["autoPriceCap", "autoLevel", "effectiveTargetPrice"]) {
    if (data[key] === null) next[key] = null;
    else if (typeof data[key] === "number" && Number.isFinite(data[key])) next[key] = data[key];
  }
  return next;
}

/**
 * True when an auto level rests on a quote old enough to warn about.
 *
 * The watched quote is `lastSeenAt` (the newest live frame). A hydrated
 * runtime has no `lastSeenAt` yet but carries `seenAt` from its snapshot, so
 * the fallback keeps the warning honest right after a restart.
 */
export function autoLevelStale(runtime, now = Date.now()) {
  if (!runtime) return false;
  const at = toNumber(runtime.lastSeenAt) ?? toNumber(runtime.seenAt);
  if (at === null || at <= 0) return false;
  return now - at > AUTO_LEVEL_STALE_MS;
}
