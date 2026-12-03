import { test } from "bun:test";
import assert from "node:assert/strict";

import {
  marketFloorState,
  mergeMarketFloorRuntime,
  targetAtMarketFloor
} from "../src/lib/format.js";

/** Exact-enough comparison for the derived percentage. */
function assertPct(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${expected}, got ${actual}`);
}

test("marketFloorState reads the configured floor and the tracked level", () => {
  const above = marketFloorState({
    itemId: "x",
    minMarketPrice: 0.008,
    runtime: { minMarketPrice: 0.008, marketLevel: 0.009 }
  });
  assert.equal(above.min, 0.008);
  assert.equal(above.level, 0.009);
  assert.equal(above.atFloor, false);
  assert.equal(above.belowFloor, false);
  assertPct(above.distancePct, 12.5);
});

test("marketFloorState treats reaching the floor as at-floor but not below", () => {
  const equal = marketFloorState({
    minMarketPrice: 0.008,
    runtime: { marketLevel: 0.008 }
  });
  assert.equal(equal.atFloor, true);
  assert.equal(equal.belowFloor, false);
  assert.equal(equal.distancePct, 0);
});

test("marketFloorState reports buying stopped when the level broke the floor", () => {
  const below = marketFloorState({
    minMarketPrice: 0.008,
    runtime: { marketLevel: 0.007 }
  });
  assert.equal(below.atFloor, true);
  assert.equal(below.belowFloor, true);
  assertPct(below.distancePct, -12.5);
});

test("marketFloorState is inert without a usable floor or level", () => {
  // No floor configured: the level is reported for the form hint, but there is
  // no distance to render and nothing can be "at floor".
  assert.deepEqual(
    marketFloorState({ itemId: "x", runtime: { marketLevel: 0.005 } }),
    { min: null, level: 0.005, atFloor: false, belowFloor: false, distancePct: null }
  );

  // No frame since start: the level is unknown even though a floor is set.
  assert.deepEqual(
    marketFloorState({ minMarketPrice: 0.008, runtime: { marketLevel: null } }),
    { min: 0.008, level: null, atFloor: false, belowFloor: false, distancePct: null }
  );

  // An invalid floor (the server would reject it) is treated as no floor.
  for (const minMarketPrice of [0, -1, "abc", Number.NaN, undefined, null]) {
    const state = marketFloorState({ minMarketPrice, runtime: { marketLevel: 0.008 } });
    assert.equal(state.min, null);
    assert.equal(state.atFloor, false);
    assert.equal(state.distancePct, null);
  }

  // Missing config/runtime is tolerated like the other card helpers.
  assert.deepEqual(marketFloorState(null), {
    min: null,
    level: null,
    atFloor: false,
    belowFloor: false,
    distancePct: null
  });
});

test("marketFloorState prefers the config floor over the runtime echo", () => {
  // The form/save path updates the config before the worker confirms it, so the
  // config is the operator's current intent.
  const state = marketFloorState({
    minMarketPrice: 0.01,
    runtime: { minMarketPrice: 0.005, marketLevel: 0.006 }
  });
  assert.equal(state.min, 0.01);
  assert.equal(state.atFloor, true);
  assert.equal(state.belowFloor, true);

  // A runtime-only fixture (no config field) still gets a floor from the echo.
  const echo = marketFloorState({ runtime: { minMarketPrice: 0.008, marketLevel: 0.009 } });
  assert.equal(echo.min, 0.008);
  assertPct(echo.distancePct, 12.5);
});

test("targetAtMarketFloor trusts the worker's boolean and derives otherwise", () => {
  const at = { minMarketPrice: 0.008, runtime: { atMarketFloor: true, marketLevel: 0.008 } };
  assert.equal(targetAtMarketFloor(at), true);

  // An explicit `false` wins even if a locally derived comparison disagrees:
  // a floor saved optimistically may not be in the worker's loop yet, and the
  // filter must reflect what the worker is actually deciding.
  const notYet = {
    minMarketPrice: 0.01,
    runtime: { atMarketFloor: false, marketLevel: 0.005 }
  };
  assert.equal(targetAtMarketFloor(notYet), false);

  // Runtime from before the guard flags: derive from level <= configured floor.
  assert.equal(
    targetAtMarketFloor({ minMarketPrice: 0.005, runtime: { marketLevel: 0.005 } }),
    true
  );
  assert.equal(
    targetAtMarketFloor({ minMarketPrice: 0.005, runtime: { marketLevel: 0.006 } }),
    false
  );
  // No floor, no level, or no runtime at all can never be "at floor".
  assert.equal(targetAtMarketFloor({ runtime: { marketLevel: 0.005 } }), false);
  assert.equal(targetAtMarketFloor({ minMarketPrice: 0.005 }), false);
  assert.equal(targetAtMarketFloor({}), false);
  assert.equal(targetAtMarketFloor(null), false);
});

test("mergeMarketFloorRuntime keeps old readouts and honours explicit nulls", () => {
  const previous = {
    lastPrice: 0.4,
    minMarketPrice: 0.008,
    marketLevel: 0.008,
    atMarketFloor: true,
    belowMarketFloor: false
  };

  // A worker without the guard sends none of the fields: everything survives.
  assert.deepEqual(mergeMarketFloorRuntime(previous, { itemId: "x", price: 0.4 }), previous);
  assert.deepEqual(mergeMarketFloorRuntime(previous, null), previous);

  // A full frame replaces the readouts; false is a real value, not "absent".
  const next = mergeMarketFloorRuntime(previous, {
    minMarketPrice: 0.01,
    marketLevel: 0.009,
    atMarketFloor: false,
    belowMarketFloor: false
  });
  assert.equal(next.minMarketPrice, 0.01);
  assert.equal(next.marketLevel, 0.009);
  assert.equal(next.atMarketFloor, false);
  assert.equal(next.belowMarketFloor, false);
  // Fields outside the floor block are untouched.
  assert.equal(next.lastPrice, 0.4);

  // Explicit nulls mean "unknown again" and must clear the previous number.
  const cleared = mergeMarketFloorRuntime(previous, {
    minMarketPrice: null,
    marketLevel: null
  });
  assert.equal(cleared.minMarketPrice, null);
  assert.equal(cleared.marketLevel, null);
  assert.equal(cleared.atMarketFloor, true);
  assert.equal(cleared.belowMarketFloor, false);

  // Numeric strings are not part of the wire contract and are ignored.
  assert.deepEqual(mergeMarketFloorRuntime(previous, { marketLevel: "0.009" }), previous);
  // Missing runtime is tolerated.
  assert.deepEqual(mergeMarketFloorRuntime(null, {}), {});
});
