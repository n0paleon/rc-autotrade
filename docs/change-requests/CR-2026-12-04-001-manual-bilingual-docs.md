# CR-2026-12-04-001 — Bilingual field manual (English default, Indonesian switch)

| Field | Value |
|---|---|
| **Change ID** | CR-2026-12-04-001 |
| **Title** | Make the in-app field manual bilingual; fix the English Docs hint |
| **Date raised** | 2026-12-04 (Asia/Jakarta) |
| **Requested by** | n0paleon (product owner), based on the screenshot report in the session |
| **Implemented by** | DSH agent (lead), with independent technical and bilingual copy reviews |
| **Branch / base** | `main`, base commit `aebd6d9` (working-tree change, not committed) |
| **Status** | Implementation complete in working tree — **pending review/approval, commit and deployment** |
| **Change type** | Feature + copy fix (UI only) |
| **Risk class** | Low — no backend, API, database, session or dependency changes |
| **Downtime** | None (static asset deploy) |

---

## 1. Problem statement

The deck chrome is English, but two user-facing surfaces were Indonesian:

1. The DOCS hint bubble over the header read **“Klik DOCS untuk membuka halaman dokumentasi.”**
2. The seven-page business field manual (`?manual=1`) was Indonesian-only, with no way to read it in English.

The requested outcome:

- The DOCS hint must be in English.
- The documentation page must offer **two complete language versions: English (default) and Indonesian**.

## 2. Summary of the change

- The DOCS tooltip and its close-button labels are now English.
- The field manual ships as two complete content bundles. It opens in **English by default**, with an **EN / ID switch** in the manual top bar.
- The chosen language is persisted per browser; the manual can be deep-linked with `?manual=1&lang=id` (Indonesian) or `?manual=1&lang=en` (English for that visit).
- Every manual surface is translated: 7 chapters, 15 parameter cards, 3 diagrams, 6 annotated screenshot plates, the interactive calculator (verdict, metrics, presets, missions, skip reasons, decision trace), navigation/rail/TOC/pager, footer and all ARIA labels.
- `document.documentElement.lang` follows the manual language while it is open and is restored to `en` when the manual closes. The `lang` query parameter is removed together with `?manual=1` on close.
- No external dependency was added. For this document-shaped content, two data bundles plus a small provider were less boilerplate than a general i18n runtime; `bun.lock` is unchanged.

## 3. Scope

### In scope

- `ui/src/components/Header.jsx` — English Docs hint text, `aria-label` and dismissal labels.
- `ui/src/App.jsx` — strip the manual's `lang` parameter (and hash) when the manual closes.
- `ui/src/components/manual/**` — bilingual copy bundles, provider, language switch, translated chapters, shared blocks, parameter cards, figures, screenshot plates, planner lab, page map.
- `ui/src/lib/manual.js` — trace rows now return copy keys and pre-formatted values instead of Indonesian sentences; the unused `REASONS` table was removed.
- `ui/src/styles.css` — EN/ID switch styling and phone top-bar fit.
- UI tests and `README.md`.

### Out of scope

- No change to the deck's own UI language (the deck stays English).
- No change to worker APIs, SQLite schema, config files, sessions, backup format or wire protocol.
- No new dependency.
- The screenshot plates keep their English deck captures (the deck UI is English); only the plate labels, alt text, captions and legends are translated.
- `docs/rust-backend.md` and other engineering docs are untouched.

## 4. Detailed changes

### 4.1 Docs hint

`Header.jsx` now renders:

- text: “Click **DOCS** to open the documentation page.”
- note `aria-label`: “Documentation button hint”
- close button `aria-label`: “Dismiss the documentation hint”, `title`: “Dismiss hint”

### 4.2 Language model and persistence

