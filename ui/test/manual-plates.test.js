import { test } from "bun:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { SHOTS } from "../src/components/manual/screenshots.js";
import en from "../src/components/manual/copy/en/index.js";
import id from "../src/components/manual/copy/id/index.js";

const PLATES_DIR = path.resolve(import.meta.dir, "../../public/manual/plates");
const SIZES = new Set(["standard", "wide", "portrait", "compact"]);

/** PNG IHDR width/height live at bytes 16–24 of the file. */
function pngSize(file) {
  const bytes = fs.readFileSync(file);
  assert.equal(bytes.toString("ascii", 1, 4), "PNG", `${file} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test("every plate has a committed 2× capture with intact geometry", () => {
  const shots = Object.entries(SHOTS);
  assert.ok(shots.length >= 5, "the manual should ship several annotated plates");

  for (const [key, shot] of shots) {
    assert.equal(shot.id, key, `${key}: id should match its key`);
    assert.ok(SIZES.has(shot.size), `${key}: unknown plate size ${shot.size}`);
    assert.match(shot.src, /^\/manual\/plates\/[\w-]+\.png$/, `${key}: unexpected src`);
    assert.ok(shot.width > 0 && shot.height > 0, `${key}: needs CSS dimensions`);

    const file = path.join(PLATES_DIR, path.basename(shot.src));
    assert.ok(fs.existsSync(file), `${key}: missing ${file}`);
    const actual = pngSize(file);
    assert.deepEqual(
      actual,
      { width: shot.width * 2, height: shot.height * 2 },
      `${key}: the file must stay at 2× the declared CSS size`
    );
  }
});

test("plate sources are unique and reasonably small", () => {
  const sources = Object.values(SHOTS).map((shot) => shot.src);
  assert.equal(new Set(sources).size, sources.length, "two plates point at the same file");

  const totalBytes = sources.reduce(
    (sum, src) => sum + fs.statSync(path.join(PLATES_DIR, path.basename(src))).size,
    0
  );
  // Six full-colour screen crops should stay well below a bulk image directory.
  assert.ok(totalBytes < 1_200_000, `plate assets total ${totalBytes} bytes`);
});

test("every plate has wording in both languages and matching pin ids", () => {
  for (const [language, copy] of [["en", en], ["id", id]]) {
    for (const [key, shot] of Object.entries(SHOTS)) {
      const plate = copy.plates[key];
      assert.ok(plate, `${language}: missing copy for ${key}`);
      assert.equal(plate.label, plate.label.trim(), `${language}: ${key} label has stray whitespace`);

      for (const pin of shot.pins) {
        assert.ok(plate.pins?.[pin.id], `${language}: ${key} has no copy for pin ${pin.id}`);
      }
      assert.equal(Object.keys(plate.pins).length, shot.pins.length, `${language}: ${key} pin copy count`);
    }
  }
});

test("every pin and highlight box sits inside its crop", () => {
  for (const [key, shot] of Object.entries(SHOTS)) {
    assert.ok(shot.pins.length >= 1, `${key}: needs at least one pin`);
    assert.equal(new Set(shot.pins.map((pin) => pin.id)).size, shot.pins.length, `${key}: pin ids must be unique`);

    for (const pin of shot.pins) {
      assert.ok(pin.id.length > 0, `${key}: pin needs an id`);
      assert.ok(pin.x >= 0 && pin.x <= 100, `${key}: pin ${pin.id} x is outside the crop`);
      assert.ok(pin.y >= 0 && pin.y <= 100, `${key}: pin ${pin.id} y is outside the crop`);

      if (!pin.box) continue;
      const { x, y, w, h } = pin.box;
      assert.ok(w > 0 && h > 0, `${key}: pin ${pin.id} has an empty box`);
      assert.ok(x >= 0 && y >= 0, `${key}: pin ${pin.id} box starts outside the crop`);
      assert.ok(x + w <= 100.5, `${key}: pin ${pin.id} box overflows horizontally`);
      assert.ok(y + h <= 100.5, `${key}: pin ${pin.id} box overflows vertically`);
    }
  }
});
