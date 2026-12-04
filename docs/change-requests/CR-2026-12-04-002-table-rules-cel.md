# CR-2026-12-04-002 — CEL table rules, persistence and explicit sorting

| Field | Value |
|---|---|
| **Change ID** | CR-2026-12-04-002 |
| **Title** | Saved CEL rules for the deck tables, with column-header sorting |
| **Date raised** | 2026-12-04 (Asia/Jakarta) |
| **Requested by** | n0paleon (product owner): "rule engine seperti CEL untuk filter di semua tabel … rule juga harus bisa disimpan … karena CEL tidak mendukung sorting, table column di UI apa bisa dibuat untuk kontrol sortingnya?"; follow-up chose the `cel-interpreter` crate for the worker |
| **Implemented by** | DSH agent (lead) |
| **Branch / base** | `main`, base commit `aebd6d9` (working-tree change, not committed) |
| **Status** | Implementation complete in working tree — **pending review/approval, commit and deployment** |
| **Change type** | Feature (backend + UI + docs + one dependency) |
| **Risk class** | Medium — new dependency, new persistence table, and the order-log rule semantics now follow CEL |
| **Downtime** | None (worker restart loads the new table; deck static deploy) |

---

## 1. Problem statement

Three data tables (order log, target fleet, profit by product) only offered a
one-shot search/status filter. The user asked for:

1. a **CEL-style boolean rule** on every table;
2. the rule **saved**, so a reload or a worker restart does not require retyping;
3. explicit **sorting controls**, because CEL has no ordering operator.

