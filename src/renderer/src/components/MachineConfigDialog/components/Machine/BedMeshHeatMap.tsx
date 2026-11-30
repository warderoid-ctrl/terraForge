import { useId } from "react";
import { createBedMeshInterpolator } from "../../../../../../types/bedMesh";
import type { BedMesh, MachineConfig } from "../../../../../../types";

/** The profile fields that decide how the bed is drawn. */
type BedForm = Pick<MachineConfig, "bedWidth" | "bedHeight" | "origin">;

/**
 * The bed scaled to fit `maxWidth` × `maxHeight`, in the jog pad's
 * orientation. `sx`/`sy` map a fraction across the bed (0..1 from the
 * origin side) to SVG coordinates inside a `pad` margin.
 */
export function bedGeometry(
  form: BedForm,
  maxWidth: number,
  maxHeight: number,
  pad: number,
) {
  const bedW = form.bedWidth > 0 ? form.bedWidth : 1;
  const bedH = form.bedHeight > 0 ? form.bedHeight : 1;
  const scale = Math.min(maxWidth / bedW, maxHeight / bedH);
  const w = bedW * scale;
  const h = bedH * scale;
  const invertX = form.origin === "bottom-right" || form.origin === "top-right";
  const invertY = form.origin === "top-left" || form.origin === "top-right";
  return {
    w,
    h,
    sx: (fx: number) => pad + (invertX ? 1 - fx : fx) * w,
    sy: (fy: number) => pad + (invertY ? fy : 1 - fy) * h,
  };
}

const HEAT_PAD = 26; // room for value labels on edge points
const HEAT_COLS = 60; // colour cells across the bed's longer side
const LABEL_MIN_DX = 48; // point spacing needed to label every point
const LABEL_MIN_DY = 26;

/** Colour for t in 0..1 along the theme's mesh ramp (low → high). */
function meshColor(t: number): string {
  const pct = Math.round(Math.min(1, Math.max(0, t)) * 100);
  return `color-mix(in oklab, var(--tf-mesh-high) ${pct}%, var(--tf-mesh-low))`;
}

/**
 * The probed mesh as a heat map on the bed graphic: colour is the
 * interpolated height compensation will apply, with each probe point
 * marked (hover for its value) and labelled when there's room. Dense
 * meshes fall back to the value grid below the map.
 */
