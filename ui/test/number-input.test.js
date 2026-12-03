import { test } from "bun:test";
import assert from "node:assert/strict";

import {
  installNumberInputWheelGuard,
  isNumberInput,
  releaseNumberInputOnWheel
} from "../src/lib/number-input.js";

function field(overrides = {}) {
  return {
    tagName: "INPUT",
    type: "number",
    blurs: 0,
    blur() {
      this.blurs += 1;
    },
    ...overrides
  };
}

test("isNumberInput recognises native number fields only", () => {
  assert.equal(isNumberInput(field()), true);
  assert.equal(isNumberInput(field({ type: "search" })), false);
  assert.equal(isNumberInput({ tagName: "TEXTAREA", type: "number" }), false);
  assert.equal(isNumberInput(null), false);
});

test("a wheel over a number field releases it before the browser can step it", () => {
  const input = field();
  releaseNumberInputOnWheel({ target: input });
  assert.equal(input.blurs, 1);
});

test("a wheel over another control leaves that control alone", () => {
  const search = field({ type: "search" });
  releaseNumberInputOnWheel({ target: search });
  assert.equal(search.blurs, 0);
});

test("the installed guard listens on the wheel once and can be removed", () => {
  const listeners = [];
  const target = {
    addEventListener(type, listener, options) {
      listeners.push({ type, listener, options });
    },
    removeEventListener(type, listener) {
      listeners.push({ type, listener, removed: true });
    }
  };
  const uninstall = installNumberInputWheelGuard(target);
  assert.deepEqual(
    listeners.map((entry) => [entry.type, Boolean(entry.options?.capture), Boolean(entry.options?.passive)]),
    [["wheel", true, true]]
  );
  uninstall();
  assert.equal(listeners.at(-1).removed, true);
});
