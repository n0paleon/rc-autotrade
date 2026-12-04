import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_IDS,
  LANGUAGE_STORAGE_KEY,
  LANGUAGES,
  resolveManualLanguage
} from "./languages.js";
import { formatCopy } from "./format.js";
import en from "./en/index.js";
import id from "./id/index.js";

/**
 * The manual does not need a general i18n runtime: it is a self-contained,
 * lazy-loaded document with two complete content bundles. A copy object gives
 * chapters direct, typed-by-shape access (`copy.pages.harga.thesis`) instead of
 * a thousand translation-key lookups, and keeps every string for one page in
 * one file. Rich text is still plain data: `**bold**` and backticks are
 * interpreted by the shared `RichText` component.
 */
export const COPY = { en, id };

export { formatCopy };

const ManualCopyContext = createContext(null);

function storedLanguage() {
  try {
    return window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function urlLanguage() {
  try {
    return window.location.search;
  } catch {
    return "";
  }
}

/** Writes the active language to `?lang=`, so a shared manual link stays bilingual. */
function syncUrlLanguage(language) {
  try {
    const url = new URL(window.location.href);
    if (language === DEFAULT_LANGUAGE) url.searchParams.delete("lang");
    else url.searchParams.set("lang", language);
    window.history.replaceState(null, "", url);
  } catch {
    /* URL may be unavailable in a sandboxed preview. */
  }
}

export function ManualCopyProvider({ children }) {
  const [language, setLanguageState] = useState(() =>
    resolveManualLanguage({ search: urlLanguage(), stored: storedLanguage() })
  );
  const copy = COPY[language] || COPY[DEFAULT_LANGUAGE];

  const setLanguage = useCallback((next) => {
    if (!LANGUAGE_IDS.includes(next)) return;
    setLanguageState(next);
    // Only an explicit switch changes the remembered preference. Opening a
    // shared `?lang=` link is a view for this visit, not a preference.
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      /* private mode or quota: the choice still holds for this visit */
    }
  }, []);

  // The provider is only mounted while the manual is open, so the document
  // language belongs to the reader for exactly as long as they are reading;
  // the deck behind it is English and goes back to it on close.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.lang;
    root.lang = language;
    return () => {
      root.lang = previous;
    };
  }, [language]);

  useEffect(() => {
    syncUrlLanguage(language);
  }, [language]);

  const value = useMemo(
    () => ({ language, setLanguage, copy, languages: LANGUAGES, defaultLanguage: DEFAULT_LANGUAGE }),
    [language, setLanguage, copy]
  );

  return <ManualCopyContext.Provider value={value}>{children}</ManualCopyContext.Provider>;
}

export function useManualLanguage() {
  const context = useContext(ManualCopyContext);
  if (!context) {
    throw new Error("useManualLanguage must be used inside ManualCopyProvider");
  }
  return context;
}

/** The content bundle for the active language. */
export function useManualCopy() {
  return useManualLanguage().copy;
}