export function MeshHeatMap({ form, mesh }: { form: BedForm; mesh: BedMesh }) {
  const clipId = useId();
  const { xPoints, yPoints } = mesh;
  const { w, h, sx, sy } = bedGeometry(form, 440, 250, HEAT_PAD);
  const interpolate = createBedMeshInterpolator(mesh);
  const zs = mesh.points.map((p) => p.z);
  const min = Math.min(...zs);
  const max = Math.max(...zs);
  const t = (z: number) => (max - min < 1e-6 ? 0.5 : (z - min) / (max - min));
  const xMin = mesh.xMinMM ?? 0;
  const yMin = mesh.yMinMM ?? 0;

  // Cells sized for roughly square pixels at this scale.
  const cols = w >= h ? HEAT_COLS : Math.max(8, Math.round((HEAT_COLS * w) / h));
  const rows = w >= h ? Math.max(8, Math.round((HEAT_COLS * h) / w)) : HEAT_COLS;
  const cells = [];
  if (interpolate) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const fx = (c + 0.5) / cols;
        const fy = (r + 0.5) / rows;
        const z = interpolate(xMin + fx * mesh.widthMM, yMin + fy * mesh.heightMM);
        const x0 = sx(c / cols);
        const x1 = sx((c + 1) / cols);
        const y0 = sy(r / rows);
        const y1 = sy((r + 1) / rows);
        cells.push(
          <rect
            key={`${r}-${c}`}
            x={Math.min(x0, x1)}
            y={Math.min(y0, y1)}
            // A hair of overlap hides anti-aliasing seams between cells.
            width={Math.abs(x1 - x0) + 0.5}
            height={Math.abs(y1 - y0) + 0.5}
            style={{ fill: meshColor(t(z)) }}
          />,
        );
      }
    }
  }

  const showLabels = w / (xPoints - 1) >= LABEL_MIN_DX && h / (yPoints - 1) >= LABEL_MIN_DY;
  const markers = mesh.points.map((p, i) => {
    const cx = sx((i % xPoints) / (xPoints - 1));
    const cy = sy(Math.floor(i / xPoints) / (yPoints - 1));
    const value = `${formatOffset(p.z)} mm`;
    return (
      <g key={i}>
        <title>{`Point ${i + 1} (X ${p.x.toFixed(1)}, Y ${p.y.toFixed(1)}): ${value}${i === 0 ? " — reference" : ""}`}</title>
        {/* Generous invisible hit area for the hover tooltip. */}
        <circle cx={cx} cy={cy} r={12} fill="transparent" />
        {showLabels ? (
          <>
            <rect
              x={cx - 22}
              y={cy - 9}
              width={44}
              height={18}
              rx={4}
              className={`fill-panel ${i === 0 ? "stroke-content" : "stroke-border-ui"}`}
              strokeWidth={1}
              opacity={0.92}
            />
            <text
              x={cx}
              y={cy}
              textAnchor="middle"
              dominantBaseline="central"
              className="fill-content font-mono text-[10px]"
            >
              {formatOffset(p.z)}
            </text>
          </>
        ) : (
          <circle cx={cx} cy={cy} r={3} className="fill-content stroke-panel" strokeWidth={2} />
        )}
      </g>
    );
  });

  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-3">
      <svg
        role="img"
        aria-label={`Bed mesh heat map: offsets from ${formatOffset(min)} to ${formatOffset(max)} mm`}
        width={w + HEAT_PAD * 2}
        height={h + HEAT_PAD * 2}
        className="block shrink-0"
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={HEAT_PAD} y={HEAT_PAD} width={w} height={h} rx={3} />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`} shapeRendering="crispEdges">{cells}</g>
        <rect
          x={HEAT_PAD}
          y={HEAT_PAD}
          width={w}
          height={h}
          rx={3}
          className="fill-none stroke-border-ui"
          strokeWidth={1}
        />
        {markers}
      </svg>

      {/* Scale legend: ends labelled with the measured extremes. */}
      <div className="flex items-center gap-2 text-xs text-content-muted">
        {/* Not "lower/higher": with inverted Z jog the sign means the opposite. */}
        <span>Z offset</span>
        <span className="font-mono text-content">{formatOffset(min)}</span>
        <span
          aria-hidden="true"
          className="h-2.5 w-40 rounded-full border border-border-ui"
          style={{
            background: "linear-gradient(in oklab to right, var(--tf-mesh-low), var(--tf-mesh-high))",
          }}
        />
        <span className="font-mono text-content">{formatOffset(max)}</span>
        <span>mm</span>
      </div>

      {!showLabels && <PointGrid form={form} mesh={mesh} />}
    </div>
  );
}

/**
 * The probe grid laid out as it sits on the bed (same orientation as the
 * jog pad), with each point's offset.
 */
function PointGrid({ form, mesh }: { form: BedForm; mesh: BedMesh }) {
  const { points, xPoints, yPoints } = mesh;
  const invertX = form.origin === "bottom-right" || form.origin === "top-right";
  const invertY = form.origin === "top-left" || form.origin === "top-right";
  const rows = Array.from({ length: yPoints }, (_, r) => r);
  const cols = Array.from({ length: xPoints }, (_, c) => c);
  if (!invertY) rows.reverse(); // Y+ is up on screen unless the origin is at the top.
  if (invertX) cols.reverse();

  return (
    <div
      aria-label="Probed offsets"
      className="grid gap-1.5 mx-auto"
      style={{ gridTemplateColumns: `repeat(${xPoints}, minmax(2.75rem, auto))` }}
    >
      {rows.flatMap((r) =>
        cols.map((c) => {
          const i = r * xPoints + c;
          return (
            <div key={i} className="flex items-center justify-center h-4">
              {points[i] && (
                <span className="text-[10px] font-mono text-content-muted text-center">{formatOffset(points[i].z)}</span>
              )}
            </div>
          );
        }),
      )}
    </div>
  );
}

/** Signed offset to two decimals, with no "-0.00". */
export function formatOffset(value: number): string {
  const rounded = Math.abs(value) < 0.0005 ? 0 : value;
  return `${rounded >= 0 ? "+" : ""}${rounded.toFixed(2)}`;
}
