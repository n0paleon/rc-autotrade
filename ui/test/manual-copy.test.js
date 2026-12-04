import { test } from "bun:test";
import assert from "node:assert/strict";

import en from "../src/components/manual/copy/en/index.js";
import id from "../src/components/manual/copy/id/index.js";
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_IDS,
  resolveManualLanguage
} from "../src/components/manual/copy/languages.js";
import { PAGE_IDS } from "../src/components/manual/pages.js";
import { ITEM_PARAMS, PRICE_PARAMS, QTY_PARAMS } from "../src/components/manual/params.js";
import { SHOTS } from "../src/components/manual/screenshots.js";
import {
  LAB_PRESETS,
  planOrder,
  formatRltNumber
} from "../src/lib/manual.js";
import { formatCopy } from "../src/components/manual/copy/format.js";

const COPIES = [
  ["en", en],
  ["id", id]
];

/** The worker's wire-level skip reasons; copy for each lives under `reasons`. */
const REASON_CODES = [
  "paused",
  "inactive",
  "below-market-floor",
  "invalid-price",
  "no-stock",
  "price-above-target",
  "stock-below-minimum"
];

/** Recursively asserts both bundles agree on shape (keys, array lengths, leaf types). */
function assertParity(left, right, path = "copy") {
  if (Array.isArray(left)) {
    assert.ok(Array.isArray(right), `${path}: id must be an array too`);
    assert.equal(left.length, right.length, `${path}: array length`);
    left.forEach((value, index) => assertParity(value, right[index], `${path}[${index}]`));
    return;
  }
  if (left && typeof left === "object") {
    assert.ok(right && typeof right === "object" && !Array.isArray(right), `${path}: id must be an object too`);
    assert.deepEqual(
      Object.keys(left).sort(),
      Object.keys(right).sort(),
      `${path}: keys differ between languages`
    );
    for (const key of Object.keys(left)) {
      assertParity(left[key], right[key], `${path}.${key}`);
    }
    return;
  }
  assert.equal(typeof left, typeof right, `${path}: leaf type`);
}

test("the manual defaults to English and resolves a valid link or memory first", () => {
  assert.equal(DEFAULT_LANGUAGE, "en");
  assert.deepEqual(LANGUAGE_IDS, ["en", "id"]);
  assert.equal(resolveManualLanguage(), "en");
  assert.equal(resolveManualLanguage({ search: "?manual=1" }), "en");
  assert.equal(resolveManualLanguage({ search: "?manual=1&lang=id" }), "id");
  // A stale value in storage or a mangled link must not win.
  assert.equal(resolveManualLanguage({ search: "?lang=fr", stored: "en" }), "en");
  assert.equal(resolveManualLanguage({ search: "", stored: "fr" }), "en");
  assert.equal(resolveManualLanguage({ search: "", stored: "id" }), "id");
  assert.equal(resolveManualLanguage({ search: "?lang=id", stored: "en" }), "id");
});

test("English and Indonesian bundles have exactly the same shape", () => {
  assertParity(en, id);
});

test("every page has a nav label and page copy in both languages", () => {
  for (const [language, copy] of COPIES) {
    for (const id of PAGE_IDS) {
      assert.ok(copy.nav[id], `${language}: missing nav.${id}`);
      assert.ok(copy.pages[id], `${language}: missing pages.${id}`);
    }
    assert.equal(Object.keys(copy.pages).length, PAGE_IDS.length, `${language}: extra page copy`);
    assert.equal(Object.keys(copy.nav).length, PAGE_IDS.length, `${language}: extra nav labels`);
  }
});

test("every parameter card has copy for its meta, summary and effects", () => {
  const params = [...PRICE_PARAMS, ...QTY_PARAMS, ...ITEM_PARAMS];
  for (const [language, copy] of COPIES) {
    for (const param of params) {
      const text = copy.params[param.id];
      assert.ok(text, `${language}: missing params.${param.id}`);
      assert.ok(text.meta && text.meta.length > 0, `${language}: ${param.id} needs meta`);
      assert.ok(text.summary && text.summary.length > 20, `${language}: ${param.id} needs a summary`);
      assert.ok(Array.isArray(text.why) && text.why.length > 0, `${language}: ${param.id} needs rationale`);
      assert.ok(text.example && text.example.length > 5, `${language}: ${param.id} needs an example`);
      for (const effect of param.effects || []) {
        assert.ok(text.effects?.[effect.key]?.label, `${language}: ${param.id}.${effect.key} label`);
        assert.ok(text.effects?.[effect.key]?.text, `${language}: ${param.id}.${effect.key} text`);
      }
      if (param.link) assert.ok(text.link, `${language}: ${param.id} link label`);
    }
  }
});

