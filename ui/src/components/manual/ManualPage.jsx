import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../ModalShell.jsx";
import Overview from "./chapters/Overview.jsx";
import PriceParams from "./chapters/PriceParams.jsx";
import AutoLevel from "./chapters/AutoLevel.jsx";
import QtyParams from "./chapters/QtyParams.jsx";
import ItemParams from "./chapters/ItemParams.jsx";
import Config from "./chapters/Config.jsx";
import Lab from "./chapters/Lab.jsx";
import { ITEM_PARAMS, PRICE_PARAMS, QTY_PARAMS } from "./params.js";
import { PAGE_IDS } from "./pages.js";
import { ManualCopyProvider, useManualCopy, useManualLanguage } from "./copy/index.jsx";

/** Old one-page anchors still land on the page that answers them. */
const HASH_ALIASES = {
  untung: "ringkas",
  parameter: "harga",
  harga: "harga",
  auto: "auto",
  qty: "qty",
  item: "item",
  config: "config",
  playbook: "kalkulator",
  lab: "kalkulator",
  kalkulator: "kalkulator",
  ringkas: "ringkas"
};

const PARAM_PAGE = new Map([
  ...PRICE_PARAMS.map((param) => [`param-${param.id}`, "harga"]),
  ...QTY_PARAMS.map((param) => [`param-${param.id}`, "qty"]),
  ...ITEM_PARAMS.map((param) => [`param-${param.id}`, "item"])
]);

function pageFromHash() {
  const hash = window.location.hash.replace("#", "");
  return PARAM_PAGE.get(hash) || HASH_ALIASES[hash] || PAGE_IDS[0];
}

/** Page id → chapter component. Exported so a test can pin the mapping. */
export const PAGE_CONTENT = {
  ringkas: Overview,
  harga: PriceParams,
  auto: AutoLevel,
  qty: QtyParams,
  item: ItemParams,
  config: Config,
  kalkulator: Lab
};

/** Page numbers are fixed by order: 01 … 07, used by the rail and the pager. */
const PAGE_NUMBERS = PAGE_IDS.map((id, index) => ({ id, n: String(index + 1).padStart(2, "0") }));

/** EN / ID segmented switch; the language list itself lives in copy/languages.js. */
function LanguageSwitch() {
  const { language, setLanguage, languages } = useManualLanguage();
  const copy = useManualCopy();

  return (
    <div className="manual-lang" role="group" aria-label={copy.chrome.language}>
      {languages.map((option) => (
        <button
          key={option.id}
          type="button"
          className="manual-lang-btn"
          aria-pressed={language === option.id}
          aria-label={option.label}
          title={option.label}
          onClick={() => setLanguage(option.id)}
        >
          {option.short}
        </button>
      ))}
    </div>
  );
}

/**
 * Multi-page operator manual.
 *
 * Seven pages, one job each. Only the active sheet is visible; the others stay
 * mounted so the calculator keeps its draft while the reader checks a
 * parameter. Within a parameter, the order is always: what it is, what moving
 * it does, why that boundary or default exists, and one worked example.
 *
 * The sheet ships in two complete languages. `ManualCopyProvider` owns the
 * switch, persistence and `?lang=` deep link; every chapter below reads its
 * copy from that provider.
 */
export function ManualPage({ onClose }) {
  return (
    <ManualCopyProvider>
      <ManualSheet onClose={onClose} />
    </ManualCopyProvider>
  );
}

