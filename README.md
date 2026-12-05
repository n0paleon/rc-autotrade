# TURU.RC // MARKET SNIPER

A headless Rollercoin marketplace sniper with an arcade-style control deck built with React 19 and Tailwind CSS v4. The worker runs as a separate Rust process. The browser serves only as the data plane for signing in, managing targets, monitoring the market, and reviewing order results.

![Control deck](docs/preview.png)

| Login | Mobile |
| --- | --- |
| ![Login screen](docs/preview-boot.png) | ![Mobile dashboard](docs/preview-mobile.png) |

| Target fleet | Profit report |
| --- | --- |
| ![Target fleet](docs/preview-targets.png) | ![Profit report](docs/preview-report.png) |

## Features

- **Headless worker.** Connects to `nws.rollercoin.com` over WebSocket, listens to every market frame, matches events against your targets, and sends `purchase-item` requests over HTTPS.
- **Fulfillment headroom.** An adjustable total-price markup (CONFIG → Runtime config, default 0%) raises the request's `totalPrice` ceiling — at 10%, a 1.000000 RLT total is sent as 1.100000 RLT — so the marketplace can fill the whole order instead of a partial slice. It never changes the plan or the quantity, and 0 keeps the exact listing total.
- **Access-key control plane.** The worker exposes HTTP and WebSocket endpoints protected by a bearer key. The key is generated once on first boot or pinned through `WORKER_TOKEN`.
- **Dynamic targets.** Add, edit, delete, arm, and disarm targets from the UI without restarting, then filter the fleet by arm state (active/inactive), item type, or label. Labels and rarity colors are resolved automatically from `item-info`.
- **Live quote in the target form.** The Deploy/Edit dialog subscribes to the item over the control socket and shows the live best ask plus Rollercoin's allowed min/max price band as market frames arrive, including for ids that are not on the fleet yet.
- **Charts and winrate.** Every chart is a line chart. `GET /api/configs?full=1` returns a target's complete stored series; the default, like the boot snapshot, carries only the newest points because the chart backfills the rest from `GET /api/price-history`, which accepts `bucketMs` (server-side folding) and `maxPoints` (a hard response cap). A price card shows a fixed 1D view in 30-minute buckets; click it to open a full-size view with 1–7 day ranges, 1m–1d buckets, a price axis, crosshair readout, and a target line. Winrate is the share of completed orders (filled + failed) whose fill broke even or made profit — zero profit counts as a win. It appears on the session HUD, on every target card, and in the profit report, so a quiet run, a losing run, and a rejected order all read differently at a glance. The per-target figures come from the persistent profit report, so they survive a worker restart.
- **Market activity chart.** Every market frame is counted into 5-minute buckets kept for a week, so the deck can chart how busy the feed was over 1, 3, or 7 days at 5m, 15m, 30m, 1h, or 2h buckets, aligned to your local clock.
- **Item activity monitor.** Every RLT market frame is also counted per item id in 5-minute buckets kept for a month, so the deck can rank which products the market moved most — including ids that are **not** on your target fleet, which is how new products get discovered. The newest 48 hours are kept at 5-minute resolution; older frames are rolled up into one row per product per day, so a 30-day range stays cheap to rank and the monitor's memory is bounded by products × days instead of products × buckets. Each row shows the product name, a colour-coded item-type badge (miners, parts, batteries, racks, other), its share of all frames counted in the range, the range's min and max best ask, the **spread** between them as a percentage of the minimum (`(max - min) / min x 100`), the last-24h heat and the range total, plus a link to the product on the Rollercoin marketplace. The title row totals the frames for every item type across the whole window, regardless of the active category or search filter, and keeps every known type on screen even at zero. The table loads 25 rows at a time with a **Load more** button, like the loot log, and re-reads the worker every 30 seconds while the tab is visible. Filter by range (1H, 3H, 12H or 1D rolling windows), product category, a name/id search, or a **minimum spread %** — set it to 30 to keep only products whose min/max price distance is at least 30% in the selected range. Products with no priced frames in that range are excluded while the filter is active, and the per-type header totals still describe the whole range. Product names resolve automatically from `item-info` and are cached, so an item keeps its name after a restart and after it leaves the fleet. Each row has a **Target** button that opens the deploy form with the item's id, type and name plus the cheapest price seen in the selected range already filled in (quantity defaults to 10 / high-stock 20 / minimum 1), so a discovery can be added to the fleet without copying the id or scrolling away; clicking it for an item already on the fleet opens its Edit form instead.
- **Session manager.** Access and refresh tokens are stored in SQLite. The access token is refreshed before expiry, and requests are retried once after a 401 response.
- **Live RLT wallet.** The worker reads the linked account's RLT balance from `GET /api/profile/static-user-profile-data` (bearer auth, no CSRF token) once at startup, then every five minutes. The amount lives in memory only — never SQLite or a backup. Every confirmed fill debits the exact charged amount immediately, and fills that land while a profile read is in flight are reconciled instead of overwritten, so the deck's wallet strip moves with each order. A **Refresh** button asks for an immediate read, and the same snapshot is available at `GET /api/balance`.
- **Token bridge.** A Tampermonkey userscript or console snippet keeps Rollercoin tokens in sync every 30 seconds.
- **Safety rails.** Includes a global cooldown between orders, an orders-per-minute cap, backoff after rejected purchases, three explicit trading modes (off, shadow, live), strict validation, a data-directory lock that refuses a second worker, and a STOP/START control in the header.
- **Persistent loot log.** Every fill and failure is stored in SQLite, with server-side search and cursor-based paging. Each filled row shows its profit in RLT and, in a dedicated Margin column, the profit as a share of the target price (`(target − buy) ÷ target`, e.g. `29.1%`), green above zero, white at zero and red below; a row without a usable target shows an em dash.
- **Profit report.** Shows per-product totals for fills, quantity, spend, average buy price, profit, margin, and winrate, with CSV export.
- **Backup and migration.** Export a portable JSON file or a database copy, then restore it on another worker. The trading mode is never part of a backup: every import lands in `shadow`, so moving machines cannot silently arm live trading.
- **Bounded history reads.** The price chart, loot log and benchmark endpoints read through a second, read-only SQLite connection, so decoding history never waits on — or blocks — the writer that records a market frame or an order. Snapshots are capped to their newest points *before* they are serialised, `/api/price-history` can fold a week into 5-minute buckets (`bucketMs`) or a hard point count (`maxPoints`), and JSON responses over 1 KiB are gzip-compressed. A 7-day series that used to cost a 1 MB transfer and a store-lock stall is now ~100 KB and lock-free.
- **Bounded disk use.** Retained price points are `targets × 14 days × 1440` rows, capped at 100 targets (about 2.0 million rows / 220 MB at the ceiling). The retention sweep deletes one contiguous time slice at a time within a time budget instead of running one long `DELETE`, new databases enable incremental vacuum so trimmed pages go back to the filesystem, and an older database logs the one-off offline `VACUUM` command that enables it. Market frames only update the current minute's bucket, so a busy feed does not add rows. The loot log is bounded too: rows older than 90 days are removed, the log is hard-capped at 200 000 rows (oldest first), and the raw upstream payloads are dropped after 7 days while the order, its outcome and its timings stay. Profit and winrate come from the per-product report, so trimming the log never changes the aggregates.
- **Safe by default.** A fresh database starts in `shadow`: linking a session and adding targets never spends money until live mode is armed deliberately in the deck. Graceful shutdown waits up to 5 s for purchase requests that are already in flight, so an order the marketplace accepted still gets its loot row before the process exits.
- **Rules and explicit sorting.** The order log, target fleet and profit-by-product tables accept a CEL-style boolean rule (`status == "filled" && profitRlt > 0.05`). By default each table shows only a slim rule strip with the saved rule and its match count. The editor opens in a **`Filter rules · <table>` window** together with a short field/operator reference, so editing never shrinks the table and the documentation is one click away. The editor is a wide multiline textarea — Enter writes a new line, and Ctrl/Cmd+Enter or **Apply** saves — because a long rule is code, not a search box. Only the rule **template** (`expression`) and the sort are stored in SQLite, never the filtered rows or counts; the count recalculates from the current data on every load. The order log is filtered by the worker with the standard [`cel-interpreter`](https://crates.io/crates/cel-interpreter) crate over the *permanent* log, so a rule sees every row, not just the page on screen; the fleet and profit tables filter in the browser so they stay instant while market frames arrive. Sorting is never part of the rule: desktop headers cycle *default → reverse → natural order*, and the fleet cards carry a **Sort** menu. Empty values sink to the bottom, and the worker rejects an order-log rule it cannot compile or evaluate. `docs/filter-rules.md` is the field, operator and error reference.
- **Loud read failures.** A SQLite read that fails is logged with the failing statement and throttled to once a minute, instead of being rendered as "no data". Chart and benchmark endpoints answer `500` with the reason; boot refuses to start with an empty market cache when the snapshot table cannot be read.
- **Health monitor.** Tracks worker and host CPU, RAM, swap, load average, sampler lag, database and WAL size, and SQLite query metrics.
- **Monitor window.** One wide, full-height overlay for telemetry instead of cramped sidebar tabs: per-stage order benchmarks (avg, p50, p95, jitter, min, max), a chronological, paginated **feed connection log** table that also hosts the feed-socket summary (status, successful links, disconnects and link uptime), the four upstream latency channels, and worker health side by side. Open it from the **Avg 30m** counter beside the Loot Log title (the rolling average order latency over the last 30 minutes, falling back to the last 30 minutes of activity when the market is idle) or the header pulse icon. The benchmark is rebuilt from the loot log's timing marks, so it survives a restart and resets with the log. The connection log is a plain newest-first table of `connect`, `disconnect` and `reconnect` rows with a local timestamp and the cause; every disconnect carries the exact session duration before the link ended. The table pages 10 rows at a time so it never grows past a fixed height. It is kept in memory (last 100 transitions), so it starts fresh on each worker restart.
- **Pro order-latency chart.** The benchmark panel plots every recent order, with failed orders marked in red and the 50-order P95 as a reference line. Expand it for the full terminal-style chart and switch the period (1H–7D), bucket (5m–1d), and stage (end-to-end, submit, TTFB, TTFB → fill): avg and P95 lines plus a jitter band, local-clock buckets and a crosshair readout. It reads the same `orders.timings` rows through a bucketed history endpoint.
- **Mock mode.** Provides a built-in market simulator for testing the full flow without a Rollercoin account.
- **Business field manual.** A seven-page operator guide at `?manual=1`, linked from the boot screen, the header, and the footer. Each page owns one job — overview, price parameters, auto-price levels, quantity and capital, item and arm controls, runtime config, and the calculator. Every target parameter that changes an order answers what it does, what changes when it is raised or lowered, why its default or limit is that number, and one worked example. Annotated screenshots show the exact field, card or table each page explains: numbered pins and highlight boxes tie the crop to its legend, a themed cabinet frame keeps it in the deck's visual language, and **Full size** opens the 2× capture in a dialog for detail. It also includes diagrams for auto-price tracking and stock sizing, and an interactive decision calculator that runs the same rules in the browser without touching the worker. The guide ships in **English (default) and Indonesian**: the EN/ID switch sits in the manual's top bar, the choice is remembered per browser, and `?manual=1&lang=id` deep-links the Indonesian edition. The header's **Docs** tooltip is English like the rest of the deck chrome.
- **Test suite.** Covers backend unit, HTTP, and end-to-end tests, plus UI tests.

## Installation

Requirements:

- Rust 1.99.1 (pinned in `mise.toml`) or a recent Rust toolchain
- Bun 1.4.4 (pinned in `mise.toml`)
- Node.js 24.16.0 (pinned in `mise.toml`) for the Vite development server
- `libssl3` on Debian and Ubuntu

Steps:

```bash
git clone https://github.com/n0paleon/rc-autotrade.git
cd rc-autotrade
mise install
bun install
cp .env.example .env
bun start
```

`bun start` builds the UI into `dist/` and then runs the release worker. If mise is not active in your shell, run `mise exec -- bun start` so the pinned toolchain is used. Build on the same machine that will run the binary because it links against glibc and `libssl`.

On first boot, the worker prints an access key once. Open `http://127.0.0.1:8787`, paste the key, and press **PRESS START**.

To try the app without a Rollercoin account:

```bash
bun run mock
```

For production with PM2:

```bash
bun install -g pm2
bun run build
cargo build --release
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

`pm2 startup` prints a sudo command. Run that command, then run `pm2 save` once more. Use a single instance. The worker maintains a single market WebSocket connection and a single order state, so multiple instances can submit duplicate orders.

Key environment variables:

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address for the control plane |
| `PORT` | `8787` | Port for the control plane |
| `WORKER_TOKEN` | empty | Pins the access key. Minimum 16 characters |
| `DATA_DIR` | `./data` | Location of `rollercoin.db` |
| `RC_COOKIE` | empty | Cloudflare cookie copied from the browser |
| `MOCK` | `0` | `1` enables the simulator |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, or `error` |

`LOG_LEVEL=debug` is intentionally noisy — it is the "why did my snipe not fire?" mode. At debug the worker adds a line for every upstream frame and WebSocket message, every target decision (price, stock, effective stock, fill estimate, planner result, mode), every order gate and purchase attempt, every HTTP request to Rollercoin, every control-socket connect/message, plus health, sampler, hydration and store-write detail. Lines go to stdout and to the deck's log panel (the ring buffer keeps the last 250). Expect a high line rate on a busy market; keep `info` for normal operation.

At `info` the `scan` line is change-driven, so a qty-only update is not lost: it is written as soon as a target's best price or best-level stock moves (at most one line per 100 ms per target to flatten bursts), with the delta in brackets, e.g. `Hashboard 0.090000 RLT ×4 [stock -1] — above target 0.100000`. An unchanged target still gets a heartbeat line every 12 s.

You can reset the access key while the worker is stopped:

```bash
bun run key:reset
```

The default bind address is loopback only. If you need remote access, put the worker behind an HTTPS reverse proxy and never expose the raw port to the internet.

## Update

```bash
git pull
bun install --frozen-lockfile
bun run build
cargo build --release
pm2 restart rc-autotrade --update-env
```

Without PM2, stop the worker and start it again with `bun start`.

Changes to the UI require only `bun run build` because `dist/` is read per request. Rust changes need a rebuild and a restart. SQLite schema migrations run automatically on boot.

## Order execution

Every matching market frame produces one decision for its target. The engine evaluates only the **cheapest listing** priced in `RLT` and passes its unit price and stock to `plan_order()` in `src/rules.rs`. That function returns either a `buy` plan with a quantity or a `skip` plan with a reason. Runtime gates in `src/engine/market.rs` then decide whether the buy may be submitted.

The engine never averages listings, combines multiple listings, or cancels an order. Every quantity decision comes from the cheapest listing in the current frame.

TREND WATCH is informational only. It never submits orders, and `plan_order()` remains the only buy gate.

### Frame evaluation flow

1. Find the target by `itemId`. Matching is case-insensitive.
2. Ignore the frame when the currency is present and not `RLT`, or when the frame has no listings.
3. Listings are sorted by price ascending. If two listings share a price, the larger quantity comes first. The first listing is treated as the cheapest.
4. Call `plan_order()` with the cheapest unit price, its available stock, and the target settings.
5. If the plan is `skip`, record the reason and stop. The market feed and charts still update.
6. If the plan is `buy`, apply the runtime gates described below.
7. Submit `purchase-item` with the planned quantity and record the request timings.
8. When `marketplace_orders_filled` arrives, update the book, statistics, loot log, and profit report.

Example target:

```json
[
  {
    "itemId": "6571aa39ca8bfef34adcd9e9",
    "targetPrice": 0.1,
    "desiredQty": 10,
    "highStockThreshold": 20,
    "minAcceptableQty": 1
  }
]
```

### Quick reference

| Field | Affects planning | Role |
| --- | --- | --- |
| `itemId` | Yes | Matches market frames to this target |
| `label` | No | Display and search text |
| `itemType` | No | Item lookup and purchase payload |
| `rarityColor` | No | Card accent color |
| `targetPrice` | Yes | Per-unit price ceiling |
| `autoPrice` | Yes | Derives the ceiling from the tracked market level |
| `autoPriceDiscountPct` | Yes | How far below that level the auto ceiling sits |
| `autoPriceCap` | Yes | Absolute ceiling auto price may never exceed |
| `minMarketPrice` | Yes | Stops buying once the tracked market level falls under it |
| `desiredQty` | Yes | Base quantity per order |
| `highStockThreshold` | Yes | Doubles the base quantity |
| `minAcceptableQty` | Yes | Minimum stock for a partial buy |
| `allowPartialOrder` | Yes | Enables or disables partial buys |
| `active` | Yes | Arms or disarms the target |

### Decision order

`plan_order()` applies these checks in order and stops at the first match:

1. Trading mode is `off`: skip `paused`.
2. Target is inactive: skip `inactive`.
3. Tracked market level is under `minMarketPrice`: skip `below-market-floor`.
4. Price is not finite or is at most 0: skip `invalid-price`.
5. Stock is not finite or is below 1: skip `no-stock`.
6. Cheapest price is above the effective ceiling by more than `1e-9`: skip `price-above-target`.
7. Stock is at least `desiredQty`: use `desiredQty`, or `2 x desiredQty` when stock is also at least `highStockThreshold`.
8. Stock is below `desiredQty`: take all stock if partial is enabled and stock is at least `minAcceptableQty`, otherwise skip `stock-below-minimum`.
9. Clamp the quantity between 1 and `min(stock, 10000)` and compute `notional = unitPrice x qty`.

### Target parameters

#### `itemId`

Required. The item to hunt. It accepts a raw ID of 6 to 64 characters from `A-Za-z0-9_-`, or a full marketplace URL. A URL is reduced to its last non-empty path segment.

- Matching against market frames is case-insensitive.
- Each ID may appear only once in the target list. Editing the existing row is allowed.
- An ID that never appears in a market frame produces no orders.

#### `label`

Optional and normally automatic. The worker fills it from `item-info` as `${rarityGroup.title.en} ${name.en}`. If `rarityGroup` is missing, it falls back to `name.en`, then to `ITEM <short-id>`. The maximum length is 48 characters.

- The label is used for display, the loot log, and server-side search.
- It never affects matching, planning, or order submission.

#### `itemType`

Optional. Defaults to `mutation_component`. The value is used when resolving `item-info` and when submitting `purchase-item`.

- The resolver tries `mutation_component`, `miner`, `rack`, and `battery` until the item is found.
- When a market frame carries an `itemType`, the worker stores the corrected type on the target. The stored type is used for later purchase requests.
- The resolved type does not change the buy decision.

#### `rarityColor`

Optional and normally automatic. A six-digit hex color taken from `rarityGroup.baseHexColor`.

- It is used only for the card accent.
- It has no effect on matching, planning, or orders.

#### `targetPrice`

Required. The maximum price per unit, not per order. It must be greater than 0, at most 1,000,000 RLT, and at most 6 decimal places.

- The engine compares `unitPrice` with `targetPrice + 1e-9`. A listing exactly at the target passes.
- Only the cheapest listing is checked. A deeper listing below the ceiling cannot rescue a frame whose cheapest listing is above it.
- When the cheapest listing is above the ceiling, the frame is skipped with `price-above-target` even if stock is plentiful.
- When the listing is below the ceiling, the engine pays the listing price, not `targetPrice`.
- The total for one order is `unitPrice x qty`. It can reach `2 x desiredQty` units when high-stock mode is active.
- `targetPrice` is not a budget or a balance check. The worker does not verify the RLT balance before sending an order.
- Profit is recorded as `(ceiling - buyPrice) x qty`, where the ceiling is the effective one (see auto target price); a non-auto target's effective ceiling is this `targetPrice`.
- The `allowedPriceMin` and `allowedPriceMax` band from Rollercoin is shown on the card and in the Deploy/Edit form, together with the live best ask, but never used as a buy condition.

#### Auto target price

Optional. When `autoPrice` is `true` the worker ignores the fixed ceiling for
decisions and derives it from the market level it tracks:

```text
ceiling = level x (1 - autoPriceDiscountPct / 100)
ceiling = min(ceiling, autoPriceCap)        when a cap is configured
```

`targetPrice` stays required and keeps its role as the **fallback**: it is used
until the first level exists (a fresh target, or a restart that has no stored
level yet), and it is what the worker would use again the moment auto price is
turned off. That also means the form still validates `targetPrice` while auto
price is enabled.

- `autoPriceDiscountPct` is the discount below the tracked level, 0 to 90, at
  most 2 decimals. `0` buys at the level itself; `40` buys at 60 % of it.
- `autoPriceCap` is optional. A positive price (at most 6 decimals) that the
  derived ceiling may never exceed, so a market spike cannot lift the ceiling
  without bound. An explicit `null` or `0` clears it (both mean "no cap"); a
  negative cap is rejected.
- The tracked level is an exponential moving average (time constant 20 s) of a
  **15 s duration-weighted median** of the best ask, with a 5 s dwell guard.
  The gain is `1 - exp(-dt / tau)`, so one constant covers both a component
  that moves several times a second and a miner quoted once a minute.
- The 15 s bucket is also closed **by the clock** (one tick per bucket), not
  only by the item's next frame. The feed is change-driven, so an item whose
  book stops moving sends no frame to close the bucket; without the tick the
  level would freeze at the price before its last move while the minute sampler
  kept the chart flat and looking current. The quiet close measures the dwell
  against the silence instead of the bucket end, so a print from the bucket's
  last seconds is not thrown away, and it still only folds in the median of
  real prints. The resulting level is pushed to the deck as an `auto` event,
  which is not a market frame and never moves `lastSeenAt`.
- A settled print at or under the current ceiling is a buy signal, never a
  level observation: that is exactly the accident the target exists to catch
  (a listing at roughly half the market level). The level only follows a price
  below the ceiling after it survives `AUTO_PRICE_REGIME_MS` (60 s) while the
  engine is able to act, which is how a genuine crash reprices the target.
- A level restored from the market snapshot is not trusted for a new order
  while it is older than `AUTO_PRICE_LEVEL_TRUST_MS` (5 min) and this process
  has not observed it yet: the snapshot may describe a market that has moved
  since, and buying against it would pay a smaller discount than the operator
  configured. The planner holds the buy (`auto-level-stale`) until one live
  observation folds in, which is at most one bucket. A restart a few seconds
  after shutdown keeps the level trusted. The runtime view exposes
  `autoLevelAt` (the level's own observation time, hydrated value included) so
  the deck can show an honest age.
- The frame being decided is always compared against the ceiling computed
  **before** that frame's observation, so one tick can never both trigger a
  buy and reprice the ceiling that triggered it.
- The level is persisted in the market snapshot and restored on boot; the
  tracker state is process-local otherwise.
- The derived ceiling is what the loot log records as the order's
  `targetPrice`, and it drives the `effectiveTargetPrice` runtime field and the
  `targetPrice` market tick, while `baseTargetPrice` carries the stored fallback.

Example:

```json
{
  "itemId": "6571aa39ca8bfef34adcd9e9",
  "targetPrice": 0.1,
  "autoPrice": true,
  "autoPriceDiscountPct": 40,
  "autoPriceCap": 0.25,
  "desiredQty": 10,
  "highStockThreshold": 20,
  "minAcceptableQty": 1
}
```

With a tracked level of 0.20 RLT the ceiling is 0.12 RLT; the cap only starts
binding once the level rises above 0.4167 RLT.

#### Market floor guard (`minMarketPrice`)

Optional and independent of auto price. It is the **lowest market level the
target may still buy at**: the worker compares the tracked market level against
it and, once the market has fallen under it, stops opening new orders
(`below-market-floor`). This prevents buying an item whose price trend has
already dropped past the operator's floor, even when a cheap listing appears
under the ceiling.

- The compared level is the **auto level** when `autoPrice` is on, and the
  **duration-weighted minute close** otherwise. It is never the raw best ask:
  a bait listing under the ceiling must not read as a market crash.
- `0` or `null` clears the guard, exactly like leaving the field empty; a
  negative price is rejected.
- Buying stops **strictly below** the floor. A market exactly at the floor is
  still allowed; the deck flags it as `AT FLOOR` and the runtime field
  `atMarketFloor` becomes true there.
- The guard also applies to a local re-arm fired from a fill, so a follow-up
  cannot slip past it.
- It is not a ceiling: the effective ceiling still comes from `targetPrice` or
  the auto rule. `minMarketPrice` only decides whether new buys are allowed at
  all. A target with a floor is skipped until the tracked level recovers above
  it.
- The runtime view exposes `minMarketPrice`, `marketLevel`, `atMarketFloor`
  and `belowMarketFloor`; the deck uses them for the card badge and the
  `AT FLOOR` fleet filter.

Example: `targetPrice = 0.0065`, `minMarketPrice = 0.008`. While the tracked
level is 0.009 the target trades normally; once it drops under 0.008, every
new order is skipped until the level climbs back above the floor.

#### `desiredQty`

Required. The base quantity per order, from 1 to 10,000.

- When available stock is at least `desiredQty`, the order requests `desiredQty` units, or `2 x desiredQty` when high stock triggers.
- When available stock is below `desiredQty`, this value does not trim the order. The partial branch uses all available stock if partial orders are enabled.
- It is not a daily target, a total purchase limit, or a balance limit. Every passing frame can start a new order, subject to the runtime gates.
- The final quantity is always clamped to 10,000.

#### `highStockThreshold`

Required. An integer from `desiredQty` to 1,000,000. It is the stock level that enables quantity doubling.

- If available stock is at least `highStockThreshold`, the order requests `2 x desiredQty`. The trigger is not `2 x threshold` and not `2 x stock`.
- The request is still capped by available stock and 10,000. With `desiredQty = 50`, `highStockThreshold = 60`, and stock = 70, the request is 100 but the final quantity is 70.
- The comparison uses the stock of the cheapest listing only, not the sum of all listings.
- Setting the threshold equal to `desiredQty` makes doubling active whenever a normal buy is possible.
- Setting it above the normal book size keeps doubling inactive.
- The runtime book changes after fills and new frames, so doubling can turn on and off between frames.
- When `desiredQty` is above 5,000, the doubled request is clamped to 10,000.

#### `minAcceptableQty`

Required. An integer from 1 to `desiredQty`. It is the lower bound for partial buys.

- It is evaluated only when available stock is below `desiredQty`.
- With partial orders enabled and available stock at or above `minAcceptableQty`, the order buys all available stock. It does not buy only `minAcceptableQty`.
- With available stock below `minAcceptableQty`, the frame is skipped with `stock-below-minimum`.
- It does not cap a normal order and does not affect high-stock doubling.
- Setting it equal to `desiredQty` effectively disables partial buys without touching `allowPartialOrder`.
- When `allowPartialOrder` is false, this field has no effect.
- Every partial order consumes one cooldown slot and one rate-limit slot, regardless of size, so a low minimum produces more small orders.

#### `allowPartialOrder`

Optional. Defaults to `true`. It controls whether the engine may buy below `desiredQty`.

- `true`: if available stock is at least `minAcceptableQty`, buy all available stock.
- `false`: any stock below `desiredQty` is skipped with `stock-below-minimum`, regardless of `minAcceptableQty`.
- It does not affect orders where available stock is at least `desiredQty`.

#### `active`

Optional. Defaults to `true`. It arms or disarms the target.

- `false`: `plan_order()` returns `inactive` before price and stock are evaluated. The market frame still updates charts and the runtime view, but no order is planned.
- Trading mode is separate from `active`. When the mode is `off`, it wins first and the plan is skipped, even if the target is active.
- Arming or disarming never deletes data. Deleting a target removes it from the list, but its product history and profit report remain.

#### Derived value: `maxSpendPerFill`

The **MAX SPEND PER FILL** value in the target form is a UI-only calculation. It is not sent to the worker and not stored in the database.

```text
maxSpendPerFill = targetPrice x desiredQty x 2 x (1 + totalPriceMarkupPct / 100)
actual cost = unitPrice x qty
```

- It represents the worst case: price at the ceiling, high-stock doubling active, and the marketplace taking the whole total-price headroom.
- The actual cost is always at most this value while the target is valid.
- Lowering `highStockThreshold` does not lower this value because the factor 2 is always included.
- The worker does not check the balance. If the balance is lower, the marketplace may reject the purchase and the target enters backoff.

### Fulfillment headroom: `totalPriceMarkupPct`

`totalPrice` in the `purchase-item` request is the ceiling the marketplace may spend to fill `totalCount` units. Sending exactly `unitPriceRaw x qty` leaves no room for the book to move between the market frame and the purchase, so the matching engine can only fill part of the request. The worker can inflate that ceiling by a percentage:

```text
totalPrice = round(unitPriceRaw x qty x (1 + totalPriceMarkupPct / 100))
```

- It is a **global runtime setting**, not a target field. Set it in **CONFIG → Runtime config → Total price markup (%)**, or send `PATCH /api/settings` with `{ "totalPriceMarkupPct": 10 }`.
- `0` (the default) sends the exact listing total and leaves the payload identical to the pre-feature request. Values are allowed from `0` to `100` with at most two decimals.
- At `10`, a listing total of `1.000000` RLT is sent as a `1.100000` RLT cap. This is what lets the marketplace complete the order instead of filling a partial slice.
- Only the request ceiling changes. `plan_order()`, the quantity, high-stock doubling, `targetPrice` and the early-rearm follow-ups are unchanged.
- The extra amount is headroom, not a surcharge: Rollercoin still matches from the cheapest listings. However, a deeper book can now fill at a higher unit price, so the actual fill may cost up to the marked-up cap and profit can be lower (or negative) than the target-price calculation suggests.
- A follow-up fired by the early-rearm path uses the same setting because it goes through the normal order submission path.
- The exact body sent is stored in the loot row (`rawEvents.purchaseRequest`), so the markup actually used on an order is auditable after the fact.

### Runtime gates

After `plan_order()` returns a `buy` plan, `src/engine/market.rs` still applies runtime gates before submission:

- `inflight` blocks a target that already has an order in progress.
- `blocked_until` blocks a target after a rejected purchase. Backoff starts at 5 seconds, then 10, 20, and 40 seconds.
- `delayPerOrder` applies a global cooldown between orders. A locally fired follow-up that extends a fill the engine has just booked skips it.
- `maxOrdersPerMinute` caps the number of orders per minute.
- A Rollercoin token must be available in `live` mode. `shadow` needs no session.

These gates never change the quantity. `plan_order()` remains the only component that decides it.

#### Early rearm after a fill

A fill frame reports how much of an order was actually matched. Instead of waiting for the next `marketplace_orders_update` frame to re-advertise the leftover stock, the worker re-plans the level as soon as the result lands and fires the next slice itself.

- The quantity comes from the normal planner, run against the units the level still holds, so every relationship between the three quantities is covered:
  - `got < sent` — a partial fill leaves the rest of the request on the book;
  - `sent < ready` — the request never covered the best level, and the rest of the level would otherwise wait one WS hop;
  - a full fill of the whole level — nothing is left, the planner returns `no-stock`, and nothing is fired.
- The bound is the local floor, not `stockAtTrigger - got`. The floor has every outstanding order reserved out of it, so a stale frame or an earlier follow-up can never buy the same units twice.
- It reuses the normal planner, so `targetPrice`, `minAcceptableQty` and `allowPartialOrder` still apply, and it never triggers high-stock doubling (a fill confirms what was taken; it is not a new signal). A slice below `minAcceptableQty` is left alone.
- It skips the `delayPerOrder` cooldown because it extends a fill the engine has just booked, but it still consumes a rate slot and obeys `inflight`, `blocked_until` and the session gate.
- A rejected follow-up is recorded as a failed order but does **not** trip the backoff, so a wrong guess costs one attempt instead of freezing the target for up to a minute.

Because market frames are not versioned, a frame generated before the purchase was applied can still arrive afterwards with the old, deeper book. For `RECONCILE_WINDOW_MS` (1.5 s) the worker therefore treats its local remainder as a floor: a frame may lower it but never raise it. The window opens when the order is **submitted** — not when its fill lands — so the units a request commits cannot be ordered a second time in the gap between the HTTP response and the result frame. Within it, a fill returns only the units upstream did not take, and a result that obtained nothing returns the whole request, so the ledger stays a single consistent number. The frame gets authority back as soon as the window closes, its best price moves to another level, it shows a fuller level than the one that was bought from, it shows at most the floor, or its `totalCount` has dropped by at least what was bought. A result that arrives after the window closed is still booked, but it cannot reopen the window or rearm: the feed has been authoritative for longer than the window, so rebuilding a floor from the old trigger would only resurrect stock that is gone.

Each tick carries both numbers — `stock` is the raw upstream depth, `effectiveStock` is what the decision used, and `reconciling` marks the window — while the snapshot persists the raw value. Target cards show a dashed `RECON` chip while the window is open, with a tooltip naming the market's stock and the local remainder the engine is actually using, and the card's `HOT` state is computed from `effectiveStock`, so the deck never advertises a buy the engine would refuse.

### Trading modes

A single `mode` setting replaces the old independent `paused` and `dryRun` flags. The two booleans could express four states, but paused-with-dry-run behaved exactly like paused alone, so only three states carried information.

A fresh database is created in `shadow`. The first live order requires a deliberate `shadow → live` transition in the deck (or `POST /api/control` with `{"action":"live"}`), so setup alone can never arm trading.

| `mode` | Plans | Token | Cooldown + rate slot | Sends | Keepalive probe |
| --- | --- | --- | --- | --- | --- |
| `off` | no | not needed | **not spent** | no | stopped |
| `shadow` | yes | not needed | **spent** | no (broadcasts `dry`) | running |
| `live` | yes | required | spent | yes | running |

- `off` short-circuits inside `plan_order()` before price and stock are read, so a stopped worker costs nothing and its first live order after resuming is not delayed by burnt cooldown.
- `shadow` deliberately spends cooldown and the per-minute budget. That is what makes it an honest rehearsal: it reproduces the pacing of live trading instead of reporting an optimistic throughput.
- While `off`, the scan log and the `hot` flag still report the decision the engine *would* have made (`price-above-target`, `stock-below-minimum`, and so on). They never fake the reason as `paused`.
- Arming `live` from `off` is refused: the transition has to pass through `shadow` first. `POST /api/control` accepts `off`, `shadow`, and `live`; the header button stops live trading and resumes into `shadow`.
- A backup never stores the trading mode. Restoring a portable `.json` backup — or downloading/restoring a `.db` snapshot — always lands the worker in `shadow`, even when the file was written by an armed worker or hand-edited to say `live`. Use the runtime panel to arm the new worker deliberately.
- Auto target settings are part of the portable target row (`autoPrice`, `autoPriceDiscountPct`, `autoPriceCap`), so a restore keeps the rule. The tracked level itself is runtime state stored in the market snapshot; a fresh worker starts from its newest stored close.
- `dryRun` and `paused` are still accepted as input aliases and are still echoed as read-only mirrors, so an older deck, script, or backup keeps working. `mode` always wins when both are present.

### Worked example

Example with `targetPrice = 0.012`, `desiredQty = 50`, `highStockThreshold = 100`, `minAcceptableQty = 5`, and partial orders enabled:

| Cheapest price | Stock | Decision |
| --- | --- | --- |
| 0.0115 | 60 | buy 50 |
| 0.0115 | 120 | buy 100 because high-stock mode is active |
| 0.0115 | 40 | buy 40 because partial orders are enabled |
| 0.0115 | 4 | skip `stock-below-minimum` |
| 0.0125 | 500 | skip `price-above-target` |
| 0.0120 | 100 | buy 100 because a price exactly at the target still passes |

With `allowPartialOrder = false`, the stock 40 row would be skipped with `stock-below-minimum`.

### Reason codes

| Reason | Meaning |
| --- | --- |
| `paused` | Trading mode is `off` |
| `inactive` | Target is disarmed |
| `below-market-floor` | Tracked market level is under `minMarketPrice` |
| `auto-level-stale` | Auto ceiling leans on a hydrated level this process has not observed yet (and the snapshot is older than 5 min) |
| `invalid-price` | Market frame price is invalid or less than or equal to 0 |
| `no-stock` | Order book is empty or stock is below 1 |
| `price-above-target` | Cheapest price is above `targetPrice` by more than `1e-9` |
| `stock-below-minimum` | Stock does not meet the partial-order condition |

### Tuning examples

| Goal | `desiredQty` | `highStockThreshold` | `minAcceptableQty` | Partial |
| --- | --- | --- | --- | --- |
| Conservative sniping | 10 | 20 | 1 | enabled |
| Bulk buying on a thick book | 50 | 100 | 5 | enabled |
| Full lots only | 50 | 100 | 50 | disabled |
| Avoid tiny partials | 20 | 40 | 10 | enabled |

### Code map

| Part | Location |
| --- | --- |
| Pure buy decision | `plan_order()` in `src/rules.rs` |
| Fulfillment headroom | `apply_total_price_markup()` in `src/rules.rs`, used by `PurchaseRequest::payload()` in `src/api/types.rs` |
| Target validation | `validate_target()` in `src/validation/target.rs` |
| Runtime gates and order submission | `handle_frame()` / `handle_market()` in `src/engine/market.rs`, `place_order()` in `src/engine/order.rs` |
| Purchase result handling | `on_purchase_result()` in `src/engine/result.rs` |

## Development

```bash
bun run dev        # cargo run in debug mode on 8787 and Vite on 5173
bun run dev:ui     # Vite through Node, needs a separate backend
cargo run          # backend only, serves dist/
bun run test       # cargo test and bun test
bun run format     # cargo fmt
bun run lint       # cargo clippy
bun run diagnose:ws
```

`bun run dev` does not run a build. Open `http://127.0.0.1:5173` for the live-reload UI. Do not run `dev` and `start` at the same time because both use port 8787.

Main structure:

```text
src/            Rust backend (engine, rules, gateway, store, server)
ui/             React and Vite deck
tests/          backend integration tests
public/         static assets and fonts
dist/           UI build output
scripts/        development orchestration
```

Backend modules you will touch most often (each module is a directory with one
responsibility per file; most files stay under 500 lines):

| Responsibility | Module |
| --- | --- |
| Order matching and execution | `src/engine/` |
| Pure buy rules | `src/rules.rs` |
| Market WebSocket feed | `src/gateway/` |
| SQLite state and history | `src/store/` |
| SQLite bootstrap, schema, migrations, read-only replica | `src/db/` |
| HTTP and WebSocket control plane | `src/server/` |
| Upstream HTTP client | `src/api/` |
| Trend and depth model | `src/trend/`, `src/depth.rs` |
| Item activity ranking and name resolution | `src/item_activity/` |
| Validation | `src/validation/` |

Backend tests use temporary directories and random ports, so they need no account or network access. UI tests live in `ui/test/`.

The **Arcana** font is free for personal use only. For commercial distribution, buy a license from the author. **Chakra Petch** and **JetBrains Mono** are licensed under the OFL.

---

Credit: https://github.com/n0paleon

Not affiliated with Rollercoin. Use at your own risk and follow the Terms of Service.
