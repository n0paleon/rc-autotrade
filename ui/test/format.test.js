import { test } from "bun:test";
import assert from "node:assert/strict";

import {
  applyTotalPriceMarkup,
  decimalPlaces,
  effectiveTargetPrice,
  formatBytes,
  formatPercent,
  formatPreciseMs,
  formatRltGrouped,
  formatSignedShortRlt,
  itemTypeLabel,
  itemTypeOf,
  ITEM_TYPE_ORDER,
  lootMarginPct,
  lootMarginText,
  lootMarginTone,
  lootProfitTone,
  marketplaceUrl,
  matchesLootFilter,
  mergeHistory,
  normalizeItemId,
  runtimeEffectiveStock,
  runtimeHot,
  runtimeReconciling,
  rltParts,
  successStats,
  thresholdClass,
  trimPrice,
  utilizationClass,
  winRatePct
} from "../src/lib/format.js";

test("formatRltGrouped groups the whole part and keeps six decimals", () => {
  // A wallet can run to thousands of RLT; the strip reads at a glance.
  assert.equal(formatRltGrouped(1127.841753), "1,127.841753");
  assert.equal(formatRltGrouped(6612620), "6,612,620.000000");
  assert.equal(formatRltGrouped(0.9), "0.900000");
  assert.equal(formatRltGrouped(-1234.5), "-1,234.500000");
  assert.equal(formatRltGrouped(null), "0.000000");
});

test("rltParts splits the grouped figure without changing its digits", () => {
  const parts = rltParts(1127.841753);
  assert.deepEqual(parts, {
    whole: "1,127",
    fraction: ".841753",
    text: "1,127.841753"
  });
  assert.equal(parts.whole + parts.fraction, formatRltGrouped(1127.841753));
});

test("decimalPlaces counts real decimal digits for form validation", () => {
  // Shared by the auto-price and market-floor fields: trailing zeros are not
  // decimals, and exponent notation expands before counting.
  assert.equal(decimalPlaces("0.008"), 3);
  assert.equal(decimalPlaces("1.500000"), 1);
  assert.equal(decimalPlaces("12"), 0);
  assert.equal(decimalPlaces("1e-3"), 3);
  assert.equal(decimalPlaces("1.1234567"), 7);
  // An exponent that is not a number is treated as the max precision so the
  // caller reports a field error instead of accepting it.
  assert.equal(decimalPlaces("1e-nope"), 7);
});

test("applies the total price markup used by the target preview", () => {
  // 0% is the exact listing total.
  assert.equal(applyTotalPriceMarkup(1, 0), 1);
  assert.equal(applyTotalPriceMarkup(0.9, 0), 0.9);
  // 10% turns 1.000000 RLT into the 1.100000 RLT request cap.
  assert.equal(applyTotalPriceMarkup(1, 10), 1.1);
  assert.equal(applyTotalPriceMarkup(0.9, 10), 0.99);
  // Worst-case max spend: target 0.1 × 20 qty × 2 doubling × 1.1.
  assert.equal(applyTotalPriceMarkup(0.1 * 20 * 2, 10), 4.4);
  // Invalid and non-positive inputs are ignored, matching the worker.
  assert.equal(applyTotalPriceMarkup(1, -5), 1);
  assert.equal(applyTotalPriceMarkup(1, Number.NaN), 1);
  assert.equal(applyTotalPriceMarkup(0, 10), 0);
});

test("maps every itemType id to a human readable label", () => {
  assert.equal(itemTypeLabel("miner"), "miners");
  assert.equal(itemTypeLabel("mutation_component"), "parts");
  assert.equal(itemTypeLabel("battery"), "batteries");
  assert.equal(itemTypeLabel("rack"), "racks");
  assert.equal(itemTypeLabel("utility_item"), "other");
  assert.deepEqual(
    [...ITEM_TYPE_ORDER],
    ["miner", "mutation_component", "battery", "rack", "utility_item"]
  );
});