- New `ui/src/components/manual/copy/languages.js` with `DEFAULT_LANGUAGE = "en"`, the allowed language list, storage key `turuc.choice.manual-lang`, and `resolveManualLanguage()`.
- Resolution order: valid `?lang=` parameter → remembered browser choice → English.
- Invalid/stale values never win.
- Only an explicit EN/ID switch writes the remembered choice; opening a shared `?lang=` link does not overwrite a reader's saved preference.
- New `ui/src/components/manual/copy/index.jsx` provides `ManualCopyProvider`, `useManualLanguage`, `useManualCopy`, and re-exports `formatCopy`.
- `ManualPage.jsx` mounts the provider and adds the compact EN/ID switch next to the page readout. Switching is keyboard accessible, uses `aria-pressed`, and updates `?lang=` and `document.lang` without disturbing the active page, scroll or calculator draft.

### 4.3 Content bundles

- One file per page per language: `copy/en/{chrome,ringkas,harga,auto,qty,item,config,kalkulator}.js` and the matching `copy/id/` set, stitched by an index that mirrors the same namespace shape.
- Copy is plain serialisable data (strings, arrays, objects), not JSX. `blocks.jsx` exposes `RichText`, which turns `` `code` `` and `**bold**` markers into real elements.
- Translation decisions: technical identifiers are kept as-is; English prose uses decimal dots (0.012), Indonesian keeps decimal commas (0,012); numbers and percentages match the worker's constants (`src/constants.rs`, `src/autoprice.rs`).
- The Indonesian bundle preserves the existing operator tone; the English bundle is a new full translation in the same tone.

### 4.4 Language-neutral skeletons

To avoid two sources of truth:

- `params.js` now carries only the decision skeleton (id, name, badge ids, effect directions, calculator frame, link target); every sentence is looked up by id from the copy bundle.
- `screenshots.js` now carries geometry and stable pin ids only; labels, alt text, captions and pin legends live in copy.
- `lib/manual.js` returns `labelKey` / `detailKey` / `detailVars` for the decision trace; the lab renders them through copy.
- `pages.js` owns the page id order; `ManualPage.jsx` exports `PAGE_CONTENT`, pinned by a test so a renamed chapter cannot silently render the wrong page.

### 4.5 Files changed

**Modified (21):** `README.md`, `ui/src/App.jsx`, `ui/src/components/Header.jsx`, `ui/src/components/manual/ManualPage.jsx`, `ParamCard.jsx`, `PlannerLab.jsx`, `blocks.jsx`, `chapters/{Overview,PriceParams,AutoLevel,QtyParams,ItemParams,Config,Lab}.jsx`, `figures.jsx`, `params.js`, `plates.jsx`, `screenshots.js`, `ui/src/lib/manual.js`, `ui/src/styles.css`, `ui/test/manual-plates.test.js`.

**Added:** `ui/src/components/manual/copy/{languages.js,index.jsx,format.js}`, `copy/en/**` (9 files), `copy/id/**` (9 files), `ui/src/components/manual/pages.js`, `ui/test/manual-copy.test.js`, `ui/test/manual-pages.test.js`.

## 5. Verification evidence

### Automated

| Check | Result |
|---|---|
| `bun test` (UI suite, 24 files) | **195 pass, 0 fail** |
| Copy parity (`manual-copy.test.js`) | EN/ID bundles have identical key/array shape |
| Copy completeness | every page, nav label, chrome string, plate action, tag, parameter meta/summary/effects/why/example, figure label/pin/caption, lab field/toggle/metric/preset/reason/mission/verdict/note, trace label/detail template has copy in both languages |
| Trace fill check | all branches emitted by `planOrder` resolve their label/detail keys with no unfilled placeholders |
| Page mapping (`manual-pages.test.js`) | every `PAGE_IDS` entry maps to a real chapter component |
| `bun run build` | success; manual stays a lazy chunk (147.12 kB raw / 46.10 kB gzip, up from ~88 kB raw before the change; only loaded when the manual opens, so boot/live deck are unaffected) |

Rust is untouched, so the Rust test suite was not re-run for this change; the normal pre-merge gate (`cargo test` via `bun run test`) should still be run before commit as repository policy.

### Browser QA (Playwright, local MOCK worker + Vite)

