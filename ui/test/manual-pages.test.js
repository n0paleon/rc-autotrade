import { test } from "bun:test";
import assert from "node:assert/strict";

import { PAGE_CONTENT } from "../src/components/manual/ManualPage.jsx";
import { PAGE_IDS } from "../src/components/manual/pages.js";

/**
 * The sheet renders every page id through this map. The page order constant and
 * the chapter map are edited in different files, so a renamed or dropped
 * chapter must fail here instead of silently rendering the Overview fallback.
 */
test("every page id maps to a real chapter component", () => {
  assert.deepEqual(Object.keys(PAGE_CONTENT).sort(), [...PAGE_IDS].sort());
  for (const id of PAGE_IDS) {
    assert.equal(typeof PAGE_CONTENT[id], "function", `${id} must render a chapter component`);
  }
});
