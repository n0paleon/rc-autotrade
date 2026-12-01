import { useRef } from "react";
import { Icon } from "./ModalShell.jsx";
import { CollapseToggle } from "./CollapseToggle.jsx";
import { useCollapsed } from "../lib/hooks.js";
import {
  fixedPrice,
  formatDate,
  formatInt,
  formatRlt,
  formatSignedRlt,
  relTime,
  shortId
} from "../lib/format.js";
import {
  downloadCsv,
  percentText,
  profitClass,
  rateText,
  reportWinRate,
  winrateClass
} from "../lib/report.js";

export function ReportPanel({ report, notify }) {
  const [collapsed, setCollapsed] = useCollapsed("profit-report");
  const panelRef = useRef(null);
  const items = report?.items || [];
  const totals = report?.totals || null;
  const since = Number(report?.since);
  const winrate = reportWinRate(totals);

  const exportCsv = () => {
    if (items.length === 0) return;
    const rows = [
      [
        "product",
        "item_id",
        "fills",
        "filled_qty",
        "missed",
        "missed_qty",
        "spent_rlt",
        "avg_buy_rlt",
        "profit_rlt",
        "margin_pct",
        "winrate_pct",
        "first_seen",
        "last_seen"
      ],
      ...items.map((item) => [
        item.label || item.itemId,
        item.itemId,
        item.fills,
        item.qty,
        item.failed,
        item.failedQty,
        item.spentRlt,
        item.avgBuy,
        item.profitRlt,
        item.marginPct ?? "",
        reportWinRate(item) ?? "",
        item.firstAt ? new Date(item.firstAt).toISOString() : "",
        item.lastAt ? new Date(item.lastAt).toISOString() : ""
      ])
    ];
    downloadCsv(`turu-profit-by-product-${new Date().toISOString().slice(0, 10)}.csv`, rows);
    notify?.("success", "REPORT EXPORTED", `${items.length} products written to CSV.`);
  };

  return (
    <section
      ref={panelRef}
      className={`panel min-w-0 max-lg:order-3 lg:col-start-1 lg:row-start-2 ${collapsed ? "panel-collapsed" : ""}`}
      data-accent="gold"
    >
      <div className="panel-head flex-wrap gap-y-2">
        <h2 className="panel-title order-1 min-w-0 grow">
          <Icon name="i-coin" className="h-4 w-4 text-gold" /> Profit by product
          <span className="border-2 border-[#05030f] bg-violet px-1.5 py-0.5 font-mono text-[12px] font-bold text-[#16002e]">{formatInt(items.length)}</span>
        </h2>
        <div className="order-2 shrink-0 sm:order-3">
          <CollapseToggle
            expanded={!collapsed}
            label="profit by product"
            panelRef={panelRef}
            controls="profit-report-body"
            onToggle={() => setCollapsed((value) => !value)}
          />
        </div>
        <div className={`order-3 flex w-full items-center gap-2 sm:order-2 sm:w-auto ${collapsed ? "hidden" : ""}`}>
          <span className="font-mono text-[13px] uppercase tracking-[0.1em] text-faint">
            All time{Number.isFinite(since) && since > 0 ? ` · since ${formatDate(since)}` : ""}
          </span>
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            onClick={exportCsv}
            disabled={items.length === 0}
            title="Download every product row as CSV"
          >
            <Icon name="i-download" className="h-3 w-3" /> CSV
          </button>
        </div>
      </div>

      <div
        className="collapse-frame"
        id="profit-report-body"
        inert={collapsed || undefined}
      >
        <div className="collapse-body">
      {items.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
          <Icon name="i-coin" className="h-6 w-6 text-faint" />
          <p className="font-mono text-body uppercase tracking-[0.14em] text-ink-dim">No product data yet</p>
          <p className="text-body text-faint">Filled and missed orders are aggregated here, per product, all time.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-[2px] border-b-2 border-line bg-line sm:grid-cols-3 2xl:grid-cols-6">
            <div className="stat-tile" data-accent="gold">
              <span className="label">Total profit</span>
              <p className={`mt-1 font-mono text-[18px] font-semibold leading-none tabular-nums min-[1536px]:text-[20px] ${profitClass(totals?.profitRlt)}`}>
                {formatSignedRlt(totals?.profitRlt ?? 0)}
              </p>
              <p className="mt-1.5 whitespace-nowrap font-mono text-[12px] uppercase tracking-[0.06em] text-faint">RLT · all products</p>
            </div>
            <div className="stat-tile">
              <span className="label">Spend</span>
              <p className="mt-1 font-mono text-[20px] font-semibold leading-none tabular-nums text-ink">
                {formatRlt(totals?.spentRlt ?? 0)}
              </p>
              <p className="mt-1.5 whitespace-nowrap font-mono text-[12px] uppercase tracking-[0.06em] text-faint">
                RLT · {formatInt(totals?.qty ?? 0)} items
              </p>
            </div>
            <div className="stat-tile">
              <span className="label">Margin</span>
              <p className={`mt-1 font-mono text-[20px] font-semibold leading-none tabular-nums ${profitClass(totals?.marginPct)}`}>
                {percentText(totals?.marginPct)}
              </p>
              <p className="mt-1.5 whitespace-nowrap font-mono text-[12px] uppercase tracking-[0.06em] text-faint">Profit ÷ spend</p>
            </div>
            <div className="stat-tile" title="Filled orders and the units actually obtained">
              <span className="label">Fills</span>
              <p className="mt-1 font-mono text-[20px] font-semibold leading-none tabular-nums text-signal">
                {formatInt(totals?.fills ?? 0)}
              </p>
              <p className="mt-1.5 whitespace-nowrap font-mono text-[12px] uppercase tracking-[0.06em] text-faint">
                {formatInt(totals?.qty ?? 0)} items
              </p>
            </div>
            <div className="stat-tile" title="Missed orders and the units asked for but never obtained">
              <span className="label">Missed</span>
              <p className="mt-1 font-mono text-[20px] font-semibold leading-none tabular-nums text-danger">
                {formatInt(totals?.failed ?? 0)}
              </p>
              <p className="mt-1.5 whitespace-nowrap font-mono text-[12px] uppercase tracking-[0.06em] text-faint">
                {formatInt(totals?.failedQty ?? 0)} items
              </p>
            </div>
            <div className="stat-tile" title="Fills that broke even or made profit (zero included) divided by completed orders (filled + failed)">
              <span className="label">Winrate</span>
              <p className={`mt-1 font-mono text-[20px] font-semibold leading-none tabular-nums ${winrateClass(winrate)}`}>
                {winrate == null ? "—" : `${formatInt(winrate)}%`}
              </p>
              <p className="mt-1.5 whitespace-nowrap font-mono text-[12px] uppercase tracking-[0.06em] text-faint">
                {formatInt(totals?.wins ?? 0)} / {formatInt((totals?.fills ?? 0) + (totals?.failed ?? 0))} won
              </p>
            </div>
          </div>

          <ul
            className="report-scroll divide-y divide-line/40 xl:hidden"
            tabIndex={0}
            aria-label="Profit by product, scrollable"
          >
            {items.map((item) => (
              <li className="px-4 py-3" key={item.itemId || item.label}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] text-ink">{item.label || shortId(item.itemId)}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[13px] uppercase tracking-[0.08em] text-faint">
                      <span className="whitespace-nowrap">
                        {formatInt(item.fills)} fills / {formatInt(item.qty)} qty
                      </span>
                      <span className="whitespace-nowrap">
                        {formatInt(item.failed)} missed / {formatInt(item.failedQty)} qty
                      </span>
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={`font-mono text-[13px] tabular-nums ${profitClass(item.profitRlt)}`}>
                      {formatSignedRlt(item.profitRlt)}
                    </p>
                    <p className="mt-0.5 font-mono text-[13px] uppercase tracking-[0.08em] text-faint">
                      {percentText(item.marginPct)} margin
                    </p>
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between gap-3 font-mono text-[13px] uppercase tracking-[0.08em] text-faint">
                  <span>
                    Spend {formatRlt(item.spentRlt)} · Avg {fixedPrice(item.avgBuy)}
                  </span>
                  <span className="flex shrink-0 gap-x-2">
                    <span className={winrateClass(reportWinRate(item))}>{rateText(reportWinRate(item))} win</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>

          <div
            className="report-scroll hidden min-w-0 xl:block"
            tabIndex={0}
            role="region"
            aria-label="Profit by product, scrollable"
          >
            <table className="w-full min-w-[920px] border-collapse text-left font-mono text-[13px] tabular-nums">
              <thead className="sticky top-0 z-10 bg-night-900">
                <tr className="border-b-2 border-line text-[12px] uppercase tracking-[0.08em] text-faint">
                  <th scope="col" className="px-4 py-2 font-medium">Product</th>
                  <th scope="col" className="px-3 py-2 font-medium" title="Filled orders / units actually obtained">Fills/qty</th>
                  <th scope="col" className="px-3 py-2 font-medium" title="Missed orders / units that were asked for and never obtained">Missed/qty</th>
                  <th scope="col" className="px-3 py-2 font-medium">Spend</th>
                  <th scope="col" className="px-3 py-2 font-medium">Avg buy</th>
                  <th scope="col" className="px-3 py-2 font-medium">Profit</th>
                  <th scope="col" className="px-3 py-2 font-medium">Margin</th>
                  <th scope="col" className="px-3 py-2 font-medium" title="Fills that broke even or made profit (zero included) divided by completed orders (filled + failed)">Winrate</th>
                  <th scope="col" className="px-4 py-2 font-medium max-[1439px]:hidden">Last</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/40">
                {items.map((item) => (
                  <tr
                    className="transition-colors hover:bg-night-850/60"
                    key={item.itemId || item.label}
                    title={item.itemId ? `item ${item.itemId}` : undefined}
                  >
                    <td className="max-w-[240px] truncate px-4 py-2 text-ink-dim">{item.label || shortId(item.itemId)}</td>
                    <td className="px-3 py-2">
                      <span className="text-signal">{formatInt(item.fills)}</span>
                      <span className="text-faint"> / {formatInt(item.qty)}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="text-danger">{formatInt(item.failed)}</span>
                      <span className="text-faint"> / {formatInt(item.failedQty)}</span>
                    </td>
                    <td className="px-3 py-2 text-ink-dim">{formatRlt(item.spentRlt)}</td>
                    <td className="px-3 py-2 text-ink-dim">{fixedPrice(item.avgBuy)}</td>
                    <td className={`px-3 py-2 ${profitClass(item.profitRlt)}`}>{formatSignedRlt(item.profitRlt)}</td>
                    <td className={`px-3 py-2 ${profitClass(item.marginPct)}`}>{percentText(item.marginPct)}</td>
                    <td className={`px-3 py-2 ${winrateClass(reportWinRate(item))}`}>
                      {rateText(reportWinRate(item))}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-faint max-[1439px]:hidden">
                      <span title={item.lastAt ? new Date(item.lastAt).toLocaleString() : undefined}>
                        {item.lastAt ? relTime(item.lastAt) : "—"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-line text-[12px]">
                  <td className="px-4 py-2.5 uppercase tracking-[0.12em] text-faint">Total</td>
                  <td className="px-3 py-2.5 text-ink-dim">
                    {formatInt(totals?.fills ?? 0)}
                    <span className="text-faint"> / {formatInt(totals?.qty ?? 0)}</span>
                  </td>
                  <td className="px-3 py-2.5 text-ink-dim">
                    {formatInt(totals?.failed ?? 0)}
                    <span className="text-faint"> / {formatInt(totals?.failedQty ?? 0)}</span>
                  </td>
                  <td className="px-3 py-2.5 text-ink-dim">{formatRlt(totals?.spentRlt ?? 0)}</td>
                  <td className="px-3 py-2.5 text-faint">—</td>
                  <td className={`px-3 py-2.5 font-semibold ${profitClass(totals?.profitRlt)}`}>
                    {formatSignedRlt(totals?.profitRlt ?? 0)}
                  </td>
                  <td className={`px-3 py-2.5 ${profitClass(totals?.marginPct)}`}>{percentText(totals?.marginPct)}</td>
                  <td className={`px-3 py-2.5 ${winrateClass(winrate)}`}>
                    {rateText(winrate)}
                  </td>
                  <td className="px-4 py-2.5 text-faint max-[1439px]:hidden">—</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
        </div>
      </div>
    </section>
  );
}
