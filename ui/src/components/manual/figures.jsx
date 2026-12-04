import { useState } from "react";
import { formatCopy, useManualCopy } from "./copy/index.jsx";

/**
 * Explanatory diagrams for the manual. They are deliberately HTML/SVG hybrids:
 * the lines are SVG (they must scale), while every label stays real text so it
 * remains sharp and readable on a phone instead of shrinking into the chart.
 * Geometry lives here; wording lives in the copy bundle, so both languages
 * share the same drawing.
 */

/** Step numbers and tones are design, not copy: only title/meta are translated. */
const CHAIN_STEPS = [
  { n: "01", tone: "gold" },
  { n: "02", tone: "info" },
  { n: "03", tone: "signal" },
  { n: "04", tone: "warn" },
  { n: "05", tone: "pink" },
  { n: "06", tone: "violet" }
];

/**
 * The one-sentence mental model of the whole deck: one market frame produces
 * at most one decision for one target, and every decision is a chain, not a
 * single "if price < target".
 */
export function SignalChain() {
  const chain = useManualCopy().figures.chain;
  return (
    <div className="manual-chain" aria-label={chain.aria}>
      {CHAIN_STEPS.map((step, index) => {
        const copy = chain.steps[index] || {};
        return (
          <div className="manual-chain-item" key={step.n}>
            <div className="manual-chain-block" data-tone={step.tone}>
              <span className="manual-chain-num">{step.n}</span>
              <strong>{copy.title}</strong>
              <span className="manual-chain-meta">{copy.meta}</span>
            </div>
            {index < CHAIN_STEPS.length - 1 ? (
              <span className="manual-chain-arrow" aria-hidden="true">▸</span>
            ) : null}
          </div>
        );
      })}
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
const TRACE_PINS = [
  { id: "tick", x: 23.6, y: 56.7 },
  { id: "buy", x: 40, y: 68 },
  { id: "crash", x: 60, y: 56.7 },
  { id: "level", x: 93.5, y: 56.7 }
];

/** Top-to-bottom price gridlines; only the labels are localised (decimal comma). */
const TRACE_Y = [
  { top: "27.3%" },
  { top: "56.7%" },
  { top: "80%" }
];

const TRACE_X = [
  { left: "7.2%", label: "0s" },
  { left: "29.8%", label: "30s" },
  { left: "52.4%", label: "60s" },
  { left: "74.9%", label: "90s" },
  { left: "97%", label: "120s" }
];

export function AutoPriceTrace() {
  const trace = useManualCopy().figures.autoTrace;
  const [active, setActive] = useState(null);

  return (
    <figure className="manual-figure">
      <div className="manual-chart">
        <div className="manual-chart-plot" role="img" aria-label={trace.chartAria}>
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
          {TRACE_Y.map((line, index) => (
            <span key={line.top} className="manual-chart-y" style={{ top: line.top }}>
              {trace.yAxis[index]}
            </span>
          ))}
          {TRACE_X.map((line) => (
            <span key={line.left} className="manual-chart-x" style={{ left: line.left }}>{line.label}</span>
          ))}
          <span className="manual-chart-label manual-chart-label-level">{trace.levelLabel}</span>
          <span className="manual-chart-label manual-chart-label-ceiling">{trace.ceilingLabel}</span>
          {TRACE_PINS.map((pin, index) => {
            const copy = trace.pins[pin.id] || {};
            return (
              <button
                key={pin.id}
                type="button"
                className="manual-pin"
                style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
                aria-label={formatCopy(trace.highlightAria, { n: index + 1, label: copy.label })}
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
            );
          })}
        </div>
        <ol className="manual-legend manual-legend-inline">
          {TRACE_PINS.map((pin, index) => {
            const copy = trace.pins[pin.id] || {};
            return (
              <li key={pin.id} data-active={active === index ? "true" : undefined}>
                <span className="manual-legend-num" aria-hidden="true">{index + 1}</span>
                <div>
                  <b>{copy.label}</b>
                  <p>{copy.text}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      <figcaption className="manual-figure-caption">{trace.caption}</figcaption>
    </figure>
  );
}

const RULER_ZONES = [
  { id: "skip", from: 0, to: "minimum", tone: "danger" },
  { id: "partial", from: "minimum", to: "desired", tone: "warn" },
  { id: "normal", from: "desired", to: "high", tone: "info" },
  { id: "double", from: "high", tone: "signal" }
];

const RULER_MARKS = [
  { id: "min", value: "minimum" },
  { id: "desired", value: "desired" },
  { id: "high", value: "high" },
  { id: "stock", value: "stock" }
];

/**
 * The quantity branches on one stock ruler. Given the README's worked target
 * (desired 50, high 100, min 5), a level holding 120 units falls in the
 * doubling zone. The marker shows where the frame's stock sits.
 */
export function StockRuler({ desired = 50, high = 100, minimum = 5, stock = 120 }) {
  const ruler = useManualCopy().figures.stockRuler;
  const max = Math.max(high * 1.3, stock * 1.08, desired * 2.2);
  const pct = (value) => `${Math.min(100, (value / max) * 100)}%`;
  const values = { desired, high, minimum, stock };
  const bound = (value, fallback) =>
    typeof value === "number" ? value : value === undefined ? fallback : values[value];
  const zones = RULER_ZONES.map((zone) => ({
    ...zone,
    from: bound(zone.from, 0),
    to: bound(zone.to, max)
  }));
  const marks = RULER_MARKS.map((mark) => ({ ...mark, value: values[mark.value] }));

  return (
    <figure className="manual-figure">
      <div className="manual-ruler" aria-hidden="true">
        {zones.map((zone) => {
          const width = ((zone.to - zone.from) / max) * 100;
          return (
            <div
              key={zone.id}
              className="manual-ruler-zone"
              data-tone={zone.tone}
              data-narrow={width < 11 ? "true" : undefined}
              style={{ left: pct(zone.from), width: `${width}%` }}
            >
              <span>{ruler.zones[zone.id]}</span>
            </div>
          );
        })}
        {marks.map((mark) => (
          <div key={mark.id} className="manual-ruler-mark" style={{ left: pct(mark.value) }}>
            <span className="manual-ruler-tick" />
            <span className="manual-ruler-label">{ruler.marks[mark.id]} {mark.value}</span>
          </div>
        ))}
        <div className="manual-ruler-stock" style={{ left: pct(stock) }}>
          <span aria-hidden="true" />
        </div>
      </div>
      <div className="manual-ruler-legend">
        {ruler.legend.map((item, index) => (
          <span key={index} data-tone={zones[index]?.tone}>{item}</span>
        ))}
      </div>
      <figcaption className="manual-figure-caption">{ruler.caption}</figcaption>
    </figure>
  );
}
