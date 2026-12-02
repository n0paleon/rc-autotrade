import { test } from "bun:test";
import assert from "node:assert/strict";

import { autoPriceDefaults, validateAutoPriceFields } from "../src/lib/auto-price.js";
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
  assert.deepEqual(countTargetsByStatus(fleet), { all: 4, active: 2, inactive: 2 });
  assert.deepEqual(countTargetsByStatus([]), { all: 0, active: 0, inactive: 0 });
  assert.deepEqual(countTargetsByStatus(undefined), { all: 0, active: 0, inactive: 0 });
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
  for (const cap of ["0", "-1", "abc", "1.1234567", "0.0000001"]) {
    assert.ok(validateAutoPriceFields({ autoPrice: true, discount: "40", cap }).autoPriceCap);
  }
});
