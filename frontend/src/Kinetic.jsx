import { useId, useRef } from "react";
import { useInViewOnce } from "./useInViewOnce";

/**
 * Kinetic data layer — dashboard-only components (mounted under
 * .bento-app-shell via Charts/Operations), so Login never sees them.
 */

const SPARK_TONES = {
  hot: "#fca18d",
  amber: "#f5b942",
  coral: "#f27457",
  gain: "#34d399",
  teal: "#2dd4bf",
};

function smoothPath(pts) {
  if (pts.length < 2) return "";
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

/** Decorative mini trend line that draws itself when scrolled into view. */
export function KineticSparkline({ data = [], tone = "amber", className = "" }) {
  const [ref, inView] = useInViewOnce({ threshold: 0.35 });
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const color = SPARK_TONES[tone] || SPARK_TONES.amber;

  const values = (Array.isArray(data) ? data : [])
    .map(Number)
    .filter((v) => Number.isFinite(v));
  const W = 120;
  const H = 34;
  const PAD_X = 3;
  const PAD_Y = 5;

  let line = "";
  let area = "";
  let end = { x: W - PAD_X, y: H / 2 };
  if (values.length > 1) {
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || Math.abs(max) || 1;
    const pts = values.map((v, i) => ({
      x: PAD_X + (i / (values.length - 1)) * (W - PAD_X * 2),
      y: PAD_Y + (1 - (v - min) / span) * (H - PAD_Y * 2),
    }));
    line = smoothPath(pts);
    end = pts[pts.length - 1];
    area = `${line} L ${end.x.toFixed(2)} ${H - 2} L ${pts[0].x.toFixed(2)} ${H - 2} Z`;
  } else {
    line = `M ${PAD_X} ${H / 2} L ${W - PAD_X} ${H / 2}`;
    area = `${line} L ${W - PAD_X} ${H - 2} L ${PAD_X} ${H - 2} Z`;
  }

  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={`kt-spark is-${tone} ${inView ? "is-in" : ""} ${className}`.trim()}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`ktSpark${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.32} />
          <stop offset="100%" stopColor={color} stopOpacity={0.02} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#ktSpark${uid})`} className="kt-spark-area" />
      <path
        d={line}
        fill="none"
        stroke={color}
        className="kt-spark-line"
        pathLength="100"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx={end.x} cy={end.y} r="4.5" fill={color} opacity="0.25" className="kt-spark-dot-halo" />
      <circle cx={end.x} cy={end.y} r="2.1" fill={color} stroke="#0b0d10" strokeWidth="1.2" />
    </svg>
  );
}

/**
 * Pointer-tracking highlight frame for Recharts. The overlay follows the
 * cursor (vertical guide + halo + ring) while Recharts' own tooltip still
 * handles the readout. Updates CSS vars directly — no re-renders.
 */
export function KineticChartFrame({ className = "", children }) {
  const frameRef = useRef(null);
  const overlayRef = useRef(null);

  const handleMove = (e) => {
    const el = frameRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    el.style.setProperty("--kt-x", `${Math.round(e.clientX - rect.left)}px`);
    el.style.setProperty("--kt-y", `${Math.round(e.clientY - rect.top)}px`);
    if (overlayRef.current) overlayRef.current.style.opacity = "1";
  };

  const handleLeave = () => {
    if (overlayRef.current) overlayRef.current.style.opacity = "0";
  };

  return (
    <div
      ref={frameRef}
      className={`kt-chart ${className}`.trim()}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
    >
      {children}
      <div ref={overlayRef} className="kt-chart-overlay" aria-hidden="true">
        <span className="kt-chart-halo" />
        <span className="kt-chart-line" />
        <span className="kt-chart-ring" />
      </div>
    </div>
  );
}
