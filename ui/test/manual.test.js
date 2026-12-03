import { test } from "bun:test";
import assert from "node:assert/strict";

import {
  autoCeilingPending,
  autoTarget,
  avgBuyPrice,
  effectiveCeiling,
  formatRltNumber,
  LAB_DEFAULTS,
  LAB_PRESETS,
  lootMarginPct,
  maxSpendPerFill,
  planOrder,
  profitForFill,
  reportMarginPct,
  spreadPct,
  totalPriceMarkup,
  winratePct
} from "../src/lib/manual.js";

/** The README's worked example, used by most cases. */
function target(overrides = {}) {
  return {
    active: true,
    targetPrice: 0.012,
    desiredQty: 50,
    highStockThreshold: 100,
    minAcceptableQty: 5,
    allowPartialOrder: true,
    autoPrice: false,
    autoPriceDiscountPct: 40,
    autoPriceCap: null,
    minMarketPrice: null,
    level: 0.014,
    ...overrides
  };
}

test("planOrder buys the desired quantity at or under the target", () => {
  const plan = planOrder(target(), 0.0115, 60);
  assert.equal(plan.decision, "buy");
  assert.equal(plan.qty, 50);
  assert.equal(plan.doubled, false);
  assert.equal(plan.notional, 0.575);
  assert.equal(plan.ceiling, 0.012);
});

test("planOrder doubles at the high-stock threshold, then clamps to stock", () => {
  const doubled = planOrder(target(), 0.0115, 120);
  assert.equal(doubled.qty, 100);
  assert.equal(doubled.doubled, true);

  // Stock 70 clears a 60-unit threshold but cannot fill the doubled request:
  // the final quantity is clamped to the level's own depth.
  const clamped = planOrder(target({ highStockThreshold: 60 }), 0.0115, 70);
  assert.equal(clamped.qty, 70);
  assert.equal(clamped.doubled, true);

  // A doubling above the hard ceiling is clamped to 10,000.
  const huge = planOrder(
    target({ desiredQty: 6000, highStockThreshold: 6000, minAcceptableQty: 1 }),
    0.01,
    20_000
  );
  assert.equal(huge.qty, 10_000);
});

test("planOrder takes partial stock and refuses stock below the minimum", () => {
  const partial = planOrder(target(), 0.0115, 40);
  assert.equal(partial.decision, "buy");
  assert.equal(partial.qty, 40);
  assert.equal(partial.doubled, false);

  const tooSmall = planOrder(target(), 0.0115, 4);
  assert.equal(tooSmall.reason, "stock-below-minimum");

  // Partial disabled: a normal-size request is unaffected, a short level is skipped.
  const disabled = planOrder(target({ allowPartialOrder: false }), 0.0115, 40);
  assert.equal(disabled.reason, "stock-below-minimum");
  assert.equal(
    planOrder(target({ allowPartialOrder: false }), 0.0115, 60).qty,
    50
  );
});

test("planOrder skips above the ceiling but passes exactly at it", () => {
  assert.equal(planOrder(target(), 0.0125, 500).reason, "price-above-target");
  const atTarget = planOrder(target(), 0.012, 100);
  assert.equal(atTarget.decision, "buy");
  assert.equal(atTarget.qty, 100);
  // The 1e-9 tolerance keeps a price exactly on the ceiling inside the rule.
  assert.equal(planOrder(target(), 0.0120000001, 10).decision, "buy");
});

test("mode and arm state win before price and stock are read", () => {
  const paused = planOrder(target({ blocked: true }), 0.01, 100);
  assert.equal(paused.reason, "paused");
  assert.ok(!paused.trace.some((step) => step.key === "price"), "price is never evaluated");

  const inactive = planOrder(target({ active: false }), 0.01, 100);
  assert.equal(inactive.reason, "inactive");
  assert.ok(!inactive.trace.some((step) => step.key === "price"));
});

test("the market floor stops buys strictly below it", () => {
  const withFloor = target({ minMarketPrice: 0.005 });
  assert.equal(planOrder({ ...withFloor, level: 0.005 }, 0.01, 10).decision, "buy");
  assert.equal(planOrder({ ...withFloor, level: 0.0049 }, 0.01, 10).reason, "below-market-floor");
  // An unknown level cannot be judged: the guard simply does not apply.
  assert.equal(planOrder({ ...withFloor, level: null }, 0.01, 10).decision, "buy");
});