function ManualSheet({ onClose }) {
  const copy = useManualCopy();
  const chrome = copy.chrome;
  const scrollRef = useRef(null);
  const contentRef = useRef(null);
  const [active, setActive] = useState(() => {
    try {
      return pageFromHash();
    } catch {
      return PAGE_IDS[0];
    }
  });
  const [labRequest, setLabRequest] = useState(null);
  const activeIndex = PAGE_IDS.findIndex((id) => id === active);
  const activePage = PAGE_NUMBERS[activeIndex] || PAGE_NUMBERS[0];
  const previous = activeIndex > 0 ? PAGE_NUMBERS[activeIndex - 1] : null;
  const next = activeIndex < PAGE_IDS.length - 1 ? PAGE_NUMBERS[activeIndex + 1] : null;
  const pagerColumns = (previous ? 1 : 0) + (next ? 1 : 0);

  const goToPage = useCallback((id) => {
    setActive(id);
    try {
      const url = new URL(window.location.href);
      url.hash = id;
      window.history.replaceState(null, "", url);
    } catch {
      /* URL may be unavailable in a sandboxed preview. */
    }
  }, []);

  const tryLab = useCallback((patch) => {
    setLabRequest({ ...patch, _at: Date.now() });
    goToPage("kalkulator");
  }, [goToPage]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    const appRoot = document.getElementById("app");
    document.body.style.overflow = "hidden";
    if (appRoot) appRoot.inert = true;
    contentRef.current?.focus({ preventScroll: true });

    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (appRoot) appRoot.inert = false;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: false });
    };
  }, [onClose]);

  // A page turn is a new sheet, not a continuation of the old scroll. This runs
  // after the page has committed so scroll anchoring cannot restore the old
  // offset when the new content is shorter.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
    contentRef.current?.focus({ preventScroll: true });
    // Keep the active phone tab visible when the reader uses the pager.
    document
      .querySelector(".manual-mobile-toc [aria-current='page']")
      ?.scrollIntoView({ block: "nearest", inline: "center", behavior: "auto" });
  }, [active]);

  const navLabel = (id) => copy.nav[id] || id;

  return createPortal(
    <div className="manual-page deck-bg" ref={scrollRef}>
      <header className="manual-topbar">
        <div className="manual-topbar-inner">
          <button className="manual-back" type="button" onClick={onClose} aria-label={chrome.back}>
            <span className="manual-back-icon" aria-hidden="true"><Icon name="i-chevron" className="h-3 w-3 rotate-180" /></span>
            <span className="hidden sm:inline">{chrome.back}</span>
            <span className="sm:hidden">{chrome.backShort}</span>
          </button>
          <div className="manual-brand">
            <span className="manual-brand-mark" aria-hidden="true">RC</span>
            <div>
              <p className="manual-brand-title">
                <span className="hidden sm:inline">{chrome.title}</span>
                <span className="sm:hidden">{chrome.titleShort}</span>
              </p>
              <p className="manual-brand-sub">{chrome.brandSub}</p>
            </div>
          </div>
          <div className="manual-topbar-right">
            <LanguageSwitch />
            <span className="manual-chapter-readout hidden sm:inline-flex">
              {chrome.pageWord} {activePage.n} / {String(PAGE_IDS.length).padStart(2, "0")}
            </span>
            <button className="icon-btn h-9 w-9" type="button" onClick={onClose} aria-label={chrome.close} title={chrome.closeTitle}>
              <Icon name="i-x" />
            </button>
          </div>
        </div>
      </header>

      <div className="manual-layout">
        <nav className="manual-rail" aria-label={chrome.pagesAria}>
          <p className="manual-rail-title">{chrome.contents}</p>
          <ol>
            {PAGE_NUMBERS.map((page) => (
              <li key={page.id}>
                <button
                  type="button"
                  className="manual-rail-link"
                  aria-current={active === page.id ? "page" : undefined}
                  onClick={() => goToPage(page.id)}
                >
                  <span className="manual-rail-num">{page.n}</span>
                  <span>{navLabel(page.id)}</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="manual-rail-foot">
            <p><span className="led bg-signal" />{chrome.railFoot}</p>
            <button type="button" className="btn btn-ghost btn-sm btn-block" onClick={() => goToPage("kalkulator")}>
              <Icon name="i-bolt" className="h-3 w-3" /> {chrome.openCalculator}
            </button>
          </div>
        </nav>

        <main className="manual-content" ref={contentRef} tabIndex={-1} aria-label={chrome.title}>
          <div className="manual-mobile-toc lg:hidden" aria-label={chrome.pagesAria}>
            {PAGE_NUMBERS.map((page) => (
              <button
                key={page.id}
                type="button"
                className="manual-mobile-toc-link"
                aria-current={active === page.id ? "page" : undefined}
                onClick={() => goToPage(page.id)}
              >
                <span>{page.n}</span>{navLabel(page.id)}
              </button>
            ))}
          </div>

          {/* Every page stays mounted so the calculator keeps the numbers the
              reader typed when they jump to a parameter page and back. Hidden
              pages are out of the tab order and out of the accessible tree. */}
          {PAGE_IDS.map((id) => {
            const PageContent = PAGE_CONTENT[id] || Overview;
            return (
              <div key={id} className="manual-page-body" hidden={activePage.id !== id}>
                <PageContent
                  tryLab={tryLab}
                  onNavigate={goToPage}
                  request={id === "kalkulator" ? labRequest : null}
                />
              </div>
            );
          })}

          <nav className="manual-pager" data-columns={pagerColumns} aria-label={chrome.pagerAria}>
            {previous ? (
              <button type="button" className="manual-pager-link" data-direction="previous" onClick={() => goToPage(previous.id)}>
                <span className="manual-pager-kicker"><Icon name="i-chevron" className="h-2.5 w-2.5 rotate-180" /> {chrome.previous}</span>
                <span className="manual-pager-title">{previous.n} · {navLabel(previous.id)}</span>
              </button>
            ) : null}
            {next ? (
              <button type="button" className="manual-pager-link" data-direction="next" onClick={() => goToPage(next.id)}>
                <span className="manual-pager-kicker">{chrome.next} <Icon name="i-chevron" className="h-2.5 w-2.5" /></span>
                <span className="manual-pager-title">{next.n} · {navLabel(next.id)}</span>
              </button>
            ) : null}
          </nav>

          {activePage.id === "kalkulator" ? (
            <footer className="manual-footer">
              <div>
                <p className="manual-kicker">{chrome.endKicker}</p>
                <h2>{chrome.endTitle}</h2>
                <p>{chrome.endBody}</p>
              </div>
              <div className="manual-footer-actions">
                <button className="btn btn-primary" type="button" onClick={onClose}>{chrome.backToDeck}</button>
                <button className="btn btn-ghost" type="button" onClick={() => goToPage("ringkas")}>{chrome.readAgain}</button>
              </div>
            </footer>
          ) : null}

          <p className="manual-footer-note">{chrome.disclaimer}</p>
        </main>
      </div>
    </div>,
    document.body
  );
}
