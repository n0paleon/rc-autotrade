import { test } from "bun:test";
import assert from "node:assert/strict";

import {
  AUTO_PRICE_DEFAULT_DISCOUNT_PCT,
  AUTO_LEVEL_STALE_MS,
  autoLevelStale,
  autoPreviewTarget,
  autoPriceDefaults,
  mergeAutoRuntime,
  seedDiscountPct,
  validateAutoPriceFields
} from "../src/lib/auto-price.js";

test("autoLevelStale warns once the newest live frame is old", () => {
  const now = 10_000_000;
  const fresh = { lastSeenAt: now - 1_000 };
  assert.equal(autoLevelStale(fresh, now), false);
  // Exactly at the window is still fresh; one millisecond past it is not.
  assert.equal(
    autoLevelStale({ lastSeenAt: now - AUTO_LEVEL_STALE_MS }, now),
    false
  );
  assert.equal(
    autoLevelStale({ lastSeenAt: now - AUTO_LEVEL_STALE_MS - 1 }, now),
    true
  );
  // A hydrated runtime has no lastSeenAt yet: the snapshot age answers instead.
  assert.equal(autoLevelStale({ seenAt: now - AUTO_LEVEL_STALE_MS - 1 }, now), true);
  assert.equal(autoLevelStale({}, now), false);
  assert.equal(autoLevelStale(undefined, now), false);
});

test("seedDiscountPct measures the current target below the live level", () => {
  // A target already 25% under a 2 RLT level seeds a 25% discount.
  assert.equal(seedDiscountPct(1.5, 2), 25);
  // Tenths of a percent survive: 1.0 vs 1.5 is 33.333% -> 33.3.
  assert.equal(seedDiscountPct(1, 1.5), 33.3);

  // The useful band is limited to 5–90%: a target just under the level is
  // still a real discount, and one far below is capped at the safe maximum.
  assert.equal(seedDiscountPct(0.95, 1), 5);
  assert.equal(seedDiscountPct(0.05, 1), 90);

  // Target at or above market is not a discount; bad numbers return null.
  assert.equal(seedDiscountPct(1, 1), null);
  assert.equal(seedDiscountPct(1.1, 1), null);
  assert.equal(seedDiscountPct(0, 1), null);
  assert.equal(seedDiscountPct(1, 0), null);
  assert.equal(seedDiscountPct(null, 1), null);
  assert.equal(seedDiscountPct(undefined, 1), null);
  assert.equal(seedDiscountPct("not a number", 1), null);
  assert.equal(seedDiscountPct(1, Number.NaN), null);
  assert.equal(seedDiscountPct("1.5", "2"), 25);
});

test("autoPreviewTarget mirrors the worker formula", () => {
  assert.equal(autoPreviewTarget(2, 25), 1.5);
  assert.equal(autoPreviewTarget(100, AUTO_PRICE_DEFAULT_DISCOUNT_PCT), 60);
  // Step values from the form (0.5) keep their fraction.
  assert.equal(autoPreviewTarget(2, 37.5), 1.25);
  assert.equal(autoPreviewTarget("2", "25", null), 1.5);

  // The cap is a hard ceiling: apply it only when it binds.
  assert.equal(autoPreviewTarget(2, 25, 1.25), 1.25);
  assert.equal(autoPreviewTarget(2, 25, 2), 1.5);
  // An invalid/incomplete cap is ignored here; the form reports it separately.
  assert.equal(autoPreviewTarget(2, 25, 0), 1.5);
  assert.equal(autoPreviewTarget(2, 25, "abc"), 1.5);
  assert.equal(autoPreviewTarget(2, 25, ""), 1.5);

  // No usable level or discount -> no preview.
  assert.equal(autoPreviewTarget(null, 40), null);
  assert.equal(autoPreviewTarget(0, 40), null);
  assert.equal(autoPreviewTarget(Number.NaN, 40), null);
  assert.equal(autoPreviewTarget(2, ""), null);
  assert.equal(autoPreviewTarget(2, 91), null);
  assert.equal(autoPreviewTarget(2, -1), null);
  assert.equal(autoPreviewTarget(2, "abc"), null);
});