- Viewports: 1440 × 1000, 1024 × 900, 390 × 844, 320 × 720.
- Fresh open `?manual=1` → English content, `html lang="en"`, EN active.
- EN → ID switch → all 7 pages render Indonesian copy; `?lang=id`, storage `id`, `html lang="id"`; no console errors; no horizontal overflow.
- Close manual from ID → `html lang="en"`, `?manual=1` and `?lang=` removed.
- Reopen → remembered Indonesian restored.
- `?manual=1&lang=en` → English for that visit without overwriting saved preference.
- Live MOCK deck: DOCS hint renders the English text and aria labels; Docs click opens the manual in English by default; full-size screenshot dialog and 320 px top-bar layout verified.
- Independent reviews: technical review “ship”; bilingual copy review produced 11 fixes (formula notation, column headers, alt text, trace label, wording) — all applied.

Local evidence (gitignored, not shipped): `.qa/manual-i18n-shots/report.json`, `.qa/docs-hint-en/`, `.qa/browser/manual-i18n-check.mjs`, `.qa/browser/docs-hint-en-check.mjs`.

## 6. Deployment plan

1. Review and approve this CR.
2. Commit the working-tree changes. Suggested message:
   `feat(manual): ship English and Indonesian field manual`
3. Run `bun run build`.
4. Deploy the new `dist/` to `rc.n0pal.net` (asset hashes change, so cache busting is automatic). No Rust worker restart is required for a static-asset deploy; follow the project's normal deploy step if it also restarts PM2.
5. Post-deploy smoke test:
   - open deck → DOCS hint is English;
   - Docs opens English manual;
   - switch to ID and back; reopen to confirm the remembered choice;
   - open `?manual=1&lang=id` in a fresh profile;
   - phone width 320 px: no horizontal scroll and the switch is visible.

### Rollback

Redeploy the previous `dist/` artifact (or revert the commit and rebuild). There is no database, config, session or API migration to undo. The browser key `turuc.choice.manual-lang` is harmless if left behind.

## 7. Risks and mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Translation wording error | Low | Low | Independent bilingual review completed; parity test enforces shape (not meaning), so future copy edits need the same review process. |
| Manual chunk growth affects load | Certain | Low | Manual is lazy-loaded and reachable before login only on demand; both locales share one chunk. Split the Indonesian bundle into a lazy locale load if it becomes a concern. |
| Shared `?lang=` link overrides a reader's preference | Low | Low | Only an explicit switch persists; a URL-selected language applies to that visit. |
| `html lang` left in the wrong language | Low | Low | Provider restores the previous value on unmount; browser QA covers open/close in both languages. |
| Long translated labels break phone layout | Low | Low | QA at 320/390 px; the top bar and language switch were tightened and re-verified. |
| Stale `lang` parameter after closing the manual | Low | Low | `App.setManualParam` removes both `manual` and `lang`; verified in browser QA. |
| Behaviour change for Indonesian-only readers | Certain | Low | This is the requested requirement: first visit is English, Indonesian is one click away and is remembered after switching. |

## 8. Acceptance criteria

- [x] DOCS hint is English (text, title, aria labels).
- [x] `?manual=1` opens the manual in English for a fresh browser.
- [x] EN/ID switch exists in the manual top bar, is keyboard accessible and marked with `aria-pressed`.
- [x] All 7 pages, 15 parameter cards, 3 diagrams, 6 plates, calculator, skip reasons and decision trace are fully translated in both languages.
- [x] Reopening the manual restores the switch choice; `?manual=1&lang=id` deep-links Indonesian.
- [x] `html lang` and URL parameters are correct while open and restored/cleaned on close.
- [x] No console errors or horizontal overflow at 320/390/1024/1440 px in either language.
- [x] UI tests and production build pass.
- [ ] CR approved.
- [ ] Committed and deployed; post-deploy smoke test completed.

## 9. Approvals

| Role | Name | Status |
|---|---|---|
| Requester / product owner | n0paleon | Requested |
| Technical review | Independent review (DSH) | Completed — ship |
| Bilingual copy review | Independent review (DSH) | Completed — fixes applied |
| Approver | — | **Pending** |
| Deployment owner | — | **Pending** |
