import { test } from "bun:test";
import assert from "node:assert/strict";

import { autoPriceDefaults, validateAutoPriceFields } from "../src/lib/auto-price.js";
import {
  minMarketPriceFormValue,
  minMarketPricePayload,
  validateMinMarketPrice
} from "../src/lib/format.js";
import { countTargetsByStatus, filterTargets, targetIsActive } from "../src/lib/targets.js";

const fleet = [
  { itemId: "miner-1", label: "Aurora Miner", itemType: "miner", active: true },
  { itemId: "part-2", label: "Cooling Part", itemType: "mutation_component", active: false },
  { itemId: "rack-3", label: "Server Rack", itemType: "rack", active: true },
  { itemId: "rack-4", label: "Spare Rack", itemType: "rack" }
];

test("targetIsActive is strict about the arm flag", () => {
  assert.equal(targetIsActive({ active: true }), true);
  assert.equal(targetIsActive({ active: false }), false);
  assert.equal(targetIsActive({}), false);
  assert.equal(targetIsActive(null), false);
});

test("countTargetsByStatus splits the fleet into armed and parked", () => {
  assert.deepEqual(countTargetsByStatus(fleet), { all: 4, active: 2, inactive: 2, floor: 0 });
  assert.deepEqual(countTargetsByStatus([]), { all: 0, active: 0, inactive: 0, floor: 0 });
  assert.deepEqual(countTargetsByStatus(undefined), { all: 0, active: 0, inactive: 0, floor: 0 });
});

test("status filter keeps only the requested side of the arm switch", () => {
  assert.deepEqual(
    filterTargets(fleet, { statusFilter: "active" }).map((target) => target.itemId),
    ["miner-1", "rack-3"]
  );
  assert.deepEqual(
    filterTargets(fleet, { statusFilter: "inactive" }).map((target) => target.itemId),
    ["part-2", "rack-4"]
  );
  assert.equal(filterTargets(fleet, { statusFilter: "all" }).length, 4);
  // An unknown value must not hide the fleet.
  assert.equal(filterTargets(fleet, { statusFilter: "paused" }).length, 4);
});

test("status, type and search filters compose", () => {
  assert.deepEqual(
    filterTargets(fleet, { statusFilter: "active", typeFilter: "rack" }).map(
      (target) => target.itemId
    ),
    ["rack-3"]
  );
  assert.deepEqual(
    filterTargets(fleet, { statusFilter: "inactive", typeFilter: "rack" }).map(
      (target) => target.itemId
    ),
    ["rack-4"]
  );
  assert.deepEqual(
    filterTargets(fleet, { statusFilter: "active", search: "  AURORA " }).map(
      (target) => target.itemId
    ),
    ["miner-1"]
  );
  assert.deepEqual(filterTargets(fleet, { statusFilter: "inactive", search: "aurora" }), []);
});

test("search matches the item id and tolerates missing fields", () => {
  assert.deepEqual(
    filterTargets(fleet, { search: "PART-2" }).map((target) => target.itemId),
    ["part-2"]
  );
  assert.deepEqual(filterTargets([{ itemId: "x" }], { search: "" }).length, 1);
  assert.deepEqual(filterTargets([{}], { search: "x" }), []);
  assert.deepEqual(filterTargets(null, { statusFilter: "active" }), []);
});

test("floor status counts and filters targets that reached their market floor", () => {
  const flooredFleet = [
    // The worker's booleans are authoritative while the guard is running.
    {
      itemId: "floor-flag",
      label: "At Floor",
      itemType: "miner",
      active: true,
      minMarketPrice: 0.008,
      runtime: { atMarketFloor: true, belowMarketFloor: false, marketLevel: 0.008 }
    },
    // Armed but still above its floor: it must not show up in the floor chip.
    {
      itemId: "above",
      label: "Above",
      itemType: "mutation_component",
      active: false,
      minMarketPrice: 0.008,
      runtime: { atMarketFloor: false, belowMarketFloor: false, marketLevel: 0.009 }
    },
    // A runtime that predates the flags derives the state from the level.
    {
      itemId: "derived",
      label: "Derived Floor",
      itemType: "rack",
      active: true,
      minMarketPrice: 0.005,
      runtime: { marketLevel: 0.004 }
    },
    // No floor configured: never part of the status.
    { itemId: "plain", label: "Plain", itemType: "rack", active: true }
  ];

  const counts = countTargetsByStatus(flooredFleet);
  // The other statuses keep their old meaning and only gain the floor count.
  assert.equal(counts.all, 4);
  assert.equal(counts.active, 3);
  assert.equal(counts.inactive, 1);
  assert.equal(counts.floor, 2);

  assert.deepEqual(
    filterTargets(flooredFleet, { statusFilter: "floor" }).map((target) => target.itemId),
    ["floor-flag", "derived"]
  );
  // Floor composes with the other filters like the arm-state statuses.
  assert.deepEqual(
    filterTargets(flooredFleet, { statusFilter: "floor", typeFilter: "rack" }).map(
      (target) => target.itemId
    ),
    ["derived"]
  );
  assert.deepEqual(
    filterTargets(flooredFleet, { statusFilter: "floor", search: "  FLAG " }).map(
      (target) => target.itemId
    ),
    ["floor-flag"]
  );
  assert.deepEqual(
    filterTargets(flooredFleet, { statusFilter: "floor", typeFilter: "battery" }),
    []
  );
});

