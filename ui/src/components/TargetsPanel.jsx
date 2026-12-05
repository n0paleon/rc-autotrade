import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./ModalShell.jsx";
import { TrendChip } from "./TrendPanel.jsx";
import { copyText } from "./Modals.jsx";
import { CollapseToggle } from "./CollapseToggle.jsx";
import { FilterBar } from "./FilterBar.jsx";
import { SortPicker } from "./SortControl.jsx";
import { useCollapsed, useMediaQuery, useStoredChoice } from "../lib/hooks.js";
import { useTableView } from "../lib/use-table-view.js";
import { AUTO_PRICE_DEFAULT_DISCOUNT_PCT, autoLevelStale } from "../lib/auto-price.js";
import { countTargetsByStatus, filterTargets } from "../lib/targets.js";
import {
  FLEET_EXAMPLES,
  FLEET_FIELDS,
  FLEET_SORT_COLUMNS,
  filterRows,
  prepareFleetView,
  sortRows,
  viewSort
} from "../lib/table-view.js";
import {
  cardState,
  drawPixelAvatar,
  effectiveTargetPrice,
  fixedPrice,
  formatInt,
  formatSignedRlt,
  formatSignedShortRlt,
  isRecent,
  itemTypeLabel,
  itemTypeOf,
  ITEM_TYPE_ORDER,
  lastText,
  marketFloorState,
  marketplaceUrl,
  relTime,
  runtimeEffectiveStock,
  runtimeHot,
  runtimeReconciling,
  shortId,
  stateLabel,
  successStats,
  targetAtMarketFloor,
  trimPrice
} from "../lib/format.js";
import { percentText, profitClass } from "../lib/report.js";

// Recharts is the single largest dependency and every target card mounts a
// price chart. Loading the chart bundle on demand keeps the first paint (and
// the login screen) free of it; the placeholders reserve the same space so
// nothing jumps when the chunk lands.
const PriceChart = lazy(() => import("./PriceChart.jsx"));

const TARGET_BATCH_MOBILE = 8;
const TARGET_BATCH_DESKTOP = 12;

function ChartSkeleton({ className = "h-[112px]" }) {
  return <div className={`skeleton border-2 border-line ${className}`} aria-hidden="true" />;
}

/**
 * Compact auto-pricing marker for the card target block: it reports the rule
 * (AUTO −discount%) and, while the worker has not confirmed the adopted level
 * yet, flags the ceiling as provisional. Both chips reuse the card's existing
 * `tag` vocabulary (tiny mono type) so they stay readable at phone density.
 */
function AutoPriceTag({ discountPct, pending }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      <span
        className="tag text-gold"
        title={`Auto target price: the ceiling tracks the market level ${trimPrice(discountPct)}% below it.`}
      >
        AUTO <b className="text-gold">-{trimPrice(discountPct)}%</b>
      </span>
      {pending ? (
        <span
          className="tag text-warn"
          title="Waiting for the new market level to be confirmed before the ceiling is repriced."
        >
          <b className="text-warn">REPRICE?</b>
        </span>
      ) : null}
    </span>
  );
}

/**
 * Market-floor warning for the card target block: the worker pauses new buys
 * because the tracked level reached (or broke) the operator's minimum price.
 * Reuses the `tag` vocabulary of the auto-price chips so it stays readable at
 * phone density; the tooltip carries the reason.
 */
function FloorTag({ below, level, min }) {
  // A runtime with the boolean but no numbers (unlikely, but the guards are
  // independent fields) still needs a reason rather than a fake "—" floor.
  const title =
    min === null || level === null
      ? "Buying is paused because the tracked market level reached the minimum price allowed for this target."
      : below
        ? `Market level ${trimPrice(level)} is below the ${trimPrice(min)} RLT floor — new buys are paused.`
        : `Market level ${trimPrice(level)} reached the ${trimPrice(min)} RLT floor — buying stops below it.`;
  return (
    <span className={`tag ${below ? "text-danger" : "text-warn"}`} title={title}>
      {below ? "BELOW FLOOR" : "FLOOR"}
    </span>
  );
}

function TargetPriceChart({ history, targetPrice, itemId, request, label }) {
  return (
    <Suspense fallback={<ChartSkeleton />}>
      <PriceChart
        history={history}
        targetPrice={targetPrice}
        itemId={itemId}
        request={request}
        label={label}
      />
    </Suspense>
  );
}

