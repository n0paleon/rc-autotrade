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

/** One page per job. Order is also the rail, the pager, and the readout. */
export const PAGES = [
  { id: "ringkas", n: "01", label: "Ringkas" },
  { id: "harga", n: "02", label: "Parameter harga" },
  { id: "auto", n: "03", label: "Auto price" },
  { id: "qty", n: "04", label: "Qty & modal" },
  { id: "item", n: "05", label: "Item & saklar" },
  { id: "config", n: "06", label: "Config & markup" },
  { id: "kalkulator", n: "07", label: "Kalkulator" }
];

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
  return PARAM_PAGE.get(hash) || HASH_ALIASES[hash] || PAGES[0].id;
}

const PAGE_CONTENT = {
  ringkas: Overview,
  harga: PriceParams,
  auto: AutoLevel,
  qty: QtyParams,
  item: ItemParams,
  config: Config,
  kalkulator: Lab
};

/**
 * Multi-page operator manual.
 *
 * Seven pages, one job each. Only the active sheet is visible; the others stay
 * mounted so the calculator keeps its draft while the reader checks a
 * parameter. Within a parameter, the order is always: what it is, what moving
 * it does, why that boundary or default exists, and one worked example.
 */
export function ManualPage({ onClose }) {
  const scrollRef = useRef(null);
  const contentRef = useRef(null);
  const [active, setActive] = useState(() => {
    try {
      return pageFromHash();
    } catch {
      return PAGES[0].id;
    }
  });
  const [labRequest, setLabRequest] = useState(null);
  const activeIndex = PAGES.findIndex((page) => page.id === active);
  const activePage = PAGES[activeIndex] || PAGES[0];
  const previous = activeIndex > 0 ? PAGES[activeIndex - 1] : null;
  const next = activeIndex < PAGES.length - 1 ? PAGES[activeIndex + 1] : null;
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

  return createPortal(
    <div className="manual-page deck-bg" ref={scrollRef}>
      <header className="manual-topbar">
        <div className="manual-topbar-inner">
          <button className="manual-back" type="button" onClick={onClose} aria-label="Kembali ke deck">
            <span className="manual-back-icon" aria-hidden="true"><Icon name="i-chevron" className="h-3 w-3 rotate-180" /></span>
            <span className="hidden sm:inline">Kembali ke deck</span>
            <span className="sm:hidden">Deck</span>
          </button>
          <div className="manual-brand">
            <span className="manual-brand-mark" aria-hidden="true">RC</span>
            <div>
              <p className="manual-brand-title">
                <span className="hidden sm:inline">Panduan Bisnis Operator</span>
                <span className="sm:hidden">Panduan Bisnis</span>
              </p>
              <p className="manual-brand-sub">TURU.RC · market sniper · rev 1.1</p>
            </div>
          </div>
          <div className="manual-topbar-right">
            <span className="manual-chapter-readout hidden sm:inline-flex">
              HAL {activePage.n} / {String(PAGES.length).padStart(2, "0")}
            </span>
            <button className="icon-btn h-9 w-9" type="button" onClick={onClose} aria-label="Tutup panduan" title="Tutup panduan (Esc)">
              <Icon name="i-x" />
            </button>
          </div>
        </div>
      </header>

      <div className="manual-layout">
        <nav className="manual-rail" aria-label="Daftar halaman">
          <p className="manual-rail-title">ISI PANDUAN</p>
          <ol>
            {PAGES.map((page) => (
              <li key={page.id}>
                <button
                  type="button"
                  className="manual-rail-link"
                  aria-current={active === page.id ? "page" : undefined}
                  onClick={() => goToPage(page.id)}
                >
                  <span className="manual-rail-num">{page.n}</span>
                  <span>{page.label}</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="manual-rail-foot">
            <p><span className="led bg-signal" />Satu halaman, satu pekerjaan</p>
            <button type="button" className="btn btn-ghost btn-sm btn-block" onClick={() => goToPage("kalkulator")}>
              <Icon name="i-bolt" className="h-3 w-3" /> Buka kalkulator
            </button>
          </div>
        </nav>

        <main className="manual-content" ref={contentRef} tabIndex={-1} aria-label="Panduan bisnis">
          <div className="manual-mobile-toc lg:hidden" aria-label="Daftar halaman">
            {PAGES.map((page) => (
              <button
                key={page.id}
                type="button"
                className="manual-mobile-toc-link"
                aria-current={active === page.id ? "page" : undefined}
                onClick={() => goToPage(page.id)}
              >
                <span>{page.n}</span>{page.label}
              </button>
            ))}
          </div>

          {/* Every page stays mounted so the calculator keeps the numbers the
              reader typed when they jump to a parameter page and back. Hidden
              pages are out of the tab order and out of the accessible tree. */}
          {PAGES.map((page) => {
            const PageContent = PAGE_CONTENT[page.id] || Overview;
            return (
              <div key={page.id} className="manual-page-body" hidden={page.id !== activePage.id}>
                <PageContent
                  tryLab={tryLab}
                  onNavigate={goToPage}
                  request={page.id === "kalkulator" ? labRequest : null}
                />
              </div>
            );
          })}

          <nav className="manual-pager" data-columns={pagerColumns} aria-label="Halaman sebelumnya dan berikutnya">
            {previous ? (
              <button type="button" className="manual-pager-link" data-direction="previous" onClick={() => goToPage(previous.id)}>
                <span className="manual-pager-kicker"><Icon name="i-chevron" className="h-2.5 w-2.5 rotate-180" /> Sebelumnya</span>
                <span className="manual-pager-title">{previous.n} · {previous.label}</span>
              </button>
            ) : null}
            {next ? (
              <button type="button" className="manual-pager-link" data-direction="next" onClick={() => goToPage(next.id)}>
                <span className="manual-pager-kicker">Berikutnya <Icon name="i-chevron" className="h-2.5 w-2.5" /></span>
                <span className="manual-pager-title">{next.n} · {next.label}</span>
              </button>
            ) : null}
          </nav>

          {activePage.id === "kalkulator" ? (
            <footer className="manual-footer">
              <div>
                <p className="manual-kicker">AKHIR PANDUAN</p>
                <h2>Mulai dari satu angka yang kamu percaya.</h2>
                <p>
                  Kalau kamu belum bisa menjelaskan kenapa sebuah item layak dibeli di harga tertentu,
                  jangan pasang target dulu. Bot mengeksekusi keyakinanmu, bukan menggantikannya.
                </p>
              </div>
              <div className="manual-footer-actions">
                <button className="btn btn-primary" type="button" onClick={onClose}>Kembali ke deck</button>
                <button className="btn btn-ghost" type="button" onClick={() => goToPage("ringkas")}>Baca lagi dari awal</button>
              </div>
            </footer>
          ) : null}

          <p className="manual-footer-note">
            TURU.RC tidak berafiliasi dengan Rollercoin. Panduan ini menjelaskan cara kerja perangkat lunak,
            bukan saran investasi. Mode live memakai RLT sungguhan, jadi pakai risiko sendiri.
          </p>
        </main>
      </div>
    </div>,
    document.body
  );
}