test("every figure has its labels, pins and caption in both languages", () => {
  for (const [language, copy] of COPIES) {
    const chain = copy.figures.chain;
    assert.equal(chain.steps.length, 6, `${language}: chain needs six steps`);
    for (const step of chain.steps) {
      assert.ok(step.title && step.meta, `${language}: chain step is incomplete`);
    }

    const trace = copy.figures.autoTrace;
    assert.ok(trace.chartAria && trace.caption, `${language}: trace needs an aria label and caption`);
    assert.equal(trace.yAxis.length, 3, `${language}: trace needs three y labels`);
    for (const pin of ["tick", "buy", "crash", "level"]) {
      assert.ok(trace.pins[pin]?.label, `${language}: trace pin ${pin} label`);
      assert.ok(trace.pins[pin]?.text.length > 20, `${language}: trace pin ${pin} text`);
    }

    const ruler = copy.figures.stockRuler;
    assert.equal(ruler.legend.length, 4, `${language}: ruler needs four legend rows`);
    for (const zone of ["skip", "partial", "normal", "double"]) {
      assert.ok(ruler.zones[zone], `${language}: ruler zone ${zone}`);
    }
    for (const mark of ["min", "desired", "high", "stock"]) {
      assert.ok(ruler.marks[mark], `${language}: ruler mark ${mark}`);
    }
    assert.ok(ruler.caption.length > 40, `${language}: ruler caption`);
  }
});

test("every screenshot plate has copy keyed to its pins", () => {
  for (const [language, copy] of COPIES) {
    for (const [key, shot] of Object.entries(SHOTS)) {
      const plate = copy.plates[key];
      assert.ok(plate, `${language}: missing plates.${key}`);
      assert.ok(plate.label.length > 10, `${language}: ${key} needs a plate label`);
      assert.ok(plate.alt.length > 30, `${language}: ${key} needs descriptive alt text`);
      assert.ok(plate.caption.length > 40, `${language}: ${key} needs a caption`);

      const labels = new Set();
      for (const pin of shot.pins) {
        const pinCopy = plate.pins?.[pin.id];
        assert.ok(pinCopy?.label, `${language}: ${key} pin ${pin.id} needs a label`);
        assert.ok(pinCopy?.text.length > 20, `${language}: ${key} pin ${pin.id} needs text`);
        assert.ok(!labels.has(pinCopy.label), `${language}: ${key} pin labels must be unique`);
        labels.add(pinCopy.label);
      }
    }
  }
});

test("the lab has copy for every preset, reason and trace row", () => {
  for (const [language, copy] of COPIES) {
    for (const preset of LAB_PRESETS) {
      assert.ok(copy.lab.presets.items[preset.id]?.label, `${language}: preset ${preset.id} label`);
      assert.ok(copy.lab.presets.items[preset.id]?.note, `${language}: preset ${preset.id} note`);
    }
    for (const code of REASON_CODES) {
      assert.ok(copy.reasons[code]?.title, `${language}: reason ${code} title`);
      assert.ok(copy.reasons[code]?.text, `${language}: reason ${code} text`);
    }
    for (const field of [
      "targetPrice",
      "unitPrice",
      "desiredQty",
      "available",
      "highStockThreshold",
      "minAcceptableQty",
      "level",
      "markupPct",
      "discount",
      "maxCeiling",
      "floor"
    ]) {
      assert.ok(copy.lab.fields[field]?.label, `${language}: lab field ${field} label`);
    }
    for (const mode of ["off", "shadow", "live"]) {
      assert.ok(copy.lab.mode.options[mode]?.label, `${language}: mode ${mode} label`);
      assert.ok(copy.lab.mode.options[mode]?.hint, `${language}: mode ${mode} hint`);
      assert.ok(copy.lab.mode.hints[mode], `${language}: mode ${mode} message`);
    }
    for (const toggle of ["arm", "auto", "partial"]) {
      assert.ok(copy.lab.toggles[toggle]?.title, `${language}: toggle ${toggle} title`);
      assert.ok(copy.lab.toggles[toggle]?.hint, `${language}: toggle ${toggle} hint`);
    }
    for (const key of [
      "ceiling",
      "ceilingAuto",
      "ceilingManual",
      "qty",
      "qtyDoubled",
      "qtyNormal",
      "notional",
      "notionalSub",
      "total",
      "markupSub",
      "profit",
      "profitSub",
      "margin",
      "marginSub"
    ]) {
      assert.ok(copy.lab.metrics[key], `${language}: metric ${key}`);
    }
    for (const key of ["ask", "ceiling", "caption", "over"]) {
      assert.ok(copy.lab.priceCompare[key], `${language}: price compare ${key}`);
    }
    for (const key of [
      "auto",
      "autoInactive",
      "autoPending",
      "autoFormula",
      "autoCap",
      "floor",
      "floorNone",
      "floorBelow",
      "floorAt",
      "floorClear",
      "maxSpend",
      "maxSpendNote"
    ]) {
      assert.ok(copy.lab.notes[key], `${language}: lab note ${key}`);
    }
    for (const key of ["label", "askAbove", "stockBelowMin", "doubleClamp", "capHolds", "floorBlocks", "markup50"]) {
      assert.ok(copy.lab.missions[key], `${language}: mission ${key}`);
    }
    for (const key of ["buy", "skip", "noOrder", "unitOne", "unitMany", "doubled", "buySub", "buySubDoubled", "shadow", "live", "off"]) {
      assert.ok(copy.lab.verdict[key], `${language}: verdict ${key}`);
    }
    assert.ok(copy.lab.disclaimer.title && copy.lab.disclaimer.body, `${language}: lab disclaimer`);
    assert.ok(copy.lab.presets.label && copy.lab.presets.reset, `${language}: preset chrome`);
    assert.ok(copy.trace.headKicker && copy.trace.headNote, `${language}: trace header`);
  }
});

