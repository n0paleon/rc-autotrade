import { useState } from "react";

/**
 * Explanatory diagrams for the manual. They are deliberately HTML/SVG hybrids:
 * the lines are SVG (they must scale), while every label stays real text so it
 * remains sharp and readable on a phone instead of shrinking into the chart.
 */

const CHAIN = [
  { n: "01", title: "TARGET", meta: "harga wajar + qty", tone: "gold" },
  { n: "02", title: "FRAME", meta: "listing termurah", tone: "info" },
  { n: "03", title: "PLAN", meta: "beli atau skip", tone: "signal" },
  { n: "04", title: "GATES", meta: "modal + risiko", tone: "warn" },
  { n: "05", title: "ORDER", meta: "totalPrice + markup", tone: "pink" },
  { n: "06", title: "FILL", meta: "harga beli nyata", tone: "violet" }
];

/**
 * The one-sentence mental model of the whole deck: one market frame produces
 * at most one decision for one target, and every decision is a chain, not a
 * single "if price < target".
 */
export function SignalChain() {
  return (
    <div className="manual-chain" aria-label="Alur satu frame pasar">
      {CHAIN.map((step, index) => (
        <div className="manual-chain-item" key={step.n}>
          <div className="manual-chain-block" data-tone={step.tone}>
            <span className="manual-chain-num">{step.n}</span>
            <strong>{step.title}</strong>
            <span className="manual-chain-meta">{step.meta}</span>
          </div>
          {index < CHAIN.length - 1 ? (
            <span className="manual-chain-arrow" aria-hidden="true">▸</span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/**
 * One item's ask through a bait tick and a real crash.
 *
 * The cheap one-tick print is exactly what auto price exists to buy without
 * dragging the tracked level down. A price that survives the regime window is
 * a different story: the level follows it, which lowers the ceiling below the
 * ask and stops further buys. Coordinates are percentages of the plot box.
 */
export function AutoPriceTrace() {
  const [active, setActive] = useState(null);
  const pins = [
    {
      x: 23.6,
      y: 56.7,
      label: "1 tick di 0,50",
      text: "Ask menyentuh 0,50 RLT selama satu frame, lalu hilang. Karena 0,50 ≤ ceiling 0,60, ini sinyal beli, bukan sampel level."
    },
    {
      x: 40,
      y: 68,
      label: "Zona beli",
      text: "Semua harga di bawah garis ceiling (0,60) boleh dibeli. Harga persis di ceiling juga lolos."
    },
    {
      x: 60,
      y: 56.7,
      label: "Crash bertahan",
      text: "Ask bertahan di 0,50. Engine tidak bisa membelinya (cooldown, rate limit, stok habis) dan jendela regime 60 detik mulai berjalan."
    },
    {
      x: 93.5,
      y: 56.7,
      label: "Level ikut turun",
      text: "Setelah 60 detik, 0,50 diterima sebagai level baru. Ceiling menjadi 0,30, dan ask 0,50 sekarang di atas ceiling: berhenti membeli."
    }
  ];

  return (
    <figure className="manual-figure">
      <div className="manual-chart">
        <div className="manual-chart-plot" role="img" aria-label="Grafik harga: spike murah satu tick, lalu crash yang bertahan dan menurunkan level">
          <svg viewBox="0 0 720 300" className="manual-chart-svg" aria-hidden="true">
            <defs>
              <pattern id="manual-grid" width="22" height="22" patternUnits="userSpaceOnUse">
                <path d="M0 22h22M22 0v22" fill="none" stroke="rgba(99,77,214,0.14)" strokeWidth="1" />
              </pattern>
            </defs>
            <rect x="52" y="18" width="650" height="240" fill="url(#manual-grid)" />
            {/* buy zone: under the first ceiling */}
            <rect x="52" y="170" width="598" height="88" fill="rgba(255,210,63,0.07)" />
            <rect x="650" y="240" width="52" height="18" fill="rgba(255,93,115,0.08)" />
            {/* horizontal references */}
            <line x1="52" y1="82" x2="650" y2="82" stroke="#45e0ff" strokeWidth="2" strokeDasharray="7 5" />
            <line x1="52" y1="170" x2="650" y2="170" stroke="#ffd23f" strokeWidth="2" />
            <line x1="650" y1="240" x2="702" y2="240" stroke="#ffd23f" strokeWidth="2" strokeDasharray="6 4" />
            {/* level steps down when the regime is accepted */}
            <line x1="650" y1="82" x2="650" y2="170" stroke="#45e0ff" strokeWidth="2" strokeDasharray="4 4" />
            <line x1="650" y1="170" x2="702" y2="170" stroke="#45e0ff" strokeWidth="2" />
            {/* ask line */}
            <path
              d="M52 82 L163 82 L168 82 L170 170 L176 170 L178 82 L300 82 L312 170 L702 170"
              fill="none"
              stroke="#ff6bcb"
              strokeWidth="3"
            />
            <circle cx="170" cy="170" r="5" fill="#78f07a" stroke="#05030f" strokeWidth="2" />
            <circle cx="650" cy="170" r="5" fill="#45e0ff" stroke="#05030f" strokeWidth="2" />
            {/* time ticks */}
            {[0, 30, 60, 90, 120].map((tick) => (
              <line key={tick} x1={52 + (tick / 120) * 650} y1="258" x2={52 + (tick / 120) * 650} y2="264" stroke="#8576c4" strokeWidth="1" />
            ))}
          </svg>
          {/* HTML axis labels: sharp at every width */}
          <span className="manual-chart-y" style={{ top: "27.3%" }}>1,00</span>
          <span className="manual-chart-y" style={{ top: "56.7%" }}>0,60</span>
          <span className="manual-chart-y" style={{ top: "80%" }}>0,30</span>
          <span className="manual-chart-x" style={{ left: "7.2%" }}>0s</span>
          <span className="manual-chart-x" style={{ left: "29.8%" }}>30s</span>
          <span className="manual-chart-x" style={{ left: "52.4%" }}>60s</span>
          <span className="manual-chart-x" style={{ left: "74.9%" }}>90s</span>
          <span className="manual-chart-x" style={{ left: "97%" }}>120s</span>
          <span className="manual-chart-label manual-chart-label-level">LEVEL 1,00</span>
          <span className="manual-chart-label manual-chart-label-ceiling">CEILING 0,60</span>
          {pins.map((pin, index) => (
            <button
              key={pin.label}
              type="button"
              className="manual-pin"
              style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
              aria-label={`Sorotan ${index + 1}: ${pin.label}`}
              aria-pressed={active === index}
              data-active={active === index ? "true" : undefined}
              onMouseEnter={() => setActive(index)}
              onMouseLeave={() => setActive((current) => (current === index ? null : current))}
              onFocus={() => setActive(index)}
              onBlur={() => setActive((current) => (current === index ? null : current))}
              onClick={() => setActive((current) => (current === index ? null : index))}
            >
              <span aria-hidden="true">{index + 1}</span>
            </button>
          ))}
        </div>
        <ol className="manual-legend manual-legend-inline">
          {pins.map((pin, index) => (
            <li key={pin.label} data-active={active === index ? "true" : undefined}>
              <span className="manual-legend-num" aria-hidden="true">{index + 1}</span>
              <div>
                <b>{pin.label}</b>
                <p>{pin.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <figcaption className="manual-figure-caption">
        Contoh dengan level 1,00 RLT dan diskon 40 % (ceiling 0,60). Skala waktu dan harga disederhanakan. Yang penting urutannya, bukan angka detiknya.
      </figcaption>
    </figure>
  );
}

/**
 * The quantity branches on one stock ruler. Given the README's worked target
 * (desired 50, high 100, min 5), a level holding 120 units falls in the
 * doubling zone. The marker shows where the frame's stock sits.
 */
export function StockRuler({ desired = 50, high = 100, minimum = 5, stock = 120 }) {
  const max = Math.max(high * 1.3, stock * 1.08, desired * 2.2);
  const pct = (value) => `${Math.min(100, (value / max) * 100)}%`;
  const zones = [
    { from: 0, to: minimum, tone: "danger", label: "skip" },
    { from: minimum, to: desired, tone: "warn", label: "partial" },
    { from: desired, to: high, tone: "info", label: "qty normal" },
    { from: high, to: max, tone: "signal", label: "double" }
  ];
  const marks = [
    { value: minimum, label: "min", note: `${minimum}` },
    { value: desired, label: "desired", note: `${desired}` },
    { value: high, label: "high", note: `${high}` },
    { value: stock, label: "stok", note: `${stock}` }
  ];
  return (
    <figure className="manual-figure">
      <div className="manual-ruler" aria-hidden="true">
        {zones.map((zone) => {
          const width = ((zone.to - zone.from) / max) * 100;
          return (
          <div
            key={zone.label}
            className="manual-ruler-zone"
            data-tone={zone.tone}
            data-narrow={width < 11 ? "true" : undefined}
            style={{ left: pct(zone.from), width: `${width}%` }}
          >
            <span>{zone.label}</span>
          </div>
          );
        })}
        {marks.map((mark) => (
          <div key={mark.label} className="manual-ruler-mark" style={{ left: pct(mark.value) }}>
            <span className="manual-ruler-tick" />
            <span className="manual-ruler-label">{mark.label} {mark.note}</span>
          </div>
        ))}
        <div className="manual-ruler-stock" style={{ left: pct(stock) }}>
          <span aria-hidden="true" />
        </div>
      </div>
      <div className="manual-ruler-legend">
        <span data-tone="danger">0-4 · stok &lt; min → skip</span>
        <span data-tone="warn">5-49 · stok &lt; desired → beli partial (semua stok)</span>
        <span data-tone="info">50-99 · qty = desired</span>
        <span data-tone="signal">100+ · qty = 2 × desired, lalu di-clamp ke stok</span>
      </div>
      <figcaption className="manual-figure-caption">
        desired 50, high 100, min 5, stok pasar 120. Stok 120 berarti qty 100. Bila stok 70, qty tetap 100 tetapi di-clamp menjadi 70.
      </figcaption>
    </figure>
  );
}
