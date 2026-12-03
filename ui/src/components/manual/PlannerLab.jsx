import { useEffect, useMemo, useState } from "react";
import { Icon, ToggleRow } from "../ModalShell.jsx";
import { Badge, Note } from "./blocks.jsx";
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
  REASONS,
  totalPriceMarkup
} from "../../lib/manual.js";

const MODES = [
  { id: "off", label: "OFF", hint: "tidak menghitung" },
  { id: "shadow", label: "SHADOW", hint: "mencatat saja" },
  { id: "live", label: "LIVE", hint: "mengirim order" }
];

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
  const max = Math.max(ask || 0, ceiling || 0, 0.000001);
  const askWidth = Math.max(0, Math.min(100, ((ask || 0) / max) * 100));
  const ceilingLeft = Math.max(0, Math.min(100, ((ceiling || 0) / max) * 100));
  const over = (ask || 0) > (ceiling || 0) + 1e-9;
  return (
    <div className="manual-price-compare">
      <div className="manual-price-row">
        <span className="label">Ask termurah</span>
        <div className="manual-price-track">
          <i data-tone={over ? "danger" : "info"} style={{ width: `${askWidth}%` }} />
          <b className="manual-price-ceiling" style={{ left: `${ceilingLeft}%` }} aria-hidden="true" />
        </div>
        <code>{formatRlt(ask)}</code>
      </div>
      <div className="manual-price-row">
        <span className="label">Ceiling efektif</span>
        <div className="manual-price-track">
          <i data-tone="gold" style={{ width: `${ceilingLeft}%` }} />
        </div>
        <code>{formatRlt(ceiling)}</code>
      </div>
      <p className="manual-price-caption">
        Garis emas menandai ceiling. Selama bar ask berhenti di kiri garis, bot boleh beli.
        {over ? " Bar ini melewati garis: skip." : ""}
      </p>
    </div>
  );
}

function TraceStep({ step }) {
  const icon = step.state === "fail" ? "i-x" : step.state === "na" ? "i-minus" : "i-check";
  const tone = step.state === "fail" ? "danger" : step.state === "na" ? "muted" : "signal";
  return (
    <li className="manual-trace-step" data-tone={tone}>
      <span className="manual-trace-icon">
        <Icon name={icon} className="h-3 w-3" />
      </span>
      <div className="min-w-0">
        <p>{step.label}</p>
        {step.detail ? <code>{step.detail}</code> : null}
      </div>
    </li>
  );
}

/**
 * The interactive snipe lab. It runs the same ordered checks as the worker's
 * `plan_order()`, so every branch (including the boring ones) can be inspected
 * without a session, a market feed, or RLT.
 */