test("falls back to a readable label for unknown item types", () => {
  assert.equal(itemTypeLabel("seed_pack"), "seed pack");
  assert.equal(itemTypeLabel(""), "other");
});

test("resolves the item type from the config or its runtime", () => {
  assert.equal(itemTypeOf({ itemType: "RACK" }), "rack");
  assert.equal(itemTypeOf({ runtime: { itemType: "Miner" } }), "miner");
});

test("runtimeHot compares the market price against the saved target", () => {
  const config = {
    itemId: "x",
    active: true,
    targetPrice: 0.1,
    minAcceptableQty: 1,
    runtime: { lastPrice: 0.1, lastStock: 5 }
  };
  assert.equal(runtimeHot(config), true);
  assert.equal(runtimeHot({ ...config, runtime: { ...config.runtime, lastPrice: 0.11 } }), false);
  assert.equal(runtimeHot({ ...config, active: false }), false);
  assert.equal(runtimeHot({ ...config, runtime: { ...config.runtime, lastStock: 0 } }), false);
});

test("effectiveTargetPrice prefers the worker's auto ceiling and falls back", () => {
  const config = {
    itemId: "x",
    targetPrice: 0.1,
    runtime: { effectiveTargetPrice: 0.06, baseTargetPrice: 0.1, autoPrice: true }
  };
  assert.equal(effectiveTargetPrice(config), 0.06);

  // Until a level is known the runtime is null; the stored target is the
  // fallback the worker itself uses.
  assert.equal(
    effectiveTargetPrice({ targetPrice: 0.1, runtime: { effectiveTargetPrice: null } }),
    0.1
  );
  assert.equal(effectiveTargetPrice({ targetPrice: 0.1 }), 0.1);
  assert.equal(effectiveTargetPrice({ targetPrice: "0.25" }), 0.25);

  // A zero/negative runtime value is not a usable ceiling either.
  assert.equal(
    effectiveTargetPrice({ targetPrice: 0.1, runtime: { effectiveTargetPrice: 0 } }),
    0.1
  );
  assert.equal(
    effectiveTargetPrice({ targetPrice: 0.1, runtime: { effectiveTargetPrice: -1 } }),
    0.1
  );
  assert.ok(Number.isNaN(effectiveTargetPrice({ runtime: {} })));
  assert.ok(Number.isNaN(effectiveTargetPrice(null)));
});

test("runtimeHot follows the effective auto target", () => {
  const config = {
    itemId: "x",
    active: true,
    targetPrice: 0.1,
    minAcceptableQty: 1,
    runtime: { lastPrice: 0.08, lastStock: 5, effectiveTargetPrice: 0.05 }
  };
  // The market sits above the derived ceiling even though it is below the
  // stored target: the engine would not buy, so the card must not read hot.
  assert.equal(runtimeHot(config), false);
  assert.equal(
    runtimeHot({ ...config, runtime: { ...config.runtime, effectiveTargetPrice: 0.09 } }),
    true
  );
  // Unknown ceiling falls back to the stored target.
  assert.equal(
    runtimeHot({ ...config, runtime: { ...config.runtime, effectiveTargetPrice: null } }),
    true
  );
});

test("runtimeHot follows the stock the worker may actually order", () => {
  const config = {
    itemId: "x",
    active: true,
    targetPrice: 0.1,
    minAcceptableQty: 1,
    runtime: { lastPrice: 0.09, lastStock: 5 }
  };
  // A stale frame still advertises the pre-purchase depth. While the worker is
  // reconciling, decisions use the local remainder; the deck must not light up
  // a buy the engine would refuse.
  assert.equal(
    runtimeHot({ ...config, runtime: { ...config.runtime, effectiveStock: 0 } }),
    false
  );
  assert.equal(
    runtimeHot({ ...config, runtime: { ...config.runtime, reconcile: { floor: 0 } } }),
    false
  );
  assert.equal(
    runtimeHot({
      ...config,
      runtime: { ...config.runtime, effectiveStock: 2, lastStock: 2 }
    }),
    true
  );
});