test("the target form opens auto pricing with model defaults", () => {
  // A fresh deploy and a target saved before the feature existed must open
  // with the same values the server would apply.
  const legacy = { itemId: "old", targetPrice: 0.1, desiredQty: 10 };
  assert.deepEqual(autoPriceDefaults(null), { autoPrice: false, discount: "40", cap: "" });
  assert.deepEqual(autoPriceDefaults(legacy), { autoPrice: false, discount: "40", cap: "" });

  assert.deepEqual(
    autoPriceDefaults({
      autoPrice: true,
      autoPriceDiscountPct: 37.5,
      autoPriceCap: 2.5
    }),
    { autoPrice: true, discount: "37.5", cap: "2.5" }
  );
  // 0% is a meaningful discount and must survive the defaults.
  assert.deepEqual(
    autoPriceDefaults({ autoPrice: true, autoPriceDiscountPct: 0, autoPriceCap: null }),
    { autoPrice: true, discount: "0", cap: "" }
  );
});

test("validateAutoPriceFields only constrains the enabled block", () => {
  // Hidden fields keep their last value but must not block a save.
  assert.deepEqual(validateAutoPriceFields({ autoPrice: false, discount: "abc", cap: "-1" }), {});
  assert.deepEqual(validateAutoPriceFields(), {});
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: "40", cap: "" }), {});
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: 37.5, cap: 2.5 }), {});
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: 0, cap: "" }), {});

  // Empty and out-of-range discounts are rejected.
  for (const discount of ["", " ", "abc", -1, 91, "91", Number.NaN]) {
    assert.ok(validateAutoPriceFields({ autoPrice: true, discount, cap: "" }).autoPriceDiscountPct);
  }

  // Caps: empty/absent means no cap; a positive value with <= 6 decimals is
  // fine, exponent notation included.
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: "40", cap: null }), {});
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: "40", cap: "1e-3" }), {});
  // 0 means "no cap" now, exactly like the empty field.
  assert.deepEqual(validateAutoPriceFields({ autoPrice: true, discount: "40", cap: "0" }), {});
  for (const cap of ["-1", "abc", "1.1234567", "0.0000001"]) {
    assert.ok(validateAutoPriceFields({ autoPrice: true, discount: "40", cap }).autoPriceCap);
  }
});

test("the target form opens the optional market floor empty", () => {
  // A fresh deploy and a target saved before the guard existed must both open
  // with an empty field, because empty means "no floor" (the null default).
  assert.equal(minMarketPriceFormValue(null), "");
  assert.equal(minMarketPriceFormValue(undefined), "");
  assert.equal(minMarketPriceFormValue({ itemId: "old", targetPrice: 0.1 }), "");
  assert.equal(minMarketPriceFormValue({ minMarketPrice: null }), "");
  assert.equal(minMarketPriceFormValue({ minMarketPrice: 0.008 }), "0.008");
});

test("market floor payload normalises an empty field to null", () => {
  assert.equal(minMarketPricePayload(""), null);
  assert.equal(minMarketPricePayload("   "), null);
  assert.equal(minMarketPricePayload(null), null);
  assert.equal(minMarketPricePayload(undefined), null);
  assert.equal(minMarketPricePayload("0.008"), 0.008);
  assert.equal(minMarketPricePayload(0.008), 0.008);
  // Values the form rejected can never leak a floor onto the wire.
  assert.equal(minMarketPricePayload("0"), null);
  assert.equal(minMarketPricePayload("-1"), null);
  assert.equal(minMarketPricePayload("abc"), null);
  assert.equal(minMarketPricePayload(Number.NaN), null);
});

test("validateMinMarketPrice mirrors the worker's floor rule", () => {
  // Empty means no floor, so every target saved before the guard stays valid.
  for (const value of ["", "   ", null, undefined]) {
    assert.equal(validateMinMarketPrice(value), null);
  }
  // Positive RLT prices with at most six decimals, exponent notation included.
  for (const value of ["0.008", 0.008, "0.000001", "1.000000", "1e-3", "12.5"]) {
    assert.equal(validateMinMarketPrice(value), null);
  }
  assert.equal(
    validateMinMarketPrice("1.1234567"),
    "Use at most 6 decimals."
  );
  assert.equal(
    validateMinMarketPrice("0.0000001"),
    "Use at most 6 decimals."
  );
  // 0 is the explicit "no floor" spelling and saves like the empty field.
  assert.equal(validateMinMarketPrice("0"), null);
  assert.equal(validateMinMarketPrice(0), null);
  for (const value of ["-1", "abc", "Infinity", Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(
      validateMinMarketPrice(value),
      "Enter 0 (no floor) or a positive market price, or leave it empty."
    );
  }
});