export function PlannerLab({ request }) {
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
  const reason = plan.reason ? REASONS[plan.reason] : null;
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

  return (
    <div className="manual-lab">
      <div className="manual-lab-form">
        <div className="manual-lab-head">
          <span className="manual-kicker">KALKULATOR</span>
          <h3>Kalkulator keputusan</h3>
          <p>Ubah angka buat lihat keputusan dan modal sebelum ada order sungguhan.</p>
        </div>

        <fieldset className="fieldset">
          <legend className="label">Mode trading</legend>
          <div className="manual-segment" role="group" aria-label="Mode trading">
            {MODES.map((mode) => (
              <button
                key={mode.id}
                type="button"
                className="manual-segment-btn"
                aria-pressed={draft.mode === mode.id}
                onClick={() => set("mode", mode.id)}
                title={mode.hint}
              >
                {mode.label}
              </button>
            ))}
          </div>
          <p className="manual-lab-hint">
            {draft.mode === "off"
              ? "OFF: plan_order berhenti sebelum harga dan stok dibaca."
              : draft.mode === "shadow"
                ? "SHADOW: keputusan dicatat, order tidak dikirim, budget tetap terpakai."
                : "LIVE: order benar-benar dikirim (butuh sesi Rollercoin)."}
          </p>
        </fieldset>

        <div className="manual-lab-grid">
          <label className="field">
            <span>Target price (RLT)</span>
            <input className="input" name="targetPrice" type="number" inputMode="decimal" step="0.000001" min="0" value={draft.targetPrice} onChange={(event) => set("targetPrice", event.target.value)} />
            <small>Ceiling manual. Fallback saat auto belum punya level.</small>
          </label>
          <label className="field">
            <span>Ask termurah (RLT)</span>
            <input className="input" name="unitPrice" type="number" inputMode="decimal" step="0.000001" min="0" value={draft.unitPrice} onChange={(event) => set("unitPrice", event.target.value)} />
            <small>Harga listing termurah di frame ini.</small>
          </label>
          <label className="field">
            <span>Desired qty</span>
            <input className="input" name="desiredQty" type="number" inputMode="numeric" step="1" min="1" max="10000" value={draft.desiredQty} onChange={(event) => set("desiredQty", event.target.value)} />
          </label>
          <label className="field">
            <span>Stok level</span>
            <input className="input" name="available" type="number" inputMode="numeric" step="1" min="0" value={draft.available} onChange={(event) => set("available", event.target.value)} />
            <small>Stok listing termurah, bukan total buku.</small>
          </label>
          <label className="field">
            <span>High stock threshold</span>
            <input className="input" name="highStockThreshold" type="number" inputMode="numeric" step="1" min="1" value={draft.highStockThreshold} onChange={(event) => set("highStockThreshold", event.target.value)} />
          </label>
          <label className="field">
            <span>Min acceptable qty</span>
            <input className="input" name="minAcceptableQty" type="number" inputMode="numeric" step="1" min="1" value={draft.minAcceptableQty} onChange={(event) => set("minAcceptableQty", event.target.value)} />
          </label>
          <label className="field">
            <span>Market level (RLT)</span>
            <input className="input" name="level" type="number" inputMode="decimal" step="0.000001" min="0" value={draft.level} onChange={(event) => set("level", event.target.value)} />
            <small>Level yang dilacak worker. Dipakai auto price dan floor.</small>
          </label>
          <label className="field">
            <span>Markup total price (%)</span>
            <input className="input" name="markupPct" type="number" inputMode="decimal" step="0.01" min="0" max="100" value={draft.markupPct} onChange={(event) => set("markupPct", event.target.value)} />
            <small>Runtime setting, bukan field target.</small>
          </label>
        </div>

        <div className="manual-lab-toggles">
          <ToggleRow
            checked={input.active}
            onChange={(next) => set("active", next)}
            title="Arm target"
            hint="Matikan untuk melihat alasan tidak aktif."
          />
          <ToggleRow
            checked={input.autoPrice}
            onChange={(next) => set("autoPrice", next)}
            title="Auto target price"
            hint="Ceiling = level × (1 - diskon), dibatasi cap."
          />
          <ToggleRow
            checked={input.allowPartialOrder}
            onChange={(next) => set("allowPartialOrder", next)}
            title="Allow partial order"
            hint="Beli semua stok yang tersisa bila di atas minimum."
          />
        </div>

        {input.autoPrice ? (
          <div className="manual-lab-grid manual-lab-subgrid">
            <label className="field">
              <span>Discount %</span>
              <input className="input" name="autoPriceDiscountPct" type="number" inputMode="decimal" step="0.5" min="0" max="90" value={draft.autoPriceDiscountPct} onChange={(event) => set("autoPriceDiscountPct", event.target.value)} />
            </label>
            <label className="field">
              <span>Max ceiling (RLT)</span>
              <input className="input" name="autoPriceCap" type="number" inputMode="decimal" step="0.000001" min="0" placeholder="No cap" value={draft.autoPriceCap} onChange={(event) => set("autoPriceCap", event.target.value)} />
            </label>
          </div>
        ) : null}

        <label className="field">
          <span>Min market price / floor (RLT)</span>
          <input className="input" name="minMarketPrice" type="number" inputMode="decimal" step="0.000001" min="0" placeholder="No floor" value={draft.minMarketPrice} onChange={(event) => set("minMarketPrice", event.target.value)} />
          <small>Beli berhenti hanya jika level &lt; floor. Tepat di floor masih boleh.</small>
        </label>

        <div className="manual-lab-presets">
          <span className="label">Skenario cepat</span>
          <div className="flex flex-wrap gap-1.5">
            {LAB_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="btn btn-ghost btn-sm"
                data-active={presetId === preset.id ? "true" : undefined}
                title={preset.note}
                onClick={() => applyPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDraft({ ...LAB_DEFAULTS }); setPresetId(null); }}>
              Reset
            </button>
          </div>
        </div>
      </div>

      <div className="manual-lab-readout">
        <div className="manual-verdict" data-decision={plan.decision} aria-live="polite">
          <div className="manual-verdict-main">
            <span className="manual-verdict-lamp" aria-hidden="true" />
            <div>
              <p className="manual-verdict-word">{plan.decision === "buy" ? "BELI" : "SKIP"}</p>
              <p className="manual-verdict-sub">
                {plan.decision === "buy"
                  ? `${formatInt(plan.qty)} unit${plan.doubled ? " · qty ganda" : ""} · ${formatRlt(plan.notional)} RLT`
                  : reason?.title || "Tidak ada order"}
              </p>
            </div>
          </div>
          {plan.decision === "buy" ? (
            <Badge tone="signal">{draft.mode === "shadow" ? "SHADOW · TIDAK DIKIRIM" : draft.mode === "live" ? "LIVE · GATE BERLAKU" : "OFF"}</Badge>
          ) : (
            <Badge tone={plan.reason === "paused" ? "muted" : "danger"}>{reason?.label || plan.reason}</Badge>
          )}
          {plan.decision === "skip" ? <p className="manual-verdict-reason">{reason?.text}</p> : null}
        </div>

        <div className="manual-lab-metrics">
          <div><span className="label">Ceiling efektif</span><b>{formatRlt(ceiling)}</b><small>{input.autoPrice ? "auto / fallback" : "targetPrice"}</small></div>
          <div><span className="label">Qty</span><b>{plan.decision === "buy" ? formatInt(plan.qty) : "-"}</b><small>{plan.doubled ? "2 × desired" : "desired / partial"}</small></div>
          <div><span className="label">Notional</span><b>{plan.notional == null ? "-" : formatRlt(plan.notional)}</b><small>ask × qty</small></div>
          <div><span className="label">Total price + markup</span><b>{markupTotal == null ? "-" : formatRlt(markupTotal)}</b><small>markup {formatRltNumber(markupPct)}%</small></div>
          <div><span className="label">Estimasi profit</span><b className={profit != null && profit < 0 ? "text-danger" : ""}>{profit == null ? "-" : formatRlt(profit)}</b><small>ceiling - ask × qty</small></div>
          <div><span className="label">Margin (loot)</span><b>{margin == null ? "-" : `${margin.toFixed(1)}%`}</b><small>profit ÷ nilai target</small></div>
        </div>

        <PriceCompare ask={input.unitPrice} ceiling={ceiling} />

        <div className="manual-lab-notes">
          <p>
            <span className="label">Auto</span>{" "}
            {input.autoPrice
              ? pending
                ? "Belum ada level yang bisa dipakai. Ceiling memakai fallback targetPrice."
                : `Level ${formatRltNumber(input.level)} × (1 - ${formatRltNumber(input.autoPriceDiscountPct)}%) → ${formatRltNumber(autoDerived)}${input.autoPriceCap ? `, cap ${formatRltNumber(input.autoPriceCap)}` : ""} = ${formatRlt(ceiling)}.`
              : "Nonaktif: ceiling = targetPrice."}
          </p>
          <p>
            <span className="label">Floor</span>{" "}
            {floorState === "none"
              ? "Tidak dipasang."
              : floorState === "below"
                ? "Level di bawah floor. Beli dihentikan sebelum harga dibaca."
                : floorState === "at"
                  ? "Level tepat di floor. Masih boleh beli."
                  : "Level di atas floor. Guard tidak aktif."}
          </p>
          <p>
            <span className="label">Max spend / fill</span>{" "}
            {worstSpend == null ? "-" : `${formatRlt(worstSpend)} RLT`}. Hitungannya ceiling × desired × 2 × (1 + markup). Angka perkiraan, bukan cek saldo.
          </p>
        </div>

        <div className="manual-trace">
          <div className="manual-trace-head">
            <span className="manual-kicker">JEJAK KEPUTUSAN</span>
            <p>Urutan pemeriksaan sama dengan <code>plan_order()</code>. Pemeriksaan setelah titik berhenti tidak dijalankan.</p>
          </div>
          <ol className="manual-trace-list">
            {plan.trace.map((step) => <TraceStep key={step.key} step={step} />)}
          </ol>
        </div>

        <div className="manual-missions">
          <span className="label">Coba ini</span>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ unitPrice: 0.0125, available: 500 })}>Ask di atas ceiling</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ available: 4, minAcceptableQty: 5 })}>Stok &lt; minimum</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ available: 70, highStockThreshold: 60 })}>Doubling lalu clamp</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ autoPrice: true, targetPrice: 0.2, level: 0.2, autoPriceDiscountPct: 40, autoPriceCap: 0.1, unitPrice: 0.11, available: 60 })}>Cap menahan ceiling</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ minMarketPrice: 0.005, level: 0.0049, unitPrice: 0.01, available: 60 })}>Floor memblokir</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => mission({ markupPct: 50, unitPrice: 0.0115, available: 60 })}>Markup 50%</button>
          </div>
        </div>

        <Note tone="info" title="Kalkulator ini tidak mengirim order">
          <p>
            Mode LIVE di kalkulator tetap tidak menyentuh worker. Angka profit di atas adalah estimasi memakai ceiling
            saat ini. Profit yang dicatat worker memakai ceiling saat order dipicu dan jumlah yang benar-benar
            terisi.
          </p>
        </Note>
      </div>
    </div>
  );
}