test("auto price derives the ceiling and falls back until a level exists", () => {
  const auto = target({ autoPrice: true, targetPrice: 0.2, level: 0.2 });
  assert.equal(effectiveCeiling(auto), 0.12);
  // An ask between the derived ceiling and the stored fallback is rejected.
  assert.equal(planOrder(auto, 0.15, 100).reason, "price-above-target");

  const noLevel = target({ autoPrice: true, targetPrice: 0.2, level: null });
  assert.equal(effectiveCeiling(noLevel), 0.2);
  assert.equal(autoCeilingPending(noLevel), true);
  assert.equal(planOrder(noLevel, 0.15, 100).decision, "buy");
});

test("autoTarget applies the discount and only ever lowers with the cap", () => {
  assert.equal(autoTarget(1, 40), 0.6);
  assert.equal(autoTarget(1, 0), 1);
  assert.equal(autoTarget(1, 90), 0.1);
  assert.equal(autoTarget(1, 40, 0.5), 0.5);
  assert.equal(autoTarget(1, 40, 2), 0.6);
  assert.equal(autoTarget(1, 40, 0), 0.6);
  assert.equal(autoTarget(0.012345, 40), 0.007407);
  assert.equal(autoTarget(0, 40), null);
  assert.equal(autoTarget(null, 40), null);
});

test("totalPriceMarkup is opt-in and rounds to micro-RLT", () => {
  assert.equal(totalPriceMarkup(1, 10), 1.1);
  assert.equal(totalPriceMarkup(0.9, 10), 0.99);
  assert.equal(totalPriceMarkup(1, 0), 1);
  assert.equal(totalPriceMarkup(1, -5), 1);
  assert.equal(formatRltNumber(totalPriceMarkup(1, 7.5)), "1.075");
});

test("maxSpendPerFill mirrors the target form worst case", () => {
  // 0.012 × 50 × 2 = 1.2; the 10% headroom lifts it to 1.32.
  assert.equal(maxSpendPerFill(0.012, 50, 10), 1.32);
  assert.equal(maxSpendPerFill(0.012, 50, 0), 1.2);
  assert.equal(maxSpendPerFill(0, 50, 10), null);
  assert.equal(maxSpendPerFill(0.012, 0, 10), null);
});

test("profit, loot margin and report margin use different denominators", () => {
  const profit = profitForFill(1, 0.7, 10);
  assert.equal(profit, 3);
  // Loot margin: profit / (target × qty) = 3 / 10 = 30% below the target.
  assert.equal(lootMarginPct(profit, 1, 10), 30);
  // Report margin: profit / spend = 3 / 7 = 42.9% return on cost.
  assert.equal(reportMarginPct(profit, 7), 42.9);

  // Negative profit and a failed row with no ratio.
  assert.equal(profitForFill(1, 1.2, 10), -2);
  assert.equal(reportMarginPct(-2, 12), -16.7);
  assert.equal(lootMarginPct(-2, 1, 0), null);
});

test("winrate and average buy match the report", () => {
  assert.equal(winratePct(8, 10), 80);
  assert.equal(winratePct(0, 10), 0);
  assert.equal(winratePct(0, 0), null);
  assert.equal(avgBuyPrice(7, 10), 0.7);
  assert.equal(avgBuyPrice(0, 0), 0);
});

test("spread is the min/max distance as a share of the minimum", () => {
  assert.equal(spreadPct(1, 1.3), 30);
  assert.equal(spreadPct(0.1, 0.1), 0);
  assert.equal(spreadPct(0, 1), null);
  assert.equal(spreadPct(2, 1), null);
});

test("the lab presets cover every decision branch they advertise", () => {
  const input = (id) => LAB_PRESETS.find((preset) => preset.id === id).input;
  assert.equal(planOrder(input("normal"), input("normal").unitPrice, input("normal").available).qty, 50);
  assert.equal(planOrder(input("double"), input("double").unitPrice, input("double").available).qty, 100);
  assert.equal(planOrder(input("partial"), input("partial").unitPrice, input("partial").available).qty, 40);
  assert.equal(
    planOrder(input("too-small"), input("too-small").unitPrice, input("too-small").available).reason,
    "stock-below-minimum"
  );
  assert.equal(
    planOrder(input("too-expensive"), input("too-expensive").unitPrice, input("too-expensive").available).reason,
    "price-above-target"
  );
  assert.equal(
    planOrder(input("at-target"), input("at-target").unitPrice, input("at-target").available).qty,
    100
  );
  // The defaults themselves are a valid, buying frame.
  assert.equal(planOrder(LAB_DEFAULTS, LAB_DEFAULTS.unitPrice, LAB_DEFAULTS.available).decision, "buy");
});