test("runtimeReconciling reads the tick flag and the snapshot deadline", () => {
  assert.equal(runtimeReconciling({ runtime: { reconciling: true } }), true);
  assert.equal(runtimeReconciling({ runtime: { reconciling: false } }), false);
  assert.equal(runtimeReconciling({}), false);
  // A hydrated snapshot carries the window deadline instead of the flag, and it
  // must expire on its own so a quiet feed cannot leave the badge on forever.
  assert.equal(
    runtimeReconciling({ runtime: { reconcile: { until: Date.now() + 60_000 } } }),
    true
  );
  assert.equal(
    runtimeReconciling({ runtime: { reconcile: { until: Date.now() - 1 } } }),
    false
  );
});

test("runtimeEffectiveStock prefers the tick over the snapshot floor", () => {
  assert.equal(runtimeEffectiveStock({ runtime: { effectiveStock: 1 } }), 1);
  assert.equal(runtimeEffectiveStock({ runtime: { effectiveStock: 0 } }), 0);
  assert.equal(runtimeEffectiveStock({ runtime: { reconcile: { floor: 4 } } }), 4);
  assert.equal(runtimeEffectiveStock({ runtime: {} }), null);
  assert.equal(runtimeEffectiveStock({}), null);
});

test("normalises raw ids and marketplace URLs for live lookups", () => {
  assert.equal(normalizeItemId("  64490fc1547cfab9a2759638 "), "64490fc1547cfab9a2759638");
  assert.equal(
    normalizeItemId(
      "https://rollercoin.com/marketplace/buy/mutation_component/6571aa39ca8bfef34adcd9e9?tab=orders#top"
    ),
    "6571aa39ca8bfef34adcd9e9"
  );
  assert.equal(normalizeItemId("https://rollercoin.com/"), "https://rollercoin.com/");
  assert.equal(normalizeItemId("not a url/"), "not a url/");
  assert.equal(normalizeItemId(""), "");
  assert.equal(normalizeItemId(null), "");
});

test("builds the Rollercoin marketplace URL for an item", () => {
  assert.equal(
    marketplaceUrl("mutation_component", "6319f81fa8ce530569eee9dd"),
    "https://rollercoin.com/marketplace/buy/mutation_component/6319f81fa8ce530569eee9dd"
  );
  assert.equal(
    marketplaceUrl("", "abc123"),
    "https://rollercoin.com/marketplace/buy/mutation_component/abc123"
  );
});

test("formats byte sizes with binary units and null-safety", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1024), "1.0 KB");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.equal(formatBytes(48.4 * 1024 * 1024), "48.4 MB");
  assert.equal(formatBytes(150 * 1024 * 1024), "150 MB");
  assert.equal(formatBytes(2.5 * 1024 * 1024 * 1024, 2), "2.50 GB");
  assert.equal(formatBytes(null), "—");
  assert.equal(formatBytes(Number.NaN), "—");
  assert.equal(formatBytes(-1), "—");
});

test("formats percentages and colors utilization brackets", () => {
  assert.equal(formatPercent(0), "0%");
  assert.equal(formatPercent(42.46, 1), "42.5%");
  assert.equal(formatPercent(null), "—");
  assert.equal(formatPercent(undefined), "—");
  assert.equal(formatPercent(Number.NaN), "—");

  assert.equal(utilizationClass(10), "text-signal");
  assert.equal(utilizationClass(85), "text-warn");
  assert.equal(utilizationClass(97), "text-danger");
  assert.equal(utilizationClass(null), "text-muted");
  assert.equal(thresholdClass(50, 80, 92), "text-signal");
  assert.equal(thresholdClass(85, 80, 92), "text-warn");
  assert.equal(thresholdClass(95, 80, 92), "text-danger");
  assert.equal(thresholdClass(undefined, 80, 92), "text-muted");
});