test("the manual chrome, tags and plate actions are translated end to end", () => {
  for (const [language, copy] of COPIES) {
    for (const key of [
      "back",
      "backShort",
      "title",
      "titleShort",
      "brandSub",
      "pageWord",
      "close",
      "closeTitle",
      "contents",
      "pagesAria",
      "railFoot",
      "openCalculator",
      "pagerAria",
      "previous",
      "next",
      "endKicker",
      "endTitle",
      "endBody",
      "backToDeck",
      "readAgain",
      "disclaimer",
      "language"
    ]) {
      assert.ok(copy.chrome[key], `${language}: chrome.${key}`);
    }
    for (const key of [
      "zoom",
      "zoomAria",
      "panHint",
      "pinAria",
      "legendAria",
      "dialogAria",
      "close",
      "closeAria",
      "dialogHint"
    ]) {
      assert.ok(copy.plate[key], `${language}: plate.${key}`);
    }
    for (const key of ["whyTitle", "example", "suggestion", "labButton"]) {
      assert.ok(copy.paramDefaults[key], `${language}: paramDefaults.${key}`);
    }
    // Every tag used by a parameter card needs a translated badge label.
    for (const tag of ["required", "item", "price", "qty", "partial", "risk", "floor", "discount", "automatic", "doubling", "control", "capital", "technical", "display", "guard", "derived", "arm"]) {
      assert.ok(copy.tags[tag], `${language}: tag ${tag}`);
    }
    assert.ok(copy.figures.chain.aria, `${language}: chain aria`);
    assert.ok(copy.figures.autoTrace.highlightAria, `${language}: trace pin aria`);
  }
});

test("every trace row the planner can emit has copy and fills cleanly", () => {
  const frames = [
    planOrder({}, 0.0115, 60),
    planOrder({ active: false }, 0.0115, 60),
    planOrder({ minMarketPrice: 0.005, level: 0.0049 }, 0.01, 10),
    planOrder({}, 0.0125, 500),
    planOrder({}, 0.0115, 4),
    planOrder({ allowPartialOrder: false }, 0.0115, 40),
    planOrder({ highStockThreshold: 60 }, 0.0115, 70),
    planOrder({ desiredQty: 6000, highStockThreshold: 6000, minAcceptableQty: 1 }, 0.01, 20000),
    planOrder({ autoPrice: true, targetPrice: 0.2, level: null }, 0.15, 100),
    planOrder({ autoPrice: true, targetPrice: 0.2, level: 0.2 }, 0.12, 100)
  ];
  // A blocked frame short-circuits before price/stock; that shortcut is set on
  // the input separately because planOrder takes `blocked` inside the target.
  frames.push(planOrder({ blocked: true }, 0.0115, 60));

  for (const [language, copy] of COPIES) {
    for (const plan of frames) {
      for (const step of plan.trace) {
        assert.ok(copy.trace[step.labelKey], `${language}: missing trace label ${step.labelKey}`);
        if (!step.detailKey) continue;
        const template = copy.trace[step.detailKey];
        assert.ok(template, `${language}: missing trace detail ${step.detailKey}`);
        const filled = formatCopy(template, step.detailVars || {});
        assert.ok(!filled.includes("{"), `${language}: ${step.detailKey} left a placeholder unfilled`);
      }
    }
  }
});

test("the copy reads as data: strings and arrays only, no renderable JSX", () => {
  const isPlain = (value, path) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => isPlain(item, `${path}[${index}]`));
      return;
    }
    if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) isPlain(item, `${path}.${key}`);
      return;
    }
    assert.ok(
      typeof value === "string" || typeof value === "number",
      `${path}: copy must stay serialisable (found ${typeof value})`
    );
  };
  for (const [language, copy] of COPIES) isPlain(copy, language);
  // Spot-check the default-language numbers: English prose uses decimal dots,
  // while Indonesian keeps the comma form the deck's fields do not use.
  assert.ok(en.pages.ringkas.profit.formula.expression.includes("0.014"));
  assert.ok(id.pages.ringkas.profit.formula.expression.includes("0,014"));
  assert.equal(formatRltNumber(0.0112), "0.0112");
});