The follow-up question was whether an existing CEL implementation could be
imported instead of the hand-written parser. The decision was to use
[`cel-interpreter`](https://crates.io/crates/cel-interpreter) for the worker side
(the order log), while keeping the deck-side JavaScript engine for the tables the
worker never sees (fleet and profit).

## 2. Summary of the change

- A rule control (`FilterBar`) sits above each table as a slim **strip**: it
  shows the saved rule and its match count, and the editor opens on demand in a
  **`Filter rules · <table>` window**: a wide **multiline** textarea (Enter
  writes a new line; Ctrl/Cmd+Enter or **Apply** saves) plus a short reference
  (operators, functions, clickable examples and the field catalogue). The strip
  stays closed by default — even when a rule is saved — so the table keeps that
  row for data and the editor never pushes it down. Errors appear under the
  strip while closed and inside the window while open.
- The **order log** rule is compiled and executed by `cel-interpreter` on the
  worker, over the permanent log (not just the page in the browser). Integer
  literals are normalized to doubles, every field is a float, and a saved rule is
  executed against a probe row before it is accepted (unknown fields, type errors
  and non-boolean results are rejected at save time).
- The **target fleet** and **profit by product** rules are evaluated by the
  deck's existing JavaScript engine (`ui/src/lib/cel.js`) against the rows already
  in the snapshot, so filtering stays instant while market frames arrive.
- One rule and one sort are stored per table in SQLite (`table_filters`), are part
  of the state snapshot and backups, and are broadcast to every open deck.
- Only the rule **template** (`expression`) and the sort are persisted. Filtered
  rows, match counts and report values are never written: the count in the strip
  is recomputed from the current rows and labelled as live.
- Sorting is separate from the rule: desktop column headers cycle *default
  direction → reverse → natural order* and expose `aria-sort`; the fleet cards
  have a **Sort** menu plus an asc/desc toggle. Nulls sink to the bottom in both
  directions with a deterministic tiebreak.
- `docs/filter-rules.md` documents the grammar, value/null rules, functions,
  error kinds, the three field catalogs, sorting and the persistence API.

## 3. Scope

### Backend (Rust)

| File | Change |
|---|---|
| `Cargo.toml`, `Cargo.lock` | `cel-interpreter = { version = "0.10.0", default-features = false }` (15 packages, no `chrono`/`regex`) |
| `src/filter/` (new) | `program.rs` (crate wrapper, probe, literal normalization, error mapping), `log.rs` (catalogue, sort columns, row-to-CEL values), `table.rs` (per-table validation), `catalog.rs`, `error.rs`, `tests.rs`; the old hand-written `ast/lexer/parser/check/eval/value.rs` are deleted |
| `src/db/schema.rs` | `table_filters` table (`id`, `expression`, `sort_key`, `sort_dir`, `updated_at`) |
| `src/store/{state,hydrate,filters}.rs` | load/save one filter per table; `HistoryQuery` carries the compiled rule + sort |
| `src/store/orders.rs` | SQL filter first, then the CEL rule per row with one fixed `now`, `ORDER BY ((expr) IS NULL), expr, at DESC, id DESC`; rule/sort uses offset paging and an exact match count |
| `src/server/{filters,history,router,views}.rs` | `GET /api/filters`, `PUT /api/filters/{table}` (422 with `kind`/`position`), `expr`/`sort`/`dir` on `/api/history`, `filters` + `filterSchema` in the snapshot |
| `tests/http_api/filters.rs`, store tests | API and filtered/sorted paging coverage |

### UI

| File | Change |
|---|---|
| `ui/src/components/FilterBar.jsx` | slim rule strip + `Filter rules · <table>` modal editor with the short reference, debounced validation, error formatting |
| `ui/src/components/SortControl.jsx` | `SortHeader` (toolbar) and `SortPicker` (fleet cards) |
| `ui/src/lib/{cel,table-view,use-table-view}.js` | deck engine, sort/view helpers, shared hook |
| `ReportPanel.jsx`, `TargetsPanel.jsx`, `LootLogPanel.jsx` | wired rules, headers and sorting; log queries the worker; live fills are refreshed through the worker while a rule is active |
| `App.jsx`, `useWorker.js`, `client.js` | snapshot filters/schema, `PUT` helper, `kind`/`position` on API errors |

## 4. Design decisions and trade-offs

1. **`cel-interpreter` on the worker, the deck engine in the browser.** A Rust
   crate cannot filter the fleet/profit rows that live in the browser; a single
   engine for all three tables would mean server round-trips per market frame. The
   split keeps the log complete and the cards instant.
2. **Standard CEL semantics on the log.** A comparison against `null` is an
   evaluation error (the row does not match). In an `||` compound the error ends
   the rule, so a nullable field needs `field != null && …`; this is documented in
   the rule help and `docs/filter-rules.md` §2. The deck's tables remain
   forgiving (a null comparison is `false`). This is the one intentional
   behavioural difference between the two engines.
3. **Floats and literal normalization.** CEL separates `int` from `double` and
   refuses mixed arithmetic; all fields are doubles, so integer literals are
   rewritten (`2` → `2.0`) before parsing with a position map back to the
   original rule. `%` has no double implementation in CEL, so it is rejected at
   save time with a targeted message.
4. **Save-time probe instead of a static type system.** CEL is dynamically
   typed. The worker executes the rule once against a context with every field
   set to a representative non-null value; this catches `label > 5`, `qty`
   (non-boolean), unknown fields/functions and division by zero. Type errors have
   no CEL source position, so they are reported at column 1; unknown identifiers
   are located by scanning the original text.
5. **Parser crash containment.** `cel-parser`'s generated ANTLR tree panics on a
   few malformed inputs (`unreachable!()`); compilation, the probe and per-row
   evaluation are wrapped in `catch_unwind`, so a bad rule becomes a `422` and a
   non-matching row instead of a dead worker. This is a workaround for a crate
   bug, not a substitute for validation.
6. **`has()`, comprehension macros and `matches()` are out of scope.** The
   save-time field check would see macro variables as unknown fields, and the
   `regex` feature is not compiled. The supported surface is the one in
   `docs/filter-rules.md` §1–§4.
7. **Live log while a rule is active.** The deck no longer decides locally
   whether a new fill matches; it asks the worker for the first page (debounced)
   and only prepends the rows the worker reports. This keeps the live view and the
   permanent query consistent about CEL nulls. Without a rule the old local
   prepend remains.

## 5. Verification

- `cargo test` — **414 tests** (386 lib incl. 14 filter tests; 3 + 21 + 4 integration), all pass.
- `cargo clippy --all-targets` — clean; `cargo fmt` applied.
- `bun test` — **300 tests** (deck CEL engine 94, table view 11, panels/query tests).
- `bun run build` — succeeds.
- HTTP checks against a copy of the QA database: a filtered log page answers in
  ~20–28 ms (debug build, 1 697 rows); malformed rules (`profitRlt >`,
  `(profitRlt > 2`, `profitRlt > 2 &&`) answer `422` and the worker stays healthy.
- Browser QA (`.qa/check-table-rules.mjs`, Playwright, desktop and phone):
  asserts the editor is closed by default (desktop and phone), applies rules on
  all three tables, verifies `expr`/`sort`/`dir`/`offset` requests, header
  sorting, worker rejection of `profitRTL > 1` with the saved rule intact, and
  clears the rules afterwards. Screenshots in
  `.qa/table-rules/` (`desktop-log-rule`, `desktop-log-sorted`,
  `desktop-log-invalid`, `desktop-fleet-rule`, `desktop-profit-dialog`,
  `desktop-profit-editor`, `desktop-profit-invalid`, `phone-log-strip`,
  `phone-log-editor`, `phone-profit-strip`, …). The QA also checks that clicking
  an example loads it into the editor and that no window is open by default.
- The QA worker uses `.qa/rule-qa-data/rollercoin.db`; the user's `/data` database
  was not touched.

## 6. Compatibility, rollout and rollback

- Existing deployments get the new table through the normal schema migration.
- Rules saved by the earlier hand-written engine are still valid unless they use
  `%` on the order log (now rejected) or rely on a null comparison inside `||`
  (now CEL semantics). The rule bar shows the worker's error and the saved rule is
  not replaced until a valid one is applied.
- Rollback is a revert of this working-tree change (restores the dependency
  lockfile and the previous filter modules); saved rules remain in the database
  and are ignored by the old code path.

## 7. Follow-ups (not part of this change)

- A manual chapter for the rule language (the three-chapter operator guide
  mentioned when the feature was scoped).
- If `cel-parser` fixes its malformed-input panics, the `catch_unwind` guards can
  be removed.
- `matches()`/regex and comprehension macros if a later need justifies enabling
  the crate's optional features and extending the save-time field check.
