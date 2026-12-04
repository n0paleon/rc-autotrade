import { useEffect, useMemo, useState } from "react";
import { Icon, ToggleRow } from "../ModalShell.jsx";
import { Badge, Note } from "./blocks.jsx";
import { formatCopy, useManualCopy } from "./copy/index.jsx";
import {
  autoCeilingPending,
  autoTarget,
  effectiveCeiling,
  formatInt,
  formatRlt,
  formatRltNumber,
  LAB_DEFAULTS,
  LAB_PRESETS,
  lootMarginPct,
  maxSpendPerFill,
  planOrder,
  profitForFill,
  totalPriceMarkup
} from "../../lib/manual.js";

const MODE_IDS = ["off", "shadow", "live"];

/** Guard the lab's numbers the way the target form would. */
function normalize(draft) {
  const number = (value, fallback = 0) => {
    if (value === "" || value === null || value === undefined) return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  return {
    targetPrice: number(draft.targetPrice),
    autoPrice: Boolean(draft.autoPrice),
    autoPriceDiscountPct: number(draft.autoPriceDiscountPct, 40),
    autoPriceCap: draft.autoPriceCap === "" ? null : number(draft.autoPriceCap, 0),
    minMarketPrice: draft.minMarketPrice === "" ? null : number(draft.minMarketPrice, 0),
    desiredQty: Math.max(1, Math.floor(number(draft.desiredQty, 1))),
    highStockThreshold: Math.max(1, Math.floor(number(draft.highStockThreshold, 1))),
    minAcceptableQty: Math.max(1, Math.floor(number(draft.minAcceptableQty, 1))),
    allowPartialOrder: Boolean(draft.allowPartialOrder),
    active: Boolean(draft.active),
    level: draft.level === "" ? null : number(draft.level, null),
    unitPrice: number(draft.unitPrice),
    available: number(draft.available)
  };
}

/** Price ladder: the ask bar against the ceiling marker, on one scale. */
function PriceCompare({ ask, ceiling }) {
  const copy = useManualCopy().lab.priceCompare;
  const max = Math.max(ask || 0, ceiling || 0, 0.000001);
  const askWidth = Math.max(0, Math.min(100, ((ask || 0) / max) * 100));
  const ceilingLeft = Math.max(0, Math.min(100, ((ceiling || 0) / max) * 100));
  const over = (ask || 0) > (ceiling || 0) + 1e-9;
  return (
    <div className="manual-price-compare">
      <div className="manual-price-row">
        <span className="label">{copy.ask}</span>
        <div className="manual-price-track">
          <i data-tone={over ? "danger" : "info"} style={{ width: `${askWidth}%` }} />
          <b className="manual-price-ceiling" style={{ left: `${ceilingLeft}%` }} aria-hidden="true" />
        </div>
        <code>{formatRlt(ask)}</code>
      </div>
      <div className="manual-price-row">
        <span className="label">{copy.ceiling}</span>
        <div className="manual-price-track">
          <i data-tone="gold" style={{ width: `${ceilingLeft}%` }} />
        </div>
        <code>{formatRlt(ceiling)}</code>
      </div>
      <p className="manual-price-caption">
        {copy.caption}
        {over ? ` ${copy.over}` : ""}
      </p>
    </div>
  );
}

function TraceStep({ step, trace }) {
  const icon = step.state === "fail" ? "i-x" : step.state === "na" ? "i-minus" : "i-check";
  const tone = step.state === "fail" ? "danger" : step.state === "na" ? "muted" : "signal";
  return (
    <li className="manual-trace-step" data-tone={tone}>
      <span className="manual-trace-icon">
        <Icon name={icon} className="h-3 w-3" />
      </span>
      <div className="min-w-0">
        <p>{trace[step.labelKey]}</p>
        {step.detailKey ? <code>{formatCopy(trace[step.detailKey], step.detailVars)}</code> : null}
      </div>
    </li>
  );
}

/**
 * The interactive snipe lab. It runs the same ordered checks as the worker's
 * `plan_order()`, so every branch (including the boring ones) can be inspected
 * without a session, a market feed, or RLT.
 *
 * The lab owns the plumbing (draft state, presets, numbers); the copy bundle
 * owns every word, including the trace labels returned by the pure planner.
 */
export function PlannerLab({ request }) {
  const copy = useManualCopy();
  const p = copy.lab;
  const [draft, setDraft] = useState({ ...LAB_DEFAULTS });
  const [presetId, setPresetId] = useState(null);

  useEffect(() => {
    if (!request) return;
    setDraft({ ...LAB_DEFAULTS, ...request });
    setPresetId(null);
  }, [request]);

  const set = (key, value) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setPresetId(null);
  };

  const input = useMemo(() => normalize(draft), [draft]);
  const plan = useMemo(
    () =>
      planOrder(
        { ...input, blocked: draft.mode === "off" },
        input.unitPrice,
        input.available
      ),
    [draft.mode, input]
  );

  const ceiling = effectiveCeiling(input);
  const pending = autoCeilingPending(input);
  const autoDerived = pending ? null : autoTarget(input.level, input.autoPriceDiscountPct, input.autoPriceCap);
  const markupTotal = plan.notional == null ? null : totalPriceMarkup(plan.notional, Number(draft.markupPct) || 0);
  const markupPct = Number(draft.markupPct) || 0;
  const profit = plan.decision === "buy" ? profitForFill(ceiling, input.unitPrice, plan.qty) : null;
  const margin = profit != null ? lootMarginPct(profit, ceiling, plan.qty) : null;
  const worstSpend = maxSpendPerFill(ceiling, input.desiredQty, markupPct);
  const reason = plan.reason ? { code: plan.reason, ...(copy.reasons[plan.reason] || {}) } : null;
  const floorState =
    input.minMarketPrice != null && input.minMarketPrice > 0 && input.level != null
      ? input.level < input.minMarketPrice
        ? "below"
        : input.level === input.minMarketPrice
          ? "at"
          : "clear"
      : "none";

  const applyPreset = (preset) => {
    setDraft({ ...LAB_DEFAULTS, ...preset.input });
    setPresetId(preset.id);
  };

  const mission = (patch) => {
    setDraft((current) => ({ ...current, ...patch }));
    setPresetId(null);
  };

  const units = plan.qty === 1 ? p.verdict.unitOne : p.verdict.unitMany;
  const autoFormula = formatCopy(p.notes.autoFormula, {
    level: formatRltNumber(input.level),
    discount: formatRltNumber(input.autoPriceDiscountPct),
    derived: formatRltNumber(autoDerived),
    cap: input.autoPriceCap ? formatCopy(p.notes.autoCap, { cap: formatRltNumber(input.autoPriceCap) }) : "",
    ceiling: formatRlt(ceiling)
  });
  const floorNote = {
    none: p.notes.floorNone,
    below: p.notes.floorBelow,
    at: p.notes.floorAt,
    clear: p.notes.floorClear
  }[floorState];

  return (
    <div className="manual-lab">
      <div className="manual-lab-form">
        <div className="manual-lab-head">
          <span className="manual-kicker">{p.kicker}</span>
          <h3>{p.title}</h3>
          <p>{p.intro}</p>
        </div>

        <fieldset className="fieldset">
          <legend className="label">{p.mode.legend}</legend>
          <div className="manual-segment" role="group" aria-label={p.mode.groupAria}>
            {MODE_IDS.map((id) => {
              const mode = p.mode.options[id] || {};
              return (
                <button
                  key={id}
                  type="button"
                  className="manual-segment-btn"
                  aria-pressed={draft.mode === id}
                  onClick={() => set("mode", id)}
                  title={mode.hint}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>
          <p className="manual-lab-hint">{p.mode.hints[draft.mode]}</p>
        </fieldset>

        <div className="manual-lab-grid">
          <label className="field">
            <span>{p.fields.targetPrice.label}</span>
            <input className="input" name="targetPrice" type="number" inputMode="decimal" step="0.000001" min="0" value={draft.targetPrice} onChange={(event) => set("targetPrice", event.target.value)} />
            <small>{p.fields.targetPrice.hint}</small>
          </label>
          <label className="field">
            <span>{p.fields.unitPrice.label}</span>
            <input className="input" name="unitPrice" type="number" inputMode="decimal" step="0.000001" min="0" value={draft.unitPrice} onChange={(event) => set("unitPrice", event.target.value)} />
            <small>{p.fields.unitPrice.hint}</small>
          </label>
          <label className="field">
            <span>{p.fields.desiredQty.label}</span>
            <input className="input" name="desiredQty" type="number" inputMode="numeric" step="1" min="1" max="10000" value={draft.desiredQty} onChange={(event) => set("desiredQty", event.target.value)} />
          </label>
          <label className="field">
            <span>{p.fields.available.label}</span>
            <input className="input" name="available" type="number" inputMode="numeric" step="1" min="0" value={draft.available} onChange={(event) => set("available", event.target.value)} />
            <small>{p.fields.available.hint}</small>
          </label>
          <label className="field">
            <span>{p.fields.highStockThreshold.label}</span>
            <input className="input" name="highStockThreshold" type="number" inputMode="numeric" step="1" min="1" value={draft.highStockThreshold} onChange={(event) => set("highStockThreshold", event.target.value)} />
          </label>
          <label className="field">
            <span>{p.fields.minAcceptableQty.label}</span>
            <input className="input" name="minAcceptableQty" type="number" inputMode="numeric" step="1" min="1" value={draft.minAcceptableQty} onChange={(event) => set("minAcceptableQty", event.target.value)} />
          </label>
          <label className="field">
            <span>{p.fields.level.label}</span>
            <input className="input" name="level" type="number" inputMode="decimal" step="0.000001" min="0" value={draft.level} onChange={(event) => set("level", event.target.value)} />
            <small>{p.fields.level.hint}</small>
          </label>
          <label className="field">
            <span>{p.fields.markupPct.label}</span>
            <input className="input" name="markupPct" type="number" inputMode="decimal" step="0.01" min="0" max="100" value={draft.markupPct} onChange={(event) => set("markupPct", event.target.value)} />
            <small>{p.fields.markupPct.hint}</small>
          </label>
        </div>

        <div className="manual-lab-toggles">
          <ToggleRow
            checked={input.active}
            onChange={(next) => set("active", next)}
            title={p.toggles.arm.title}
            hint={p.toggles.arm.hint}
          />
          <ToggleRow
            checked={input.autoPrice}
            onChange={(next) => set("autoPrice", next)}
            title={p.toggles.auto.title}
            hint={p.toggles.auto.hint}
          />
          <ToggleRow
            checked={input.allowPartialOrder}
            onChange={(next) => set("allowPartialOrder", next)}
            title={p.toggles.partial.title}
            hint={p.toggles.partial.hint}
          />
        </div>

        {input.autoPrice ? (
          <div className="manual-lab-grid manual-lab-subgrid">
            <label className="field">
              <span>{p.fields.discount.label}</span>
              <input className="input" name="autoPriceDiscountPct" type="number" inputMode="decimal" step="0.5" min="0" max="90" value={draft.autoPriceDiscountPct} onChange={(event) => set("autoPriceDiscountPct", event.target.value)} />
            </label>
            <label className="field">
              <span>{p.fields.maxCeiling.label}</span>
              <input className="input" name="autoPriceCap" type="number" inputMode="decimal" step="0.000001" min="0" placeholder={p.fields.maxCeiling.placeholder} value={draft.autoPriceCap} onChange={(event) => set("autoPriceCap", event.target.value)} />
            </label>
          </div>
        ) : null}

        <label className="field">
          <span>{p.fields.floor.label}</span>
          <input className="input" name="minMarketPrice" type="number" inputMode="decimal" step="0.000001" min="0" placeholder={p.fields.floor.placeholder} value={draft.minMarketPrice} onChange={(event) => set("minMarketPrice", event.target.value)} />
          <small>{p.fields.floor.hint}</small>
        </label>

        <div className="manual-lab-presets">
          <span className="label">{p.presets.label}</span>
          <div className="flex flex-wrap gap-1.5">
            {LAB_PRESETS.map((preset) => {
              const presetCopy = p.presets.items[preset.id] || {};
              return (
                <button
                  key={preset.id}
                  type="button"
                  className="btn btn-ghost btn-sm"
                  data-active={presetId === preset.id ? "true" : undefined}
                  title={presetCopy.note}
                  onClick={() => applyPreset(preset)}
                >
                  {presetCopy.label}
                </button>
              );
            })}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDraft({ ...LAB_DEFAULTS }); setPresetId(null); }}>
              {p.presets.reset}
            </button>
          </div>
        </div>
      </div>

      <div className="manual-lab-readout">
        <div className="manual-verdict" data-decision={plan.decision} aria-live="polite">
          <div className="manual-verdict-main">
            <span className="manual-verdict-lamp" aria-hidden="true" />
            <div>
              <p className="manual-verdict-word">{plan.decision === "buy" ? p.verdict.buy : p.verdict.skip}</p>
              <p className="manual-verdict-sub">
                {plan.decision === "buy"
                  ? formatCopy(plan.doubled ? p.verdict.buySubDoubled : p.verdict.buySub, {
                      qty: formatInt(plan.qty),
                      units,
                      doubled: p.verdict.doubled,
                      notional: formatRlt(plan.notional)
                    })
                  : reason?.title || p.verdict.noOrder}
              </p>
            </div>
          </div>
          {plan.decision === "buy" ? (
            <Badge tone="signal">{draft.mode === "shadow" ? p.verdict.shadow : draft.mode === "live" ? p.verdict.live : p.verdict.off}</Badge>
          ) : (
            <Badge tone={plan.reason === "paused" ? "muted" : "danger"}>{plan.reason}</Badge>
          )}
          {plan.decision === "skip" ? <p className="manual-verdict-reason">{reason?.text}</p> : null}
        </div>

        <div className="manual-lab-metrics">
          <div><span className="label">{p.metrics.ceiling}</span><b>{formatRlt(ceiling)}</b><small>{input.autoPrice ? p.metrics.ceilingAuto : p.metrics.ceilingManual}</small></div>
          <div><span className="label">{p.metrics.qty}</span><b>{plan.decision === "buy" ? formatInt(plan.qty) : "-"}</b><small>{plan.doubled ? p.metrics.qtyDoubled : p.metrics.qtyNormal}</small></div>
          <div><span className="label">{p.metrics.notional}</span><b>{plan.notional == null ? "-" : formatRlt(plan.notional)}</b><small>{p.metrics.notionalSub}</small></div>
          <div><span className="label">{p.metrics.total}</span><b>{markupTotal == null ? "-" : formatRlt(markupTotal)}</b><small>{formatCopy(p.metrics.markupSub, { pct: formatRltNumber(markupPct) })}</small></div>
          <div><span className="label">{p.metrics.profit}</span><b className={profit != null && profit < 0 ? "text-danger" : ""}>{profit == null ? "-" : formatRlt(profit)}</b><small>{p.metrics.profitSub}</small></div>
          <div><span className="label">{p.metrics.margin}</span><b>{margin == null ? "-" : `${margin.toFixed(1)}%`}</b><small>{p.metrics.marginSub}</small></div>
        </div>

        <PriceCompare ask={input.unitPrice} ceiling={ceiling} />

        <div className="manual-lab-notes">
          <p>
            <span className="label">{p.notes.auto}</span>{" "}
            {input.autoPrice ? (pending ? p.notes.autoPending : autoFormula) : p.notes.autoInactive}
          </p>
          <p>
            <span className="label">{p.notes.floor}</span>{" "}
            {floorNote}
          </p>
          <p>
            <span className="label">{p.notes.maxSpend}</span>{" "}
            {worstSpend == null ? "-" : formatCopy(p.notes.maxSpendNote, { amount: formatRlt(worstSpend) })}
          </p>
        </div>

        <div className="manual-trace">
          <div className="manual-trace-head">
            <span className="manual-kicker">{copy.trace.headKicker}</span>
            <p>{copy.trace.headNote}</p>
          </div>
          <ol className="manual-trace-list">
            {plan.trace.map((step) => <TraceStep key={step.key} step={step} trace={copy.trace} />)}
          </ol>
        </div>

        <div className="manual-missions">
          <span className="label">{p.missions.label}</span>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ unitPrice: 0.0125, available: 500 })}>{p.missions.askAbove}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ available: 4, minAcceptableQty: 5 })}>{p.missions.stockBelowMin}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ available: 70, highStockThreshold: 60 })}>{p.missions.doubleClamp}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ autoPrice: true, targetPrice: 0.2, level: 0.2, autoPriceDiscountPct: 40, autoPriceCap: 0.1, unitPrice: 0.11, available: 60 })}>{p.missions.capHolds}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ minMarketPrice: 0.005, level: 0.0049, unitPrice: 0.01, available: 60 })}>{p.missions.floorBlocks}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ markupPct: 50, unitPrice: 0.0115, available: 60 })}>{p.missions.markup50}</button>
          </div>
        </div>

        <Note tone="info" title={p.disclaimer.title}>
          <p>{p.disclaimer.body}</p>
        </Note>
      </div>
    </div>
  );
}