test("mergeAutoRuntime keeps stale values for absent fields and nulls them on demand", () => {
  const previous = {
    lastPrice: 0.5,
    effectiveTargetPrice: 0.3,
    baseTargetPrice: 0.5,
    autoPrice: true,
    autoPriceDiscountPct: 40,
    autoPriceCap: 0.4,
    autoLevel: 0.5,
    autoPending: true
  };

  // A worker without the feature sends no auto fields: everything survives.
  const legacyFrame = { itemId: "x", price: 0.4 };
  assert.deepEqual(mergeAutoRuntime(previous, legacyFrame), previous);

  // A full auto frame replaces every readout.
  const next = mergeAutoRuntime(previous, {
    effectiveTargetPrice: 0.36,
    baseTargetPrice: 0.5,
    autoPrice: true,
    autoPriceDiscountPct: 28,
    autoPriceCap: 0.35,
    autoLevel: 0.5,
    autoPending: false
  });
  assert.equal(next.effectiveTargetPrice, 0.36);
  assert.equal(next.autoPriceDiscountPct, 28);
  assert.equal(next.autoPriceCap, 0.35);
  assert.equal(next.autoPending, false);

  // Explicit nulls mean "unknown again" and must clear the old number.
  const cleared = mergeAutoRuntime(previous, {
    effectiveTargetPrice: null,
    autoLevel: null,
    autoPriceCap: null
  });
  assert.equal(cleared.effectiveTargetPrice, null);
  assert.equal(cleared.autoLevel, null);
  assert.equal(cleared.autoPriceCap, null);
  // The other fields stay untouched because they were absent.
  assert.equal(cleared.baseTargetPrice, 0.5);
  assert.equal(cleared.autoPriceDiscountPct, 40);

  // Numeric strings are not part of the wire contract and are ignored.
  assert.deepEqual(mergeAutoRuntime(previous, { effectiveTargetPrice: "0.3" }), previous);
  // Missing runtime/base is tolerated.
  assert.deepEqual(mergeAutoRuntime(null, {}), {});
});

test("validateAutoPriceFields matches the worker's discount and cap limits", () => {
  // Disabled: nothing is required, so a parked target always saves.
  assert.deepEqual(validateAutoPriceFields({ autoPrice: false }), {});

  // Enabled with the defaults is valid; the worker accepts 0–90 with 2 decimals.
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: 40 }), {});
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: "33.5" }), {});
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: 90 }), {});
  assert.deepEqual(
    validateAutoPriceFields({ autoPrice: true, discount: 40, cap: 0.080000 }),
    {}
  );

  // Out of range, empty, or too many decimals: field-keyed errors.
  assert.ok(
    validateAutoPriceFields({ autoPrice: true, discount: 95 }).autoPriceDiscountPct
  );
  assert.ok(
    validateAutoPriceFields({ autoPrice: true, discount: "" }).autoPriceDiscountPct
  );
  assert.equal(
    validateAutoPriceFields({ autoPrice: true, discount: "33.555" }).autoPriceDiscountPct,
    "Use at most 2 decimals."
  );
  // The cap is optional; 0 and an empty field both mean "no cap". A positive
  // cap keeps the ≤6 decimals rule.
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: 40, cap: "" }), {});
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: 40, cap: 0 }), {});
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: 40, cap: "0" }), {});
  assert.ok(
    validateAutoPriceFields({ autoPrice: true, discount: 40, cap: -1 }).autoPriceCap
  );
  assert.ok(
    validateAutoPriceFields({ autoPrice: true, discount: 40, cap: "0.1234567" }).autoPriceCap
  );
});

test("autoPriceDefaults opens old targets exactly like a fresh deploy", () => {
  assert.deepEqual(autoPriceDefaults(undefined), { autoPrice: false, discount: "40", cap: "" });
  // A row saved before the feature existed has none of the fields.
  assert.deepEqual(
    autoPriceDefaults({ itemId: "x", targetPrice: 0.1 }),
    { autoPrice: false, discount: "40", cap: "" }
  );
  assert.deepEqual(
    autoPriceDefaults({ autoPrice: true, autoPriceDiscountPct: 33.5, autoPriceCap: 0.08 }),
    { autoPrice: true, discount: "33.5", cap: "0.08" }
  );
  // Explicit null cap stays empty rather than rendering "null".
  assert.deepEqual(autoPriceDefaults({ autoPrice: true, autoPriceCap: null }), {
    autoPrice: true,
    discount: "40",
    cap: ""
  });
});
