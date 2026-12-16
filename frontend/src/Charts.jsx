import { useRef, useState } from "react";
import {
  Area,
  Bar,
  Line,
  ResponsiveContainer,
  ComposedChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from "recharts";
import {
  AlertTriangle,
  CheckCircle2,
  Zap,
  Wind,
  Activity,
  ArrowRight,
  Droplets,
} from "lucide-react";
import { day, fmt, money } from "./economics";
import { FlowBar } from "./FlowBar";
import { ScrollRevealCard } from "./ScrollReveal";

const energyFmt = (kwh) =>
  kwh >= 1000 ? `${fmt(kwh / 1000, 2)} MWh` : `${fmt(kwh, 1)} kWh`;

export function FloatingTiltCard({ className = "", children }) {
  const cardRef = useRef(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, ty: 0, gx: 50, gy: 50, active: false });

  function canTilt() {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return (
      window.matchMedia("(hover: hover)").matches &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function handleMouseMove(e) {
    if (!canTilt() || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    const ry = Number(((px - 0.5) * 10).toFixed(2));
    const rx = Number(((0.5 - py) * 10).toFixed(2));
    setTilt({
      rx: Math.max(-5, Math.min(5, rx)),
      ry: Math.max(-5, Math.min(5, ry)),
      ty: -4,
      gx: Math.round(px * 100),
      gy: Math.round(py * 100),
      active: true,
    });
  }

  function handleMouseLeave() {
    setTilt({ rx: 0, ry: 0, ty: 0, gx: 50, gy: 50, active: false });
  }

  return (
    <div style={{ perspective: "1000px" }} className="h-full">
      <div
        ref={cardRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        className={`relative overflow-hidden h-full ${className}`}
        style={{
          transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateY(${tilt.ty}px)`,
          transition: tilt.active
            ? "transform 110ms ease-out"
            : "transform 350ms cubic-bezier(0.22, 1, 0.36, 1)",
          transformStyle: "preserve-3d",
        }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-opacity duration-300"
          style={{
            opacity: tilt.active ? 1 : 0,
            background: `radial-gradient(240px circle at ${tilt.gx}% ${tilt.gy}%, rgba(242, 116, 87, 0.14), rgba(255, 255, 255, 0.08) 45%, transparent 72%)`,
          }}
        />
        {children}
      </div>
    </div>
  );
}

function RadialSoilingGauge({ pct, actionNeeded }) {
  const clamped = Math.min(35, Math.max(0, Number(pct) || 0));
  const ratio = Math.min(1, clamped / 25); // 25% = full arc sweep for crisp visual sensitivity
  const cx = 100;
  const cy = 96;
  const r = 70;
  const startDeg = 140;
  const sweepDeg = 260;
  const endDeg = startDeg + sweepDeg * ratio;

  const toRad = (deg) => (deg * Math.PI) / 180;
  const pt = (deg, rad = r) => ({
    x: cx + rad * Math.cos(toRad(deg)),
    y: cy + rad * Math.sin(toRad(deg)),
  });

  const describeArc = (sDeg, eDeg) => {
    const start = pt(sDeg);
    const end = pt(eDeg);
    const large = eDeg - sDeg > 180 ? 1 : 0;
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  };

  const trackPath = describeArc(startDeg, startDeg + sweepDeg);
  const activePath = ratio > 0.005 ? describeArc(startDeg, endDeg) : null;
  const tip = pt(endDeg);
  const strokeColor = actionNeeded ? "#F27457" : pct >= 4 ? "#F5B942" : "#4DB6AC";

  const ticks = Array.from({ length: 25 }, (_, i) => {
    const a = startDeg + (sweepDeg * i) / 24;
    const p1 = pt(a, r + 9);
    const p2 = pt(a, r + 15);
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, major: i % 6 === 0 };
  });

  return (
    <div className="relative flex items-center justify-center my-2">
      <svg viewBox="0 0 200 170" className="w-52 h-44" aria-label={`Array soiling ${fmt(pct, 2)}%`}>
        <defs>
          <filter id="controlGaugeGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feDropShadow dx="0" dy="0" stdDeviation="3.5" floodColor={strokeColor} floodOpacity="0.6" />
          </filter>
        </defs>
        {ticks.map((t, idx) => (
          <line
            key={idx}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={t.major ? "rgba(255,255,255,0.35)" : "rgba(255,255,255,0.12)"}
            strokeWidth={t.major ? 1.8 : 1}
            strokeLinecap="round"
          />
        ))}
        <path
          d={trackPath}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="10"
          strokeLinecap="round"
        />
        {activePath && (
          <path
            d={activePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="10"
            strokeLinecap="round"
            filter="url(#controlGaugeGlow)"
          />
        )}
        <circle
          cx={tip.x}
          cy={tip.y}
          r="4.5"
          fill="#ffffff"
          stroke={strokeColor}
          strokeWidth="2.5"
        />
        <text
          x={cx}
          y={cy + 2}
          textAnchor="middle"
          fill="#ffffff"
          fontSize="27"
          fontWeight="700"
          className="font-kpi"
        >
          {fmt(pct, 2)}%
        </text>
        <text
          x={cx}
          y={cy + 22}
          textAnchor="middle"
          fill="#94a3b8"
          fontSize="11.5"
          fontWeight="500"
        >
          soiling loss
        </text>
      </svg>
    </div>
  );
}

export function OverviewBento({
  site,
  profile,
  status: s,
  forecast,
  plan,
  cost,
  tariff: _tariff,
  kwhInput,
  setKwhInput,
  onSubmitKwh,
  kwhNote,
  actionBusy,
  busy,
  onOpenWashModal,
  onOpenForecast,
  animateEntrance: _animateEntrance = false,
}) {
  const [hoveredBar, setHoveredBar] = useState(null);
  const soilingPct = Number(s?.current_soiling_pct || 0);
  const deliveredPct = (100 - Math.min(100, Math.max(0, soilingPct))).toFixed(2);
  const actionNeeded = soilingPct > 9.0;

  const daysSinceWash = Math.max(0, Number(s?.days_since_last_wash ?? 0));
  const dailyRevLoss = Number(s?.daily_revenue_loss_inr || 0);
  const totalRevLoss = Math.max(
    dailyRevLoss,
    Math.round(dailyRevLoss * Math.max(1, daysSinceWash * 0.55)),
  );

  const pm10Now = Number(s?.latest_pm10_ugm3 || 0);
  const dustNow = Number(s?.latest_dust_ugm3 || 0);
  const pm10MarkerPct = Math.min(96, Math.max(4, (pm10Now / 200) * 100));

  const rows14 = (plan?.rows || []).slice(0, 14);
  const maxBarLoss = Math.max(1, ...rows14.map((r) => Number(r.predicted_soiling_pct || 0)));
  const rangeLabel =
    rows14.length >= 2
      ? `${day(rows14[0].date)} – ${day(rows14[rows14.length - 1].date)}`
      : "Next 14 days";

  let washBigDate = "Hold";
  let washYearDay = "Monitor dust";
  let washSubhead = "No wash needed in 14d";
  if (plan?.date) {
    const dtObj = new Date(plan.date + "T00:00:00");
    washBigDate = day(plan.date);
    washYearDay = `${dtObj.toLocaleDateString("en-GB", { weekday: "long" })} · ${dtObj.getFullYear()}`;
    washSubhead = `Wash on ${plan.date}`;
  }

  const baselinePrPct = ((s?.clean_baseline_pr || 0.86) * 100).toFixed(1);
  const commYear = s?.commissioning_year || 2026;
  const lastUpdatedLabel = s?.last_updated ? s.last_updated.replace("T", " ") : "Live";

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* A. MAIN CONTROL-ROOM CONTAINER */}
      <div className="control-room-console border border-white/10 rounded-xl overflow-hidden shadow-[0_24px_60px_rgba(0,0,0,0.45)]">
        {/* B. UPPER SPLIT HERO */}
        <div className="grid grid-cols-1 lg:grid-cols-12">
          {/* Left Column (lg:col-span-7) */}
          <div className="lg:col-span-7 p-8 sm:p-10 flex flex-col justify-between">
            <div>
              <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-slate-400 mb-3">
                {site} &bull; {profile.label} &bull; {forecast?.model_source || s?.model_source || "XGBoost Forecaster"}
              </div>

              {/* Giant Amber Display Readout */}
              <div className="font-kpi text-[#F5B942] font-bold text-6xl sm:text-7xl tracking-tight tabular-nums leading-none">
                {deliveredPct}
                <sup className="text-3xl sm:text-4xl font-semibold align-top ml-1">%</sup>
              </div>

              {/* Editorial Sub-Headline */}
              <h1 className="mt-3 mb-0 text-[#F3F4F6] font-semibold text-2xl sm:text-3xl leading-snug max-w-md">
                of clean-sky output is reaching the grid.
              </h1>

              {/* Diagnostic Copy */}
              <p className="mt-4 mb-0 text-sm text-slate-400 leading-relaxed max-w-md">
                It has been <span className="text-slate-200 font-semibold">{daysSinceWash} days</span> since the last wash.{" "}
                {actionNeeded
                  ? "Soiling is past the 9% action line."
                  : "Soiling remains below the 9% action line."}{" "}
                Every dry day erodes yield. The optimizer recommends washing on{" "}
                <span className="font-kpi text-slate-200">{plan?.date || "the next optimal window"}</span>.
              </p>

              {/* Action Row */}
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  className="bg-[#F5B942] hover:bg-[#F7C55F] text-[#141619] font-semibold text-xs sm:text-sm px-4 py-2.5 rounded-full border-0 inline-flex items-center gap-2 transition-colors"
                  disabled={busy || actionBusy}
                  onClick={onOpenWashModal}
                >
                  <Droplets className="w-4 h-4" />
                  <span>Log wash completed</span>
                </button>

                {onOpenForecast && (
                  <button
                    type="button"
                    className="bg-transparent border-0 text-slate-200 hover:text-white text-xs sm:text-sm font-medium px-3 py-2 inline-flex items-center gap-1.5 transition-colors"
                    onClick={onOpenForecast}
                  >
                    <span>See the 14-day forecast</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Bottom 3-Metric Strip */}
            <div className="mt-8 pt-6 border-t border-white/10 grid grid-cols-3 gap-4 sm:gap-6">
              <div>
                <div className="text-xs text-slate-400">Lost in 24 h</div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-[#F27457] font-mono font-semibold text-lg tabular-nums">
                    {fmt(s?.last_24h_lost_kwh, 0)}
                  </span>
                  <span className="text-xs text-slate-500">kWh</span>
                </div>
              </div>

              <div>
                <div className="text-xs text-slate-400">Revenue bleed</div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-white font-mono font-semibold text-lg tabular-nums">
                    {money(dailyRevLoss)}
                  </span>
                  <span className="text-xs text-slate-500">per day</span>
                </div>
              </div>

              <div>
                <div className="text-xs text-slate-400">Lost since last wash</div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-white font-mono font-semibold text-lg tabular-nums">
                    {money(totalRevLoss)}
                  </span>
                  <span className="text-xs text-slate-500 font-mono">{daysSinceWash}d</span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column (lg:col-span-5) */}
          <div className="lg:col-span-5 p-8 sm:p-10 border-t lg:border-t-0 lg:border-l border-white/10 flex flex-col justify-between bg-black/20">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-200">Array soiling</span>
              <span
                className={
                  actionNeeded
                    ? "border border-[#F27457]/40 bg-[#F27457]/10 text-[#F27457] font-mono text-[11px] px-2.5 py-1 rounded-full"
                    : "border border-[#4DB6AC]/40 bg-[#4DB6AC]/10 text-[#4DB6AC] font-mono text-[11px] px-2.5 py-1 rounded-full"
                }
              >
                &bull; {actionNeeded ? "Action needed" : "Optimal"}
              </span>
            </div>

            <RadialSoilingGauge pct={soilingPct} actionNeeded={actionNeeded} />

            <div className="pt-5 border-t border-white/10 flex items-center justify-between text-xs">
              <div>
                <div className="text-slate-500">Clean-sky baseline PR</div>
                <div className="text-slate-200 font-mono font-semibold mt-0.5">
                  {baselinePrPct}%
                </div>
              </div>
              <div className="text-right">
                <div className="text-slate-500">Commissioned</div>
                <div className="text-slate-200 font-mono font-semibold mt-0.5">
                  {commYear}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* C. FULL-WIDTH GOLDEN-AMBER TEAR-OFF WASH TICKET */}
        <div className="bg-[#F5B942] text-[#141619] px-8 py-6 border-t-2 border-dashed border-[#141619]/30 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* Left: Next wash window */}
          <div className="lg:col-span-5 space-y-2">
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-medium text-[#141619]/75">Next wash window</span>
              <span className="border border-[#141619]/60 font-mono text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded">
                {plan?.date ? "RECOMMENDED" : "MONITOR"}
              </span>
            </div>

            <div className="flex flex-wrap items-baseline gap-3">
              <span className="font-kpi text-4xl sm:text-5xl font-extrabold tracking-tight tabular-nums leading-none">
                {washBigDate}
              </span>
              <div className="flex flex-col">
                <span className="font-semibold text-xs">{washYearDay}</span>
                <span className="font-mono text-[11px] text-[#141619]/75">{washSubhead}</span>
              </div>
            </div>
          </div>

          {/* Right: 14-day dust build */}
          <div className="lg:col-span-7 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#141619]">14-day dust build</span>
              <span className="font-mono text-[11px] text-[#141619]/70">{rangeLabel}</span>
            </div>

            <div
              className="grid grid-cols-14 items-end gap-1.5 h-10"
              role="list"
              aria-label="14-day dust build bars"
            >
              {rows14.map((r, idx) => {
                const isWash = plan?.date ? r.date === plan.date : idx === 0;
                const hPct = Math.max(
                  20,
                  Math.round((Number(r.predicted_soiling_pct || 0) / maxBarLoss) * 100),
                );
                return (
                  <button
                    key={r.date}
                    type="button"
                    role="listitem"
                    style={{ height: `${hPct}%` }}
                    className={`w-full rounded-sm border-0 p-0 transition-colors cursor-pointer ${
                      isWash
                        ? "bg-[#141619]"
                        : "bg-[#141619]/25 hover:bg-[#141619]/50"
                    }`}
                    onMouseEnter={() => setHoveredBar(idx)}
                    onFocus={() => setHoveredBar(idx)}
                    onMouseLeave={() => setHoveredBar(null)}
                    onBlur={() => setHoveredBar(null)}
                    aria-label={`${day(r.date, true)}: ${fmt(r.predicted_soiling_pct, 2)}% soiling`}
                  />
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono text-[#141619]/80 min-h-[16px]">
              {hoveredBar != null && rows14[hoveredBar] ? (
                <>
                  <span>{day(rows14[hoveredBar].date, true)}</span>
                  <span>
                    {fmt(rows14[hoveredBar].predicted_soiling_pct, 2)}% soiling &bull; Net savings{" "}
                    {money(plan?.savings || 0)}
                  </span>
                </>
              ) : (
                <>
                  <span>Net savings: {money(plan?.savings || 0)}</span>
                  <span>Wash cost: {money(cost)}</span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* PRESERVED 3-COLUMN ENERGY FLOW / AMBIENT PM10 / QUICK-KWH LEDGER ROW */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
        {/* Column 1: Clean-sky energy flow */}
        <ScrollRevealCard delay={0} className="h-full">
          <FloatingTiltCard className="bg-[#141619] border border-white/10 rounded-xl p-6 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center justify-between gap-2 mb-4">
                <h2 className="text-sm font-semibold text-white m-0">Clean-sky energy flow</h2>
                <span className="font-kpi text-xs text-slate-400">{deliveredPct}% grid</span>
              </div>
              <FlowBar soilingLossPct={soilingPct} />
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/10">
              <div>
                <div className="flex items-center gap-1.5 text-xs text-slate-400">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#4DB6AC] shrink-0" />
                  <span>Delivered 24h</span>
                </div>
                <div className="font-kpi text-base font-bold text-[#4DB6AC] mt-1">
                  {energyFmt(s?.last_24h_actual_kwh)}
                </div>
              </div>
              <div>
                <div className="flex items-center gap-1.5 text-xs text-slate-400">
                  <AlertTriangle className="w-3.5 h-3.5 text-[#F27457] shrink-0" />
                  <span>Lost 24h</span>
                </div>
                <div className="font-kpi text-base font-bold text-[#F27457] mt-1">
                  {fmt(s?.last_24h_lost_kwh, 0)} kWh
                </div>
              </div>
            </div>
          </FloatingTiltCard>
        </ScrollRevealCard>

        {/* Column 2: Ambient PM10 */}
        <ScrollRevealCard delay={80} className="h-full">
          <FloatingTiltCard className="bg-[#141619] border border-white/10 rounded-xl p-6 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white m-0">Ambient dust (PM10)</h2>
              <Wind className="w-4 h-4 text-slate-400" />
            </div>

            <div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-kpi text-3xl font-bold text-white">{fmt(pm10Now, 1)}</span>
                <span className="text-xs text-slate-400">µg/m³</span>
              </div>
              <div className="text-xs text-slate-400 mt-1">
                Coarse dust <span className="font-kpi text-slate-200">{fmt(dustNow, 0)} µg/m³</span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="bento-dust-track" aria-hidden="true">
                <span className="bento-dust-marker" style={{ left: `${pm10MarkerPct}%` }} />
              </div>
              <div className="flex justify-between text-[11px] font-mono text-slate-500">
                <span>Sync: {lastUpdatedLabel}</span>
                <span>Open-Meteo</span>
              </div>
            </div>
          </FloatingTiltCard>
        </ScrollRevealCard>

        {/* Column 3: Quick Log Today's kWh */}
        <ScrollRevealCard delay={160} className="h-full">
          <FloatingTiltCard className="bg-[#141619] border border-white/10 rounded-xl p-6 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white m-0 flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-[#F5B942]" />
                Quick Log Today&apos;s kWh
              </h2>
              <span className="text-[11px] font-mono text-slate-400">Zero-CSV</span>
            </div>

            <p className="text-xs text-slate-400 m-0 leading-relaxed">
              Enter today&apos;s inverter energy from your phone app to recalculate live soiling against the calibrated clean-sky twin.
            </p>

            <form onSubmit={onSubmitKwh} className="space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="Enter kWh"
                  aria-label="Quick Log Today's kWh"
                  className="bento-kwh-input font-kpi"
                  value={kwhInput}
                  onChange={(e) => setKwhInput(e.target.value)}
                />
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg bg-[#F5B942] hover:bg-[#F7C55F] text-[#141619] font-semibold text-xs border-0 shrink-0"
                  disabled={busy || actionBusy || kwhInput === "" || Number(kwhInput) < 0}
                >
                  Save
                </button>
              </div>
              {kwhNote && (
                <div
                  className={`text-xs ${
                    kwhNote.ok ? "text-[#4DB6AC]" : "text-[#F27457]"
                  }`}
                >
                  {kwhNote.text}
                </div>
              )}
            </form>
          </FloatingTiltCard>
        </ScrollRevealCard>
      </div>
    </div>
  );
}

function ForecastChartTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  const isForecast = r.pred_soiling_pct != null && r.hist_soiling_pct == null;
  const pct = r.pred_soiling_pct ?? r.hist_soiling_pct;
  return (
    <div className="tip text-sm">
      <b>
        {day(r.date, true)} · {isForecast ? "XGBoost Forecast" : "Historical"}
      </b>
      <div className="flex justify-between gap-4">
        <span>Soiling loss</span>
        <strong>{fmt(pct, 2)}%</strong>
      </div>
      {r.pm10 != null && (
        <div className="flex justify-between gap-4">
          <span>PM10</span>
          <strong>{fmt(r.pm10, 1)} µg/m³</strong>
        </div>
      )}
      {r.rain_mm != null && (
        <div className="flex justify-between gap-4">
          <span>Rain</span>
          <strong>{fmt(r.rain_mm, 1)} mm</strong>
        </div>
      )}
      {r.roi_shaded != null && (
        <div className="flex justify-between gap-4 text-emerald-400">
          <span>Post-wash target</span>
          <strong>0.20%</strong>
        </div>
      )}
    </div>
  );
}

function DiurnalTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  return (
    <div className="tip text-sm">
      <b>
        {day(r.date, true)} {r.time} IST
      </b>
      <div className="flex justify-between gap-4">
        <span>Actual Power</span>
        <strong className="text-amber-400">{fmt(r.actual_kw, 1)} kW</strong>
      </div>
      <div className="flex justify-between gap-4">
        <span>Clean-Sky Twin</span>
        <strong className="text-sky-400">{fmt(r.clean_kw, 1)} kW</strong>
      </div>
      <div className="flex justify-between gap-4">
        <span>Irradiance</span>
        <strong>{fmt(r.ghi, 0)} W/m²</strong>
      </div>
    </div>
  );
}

const axisProps = {
  axisLine: false,
  tickLine: false,
  tick: { fill: "#94a3b8", fontSize: 13 },
};

export function ForecastChartCard({ daily, plan, forecast, status, hours }) {
  const [showPower, setShowPower] = useState(true);
  const histTail = (daily || []).slice(-10);
  const fcRows = plan?.rows || [];
  const washIdx = plan?.date ? fcRows.findIndex((r) => r.date === plan.date) : -1;

  const combined = [];
  histTail.forEach((d, idx) => {
    const isBridge = idx === histTail.length - 1 && fcRows.length > 0;
    combined.push({
      date: d.date,
      hist_soiling_pct: Number(d.soiling_pct),
      pred_soiling_pct: isBridge ? Number(d.soiling_pct) : null,
      roi_shaded: null,
      pm10: d.avg_pm10,
      rain_mm: d.rain_mm,
    });
  });

  fcRows.forEach((r, idx) => {
    const afterWash = washIdx >= 0 && idx >= washIdx;
    combined.push({
      date: r.date,
      hist_soiling_pct: null,
      pred_soiling_pct: Number(r.predicted_soiling_pct),
      roi_shaded: afterWash ? Number(r.predicted_soiling_pct) : null,
      pm10: r.forecast_pm10,
      rain_mm: r.forecast_rain_mm,
    });
  });

  return (
    <section className="bg-[#0F172A]/55 backdrop-blur-xl border border-white/15 rounded-2xl p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2.5 m-0">
            <Activity className="w-5 h-5 text-amber-400" />
            XGBoost 14-Day Soiling Trajectory
          </h2>
          <p className="text-sm text-slate-400 mt-1 mb-0">
            {forecast?.model_source || status?.model_source || "XGBoost Soiling Forecaster"} &bull; Historical accumulation &amp; predicted dust curve
          </p>
        </div>
        {plan?.date && (
          <span className="tab-status-pill green">
            Optimal Wash: {day(plan.date)} (Net +{money(plan.savings)})
          </span>
        )}
      </div>

      <div className="h-[320px] w-full">
        <ResponsiveContainer>
          <ComposedChart
            data={combined}
            margin={{ top: 12, left: 0, right: 16, bottom: 4 }}
          >
            <defs>
              <linearGradient id="tabHistGold" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.32} />
                <stop offset="100%" stopColor="#f59e0b" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="tabRoiGreen" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10b981" stopOpacity={0.34} />
                <stop offset="100%" stopColor="#10b981" stopOpacity={0.05} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#1e293b" strokeDasharray="3 4" vertical={false} />
            <XAxis
              {...axisProps}
              dataKey="date"
              tickFormatter={(d) => day(d)}
              minTickGap={26}
              tickMargin={10}
            />
            <YAxis
              {...axisProps}
              width={52}
              tickFormatter={(v) => `${v}%`}
              domain={[0, "auto"]}
            />
            <Tooltip
              isAnimationActive={false}
              cursor={{ stroke: "#64748b", strokeDasharray: "4 3" }}
              content={<ForecastChartTooltip />}
            />
            {plan?.date && (
              <Area
                type="monotone"
                dataKey="roi_shaded"
                stroke="#10b981"
                strokeWidth={1.5}
                strokeDasharray="3 3"
                fill="url(#tabRoiGreen)"
                connectNulls={false}
                isAnimationActive={false}
              />
            )}
            <Area
              type="monotone"
              dataKey="hist_soiling_pct"
              stroke="#f59e0b"
              strokeWidth={3}
              fill="url(#tabHistGold)"
              connectNulls={false}
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="pred_soiling_pct"
              stroke="#fbbf24"
              strokeWidth={3}
              strokeDasharray="7 5"
              dot={false}
              connectNulls={false}
              isAnimationActive={false}
            />
            {plan?.date && (
              <ReferenceLine
                x={plan.date}
                stroke="#10b981"
                strokeWidth={2.5}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* Digital Twin Power Curve Toggle */}
      <div className="pt-4 border-t border-slate-800">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <span className="text-sm font-semibold text-slate-200">
            24h Digital Twin vs. Actual Inverter Output (kW)
          </span>
          <button
            type="button"
            className="text-sm px-3 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-300"
            onClick={() => setShowPower((v) => !v)}
          >
            {showPower ? "Hide Power Curve" : "Show Power Curve"}
          </button>
        </div>
        {showPower && hours.length > 0 && (
          <div className="h-[210px] w-full">
            <ResponsiveContainer>
              <ComposedChart data={hours} margin={{ top: 8, left: 0, right: 12, bottom: 0 }}>
                <defs>
                  <linearGradient id="tabPowerAmber" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.32} />
                    <stop offset="100%" stopColor="#f59e0b" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 4" vertical={false} />
                <XAxis {...axisProps} dataKey="time" minTickGap={26} tickMargin={8} />
                <YAxis
                  {...axisProps}
                  width={68}
                  tickFormatter={(v) => (v >= 1000 ? `${+(v / 1000).toFixed(1)} MW` : `${v}`)}
                />
                <YAxis {...axisProps} yAxisId="ghi" orientation="right" width={46} />
                <Tooltip
                  isAnimationActive={false}
                  cursor={{ stroke: "#64748b", strokeDasharray: "4 3" }}
                  content={<DiurnalTooltip />}
                />
                <Bar yAxisId="ghi" dataKey="ghi" fill="#38bdf8" opacity={0.16} maxBarSize={16} isAnimationActive={false} />
                <Line type="monotone" dataKey="clean_kw" stroke="#38bdf8" strokeWidth={2.2} dot={false} isAnimationActive={false} />
                <Area type="monotone" dataKey="actual_kw" stroke="#f59e0b" strokeWidth={2.5} fill="url(#tabPowerAmber)" isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </section>
  );
}