const TargetCard = memo(function TargetCard({ config, product, onEdit, onDelete, onToggle, notify, request, compact = false }) {
  const canvasRef = useRef(null);
  const [toggling, setToggling] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const runtime = config.runtime || {};
  const state = cardState(config);
  const [statePulse, setStatePulse] = useState(0);
  const previousState = useRef(state);
  useEffect(() => {
    if (previousState.current === state) return;
    previousState.current = state;
    setStatePulse((value) => value + 1);
  }, [state]);
  // A shadow signal is the deck's most frequent "something happened" moment, so
  // it gets one short flash on the card that produced it instead of a toast.
  // Keyed on the result timestamp: every new dry result is a new flash, and the
  // flag clears itself so the next signal can re-run the same animation.
  const [signalFlash, setSignalFlash] = useState(false);
  const lastSignalAt = useRef(0);
  useEffect(() => {
    const result = runtime.lastResult;
    if (result?.status !== "dry" || !result.at || result.at === lastSignalAt.current) return;
    lastSignalAt.current = result.at;
    setSignalFlash(true);
    const timer = setTimeout(() => setSignalFlash(false), 900);
    return () => clearTimeout(timer);
  }, [runtime.lastResult]);
  // Read from the persistent report row when present; runtime counters are a
  // process-local fallback for a target that has no report row yet.
  const stats = successStats(config, product);
  const productProfit = Number(product?.profitRlt) || 0;
  const productFills = Number(product?.fills) || 0;
  const productQty = Number(product?.qty) || 0;
  const productMargin = product?.marginPct;
  const label = config.label || runtime.label || `ITEM ${shortId(config.itemId)}`;
  const itemType = itemTypeOf(config);
  const hot = runtimeHot(config);
  const reconciling = runtimeReconciling(config);
  const effectiveStock = runtimeEffectiveStock(config);
  const winRate = stats.winRate;
  const rangeMin = Number.isFinite(runtime.allowedPriceMin) ? trimPrice(runtime.allowedPriceMin) : null;
  const rangeMax = Number.isFinite(runtime.allowedPriceMax) ? trimPrice(runtime.allowedPriceMax) : null;
  const hasRange = rangeMin !== null || rangeMax !== null;
  const targetPrice = Number(config.targetPrice);
  // The card reports the ceiling the worker actually decides against. In auto
  // mode that is the derived price; the stored targetPrice stays the fallback
  // and is shown as BASE so the operator can see both figures.
  const effectiveTarget = effectiveTargetPrice(config);
  const autoOn = Boolean(config.autoPrice);
  const autoDiscount = Number(config.autoPriceDiscountPct);
  const autoDiscountPct =
    config.autoPriceDiscountPct == null || !Number.isFinite(autoDiscount)
      ? AUTO_PRICE_DEFAULT_DISCOUNT_PCT
      : autoDiscount;
  const autoLevel = Number.isFinite(runtime.autoLevel) ? runtime.autoLevel : null;
  const autoPending = autoOn && Boolean(runtime.autoPending);
  // The worker keeps the level fresh on the clock, but it can still only
  // describe the last live frame. A quote the feed has not refreshed for a few
  // minutes gets a marker instead of silently looking current.
  const levelStale = autoOn && autoLevel !== null && autoLevelStale(runtime);
  const quoteStale = runtime.stale === true || autoLevelStale(runtime);
  const levelAgeAt = Number.isFinite(runtime.lastSeenAt) ? runtime.lastSeenAt : runtime.seenAt;
  // Optional market-floor guard. The worker echoes the policy and the tracked
  // level with every frame; `targetAtMarketFloor` is the same helper the status
  // filter and chip count use, so the badge cannot disagree with them.
  const floor = marketFloorState(config);
  const atFloor = targetAtMarketFloor(config);
  const belowFloor = atFloor && runtime.belowMarketFloor === true;

  const marketPrice = Number.isFinite(runtime.lastPrice) ? runtime.lastPrice : null;
  const previousMarketPrice = useRef(marketPrice);
  const [marketMove, setMarketMove] = useState(null);
  useEffect(() => {
    const previous = previousMarketPrice.current;
    previousMarketPrice.current = marketPrice;
    if (marketPrice === null || previous === null || marketPrice === previous) return;
    setMarketMove((last) => ({
      dir: marketPrice > previous ? "up" : "down",
      delta: marketPrice - previous,
      tick: (last?.tick || 0) + 1
    }));
  }, [marketPrice]);

  useEffect(() => {
    drawPixelAvatar(canvasRef.current, config.itemId, config.rarityColor);
  }, [config.itemId, config.rarityColor]);

  const rateColor = winRate == null ? "" : winRate >= 80 ? "text-signal" : winRate >= 50 ? "text-gold" : "text-danger";
  const rateBar = winRate == null ? "" : winRate >= 80 ? "bg-signal" : winRate >= 50 ? "bg-gold" : "bg-danger";
  const lastWin = runtime.lastResult?.status === "filled" && isRecent(runtime.lastResult.at, 10_000);
  const lastError = runtime.lastResult?.status === "rejected" && isRecent(runtime.lastResult.at, 12_000);

  return (
    <article
      className={`target-card group overflow-hidden ${compact ? "target-card-compact" : ""}`}
      data-state={state}
      data-signal={signalFlash ? "true" : undefined}
      data-type={itemType}
      data-item-id={config.itemId}
      data-expanded={expanded ? "true" : undefined}
      aria-label={`${label}, ${stateLabel(state)}`}
    >
      <span
        className={`absolute inset-y-0 left-0 w-1.5 border-r-2 border-[#05030f] bg-line-strong group-data-[state=hot]:bg-gold group-data-[state=buying]:bg-info group-data-[state=filled]:bg-signal group-data-[state=error]:bg-danger group-data-[state=off]:bg-faint ${state === "hot" ? "hot-edge" : ""}`}
        aria-hidden="true"
      />

      <div className="flex items-start gap-3">
        <canvas
          ref={canvasRef}
          className="item-avatar h-12 w-12 shrink-0 bg-night-950 max-[359px]:hidden"
          width="8"
          height="8"
          aria-hidden="true"
          style={config.rarityColor ? { "--rarity": `#${config.rarityColor}` } : undefined}
        />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="product-title line-clamp-2 min-w-0 text-[14px] leading-tight text-ink" title={label}>{label}</h3>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="type-badge shrink-0" data-type={itemType} title="Marketplace item type">{itemTypeLabel(itemType)}</span>
            <button
              className="tap-pad -my-1 inline-flex min-h-6 items-center gap-1 whitespace-nowrap py-1 font-mono text-[12px] text-muted transition-colors hover:text-gold max-sm:min-h-9"
              type="button"
              title="Copy item ID"
              aria-label={`Copy item id ${config.itemId}`}
              onClick={async () => {
                const ok = await copyText(config.itemId);
                notify(ok ? "info" : "error", ok ? "ITEM ID COPIED" : "COPY FAILED", config.itemId);
              }}
            >
              <code>{shortId(config.itemId)}</code>
              <Icon name="i-copy" className="h-3 w-3" />
            </button>
            {reconciling ? (
              <span
                className="recon-chip shrink-0"
                title={
                  Number.isFinite(runtime.lastStock) && effectiveStock !== null
                    ? `Reconciling a recent order: the market still shows ${formatInt(runtime.lastStock)}, but orders use the local remainder (${formatInt(effectiveStock)}) until the window closes.`
                    : "Reconciling a recent order: orders do not trust the market stock until the window closes."
                }
              >
                RECON
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <span key={statePulse} className={`state-chip${statePulse ? " state-chip-pulse" : ""}`} data-state={state}>{stateLabel(state)}</span>
          <label className="arm-toggle relative -m-2 inline-flex cursor-pointer items-center p-2" title="Arm or disarm this target">
            <input
              type="checkbox"
              className="peer sr-only"
              aria-label={`Arm ${label}`}
              checked={Boolean(config.active)}
              disabled={toggling}
              onChange={async (event) => {
                setToggling(true);
                try {
                  await onToggle(config, event.target.checked);
                } finally {
                  setToggling(false);
                }
              }}
            />
            <span className="switch" aria-hidden="true" />
          </label>
        </div>
      </div>

      {compact && !expanded ? (
        <div className="grid grid-cols-3 gap-[2px] border-2 border-line bg-line max-[359px]:grid-cols-2">
          <div className="bg-night-900/70 px-2 py-1.5">
            <span className="label">Market</span>
            <p className={`mt-0.5 font-mono text-[15px] font-bold leading-none tabular-nums ${hot ? "text-gold" : "text-info"}`}>
              {Number.isFinite(runtime.lastPrice) ? fixedPrice(runtime.lastPrice) : "—"}
            </p>
          </div>
          <div className="bg-night-900/70 px-2 py-1.5">
            <span className="label">Target</span>
            <p className="mt-0.5 font-mono text-[15px] font-bold leading-none tabular-nums text-gold">
              {fixedPrice(effectiveTarget)}
            </p>
            {autoOn || atFloor ? (
              <div className="mt-1 flex flex-wrap items-center gap-1">
                {autoOn ? <AutoPriceTag discountPct={autoDiscountPct} pending={autoPending} /> : null}
                {atFloor ? <FloorTag below={belowFloor} level={floor.level} min={floor.min} /> : null}
              </div>
            ) : null}
            {autoOn && autoLevel !== null ? (
              <p
                className={`mt-0.5 truncate font-mono text-[10px] uppercase tracking-[0.04em] ${levelStale ? "text-warn" : "text-faint"}`}
                title={
                  levelStale
                    ? `No live market frame for this item since ${relTime(levelAgeAt)} — the level may be behind the market.`
                    : undefined
                }
              >
                LEVEL {trimPrice(autoLevel)}
                {levelStale ? ` · ${relTime(levelAgeAt)}` : ""}
              </p>
            ) : null}
            {floor.min !== null ? (
              <p
                className={`mt-0.5 truncate font-mono text-[10px] uppercase tracking-[0.04em] ${atFloor ? "text-warn" : "text-faint"}`}
                title="Minimum market level allowed before the worker pauses new buys."
              >
                MIN {trimPrice(floor.min)}
              </p>
            ) : null}
          </div>
          <div className="bg-night-900/70 px-2 py-1.5 max-[359px]:col-span-2">
            <span className="label">Profit</span>
            {/* Two decimals in the compact row: the six-decimal figure is wider
                than a third of a phone card and wrapped between the fraction
                and its last digits. The full value stays in the title. */}
            <p
              className={`mt-0.5 whitespace-nowrap font-mono text-[15px] font-bold leading-none tabular-nums ${profitClass(productProfit)}`}
              title={`${formatSignedRlt(productProfit)} RLT all time`}
            >
              {formatSignedShortRlt(productProfit)}
            </p>
          </div>
        </div>
      ) : null}

      {compact ? (
        <button
          className="target-expand"
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? `Hide details for ${label}` : `Show details for ${label}`}
          onClick={() => setExpanded((value) => !value)}
        >
          <span>{expanded ? "Hide details" : "Price chart & fills"}</span>
          <Icon name="i-chevron" className={`h-3 w-3 chevron${expanded ? " rotate-90" : ""}`} />
        </button>
      ) : null}

      {!compact || expanded ? (
        <div className="target-details">
      <TrendChip trend={runtime.trend} />

      <div className="grid grid-cols-2 gap-[2px] border-2 border-line bg-line">
        <div className="bg-info/5 px-2.5 py-2 sm:px-3">
          <div
            className="flex items-center gap-1"
            title={
              marketMove
                ? `Last frame moved ${marketMove.dir === "up" ? "up" : "down"} ${fixedPrice(Math.abs(marketMove.delta))} RLT.`
                : "Waiting for this item's next market frame."
            }
          >
            <span className="label">Market</span>
            {marketMove ? (
              <span key={marketMove.tick} className="price-tick" data-dir={marketMove.dir}>
                <Icon name={marketMove.dir === "up" ? "i-caret-up" : "i-caret-down"} className="h-2.5 w-2.5" />
                <span className="sr-only">{`Price ${marketMove.dir} ${fixedPrice(Math.abs(marketMove.delta))} since the previous frame.`}</span>
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 flex items-baseline gap-1">
            <strong className={`font-mono text-[18px] font-bold leading-none tabular-nums min-[360px]:text-[20px] ${hot ? "text-gold" : "text-info"}`}>
              {Number.isFinite(runtime.lastPrice) ? fixedPrice(runtime.lastPrice) : "—"}
            </strong>
            <span className="font-mono text-label text-faint">RLT</span>
            {quoteStale && Number.isFinite(runtime.seenAt) ? (
              <span
                className="ml-auto font-mono text-micro uppercase tracking-[0.08em] text-warn"
                title={`Last live market frame ${relTime(runtime.seenAt)} — waiting for a new one before the quote and the level can move again`}
              >
                stale
              </span>
            ) : null}
          </div>
        </div>
        <div
          className="bg-gold/5 px-2.5 py-2 sm:px-3"
          title={
            autoOn
              ? "Effective ceiling derived from the tracked market level and discount; falls back to the base target price until a level is known."
              : "Maximum price per item. Orders are sent only when the cheapest listing is at or below it."
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="label">Target</span>
            {autoOn || atFloor ? (
              <span className="flex flex-wrap items-center gap-1">
                {autoOn ? <AutoPriceTag discountPct={autoDiscountPct} pending={autoPending} /> : null}
                {atFloor ? <FloorTag below={belowFloor} level={floor.level} min={floor.min} /> : null}
              </span>
            ) : null}
          </div>
          <div className="mt-0.5 flex items-baseline gap-1">
            <strong className="target-price font-mono text-[18px] font-bold leading-none tabular-nums text-gold min-[360px]:text-[20px]">
              {fixedPrice(effectiveTarget)}
            </strong>
            <span className="font-mono text-[12px] text-faint">RLT</span>
          </div>
          {autoOn || floor.min !== null ? (
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 font-mono text-[11px] uppercase tracking-[0.06em] text-faint">
              {autoOn ? (
                <span>
                  LEVEL{" "}
                  {autoLevel !== null ? (
                    <b className="text-info">{trimPrice(autoLevel)}</b>
                  ) : (
                    <b className="text-ink-dim">—</b>
                  )}
                  {levelStale ? (
                    <b
                      className="ml-1 text-warn"
                      title={`No live market frame for this item since ${relTime(levelAgeAt)} — the level may be behind the market.`}
                    >
                      · {relTime(levelAgeAt)}
                    </b>
                  ) : null}
                </span>
              ) : null}
              {autoOn ? (
                <span>
                  BASE <b className="text-ink-dim">{trimPrice(targetPrice)}</b>
                </span>
              ) : null}
              {floor.min !== null ? (
                <span
                  title={
                    atFloor
                      ? "Tracked market level reached this minimum — the worker pauses new buys."
                      : "Minimum market level allowed before the worker pauses new buys."
                  }
                >
                  MIN <b className={atFloor ? "text-warn" : "text-ink-dim"}>{trimPrice(floor.min)}</b>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        <div
          className="col-span-2 flex items-center justify-between gap-3 bg-gold/5 px-2.5 py-2 sm:px-3"
          title="All-time profit for this product: (target price − buy price) × qty. Persisted across worker restarts and loot-log rotation."
        >
          <div className="min-w-0">
            <span className="label">Profit · all time</span>
            <div className="mt-0.5 flex items-baseline gap-1">
              <strong className={`font-mono text-[18px] font-bold leading-none tabular-nums min-[360px]:text-[20px] ${profitClass(productProfit)}`}>
                {formatSignedRlt(productProfit)}
              </strong>
              <span className="font-mono text-[12px] text-faint">RLT</span>
            </div>
          </div>
          <div className="shrink-0 text-right font-mono text-[12px] uppercase leading-relaxed tracking-[0.08em] text-faint">
            <p>{formatInt(productFills)} fills · {formatInt(productQty)} qty</p>
            <p className="mt-0.5">{percentText(productMargin)} margin</p>
          </div>
        </div>
      </div>

      <div
        className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-2 border-dashed border-line/80 px-2.5 py-1.5"
        title={
          runtime.allowedAt
            ? `Allowed price band from the marketplace frame · updated ${relTime(runtime.allowedAt)}`
            : "The worker has not received an allowed price band for this item yet."
        }
      >
        <span className="label">Allowed range</span>
        {hasRange ? (
          <span className="flex items-baseline gap-1 font-mono text-[12px] tabular-nums text-ink-dim">
            <b className="text-info">{rangeMin ?? "—"}</b>
            <span className="text-faint">–</span>
            <b className="text-pink">{rangeMax ?? "—"}</b>
            <span className="text-[12px] uppercase tracking-wide text-faint">RLT</span>
          </span>
        ) : (
          <span className="font-mono text-[12px] uppercase tracking-wide text-faint">Waiting for frame</span>
        )}
      </div>

      <TargetPriceChart
        history={runtime.history || []}
        targetPrice={effectiveTarget}
        itemId={config.itemId}
        request={request}
        label={label}
      />

      <div
        className="space-y-1.5"
        title="Winrate: fills with non-negative profit (zero included) divided by completed attempts. It comes from the persistent profit report for this target."
      >
        <div className="flex items-center justify-between gap-2">
          <span className="label">Winrate</span>
          <span className={`font-mono text-[13px] font-bold tabular-nums ${rateColor}`}>
            {winRate == null ? "—" : `${winRate}%`}
          </span>
        </div>
        <div className="meter">
          <i className={rateBar} style={{ "--meter-value": `${winRate ?? 0}%` }} />
        </div>
        <div className="flex items-center justify-between gap-2 font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
          <span>{stats.completed ? `${formatInt(stats.wins)} won · ${formatInt(stats.failures)} failed` : "No completed orders"}</span>
          <span className="tabular-nums">{stats.wins}/{stats.completed}</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <span className="tag">QTY <b>{formatInt(config.desiredQty)}</b></span>
        <span className="tag">HIGH <b>{formatInt(config.highStockThreshold)}</b></span>
        <span className="tag">MIN <b>{formatInt(config.minAcceptableQty)}</b></span>
        <span className="tag">MAX <b>{fixedPrice(effectiveTarget * config.desiredQty * 2)}</b></span>
      </div>

      <div className="mt-auto flex items-end justify-between gap-3 border-t-2 border-line pt-2.5">
        <span
          className={`min-w-0 truncate font-mono text-[12px] uppercase tracking-[0.08em] ${
            lastWin ? "text-signal" : lastError ? "text-danger" : "text-faint"
          }`}
        >
          {lastText(config)}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <a
            className="icon-btn h-10 w-10 sm:h-8 sm:w-8"
            href={marketplaceUrl(itemType, config.itemId)}
            target="_blank"
            rel="noopener noreferrer"
            title="Open on Rollercoin marketplace"
            aria-label={`Open ${label} on the Rollercoin marketplace`}
          >
            <Icon name="i-external" className="h-3.5 w-3.5" />
          </a>
          <button className="icon-btn h-10 w-10 sm:h-8 sm:w-8" type="button" aria-label="Edit target" title="Edit target" onClick={() => onEdit(config)}>
            <Icon name="i-edit" className="h-3.5 w-3.5" />
          </button>
          <button className="icon-btn icon-btn-danger h-10 w-10 sm:h-8 sm:w-8" type="button" aria-label="Delete target" title="Delete target" onClick={() => onDelete(config)}>
            <Icon name="i-trash" className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
        </div>
      ) : null}
    </article>
  );
});

export function TargetsPanel({ configs, reportByItem, search, typeFilter, statusFilter, onSearch, onTypeFilter, onStatusFilter, onAdd, onEdit, onDelete, onToggle, notify, request, tableFilters, setTableFilter }) {
  const [collapsed, setCollapsed] = useCollapsed("target-fleet");
  const panelRef = useRef(null);
  const compact = useMediaQuery("(max-width: 1023px)");
  // Display density is a per-browser preference, like a collapsed panel: an
  // operator who runs a 60-target fleet wants the dense board on every visit.
  const [density, setDensity] = useStoredChoice("targets-density", "full", ["full", "compact"]);
  const dense = density === "compact";
  const batch = compact ? TARGET_BATCH_MOBILE : TARGET_BATCH_DESKTOP;
  const [limit, setLimit] = useState(batch);
  const table = useTableView({
    table: "target-fleet",
    saved: tableFilters?.["target-fleet"],
    fields: FLEET_FIELDS,
    setTableFilter
  });
  const sort = viewSort(table.view);
  const ruleActive = table.view.expression !== "";

  // Cards keep the original config object (and its memoisation); filtering and
  // sorting read an enriched view that adds the effective ceiling, the joined
  // profit report and its winrate.
  const fleetRows = useMemo(
    () =>
      configs.map((config) => ({
        config,
        view: prepareFleetView(
          config,
          reportByItem?.[String(config.itemId).toLowerCase()]
        )
      })),
    [configs, reportByItem]
  );
  const legacyMatched = useMemo(
    () =>
      filterTargets(
        fleetRows.map((row) => row.view),
        { search, typeFilter, statusFilter }
      ),
    [fleetRows, search, typeFilter, statusFilter]
  );
  const sortedRows = useMemo(() => {
    const matched = new Set(legacyMatched.map((view) => view.itemId));
    const rows = fleetRows.filter((row) => matched.has(row.config.itemId));
    const filtered = filterRows(rows, table.program, (row) => row.view);
    return sortRows(filtered, sort, FLEET_SORT_COLUMNS, (row) => row.view);
  }, [fleetRows, legacyMatched, sort?.key, sort?.dir, table.program]);

  // Searching, switching a filter, applying a rule or sorting restarts from
  // the top of the list.
  useEffect(() => {
    setLimit(batch);
  }, [batch, search, typeFilter, statusFilter, table.view.expression, sort?.key, sort?.dir]);

  const hasQuery = search.trim() !== "";
  const counts = configs.reduce((tally, config) => {
    const type = itemTypeOf(config);
    tally[type] = (tally[type] || 0) + 1;
    return tally;
  }, {});
  const statusCounts = countTargetsByStatus(configs);
  const visible = sortedRows.slice(0, limit);
  const hidden = sortedRows.length - visible.length;
  const statusWord =
    statusFilter === "active"
      ? "active "
      : statusFilter === "inactive"
        ? "inactive "
        : statusFilter === "floor"
          ? "at-floor "
          : "";
  // Empty states name the filter that emptied the list, so "no matches" never
  // leaves the operator guessing whether the fleet is empty or just filtered.
  const statusOnly = !hasQuery && typeFilter === "all";
  const emptyTitle =
    ruleActive && sortedRows.length === 0
      ? "No targets match the rule"
      : statusOnly && statusFilter === "active"
        ? "No active targets"
        : statusOnly && statusFilter === "inactive"
          ? "No inactive targets"
          : statusOnly && statusFilter === "floor"
            ? "No targets at floor"
            : "No matches";
  const emptyNote =
    ruleActive && sortedRows.length === 0
      ? `The rule matched none of the ${formatInt(configs.length)} targets. Clear it or widen one of its conditions.`
      : hasQuery
        ? `Nothing matches “${search}”. Try another label or item ID.`
        : typeFilter !== "all"
          ? `No ${statusWord}targets of type “${itemTypeLabel(typeFilter)}” are deployed.`
          : statusFilter === "active"
            ? "Every target is parked — arm one with its toggle to put it back to work."
            : statusFilter === "inactive"
              ? "Every target is armed — flip a card's toggle to park it here."
              : statusFilter === "floor"
                ? "No target has reached its minimum market price — every tracked level is still above its floor."
                : "No targets match the current filters.";


  return (
    <section
      ref={panelRef}
      className={`panel min-w-0 max-lg:order-2 lg:col-start-1 lg:row-start-3 ${collapsed ? "panel-collapsed" : ""}`}
      data-accent="cyan"
    >
      <div className="panel-head flex-wrap gap-y-2">
        <h2 id="target-fleet-title" tabIndex={-1} className="panel-title order-1 min-w-0 grow">
          <Icon name="i-target" className="h-4 w-4 text-info" />
          Target fleet
          <span className="border-2 border-[#05030f] bg-info px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#001a24]">
            {configs.length}
          </span>
        </h2>
        <div className="order-2 shrink-0 sm:order-3">
          <CollapseToggle
            expanded={!collapsed}
            label="target fleet"
            panelRef={panelRef}
            controls="target-fleet-body"
            onToggle={() => setCollapsed((value) => !value)}
          />
        </div>
        <div className={`order-3 flex w-full items-center gap-2 sm:order-2 sm:w-auto ${collapsed ? "hidden" : ""}`}>
          <div
            className="hidden items-center gap-0.5 border-2 border-line bg-night-950 p-0.5 sm:inline-flex"
            role="group"
            aria-label="Target card density"
          >
            <button
              className={`seg-tab px-2 ${dense ? "text-faint hover:bg-night-850 hover:text-ink-dim" : "bg-gold font-bold text-[#1a1000]"}`}
              type="button"
              aria-pressed={!dense}
              title="Full cards: price chart and stats on every target"
              onClick={() => setDensity("full")}
            >
              Full
            </button>
            <button
              className={`seg-tab px-2 ${dense ? "bg-gold font-bold text-[#1a1000]" : "text-faint hover:bg-night-850 hover:text-ink-dim"}`}
              type="button"
              aria-pressed={dense}
              title="Compact cards: price and target only, chart on demand"
              onClick={() => setDensity("compact")}
            >
              Compact
            </button>
          </div>
          <div className="relative min-w-0 flex-1 sm:w-52 sm:flex-none">
            <Icon name="i-search" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
            <input
              className="input input-sm pl-8"
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") onSearch("");
              }}
              placeholder="Search"
              aria-label="Search targets"
            />
          </div>
          <button className="btn btn-primary btn-sm" type="button" onClick={onAdd}>
            <Icon name="i-plus" className="h-3 w-3" /> Add target
          </button>
        </div>
      </div>

      <div
        className="collapse-frame"
        id="target-fleet-body"
        inert={collapsed || undefined}
      >
        <div className="collapse-body">
      {configs.length > 0 ? (
        <>
          <FilterBar
            tableId="target-fleet"
            title="target fleet"
            placeholder='active && report.profitRlt > 0'
            rule={table.view}
            error={table.error}
            fields={FLEET_FIELDS}
            examples={FLEET_EXAMPLES}
            count={`${formatInt(sortedRows.length)} / ${formatInt(configs.length)}`}
            saving={table.saving}
            saveError={table.saveError}
            onApply={table.applyExpression}
            onClear={table.clearExpression}
            extra={
              <SortPicker
                columns={FLEET_SORT_COLUMNS}
                sort={sort}
                onSort={table.applySort}
                label="Sort"
              />
            }
          />
          <div
            className="type-filter-row flex flex-nowrap items-center gap-1.5 border-b-2 border-line px-4 py-2.5 sm:flex-wrap"
            role="group"
            aria-label="Filter targets by status"
          >
            <span className="label mr-1">Status</span>
            <button
              className="type-filter"
              data-status="all"
              type="button"
              title="Show every target, armed or parked"
              aria-pressed={statusFilter === "all"}
              onClick={() => onStatusFilter("all")}
            >
              all <span className="tabular-nums opacity-60">{formatInt(statusCounts.all)}</span>
            </button>
            <button
              className="type-filter"
              data-status="active"
              type="button"
              title="Armed targets: the worker hunts the market for them"
              aria-pressed={statusFilter === "active"}
              onClick={() => onStatusFilter(statusFilter === "active" ? "all" : "active")}
            >
              active <span className="tabular-nums opacity-60">{formatInt(statusCounts.active)}</span>
            </button>
            <button
              className="type-filter"
              data-status="inactive"
              type="button"
              title="Parked targets: disarmed, so the worker skips them"
              aria-pressed={statusFilter === "inactive"}
              onClick={() => onStatusFilter(statusFilter === "inactive" ? "all" : "inactive")}
            >
              inactive <span className="tabular-nums opacity-60">{formatInt(statusCounts.inactive)}</span>
            </button>
            <button
              className="type-filter"
              data-status="floor"
              type="button"
              title="Targets whose tracked market level reached their minimum price: buying stops below it"
              aria-pressed={statusFilter === "floor"}
              onClick={() => onStatusFilter(statusFilter === "floor" ? "all" : "floor")}
            >
              at floor <span className="tabular-nums opacity-60">{formatInt(statusCounts.floor)}</span>
            </button>
          </div>
          <div className="type-filter-row flex flex-nowrap items-center gap-1.5 border-b-2 border-line px-4 py-2.5 sm:flex-wrap" role="group" aria-label="Filter targets by item type">
            <span className="label mr-1">Type</span>
            <button
              className="type-filter"
              data-type="all"
              type="button"
              aria-pressed={typeFilter === "all"}
              onClick={() => onTypeFilter("all")}
            >
              all <span className="tabular-nums opacity-60">{configs.length}</span>
            </button>
            {ITEM_TYPE_ORDER.map((type) => (
              <button
                key={type}
                className="type-filter"
                data-type={type}
                type="button"
                aria-pressed={typeFilter === type}
                onClick={() => onTypeFilter(typeFilter === type ? "all" : type)}
              >
                {itemTypeLabel(type)} <span className="tabular-nums opacity-60">{counts[type] || 0}</span>
              </button>
            ))}
          </div>
        </>
      ) : null}

      {configs.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
          <span className="flex h-14 w-14 items-center justify-center border-2 border-[#05030f] bg-night-850 text-cyan shadow-[0_0_0_2px_var(--color-line-strong),4px_4px_0_#05030f]">
            <Icon name="i-target" className="h-7 w-7" />
          </span>
          <div>
            <p className="font-mono text-body font-semibold uppercase tracking-[0.14em] text-ink-dim">No targets deployed</p>
            <p className="mx-auto mt-1 max-w-sm text-body leading-relaxed text-faint">
              Add an item ID, set your price ceiling, and the worker will hunt the market for you.
            </p>
          </div>
          <button className="btn btn-primary btn-sm" type="button" onClick={onAdd}>
            <Icon name="i-plus" className="h-3 w-3" /> Deploy first target
          </button>
        </div>
      ) : (
        <div
          className={
            dense
              ? "grid grid-cols-1 gap-3 p-4 xl:grid-cols-2 2xl:grid-cols-3"
              : "grid grid-cols-1 gap-4 p-4 xl:grid-cols-2"
          }
        >
          {sortedRows.length === 0 ? (
            <div className="col-span-full flex flex-col items-center gap-2 py-10 text-center">
              <p className="font-mono text-body font-semibold uppercase tracking-[0.14em] text-ink-dim">{emptyTitle}</p>
              <p className="max-w-sm text-body leading-relaxed text-faint">{emptyNote}</p>
            </div>
          ) : (
            visible.map(({ config }) => (
              <TargetCard
                key={config.itemId}
                config={config}
                product={reportByItem?.[String(config.itemId).toLowerCase()] || null}
                onEdit={onEdit}
                onDelete={onDelete}
                onToggle={onToggle}
                notify={notify}
                request={request}
                compact={compact || dense}
              />
            ))
          )}
        </div>
      )}
      {sortedRows.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-line bg-night-900/70 px-4 py-3">
          <span role="status" className="font-mono text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-dim">
            Showing {formatInt(visible.length)} of {formatInt(sortedRows.length)}
          </span>
          {hidden > 0 ? (
            <button
              className="btn btn-signal btn-sm font-bold"
              type="button"
              onClick={() => setLimit((value) => value + (compact ? TARGET_BATCH_MOBILE : TARGET_BATCH_DESKTOP))}
            >
              Show {formatInt(Math.min(hidden, compact ? TARGET_BATCH_MOBILE : TARGET_BATCH_DESKTOP))} more
              <Icon name="i-arrow-down" className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      ) : null}
        </div>
      </div>
    </section>
  );
}