test("keeps the sign and two decimals in the compact RLT figure", () => {
  // The compact target row on a phone has room for a short figure, not six
  // decimals; the sign has to survive because profit and loss read the same
  // otherwise.
  assert.equal(formatSignedShortRlt(19.61661), "+19.62");
  assert.equal(formatSignedShortRlt(-0.140799), "-0.14");
  assert.equal(formatSignedShortRlt(0), "+0.00");
  assert.equal(formatSignedShortRlt(0.005), "+0.01");
  // A missing figure is still a number-shaped placeholder, like the long form.
  assert.equal(formatSignedShortRlt(undefined), "0.00");
  assert.equal(formatSignedShortRlt(Number.NaN), "0.00");
});

test("successStats derives winrate from the profit report row", () => {
  // The persistent report row wins over the process-local runtime counters.
  const config = { runtime: { fills: 9, wins: 1, failures: 1 } };
  const product = { fills: 3, wins: 2, failed: 1 };
  const stats = successStats(config, product);
  assert.equal(stats.completed, 4);
  // Two non-negative-profit fills out of four completed attempts.
  assert.equal(stats.winRate, 50);

  // Without a report row the runtime counters are used as a fallback.
  const runtime = successStats(config);
  assert.equal(runtime.winRate, 10);

  // With no completions the rate is undefined.
  const empty = successStats({ runtime: { fills: 0, wins: 0, failures: 0 } });
  assert.equal(empty.winRate, null);

  // A worker without the new counter falls back to treating fills as wins.
  const legacy = successStats({ runtime: { fills: 2, failures: 2 } });
  assert.equal(legacy.winRate, 50);
});

test("winRatePct clamps wins over completed orders", () => {
  assert.equal(winRatePct(0, 0), null);
  assert.equal(winRatePct(0, 10), 0);
  assert.equal(winRatePct(5, 10), 50);
  assert.equal(winRatePct(2, 3), 67);
  assert.equal(winRatePct(10, 10), 100);
  // A duplicate or out-of-order result must not print above 100%.
  assert.equal(winRatePct(11, 10), 100);
  assert.equal(winRatePct(-1, 10), 0);
  assert.equal(winRatePct(null, 10), null);
  assert.equal(winRatePct(5, null), null);
  assert.equal(winRatePct(5, "not a number"), null);
});

test("trimPrice keeps micro precision but drops trailing zeros", () => {
  // The live quote cells must not spend six decimals on a whole-RLT ceiling:
  // "1,000,000.000000" is the same price as "1,000,000" and overflows the cell.
  assert.equal(trimPrice(1_000_000), "1,000,000");
  assert.equal(trimPrice(999_999.999999), "999,999.999999");
  assert.equal(trimPrice(0.0149), "0.0149");
  assert.equal(trimPrice(0.007455), "0.007455");
  assert.equal(trimPrice(0.5), "0.5");
  assert.equal(trimPrice(null), "—");
  assert.equal(trimPrice(undefined), "—");
  assert.equal(trimPrice("not a number"), "—");
});

test("formatPreciseMs keeps sub-millisecond SQLite timings visible", () => {
  assert.equal(formatPreciseMs(0), "0.00ms");
  assert.equal(formatPreciseMs(0.42), "0.42ms");
  assert.equal(formatPreciseMs(9.876), "9.88ms");
  assert.equal(formatPreciseMs(42.4), "42ms");
  assert.equal(formatPreciseMs(1200), "1.20s");
  assert.equal(formatPreciseMs(null), "—");
  assert.equal(formatPreciseMs(Number.NaN), "—");
  assert.equal(formatPreciseMs(-1), "—");
});

