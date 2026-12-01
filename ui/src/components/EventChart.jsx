import { useEffect, useMemo, useState } from "react";
import {
  Area,
  ComposedChart,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import { SquareDot } from "./ChartDot.jsx";
import {
  bucketEvents,
  EVENT_DEFAULT_PERIOD,
  EVENT_DEFAULT_TIMEFRAME,
  EVENT_PERIODS,
  EVENT_TIMEFRAMES,
  summarizeEvents
} from "../lib/events.js";
import { formatInt } from "../lib/format.js";
import { Icon } from "./ModalShell.jsx";

const REFRESH_MS = 60_000;

function pad(value) {
  return String(value).padStart(2, "0");
}

function clock(ts) {
  const date = new Date(ts);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function day(ts) {
  return new Date(ts).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

function rangeLabel(start, bucketMs) {
  const from = new Date(start);
  const to = new Date(start + bucketMs);
  const sameDay =
    from.getDate() === to.getDate() &&
    from.getMonth() === to.getMonth() &&
    from.getFullYear() === to.getFullYear();
  if (sameDay) return `${clock(start)}–${clock(start + bucketMs)}`;
  return `${day(start)} ${clock(start)}–${day(start + bucketMs)} ${clock(start + bucketMs)}`;
}

function axisTick(value, days) {
  const date = new Date(value);
  const hours = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (days <= 1) return hours;
  return `${date.getDate()}/${date.getMonth() + 1} ${hours}`;
}

function EventTooltip({ active, payload, bucketMs }) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  const minutes = bucketMs / 60_000;
  const rate = minutes > 0 ? point.n / minutes : 0;
  return (
    <div className="chart-tip">
      <span>{rangeLabel(point.t, bucketMs)}</span>
      <strong>{formatInt(point.n)} events</strong>
      <span className="text-faint">{rate.toFixed(1)}/min</span>
    </div>
  );
}

function Segmented({ label, options, value, onChange }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-faint max-sm:hidden">
        {label}
      </span>
      <div
        className="flex items-center gap-0.5 border-2 border-line bg-night-950 p-0.5"
        role="group"
        aria-label={label}
      >
        {options.map((option) => (
          <button
            key={option.key}
            type="button"
            aria-pressed={value === option.key}
            className={`seg-tab ${
              value === option.key
                ? "bg-pink font-bold text-[#2a0018]"
                : "text-faint hover:bg-night-850 hover:text-ink-dim"
            }`}
            onClick={() => onChange(option.key)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Market-frame activity over the last 1/3/7 days.
 *
 * The worker counts every frame into 5-minute buckets; this panel re-buckets
 * those rows to the chosen timeframe and aligns the bars to the viewer's local
 * clock, which is what makes "21:00 is the busy hour" readable.
 */
export default function EventChart({ request, onSummary }) {
  const [period, setPeriod] = useState(EVENT_DEFAULT_PERIOD);
  const [timeframe, setTimeframe] = useState(EVENT_DEFAULT_TIMEFRAME);
  const [points, setPoints] = useState([]);
  const [status, setStatus] = useState("loading");
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    let timer = null;
    setPoints([]);
    setStatus("loading");

    const load = async () => {
      try {
        const data = await request(`/api/events?days=${period}`);
        if (!alive) return;
        setPoints(Array.isArray(data?.points) ? data.points : []);
        setError(null);
        setStatus("ready");
      } catch (caught) {
        if (!alive) return;
        setError(caught?.message || "Could not load market history.");
        // A failed poll must not blank a chart that already has history; only a
        // first load with nothing to show earns the full error state.
        setStatus((previous) => (previous === "loading" ? "error" : "stale"));
      }
    };

    load();
    timer = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [period, request]);

  const days = EVENT_PERIODS.find((item) => item.key === period)?.days ?? 1;
  const frame = EVENT_TIMEFRAMES[timeframe] ?? EVENT_TIMEFRAMES[EVENT_DEFAULT_TIMEFRAME];
  const data = useMemo(
    () => bucketEvents(points, { days, bucketMs: frame.ms }),
    [points, days, frame.ms]
  );
  const { total, peak, average } = useMemo(() => summarizeEvents(data), [data]);
  const busiest = peak?.t ?? null;
  const yMax = Math.max(1, peak?.n ?? 0);

  // The insight rail shows how busy the window behind this tab is; the panel
  // owns the data, so it reports the number instead of the rail refetching it.
  useEffect(() => {
    onSummary?.(total);
  }, [total, onSummary]);

  let overlay = null;
  if (status === "loading") overlay = "Loading market history…";
  else if (status === "error") overlay = error || "Could not load market history.";
  else if (total === 0)
    overlay = points.length
      ? "No market events in this window"
      : "No signal — waiting for the first market frame";

  const peakLabel = peak
    ? `${days > 1 ? `${day(peak.t)} ` : ""}${rangeLabel(peak.t, frame.ms)}`
    : "—";

  return (
    <section className="panel min-w-0" data-accent="pink" aria-label="Market activity">
      <div className="panel-head flex-wrap gap-y-2">
        <h2 className="panel-title">
          <Icon name="i-clock" className="h-4 w-4 text-pink" />
          Market activity
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Period"
            value={period}
            onChange={setPeriod}
            options={EVENT_PERIODS}
          />
          <Segmented
            label="Bucket"
            value={timeframe}
            onChange={setTimeframe}
            options={Object.entries(EVENT_TIMEFRAMES).map(([key, config]) => ({
              key,
              label: config.label
            }))}
          />
        </div>
      </div>

      <div className="px-4 pb-4 pt-3">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 font-mono text-label uppercase tracking-[0.08em] text-faint">
          <span>
            Events{" "}
            <strong className="tabular-nums text-pink">{formatInt(total)}</strong>
          </span>
          <span>
            Peak{" "}
            <strong className="tabular-nums text-gold">{formatInt(peak?.n ?? 0)}</strong>{" "}
            <span className="text-faint">{peak ? peakLabel : ""}</span>
          </span>
          <span>
            Avg/bucket <strong className="tabular-nums text-ink-dim">{average.toFixed(1)}</strong>
          </span>
          {status === "stale" ? (
            <span className="ml-auto text-warn" title={error || "Retrying"}>
              Stale · retrying
            </span>
          ) : (
            <span className="ml-auto text-faint" aria-hidden="true">
              {days}D · {frame.minutes}M BUCKETS
            </span>
          )}
        </div>

        <div
          className="relative mt-2 h-[140px] sm:h-[168px]"
          role="img"
          aria-label={`Market activity over ${days} day${days === 1 ? "" : "s"} in ${frame.minutes} minute buckets: ${formatInt(total)} events${
            peak ? `, busiest ${peakLabel} with ${formatInt(peak.n)}` : ""
          }`}
        >
          {overlay ? (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-night-950/70 px-3 text-center font-mono text-[12px] uppercase tracking-[0.08em] text-faint">
              {overlay}
            </div>
          ) : null}
          <ResponsiveContainer width="100%" height="100%">
            {/* Right margin keeps the `d/M HH:00` label on the last tick from
                being clipped at the plot edge. */}
            <ComposedChart data={data} margin={{ top: 8, right: 38, left: 0, bottom: 0 }}>
              {/* 8-bit fill: a 2px checker instead of a smooth gradient wash.
                  The line steps between buckets because a bucket count holds
                  for its whole window — a slope would invent movement. */}
              <defs>
                <pattern id="event-dither" width="4" height="4" patternUnits="userSpaceOnUse">
                  <rect width="2" height="2" fill="#ff6bcb" fillOpacity="0.5" />
                </pattern>
              </defs>
              <XAxis
                dataKey="t"
                type="number"
                scale="time"
                domain={["dataMin", "dataMax"]}
                tickFormatter={(value) => axisTick(value, days)}
                tick={{
                  fill: "#8576c4",
                  fontSize: 12,
                  fontFamily: "JetBrains Mono, monospace",
                  letterSpacing: "0.02em"
                }}
                tickLine={false}
                axisLine={false}
                minTickGap={36}
                padding={{ left: 0, right: 0 }}
              />
              <YAxis hide domain={[0, yMax]} />
              <Tooltip
                content={<EventTooltip bucketMs={frame.ms} />}
                cursor={{ stroke: "#ff6bcb", strokeOpacity: 0.35, strokeDasharray: "3 4" }}
                wrapperStyle={{ outline: "none" }}
              />
              <Area
                type="stepAfter"
                dataKey="n"
                stroke="#ff6bcb"
                strokeWidth={2}
                fill="url(#event-dither)"
                fillOpacity={1}
                dot={false}
                isAnimationActive={false}
                activeDot={<SquareDot fill="#ffd23f" size={7} />}
              />
              {busiest != null && peak?.n > 0 ? (
                <ReferenceDot
                  x={busiest}
                  y={peak.n}
                  fill="#ffd23f"
                  stroke="#080617"
                  strokeWidth={2}
                  shape={<SquareDot fill="#ffd23f" size={7} />}
                  ifOverflow="extendDomain"
                />
              ) : null}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
}
