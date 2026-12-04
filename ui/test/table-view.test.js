import { test } from "bun:test";
import assert from "node:assert/strict";

import { compileCel } from "../src/lib/cel.js";
import {
  EMPTY_TABLE_VIEW,
  FLEET_EXAMPLES,
  FLEET_FIELDS,
  FLEET_SORT_COLUMNS,
  FLEET_SORT_FIELD_ALIASES,
  PROFIT_EXAMPLES,
  PROFIT_FIELDS,
  PROFIT_SORT_COLUMNS,
  filterRows,
  nextSort,
  normalizeTableView,
  prepareFleetView,
  prepareLogRow,
  sortRows,
  tableViewKey,
  viewSort
} from "../src/lib/table-view.js";

const profitRows = [
  { itemId: "a", label: "Alpha", fills: 10, failed: 0, profitRlt: 1.5, marginPct: 30, spentRlt: 5, avgBuy: 0.5, successPct: 100, lastAt: 300 },
  { itemId: "b", label: "Beta", fills: 2, failed: 4, profitRlt: -0.4, marginPct: null, spentRlt: 1, avgBuy: 0.5, successPct: 33, lastAt: 100 },
  { itemId: "c", label: "Gamma", fills: 5, failed: 1, profitRlt: 0, marginPct: 0, spentRlt: 2, avgBuy: 0.4, successPct: 83, lastAt: 200 }
];

test("normalizeTableView rejects half-saved and stale values", () => {
  assert.deepEqual(normalizeTableView(undefined), EMPTY_TABLE_VIEW);
  assert.deepEqual(normalizeTableView(null), EMPTY_TABLE_VIEW);
  // A sort key without a usable direction is dropped instead of sorting with an
  // implicit direction the worker never agreed to.
  assert.deepEqual(normalizeTableView({ sortKey: "profitRlt", sortDir: "sideways" }), EMPTY_TABLE_VIEW);
  assert.deepEqual(normalizeTableView({ expression: "  active  " }), {
    expression: "active",
    sortKey: null,
    sortDir: null
  });
  assert.deepEqual(
    normalizeTableView({ expression: "qty > 1", sortKey: " label ", sortDir: "asc" }),
    { expression: "qty > 1", sortKey: "label", sortDir: "asc" }
  );
  // The identity string distinguishes every part of the saved view.
  assert.notEqual(
    tableViewKey({ expression: "", sortKey: "at", sortDir: "asc" }),
    tableViewKey({ expression: "", sortKey: "at", sortDir: "desc" })
  );
});

test("nextSort cycles default, reverse and the natural order", () => {
  const column = { key: "profitRlt", defaultDir: "desc" };
  assert.deepEqual(nextSort(null, column), { key: "profitRlt", dir: "desc" });
  assert.deepEqual(nextSort({ key: "profitRlt", dir: "desc" }, column), {
    key: "profitRlt",
    dir: "asc"
  });
  // The third click returns to what the deck ranked on its own.
  assert.equal(nextSort({ key: "profitRlt", dir: "asc" }, column), null);
  // Switching columns starts the new one at its own default direction.
  assert.deepEqual(nextSort({ key: "label", dir: "asc" }, column), {
    key: "profitRlt",
    dir: "desc"
  });
  assert.equal(nextSort(null, undefined), null);
});

test("viewSort bridges the saved wire shape and the header's sort shape", () => {
  assert.equal(viewSort({ expression: "", sortKey: null, sortDir: null }), null);
  assert.equal(viewSort({ sortKey: "profitRlt", sortDir: null }), null);
  assert.deepEqual(viewSort({ sortKey: "profitRlt", sortDir: "desc" }), {
    key: "profitRlt",
    dir: "desc"
  });
  // Regression: a header used to hand the raw view to `nextSort`, which read
  // `view.key`/`view.dir` as undefined and always restarted at the default
  // direction, so every second click did nothing.
  const column = { key: "profitRlt", defaultDir: "desc" };
  let sort = viewSort({ sortKey: null, sortDir: null });
  sort = nextSort(sort, column);
  assert.deepEqual(sort, { key: "profitRlt", dir: "desc" });
  sort = nextSort(sort, column);
  assert.deepEqual(sort, { key: "profitRlt", dir: "asc" });
  assert.equal(nextSort(sort, column), null);
});

