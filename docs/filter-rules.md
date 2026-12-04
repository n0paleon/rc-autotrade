# Table rules — CEL-style filtering and sorting

The deck's data tables accept a small **CEL-style rule**. Each table shows a
slim rule strip above its rows with the saved rule and its match count; the
`Filter rules · <table>` window (a multiline editor plus a short field and
operator reference) opens on demand, so editing never takes a row away from the
table. One rule is kept per table, it survives a page reload and a worker
restart, and an empty rule means "show everything". Sorting is deliberately
**not** part of the rule: each table also stores a sort column and direction,
which the table's column headers control.

Two evaluators implement this one contract:

| Table | Evaluated by | Why |
|---|---|---|
| Order log (`order-log`) | The worker (Rust), with the standard [`cel-interpreter`](https://crates.io/crates/cel-interpreter) crate | The rule has to filter the *permanent* log, not the handful of rows the deck has paged in. |
| Target fleet (`target-fleet`) | The deck (JavaScript) | Target cards update on every market frame; filtering has to stay instant and offline. |
| Profit by product (`profit-by-product`) | The deck (JavaScript) | The whole aggregate ships in the snapshot; no round trip is worth it. |

The order log therefore accepts **standard CEL** (macros and `has()` remain
outside the supported surface, because a field catalogue is checked at save
time). Two small layers sit on top of the crate: integer literals are rewritten
to doubles before parsing, and every saved rule is executed once against a
probe row so unknown fields, type errors and non-boolean rules are caught at
save time instead of silently matching nothing.

The fleet and profit tables use the equivalent subset implemented in
`ui/src/lib/cel.js`, because those rows already live in the browser. The
deck's engine is tested against `tests/fixtures/cel-cases.json`; the field
catalogs differ per table because the rows differ. The two places where the
engines intentionally differ are the null rules in §2 and the error positions
in §5.

## 1. Grammar

```
rule            = ternary EOF
ternary         = or ( "?" ternary ":" ternary )?        // lazy: only the chosen branch runs
or              = and ( "||" and )*
and             = unary ( "&&" unary )*
unary           = "!" unary | "-" unary | relation
relation        = additive ( ( "==" | "!=" | "<" | "<=" | ">" | ">=" | "in" ) additive )*
additive        = multiplicative ( ( "+" | "-" ) multiplicative )*
multiplicative  = unary_postfix ( ( "*" | "/" ) unary_postfix )*
unary_postfix   = primary ( "." identifier ( "(" arguments ")" )? )*
primary         = number | string | "true" | "false" | "null"
                | identifier
                | identifier "(" arguments ")"
                | "(" rule ")"
                | "[" ( rule ( "," rule )* )? "]"
arguments       = ( rule ( "," rule )* )?
```

- Whitespace between tokens is ignored. Line breaks are allowed.
- Identifiers are `[A-Za-z_][A-Za-z0-9_]*`. Order-log fields are flat names;
  the deck's tables also accept a dotted path (`runtime.lastPrice`), which is
  valid only when the whole path is in that table's field catalog.
- Number literals are `123`, `1.5`, `.5`, `1e-3`, `2E4` (`1.` without a digit
  after the dot is a syntax error). All numbers are IEEE-754 doubles
  (`1 + 1` is `2`, `0.1 + 0.2` is not exactly `0.3`). For the order log, CEL
  separates `int` from `double`, so integer literals are rewritten to doubles
  before parsing: `qty + 1 > 2` works against the float field values.
- String literals use `"…"` or `'…'` with the escapes `\\`, `\"`, `\'`, `\n`,
  `\t`, `\r`. Any other escape is a syntax error; a raw line break inside a
  string is a syntax error.
- `true`, `false`, `null` are keywords. `in` is an operator.
- A rule is at most **2000 characters**. Rules never run code, loop, or allocate
  unboundedly: evaluation is O(rule size) per row. There is no remainder
  operator: CEL's doubles have none, so `%` is rejected when an order-log rule is
  saved (the deck's engine does not expose it either).

## 2. Values and null

| Value | Literal | Notes |
|---|---|---|
| number | `1`, `-2.5`, `1e-3` | every number is a double |
| text | `"filled"`, `'rack'` | compared exactly, case-sensitive |
| boolean | `true`, `false` | |
| list | `[1, 2]`, `["filled", "failed"]` | only used by `in` |
| null | `null` | "no value", e.g. an unrecorded latency |

- An unset or unknown field is `null`.
- **Equality** is exact on both engines: `null == null` is `true`, `null == 0`
  is `false`, `"4" == 4` is `false`.

### Order log (CEL)

`cel-interpreter` is a spec-following CEL implementation, so a comparison
(`< <= > >=`) against `null` is an **evaluation error**, not `false`. The worker
treats any per-row evaluation error as "this row does not match". That still lets
`latencyMs > 500` skip rows whose latency was never recorded, but inside a
compound rule the error ends the whole rule. Guard a nullable field when it
sits beside `||`:

```
(marginPct != null && marginPct >= 20) || status == "failed"
```

`marginPct >= 20 || status == "failed"` would *not* match a failed order whose
margin is null: the left comparison errors before the right side is considered.
This is standard CEL behaviour; it is called out here because the deck's tables
are more forgiving.

### Target fleet and profit by product (deck)

- **Comparisons** with a null on either side are `false`; they never throw. A
  nullable field is typed by its value, so it is always allowed here; the literal
  `null` is not a number or a text and is rejected by the type checker.
- **Arithmetic** with a null operand is null. Division by zero is null (not an
  infinity). The literal `null` is not a number, so `null + 1` is a type error; a
  nullable field that happens to be null yields null at runtime.
- Booleans are the only thing `&&`, `||`, `!` accept statically. A null sneaking
  in at runtime (a missing field) is falsy, like a non-empty text is truthy.
- Text methods on a null receiver, or with a null argument, return null (which is
  falsy at the top level).

## 3. Operators

Precedence, lowest first:

| Level | Operators | Notes |
|---|---|---|
| 1 | `cond ? a : b` | right-associative, lazy |
| 2 | `\|\|` | short-circuits |
| 3 | `&&` | short-circuits |
| 4 | `== != < <= > >= in` | left-associative; `<` etc. need two numbers or two texts |
| 5 | `+ -` | numbers only |
| 6 | `* /` | numbers only; `/` is float division (there is no `%`) |
| 7 | `! -` | prefix, right-associative |
| 8 | `.field`, `.method(…)` | postfix |

`in` tests membership in a list literal: `status in ["filled", "failed"]`.
`!(status in ["failed"])` is the "not in" spelling.

## 4. Functions and methods

| Expression | Result | Notes |
|---|---|---|
| `now()` | number | evaluation time, epoch milliseconds (fixed for one row/request) |
| `seconds(n)` / `minutes(n)` / `hours(n)` / `days(n)` | number | `n` multiplied by the unit, in milliseconds |
| `abs(n)` | number | absolute value |
| `text.contains(s)` | boolean | case-sensitive substring test |
| `text.startsWith(s)` / `text.endsWith(s)` | boolean | case-sensitive |
| `text.lowerAscii()` / `text.upperAscii()` | text | ASCII letters only, leaves other scripts alone |
| `text.trim()` | text | strips leading/trailing whitespace |
| `text.size()` | number | number of Unicode code points |

The worker registers these helpers in its CEL context; `contains`, `startsWith`
and `endsWith` come from the crate. `matches()` (regex) is not compiled in, and
`has()`, `all()`, `exists()` and the other comprehension macros are outside the
supported surface: the worker's save-time field check would treat their
intermediate variables as unknown fields.

## 5. Types and errors

A rule must evaluate to a boolean; anything else is a type error. The checker
rejects, with the start of the offending token:

| error kind | Example | Position |
|---|---|---|
| `syntax` | `qty >` (missing operand) | end of the rule, or the offending token |
| `unknown-field` | `profitRTL > 1` | start of that field |
| `type` | `label > 5`, `label.startsWith(5)`, `qty + label > 1` | the operator token (deck); column 1 for the worker |
| `method` | `label.foo()` | the method name |
| `unknown-function` | `foo(1)` | the function name |
| `too-long` | a rule over 2000 characters | 2000 |

Every error carries a human-readable message and a zero-based character
`position`. The deck shows the message under the rule strip while the window is
closed, and under the editor while it is open; the worker refuses to save an
order-log rule that does not compile
because it would run on every request. For the worker, a type error reported by
the CEL interpreter has no source position, so it is reported at position `0`
(column 1); unknown fields, functions and methods are located by scanning the
rule for the identifier. The deck's own checker knows the operator positions.

## 6. Field catalogs

### 6.1 Order log (`order-log`) — evaluated by the worker

The worker compiles these rules with `cel-interpreter`: every numeric field is a
double, integer literals are normalized to doubles, and the rule is executed
once against a probe row before it is saved. A rule whose type is wrong
(`label > 5`) or whose result is not a boolean (`qty`) is refused instead of
silently matching nothing. Nullable fields (`marginPct`, `latencyMs`, …) need
the guard from §2 when they sit beside `||`.

| Field | Type | Meaning |
|---|---|---|
| `at` | number | Order time, epoch milliseconds |
| `ageMs` | number | Milliseconds since the order (`now - at`) |
| `status` | text | `filled` or `failed` |
| `label` | text | Product name as shown in the deck |
| `itemId` | text | Marketplace item id |
| `id` | text | Loot row id |
| `orderId` | text / null | Upstream order id when it was reported |
| `qty` | number | Units actually obtained |
| `requestedQty` | number / null | Units the order asked for |
| `stockAtTrigger` | number / null | Stock available when the signal fired |
| `unitPrice` | number | Price per unit, in RLT |
| `totalPrice` | number | Order total, in RLT |
| `targetPrice` | number | Target ceiling in effect when the order ran |
| `profitRlt` | number | Profit in RLT at the target price |
| `marginPct` | number / null | `profitRlt ÷ (targetPrice × qty) × 100`; null for a failed order |
| `latencyMs` | number / null | Signal-to-fill time in milliseconds |
| `note` | text / null | Operator note |
| `message` | text / null | Failure message |

Examples:

```
status == "filled" && profitRlt > 0.05
marginPct >= 20 && label.contains("Hashboard")
at > now() - hours(24)
latencyMs != null && latencyMs > 900
status in ["failed"] && message.contains("stock")
```

### 6.2 Target fleet (`target-fleet`) — evaluated by the deck

| Field | Type | Meaning |
|---|---|---|
| `itemId`, `label`, `itemType` | text | Identity, as configured |
| `active` | boolean | Armed (the worker hunts it) |
| `targetPrice` | number | Stored base ceiling |
| `effectiveTargetPrice` | number | Ceiling the worker decides against (auto price aware) |
| `autoPrice` | boolean | Auto price is on |
| `autoPriceDiscountPct` | number | Auto discount, percent below the tracked level |
| `autoPriceCap` | number / null | Absolute cap on the auto ceiling |
| `minMarketPrice` | number / null | Market-floor guard |
| `desiredQty` | number | Units requested when the book is normal |
| `highStockThreshold` | number | Stock level that doubles the order |
| `minAcceptableQty` | number | Smallest partial fill accepted |
| `allowPartialOrder` | boolean | Partial fills allowed |
| `runtime.lastPrice` | number / null | Latest market best ask |
| `runtime.lastStock` | number / null | Latest market stock |
| `runtime.effectiveStock` | number / null | Stock the worker may order against |
| `runtime.autoLevel` | number / null | Tracked auto-price level |
| `runtime.allowedPriceMin` / `runtime.allowedPriceMax` | number / null | Marketplace allowed band |
| `runtime.atMarketFloor` / `runtime.belowMarketFloor` | boolean | Floor guard readouts |
| `runtime.inflight` | boolean | An order is in flight |
| `runtime.fills` / `runtime.failures` | number | Process-local counters |
| `report.profitRlt` | number | All-time profit for this product |
| `report.marginPct` | number / null | Profit ÷ spend, percent |
| `report.winratePct` | number / null | Non-negative fills ÷ completed attempts |
| `report.fills` / `report.failed` / `report.qty` | number | Report counters |

Examples:

```
active && report.profitRlt > 0
runtime.lastPrice <= effectiveTargetPrice
runtime.atMarketFloor
report.winratePct != null && report.winratePct >= 80
autoPrice && runtime.autoLevel > minMarketPrice
```

### 6.3 Profit by product (`profit-by-product`) — evaluated by the deck

| Field | Type | Meaning |
|---|---|---|
| `label`, `itemId` | text | Product identity |
| `fills` / `wins` / `failed` | number | Order counters |
| `qty` / `failedQty` | number | Units obtained / units missed |
| `spentRlt` | number | RLT spent |
| `profitRlt` | number | All-time profit in RLT |
| `avgBuy` | number | Average buy price per unit |
| `marginPct` | number / null | Profit ÷ spend, percent |
| `successPct` | number / null | Winrate: non-negative fills ÷ completed attempts |
| `firstAt` / `lastAt` | number | First / last order, epoch milliseconds |

Examples:

```
profitRlt > 0 && marginPct >= 25
fills >= 10 && successPct >= 80
lastAt > now() - days(7)
failed > 0 && failedQty > qty
```

## 7. Sorting

CEL has no ordering operator, so sorting is a separate, explicit control:

- **Tables** — every column header is a button. Clicking it cycles
  *default direction → reverse → natural order* (the deck's own ranking), exactly
  like the item monitor's headers. The active column shows an arrow and
  `aria-sort`.
- **Target fleet** — the cards have no header row, so the header carries a
  *Sort* menu plus an asc/desc toggle instead.
- The sort is saved per table right next to the rule. Sorting the order log is
  done by the worker (so paging stays correct across the whole log); the fleet
  and profit tables sort the rows already in the snapshot.
- Rows with no value for the column (a null margin, an unknown latency) sink to
  the bottom in both directions. Equal values keep a deterministic tiebreak.

## 8. Persistence and API

Rules live in SQLite (`table_filters`), one row per table, next to the sort:

```json
{"expression": "status == \"filled\" && profitRlt > 0.05",
 "sortKey": "profitRlt", "sortDir": "desc"}
```

Only the rule **template** (`expression`) and the sort are stored. No filtered
rows, match counts, report values or any other output of an evaluation are
persisted: the rows and the number in the strip are recomputed from the current
data every time the table loads. The editor says this too, and the count chip
carries a "live" hint.

| Endpoint | Purpose |
|---|---|
| `GET /api/filters` | The saved rule and sort for every table, plus the order-log field catalog. |
| `PUT /api/filters/{table}` | Save one table's rule/sort. Invalid rules answer `422` with `fields.expression` and `error.position`. |
| `GET /api/history?expr=…&sort=…&dir=asc\|desc&count=1` | One page of the permanent log, filtered and sorted by the worker. `total` is the match count when `count=1`. |

The saved state is also part of `GET /api/state` (`filters`, `filterSchema`) and
is pushed to every open deck when it changes (`filters` frame), so two tabs stay
in step. A backup carries the rules with the rest of the database.

The order-log rule is validated completely by the worker (syntax, field names,
types, boolean result) before it is stored, because it runs on every history
request. The fleet and profit tables store their rule as text; the worker checks
only its syntax (the deck owns their field catalogs), and the deck checks names
and types before saving and again on load. If a stored rule no longer compiles —
a field was renamed — the table shows the error and falls back to "show
everything" instead of hiding rows silently.
