/**
 * Parity and API tests for the deck-side CEL engine.
 *
 * The value/error cases come straight from `tests/fixtures/cel-cases.json`,
 * which the Rust order-log evaluator is tested against too. The fixture is the
 * contract: if one of its expectations fails here, the engine is wrong, not
 * the fixture. Each case gets its own `test` so a parity break names the rule
 * instead of hiding inside one large loop.
 *
 * The API tests below pin the few behaviours the fixture cannot express:
 * which fields a program reports, source round-tripping, the 2000-character
 * cut-off, and the promise that `matches` is total on plain JSON rows.
 */

import { test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { compileCel } from "../src/lib/cel.js";

const fixture = JSON.parse(
  readFileSync(new URL("../../tests/fixtures/cel-cases.json", import.meta.url), "utf8")
);

/**
 * Shared evaluator parity: every listed row must produce the listed boolean,
 * including null columns and missing nested parents. `fixture.now` is injected
 * so `now()` cases do not depend on the machine clock.
 */
for (const testCase of fixture.cases) {
  test(`fixture value: ${testCase.expr}`, () => {
    const result = compileCel(testCase.expr, fixture.fields);
    assert.equal(
      result.ok,
      true,
      `"${testCase.expr}" should compile, got ${describeFailure(result)}`
    );

    for (let index = 0; index < testCase.rows.length; index += 1) {
      const rowName = testCase.rows[index];
      const actual = result.program.matches(fixture.rows[rowName], fixture.now);
      assert.equal(
        actual,
        testCase.expect[index],
        `"${testCase.expr}" on row "${rowName}"`
      );
    }
  });
}

/**
 * Error parity: kind *and* character position must match the Rust side. The
 * fixture chooses each error case so only one error is possible, which makes
 * the checker's deterministic walk directly observable here.
 */
for (const errorCase of fixture.errors) {
  test(`fixture error: ${errorCase.expr}`, () => {
    const result = compileCel(errorCase.expr, fixture.fields);
    assert.equal(
      result.ok,
      false,
      `"${errorCase.expr}" should be rejected, but it compiled`
    );

    assert.equal(
      result.error.kind,
      errorCase.kind,
      `kind for "${errorCase.expr}" (got ${describeFailure(result)})`
    );
    assert.equal(
      result.error.position,
      errorCase.position,
      `position for "${errorCase.expr}" (got ${describeFailure(result)})`
    );
  });
}

/**
 * `program.fields` feeds the deck's field-picker hints, so it must list the
 * dotted catalog paths in the order the rule reads them, without duplicates.
 */
test("program.fields lists the referenced catalog paths", () => {
  const result = compileCel("runtime.lastPrice > 1 && qty > 0", fixture.fields);
  assert.equal(result.ok, true);
  assert.deepEqual(result.program.fields, ["runtime.lastPrice", "qty"]);

  const repeated = compileCel("qty > 0 && qty < 10", fixture.fields);
  assert.deepEqual(repeated.program.fields, ["qty"]);
});

/** The program keeps the exact text the operator typed, for editing/round-trip. */
test("program.source round-trips the original rule", () => {
  const source = 'label.contains("Hash") && status == "filled"';
  const result = compileCel(source, fixture.fields);
  assert.equal(result.ok, true);
  assert.equal(result.program.source, source);
});

/**
 * The length limit is a hard pre-parse cut-off at 2000, so even a rule that
 * would otherwise be nonsense reports `too-long` rather than a syntax error.
 */
test("a rule over 2000 characters fails with too-long at 2000", () => {
  const tooLong = `true${" ".repeat(1997)}`;
  assert.equal(tooLong.length, 2001);

  const result = compileCel(tooLong, fixture.fields);
  assert.equal(result.ok, false);
  assert.equal(result.error.kind, "too-long");
  assert.equal(result.error.position, 2000);

  // Whitespace-only text must also be rejected before the empty-rule check.
  assert.equal(compileCel(" ".repeat(2001), fixture.fields).error.kind, "too-long");
});

/** An empty or blank rule is a syntax error at position zero, not a crash. */
test("an empty rule is a syntax error at 0", () => {
  for (const source of ["", "   ", "\n\t"]) {
    const result = compileCel(source, fixture.fields);
    assert.equal(result.ok, false);
    assert.equal(result.error.kind, "syntax");
    assert.equal(result.error.position, 0);
  }
});

/**
 * Rows arrive from JSON, so a nested parent can be absent, null, or a scalar.
 * A missing path reads as null and ordering against null is false — never a
 * throw. This is the safety half of the parity contract.
 */
test("matches tolerates missing or non-object nested parents", () => {
  const result = compileCel("runtime.lastPrice > 0.05", fixture.fields);
  assert.equal(result.ok, true);

  for (const row of [
    {},
    { runtime: null },
    { runtime: 5 },
    { runtime: "not-an-object" },
    { runtime: { lastPrice: null } }
  ]) {
    assert.doesNotThrow(() => result.program.matches(row));
    assert.equal(result.program.matches(row), false);
  }
});

/**
 * A text method on a null receiver evaluates to null, and the top level turns
 * null into `false`. Without that, a nullable message column would make the
 * rule throw or return undefined instead of filtering the row out cleanly.
 */
test("matches returns false when the rule evaluates to null", () => {
  const result = compileCel('message.contains("stock")', fixture.fields);
  assert.equal(result.ok, true);

  assert.equal(result.program.matches({ message: null }), false);
  assert.equal(result.program.matches({}), false);
  assert.equal(result.program.matches({ message: "low stock" }), true);
});

/**
 * `now` defaults to the current clock when the caller does not inject a
 * timestamp, so live deck rules work without an explicit argument.
 */
test("matches defaults now to Date.now()", () => {
  const result = compileCel("at < now()", fixture.fields);
  assert.equal(result.ok, true);

  const row = { at: Date.now() - 60_000 };
  assert.equal(result.program.matches(row), true);
});

/**
 * Arity is a *syntax* error at the gap where the argument belonged: the `)`
 * of an empty call, or the first surplus argument's start. A wrong argument
 * *type* is different — it stays a method/type error at the argument itself.
 * These positions are not in the fixture, so pin them here.
 */
test("wrong arity is a syntax error at the argument position", () => {
  const cases = [
    ["hours()", 6],
    ["abs(1, 2)", 7],
    ["label.size(1)", 11]
  ];
  for (const [source, position] of cases) {
    const result = compileCel(source, fixture.fields);
    assert.equal(result.ok, false, `"${source}" should fail`);
    assert.equal(result.error.kind, "syntax", `kind for "${source}"`);
    assert.equal(result.error.position, position, `position for "${source}"`);
  }

  const wrongMethodType = compileCel("label.contains(1)", fixture.fields);
  assert.equal(wrongMethodType.error.kind, "method");
  assert.equal(wrongMethodType.error.position, 15);

  const wrongFunctionType = compileCel('abs("a")', fixture.fields);
  assert.equal(wrongFunctionType.error.kind, "type");
  assert.equal(wrongFunctionType.error.position, 4);
});

test("line breaks are whitespace, like any other gap", () => {
  const source = 'status == "filled"\n  && profitRlt > 0.05\n  && label.contains("Hash")';
  const result = compileCel(source, fixture.fields);
  assert.equal(result.ok, true, describeFailure(result));
  assert.equal(result.program.matches(fixture.rows.filled, fixture.now), true);
  assert.equal(result.program.matches(fixture.rows.failed, fixture.now), false);
});

/** Reports the failure in a readable way for assertion messages. */
function describeFailure(result) {
  if (!result || result.ok !== false) return "no structured error";
  return `${result.error.kind} at ${result.error.position}: ${result.error.message}`;
}