test("mergeHistory carries the live minute bands and never narrows them", () => {
  const first = mergeHistory([], 0.1, 0, 0.09, 0.11);
  assert.deepEqual(first, [
    { t: 0, p: 0.1, l: 0.09, h: 0.11, rl: 0.09, rh: 0.11 }
  ]);

  const next = mergeHistory(first, 0.12, 60_000, 0.11, 0.13);
  assert.deepEqual(next, [
    { t: 0, p: 0.1, l: 0.09, h: 0.11, rl: 0.09, rh: 0.11 },
    { t: 60_000, p: 0.12, l: 0.11, h: 0.13, rl: 0.11, rh: 0.13 }
  ]);

  // A close-only tick widens the bucket's bands to include its own price and
  // preserves the raw edges it already had.
  const widened = mergeHistory(
    [{ t: 60_000, p: 0.12, l: 0.11, h: 0.13, rl: 0.10, rh: 0.135 }],
    0.14,
    60_000
  );
  assert.deepEqual(widened, [
    { t: 60_000, p: 0.14, l: 0.11, h: 0.14, rl: 0.10, rh: 0.14 }
  ]);
});

test("matchesLootFilter mirrors the server-side /api/history filter rules", () => {
  const filled = { label: "ASIC Miner X9", itemId: "abc123", status: "filled", profitRlt: 0.5 };
  const failed = { label: "ASIC Miner X9", itemId: "abc123", status: "failed", profitRlt: 0 };
  const loss = { label: "Fan Kit", itemId: "def456", status: "filled", profitRlt: -0.25 };

  // Empty criteria match everything.
  assert.equal(matchesLootFilter(filled, {}), true);
  assert.equal(matchesLootFilter(failed, { q: "", status: "", profit: "" }), true);

  // Search matches label or item id, case-insensitively.
  assert.equal(matchesLootFilter(filled, { q: "miner" }), true);
  assert.equal(matchesLootFilter(filled, { q: "ABC123" }), true);
  assert.equal(matchesLootFilter(filled, { q: "  asic " }), true);
  assert.equal(matchesLootFilter(filled, { q: "fan" }), false);
  assert.equal(matchesLootFilter(filled, { q: "   " }), true);

  // Status narrows to filled/failed; unknown values match everything.
  assert.equal(matchesLootFilter(filled, { status: "filled" }), true);
  assert.equal(matchesLootFilter(filled, { status: "failed" }), false);
  assert.equal(matchesLootFilter(failed, { status: "failed" }), true);
  assert.equal(matchesLootFilter(filled, { status: "all" }), true);

  // Profit narrows by sign; zero is neither positive nor negative.
  assert.equal(matchesLootFilter(filled, { profit: "positive" }), true);
  assert.equal(matchesLootFilter(loss, { profit: "positive" }), false);
  assert.equal(matchesLootFilter(loss, { profit: "negative" }), true);
  assert.equal(matchesLootFilter(filled, { profit: "negative" }), false);
  assert.equal(matchesLootFilter(failed, { profit: "positive" }), false);
  assert.equal(matchesLootFilter(failed, { profit: "negative" }), false);

  // Criteria combine.
  assert.equal(matchesLootFilter(filled, { q: "miner", status: "filled", profit: "positive" }), true);
  assert.equal(matchesLootFilter(loss, { q: "miner", status: "filled", profit: "positive" }), false);

  // Non-entries never match.
  assert.equal(matchesLootFilter(null, {}), false);
  assert.equal(matchesLootFilter(undefined, { status: "filled" }), false);
});

