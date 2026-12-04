/**
 * Language catalogue for the field manual.
 *
 * The manual is the only bilingual surface in the deck: the operator-facing
 * chrome is English, while the guide ships in English (default) and Indonesian.
 * Keeping the language list in a plain module (no JSX, no browser access at
 * import time) lets the tests exercise the resolution order directly.
 */
export const DEFAULT_LANGUAGE = "en";

export const LANGUAGES = [
  { id: "en", short: "EN", label: "English" },
  { id: "id", short: "ID", label: "Bahasa Indonesia" }
];

export const LANGUAGE_IDS = LANGUAGES.map((language) => language.id);

/** Remembered per browser, so a reader who prefers Indonesian keeps it. */
export const LANGUAGE_STORAGE_KEY = "turuc.choice.manual-lang";

/**
 * Resolution order: explicit `?lang=` link, then the remembered choice, then
 * English. An invalid or stale value never wins, which keeps shared links and
 * hand-edited storage from opening a language the build no longer knows.
 */
export function resolveManualLanguage({ search = "", stored = null } = {}) {
  let requested = null;
  try {
    requested = new URLSearchParams(search).get("lang");
  } catch {
    requested = null;
  }
  if (LANGUAGE_IDS.includes(requested)) return requested;
  if (LANGUAGE_IDS.includes(stored)) return stored;
  return DEFAULT_LANGUAGE;
}
