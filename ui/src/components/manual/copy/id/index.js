/**
 * Indonesian content bundle for the business manual.
 *
 * One file per page keeps the prose readable and reviewable; this index only
 * stitches the shared namespaces together. `en/index.js` mirrors the exact same
 * shape — the copy parity test enforces it.
 */
import chrome from "./chrome.js";
import ringkas from "./ringkas.js";
import harga from "./harga.js";
import auto from "./auto.js";
import qty from "./qty.js";
import item from "./item.js";
import config from "./config.js";
import kalkulator from "./kalkulator.js";

export default {
  ...chrome,
  pages: {
    ...ringkas.pages,
    ...harga.pages,
    ...auto.pages,
    ...qty.pages,
    ...item.pages,
    ...config.pages,
    ...kalkulator.pages
  },
  figures: { ...ringkas.figures, ...auto.figures, ...qty.figures },
  plates: {
    ...ringkas.plates,
    ...harga.plates,
    ...auto.plates,
    ...qty.plates,
    ...item.plates,
    ...config.plates
  },
  params: { ...harga.params, ...qty.params, ...item.params },
  lab: kalkulator.lab,
  reasons: kalkulator.reasons,
  trace: kalkulator.trace
};