test("lootMarginPct reports profit as a share of the target value", () => {
  // (target − buy) ÷ target: how far below the ceiling the fill landed, so it
  // stays below 100% instead of measuring profit against what was spent.
  assert.equal(
    lootMarginPct({ status: "filled", profitRlt: 0.291251, targetPrice: 1, qty: 1 }),
    29.1
  );
  assert.equal(
    lootMarginPct({ status: "filled", profitRlt: 0.0009, targetPrice: 0.00552, qty: 1 }),
    16.3
  );
  assert.equal(
    lootMarginPct({ status: "filled", profitRlt: 0.022268, targetPrice: 0.005515, qty: 38 }),
    10.6
  );
  assert.equal(
    lootMarginPct({ status: "filled", profitRlt: 0.162555, targetPrice: 0.112311, qty: 5 }),
    28.9
  );
  assert.equal(lootMarginPct({ status: "filled", profitRlt: 1, targetPrice: 3, qty: 1 }), 33.3);
  assert.equal(lootMarginPct({ status: "filled", profitRlt: -0.25, targetPrice: 1, qty: 1 }), -25);
  assert.equal(lootMarginPct({ status: "filled", profitRlt: 0, targetPrice: 1, qty: 1 }), 0);

  // No ratio: failed orders and rows without a usable target or quantity.
  assert.equal(lootMarginPct({ status: "failed", profitRlt: 0, targetPrice: 1, qty: 0 }), null);
  assert.equal(lootMarginPct({ status: "filled", profitRlt: 0.5, targetPrice: 0, qty: 1 }), null);
  assert.equal(lootMarginPct({ status: "filled", profitRlt: 0.5, targetPrice: 1, qty: 0 }), null);
  assert.equal(lootMarginPct({ status: "filled", profitRlt: 0.5 }), null);
  assert.equal(lootMarginPct({ status: "filled", profitRlt: "nope", targetPrice: 1, qty: 1 }), null);
  assert.equal(lootMarginPct(null), null);
  assert.equal(lootMarginPct(undefined), null);
});

test("lootMarginText prints the margin percent or an em dash", () => {
  // The column value carries its own percent sign, no leading plus: the
  // colour carries the sign for positive rows.
  assert.equal(
    lootMarginText({ status: "filled", profitRlt: 0.291251, targetPrice: 1, qty: 1 }),
    "29.1%"
  );
  assert.equal(
    lootMarginText({ status: "filled", profitRlt: -0.25, targetPrice: 1, qty: 1 }),
    "-25.0%"
  );
  assert.equal(
    lootMarginText({ status: "filled", profitRlt: 0, targetPrice: 1, qty: 1 }),
    "0.0%"
  );

  // No ratio: failed orders (nothing obtained) and rows without a usable
  // target fall back to an em dash like the other read-only columns.
  assert.equal(
    lootMarginText({ status: "failed", profitRlt: 0, targetPrice: 1, qty: 0 }),
    "—"
  );
  assert.equal(
    lootMarginText({ status: "filled", profitRlt: 0.5, targetPrice: 0, qty: 1 }),
    "—"
  );
  assert.equal(lootMarginText(null), "—");
});

test("lootMarginTone colours the margin by its sign and mutes missing rows", () => {
  assert.equal(
    lootMarginTone({ status: "filled", profitRlt: 0.291251, targetPrice: 1, qty: 1 }),
    "text-signal"
  );
  assert.equal(
    lootMarginTone({ status: "filled", profitRlt: -0.25, targetPrice: 1, qty: 1 }),
    "text-danger"
  );
  assert.equal(
    lootMarginTone({ status: "filled", profitRlt: 0, targetPrice: 1, qty: 1 }),
    "text-ink"
  );
  // A missing ratio is neutral: the dash must not read as a loss or a win.
  assert.equal(
    lootMarginTone({ status: "failed", profitRlt: 0, targetPrice: 1, qty: 0 }),
    "text-muted"
  );
  assert.equal(
    lootMarginTone({ status: "filled", profitRlt: 0.5, targetPrice: 0, qty: 1 }),
    "text-muted"
  );
});

test("lootProfitTone colours the loot profit by its sign", () => {
  // Green above zero, white at zero, red below. Unknown values read as zero.
  assert.equal(lootProfitTone(3.48369), "text-signal");
  assert.equal(lootProfitTone(0.000001), "text-signal");
  assert.equal(lootProfitTone(0), "text-ink");
  assert.equal(lootProfitTone(-0), "text-ink");
  assert.equal(lootProfitTone(-0.25), "text-danger");
  assert.equal(lootProfitTone(null), "text-ink");
  assert.equal(lootProfitTone(undefined), "text-ink");
  assert.equal(lootProfitTone("nope"), "text-ink");
});
