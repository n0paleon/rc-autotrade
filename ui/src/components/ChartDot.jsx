/**
 * Square marker for the deck's charts.
 *
 * Recharts draws round dots, which are the one smooth edge left on an 8-bit
 * surface. A square is also the honest shape for a bucket: it marks one sample,
 * not a smooth interpolation through it.
 */
export function SquareDot({ cx, cy, fill = "#ffd23f", stroke = "#080617", size = 6 }) {
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return (
    <rect
      x={cx - size / 2}
      y={cy - size / 2}
      width={size}
      height={size}
      fill={fill}
      stroke={stroke}
      strokeWidth={2}
      shapeRendering="crispEdges"
    />
  );
}