test("sortRows leaves a missing value at the bottom in both directions", () => {
  const asc = sortRows(profitRows, { key: "marginPct", dir: "asc" }, PROFIT_SORT_COLUMNS);
  assert.deepEqual(asc.map((row) => row.itemId), ["c", "a", "b"]);
  const desc = sortRows(profitRows, { key: "marginPct", dir: "desc" }, PROFIT_SORT_COLUMNS);
  assert.deepEqual(desc.map((row) => row.itemId), ["a", "c", "b"]);
  // Natural order is untouched, and the input is never mutated.
  const natural = sortRows(profitRows, null, PROFIT_SORT_COLUMNS);
  assert.deepEqual(natural.map((row) => row.itemId), ["a", "b", "c"]);
  assert.deepEqual(profitRows.map((row) => row.itemId), ["a", "b", "c"]);
  // Text columns compare as lowercase text, so Alpha sorts before Gamma.
  assert.deepEqual(
    sortRows(profitRows, { key: "label", dir: "desc" }, PROFIT_SORT_COLUMNS).map((row) => row.itemId),
    ["c", "b", "a"]
  );
});

test("sortRows can read through an accessor and keeps stable ties", () => {
  const rows = [
    { config: { itemId: "a" }, view: { fills: 3 } },
    { config: { itemId: "b" }, view: { fills: 1 } },
    { config: { itemId: "c" }, view: { fills: 1 } }
  ];
  const columns = [{ key: "fills", defaultDir: "asc", value: (view) => view.fills }];
  const sorted = sortRows(rows, { key: "fills", dir: "asc" }, columns, (row) => row.view);
  assert.deepEqual(sorted.map((row) => row.config.itemId), ["b", "c", "a"]);
});

test("filterRows compiles the rule once and matches prepared rows", () => {
  const result = compileCel("fills >= 5 && successPct >= 80", PROFIT_FIELDS);
  assert.equal(result.ok, true);
  const rows = filterRows(profitRows, result.program);
  assert.deepEqual(rows.map((row) => row.itemId), ["a", "c"]);
  // No rule means no filtering at all.
  assert.equal(filterRows(profitRows, null).length, 3);
});

test("prepareLogRow derives the same margin and age the worker computes", () => {
  const entry = {
    status: "filled",
    qty: 4,
    targetPrice: 0.1,
    profitRlt: 0.08,
    at: 1_000
  };
  const row = prepareLogRow(entry, 5_000);
  assert.equal(row.marginPct, 20);
  assert.equal(row.ageMs, 4_000);
  // A failed order obtained nothing, so it has no margin to compare.
  assert.equal(prepareLogRow({ ...entry, status: "failed", qty: 0 }, 5_000).marginPct, null);
  assert.equal(
    prepareLogRow({ ...entry, targetPrice: 0 }, 5_000).marginPct,
    null
  );
});

test("prepareFleetView adds the effective ceiling and the joined report", () => {
  const config = {
    itemId: "item-1",
    label: "Hashboard",
    targetPrice: 0.1,
    runtime: { effectiveTargetPrice: 0.09, lastPrice: 0.08 }
  };
  const product = { fills: 4, wins: 3, failed: 1, marginPct: 12.5, profitRlt: 0.2 };
  const view = prepareFleetView(config, product);
  assert.equal(view.effectiveTargetPrice, 0.09, "the runtime ceiling wins over the base price");
  assert.equal(view.report.profitRlt, 0.2);
  assert.equal(view.report.winratePct, 60, "wins over completed attempts");
  assert.equal(view.runtime, config.runtime, "the original config object is not copied deeply");
  // A target without a report row still evaluates: its report fields are null.
  const bare = prepareFleetView(config, null);
  assert.equal(bare.report, null);
  const evaluated = compileCel("report.profitRlt > 1", FLEET_FIELDS);
  assert.equal(evaluated.ok, true);
  assert.equal(evaluated.program.matches(bare), false);
});

test("every published sort column maps to a field or a documented alias", () => {
  const fields = new Set(PROFIT_FIELDS.map((field) => field.name));
  for (const column of PROFIT_SORT_COLUMNS) {
    assert.ok(fields.has(column.key), `profit sort key ${column.key} is not a field`);
  }
  const fleetFields = new Set(FLEET_FIELDS.map((field) => field.name));
  for (const column of FLEET_SORT_COLUMNS) {
    const name = FLEET_SORT_FIELD_ALIASES[column.key] ?? column.key;
    assert.ok(fleetFields.has(name), `fleet sort key ${column.key} maps to unknown field ${name}`);
  }
});

test("the help examples compile against their own catalogue", () => {
  for (const example of PROFIT_EXAMPLES) {
    const result = compileCel(example, PROFIT_FIELDS);
    assert.equal(result.ok, true, `profit example does not compile: ${example}`);
  }
  for (const example of FLEET_EXAMPLES) {
    const result = compileCel(example, FLEET_FIELDS);
    assert.equal(result.ok, true, `fleet example does not compile: ${example}`);
  }
});

test("catalogues stay free of duplicate field names", () => {
  for (const [name, fields] of [
    ["profit", PROFIT_FIELDS],
    ["fleet", FLEET_FIELDS]
  ]) {
    const seen = new Set();
    for (const field of fields) {
      assert.ok(!seen.has(field.name), `${name} catalog repeats ${field.name}`);
      seen.add(field.name);
    }
  }
});
