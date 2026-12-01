import { useEffect, useState } from "react";
import { Icon } from "./ModalShell.jsx";
import { ModeMenu } from "./ModeMenu.jsx";
import { modeOf } from "../lib/constants.js";
import { applyTotalPriceMarkup, fixedPrice } from "../lib/format.js";

export function RuntimeConfigPanel({ snapshot, worker, notify, onReset, onBackup, baseUrl, onSetMode }) {
  const settings = snapshot.settings || {};
  const mode = modeOf(settings);
  const [delay, setDelay] = useState(String(settings.delayPerOrder ?? 200));
  const [maxOrders, setMaxOrders] = useState(String(settings.maxOrdersPerMinute ?? 60));
  const [markup, setMarkup] = useState(String(settings.totalPriceMarkupPct ?? 0));
  const [saving, setSaving] = useState(false);
  const [modesBusy, setModesBusy] = useState(false);

  useEffect(() => {
    setDelay(String(settings.delayPerOrder ?? 200));
    setMaxOrders(String(settings.maxOrdersPerMinute ?? 60));
    setMarkup(String(settings.totalPriceMarkupPct ?? 0));
  }, [settings.delayPerOrder, settings.maxOrdersPerMinute, settings.totalPriceMarkupPct]);

  const markupNumber = Number(markup);
  const markupPreview =
    Number.isFinite(markupNumber) && markupNumber > 0
      ? `Preview: a ${fixedPrice(1)} RLT total becomes ${fixedPrice(applyTotalPriceMarkup(1, markupNumber))} RLT.`
      : "0 sends the exact listing total.";

  const changeMode = async (next) => {
    if (next === mode) return;
    setModesBusy(true);
    try {
      await onSetMode(next);
    } finally {
      setModesBusy(false);
    }
  };

  const saveNumbers = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      await worker.saveSettings({
        delayPerOrder: Number(delay),
        maxOrdersPerMinute: Number(maxOrders),
        totalPriceMarkupPct: Number(markup)
      });
      notify("info", "CONFIG UPDATED", "Worker settings applied.");
    } catch (error) {
      const details = Object.entries(error.fields || {})
        .map(([field, message]) => `${field}: ${message}`)
        .join(" · ");
      notify("error", "CONFIG FAILED", details || error.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="panel @container" data-accent="pink">
      <div className="panel-head">
        <h2 className="panel-title"><Icon name="i-gear" className="h-4 w-4 text-pink" /> Runtime config</h2>
      </div>
      <div className="panel-body">
        <form className="space-y-3" onSubmit={saveNumbers}>
          {/* This panel lives in a ~360px sidebar, so the two fields stack. A
              viewport breakpoint would put them side by side at 640px while the
              column is still narrow, wrapping the labels unevenly. */}
          <div className="grid grid-cols-1 gap-3 @[30rem]:grid-cols-2">
            <label className="field">
              <span>Order cooldown (ms)</span>
              <input className="input" type="number" inputMode="numeric" step="10" min="50" max="60000" value={delay} onChange={(event) => setDelay(event.target.value)} />
              <small>Minimum gap between purchases.</small>
            </label>
            <label className="field">
              <span>Max orders / min</span>
              <input className="input" type="number" inputMode="numeric" step="1" min="1" max="600" value={maxOrders} onChange={(event) => setMaxOrders(event.target.value)} />
              <small>Hard burst protection.</small>
            </label>
            <label className="field @[30rem]:col-span-2">
              <span>Total price markup (%)</span>
              <input className="input" type="number" inputMode="decimal" step="0.01" min="0" max="100" value={markup} onChange={(event) => setMarkup(event.target.value)} />
              <small>
                Extra headroom on the purchase <code className="text-ink-dim">totalPrice</code> so the marketplace can
                fill the whole order instead of a partial slice. The plan, quantity and target price are unchanged;
                the fill can cost up to this marked-up cap. {markupPreview}
              </small>
            </label>
          </div>
          <button className="btn btn-primary btn-sm btn-block" type="submit" disabled={saving} data-busy={saving ? "true" : undefined} aria-busy={saving}>
            {saving ? "Saving…" : "Save numeric config"}
          </button>
        </form>

        <div className="space-y-1.5">
          <span className="label">Trading mode</span>
          <ModeMenu mode={mode} busy={modesBusy} onChange={changeMode} variant="panel" />
        </div>

        <div className="space-y-1.5 border-2 border-line bg-night-950/60 p-3">
          <div className="flex items-center justify-between gap-3">
            <span className="label">Worker</span>
            <code className="truncate font-mono text-[12px] text-ink-dim">{baseUrl}</code>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="label">Upstream</span>
            <code className="truncate font-mono text-[12px] text-ink-dim">{snapshot.gateway?.upstream || "—"}</code>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="label">Version</span>
            <code className="font-mono text-[12px] text-ink-dim">v{snapshot.version || "1.0.0"}</code>
          </div>
        </div>

        <div className="space-y-2 border-2 border-line bg-night-950/60 p-3">
          <h3 className="flex items-center gap-1.5 font-mono text-[12px] font-semibold uppercase tracking-[0.14em] text-gold">
            <Icon name="i-database" className="h-3.5 w-3.5" /> Backup &amp; migrate
          </h3>
          <p className="text-body leading-relaxed text-muted">
            Export targets, counters and the whole loot log to one portable file — or restore it onto
            another worker. Trading mode is not included: a restored worker starts in shadow.
          </p>
          <button className="btn btn-ghost btn-sm btn-block" type="button" onClick={onBackup}>
            <Icon name="i-database" className="h-3.5 w-3.5" /> Open backup panel
          </button>
        </div>

        <div className="space-y-2 border-2 border-danger/50 bg-danger/5 p-3">
          <h3 className="flex items-center gap-1.5 font-mono text-[12px] font-semibold uppercase tracking-[0.14em] text-danger">
            <Icon name="i-alert" className="h-3.5 w-3.5" /> Danger zone
          </h3>
          <p className="text-body leading-relaxed text-muted">
            Wipes lifetime profit, fill counters, per-target success rates and the loot log. Targets stay untouched.
          </p>
          <button className="btn btn-danger btn-sm btn-block" type="button" onClick={onReset}>Reset lifetime stats</button>
        </div>
      </div>
    </section>
  );
}
