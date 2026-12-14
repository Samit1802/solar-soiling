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
  IndianRupee,
  Wind,
  Calendar,
  Sparkles,
  Activity,
  Cpu,
  ArrowRight,
  ShieldCheck,
  Clock,
  Sun,
} from "lucide-react";
import { day, fmt, money } from "./economics";
import { FlowBar } from "./FlowBar";
import { ScrollRevealCard } from "./ScrollReveal";

const energyFmt = (kwh) =>
  kwh >= 1000 ? `${fmt(kwh / 1000, 2)} MWh` : `${fmt(kwh, 1)} kWh`;

function FloatingTiltCard({ className = "", children }) {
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
  const strokeColor = actionNeeded ? "#F27457" : pct >= 4 ? "#F59E0B" : "#34D399";

  const ticks = Array.from({ length: 21 }, (_, i) => {
    const a = startDeg + (sweepDeg * i) / 20;
    const p1 = pt(a, r + 9);
    const p2 = pt(a, r + 15);
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, major: i % 5 === 0 };
  });

  return (
    <div className="relative flex items-center justify-center my-1">
      <svg viewBox="0 0 200 170" className="w-48 h-40" aria-label={`Array soiling ${fmt(pct, 2)}%`}>
        {ticks.map((t, idx) => (
          <line
            key={idx}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={t.major ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.10)"}
            strokeWidth={t.major ? 2 : 1.2}
            strokeLinecap="round"
          />
        ))}
        <path
          d={trackPath}
          fill="none"
          stroke="rgba(255,255,255,0.10)"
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
          />
        )}
        <circle
          cx={tip.x}
          cy={tip.y}
          r="5"
          fill="#ffffff"
          stroke={strokeColor}
          strokeWidth="2.5"
        />
        <text
          x={cx}
          y={cy + 2}
          textAnchor="middle"
          fill="#ffffff"
          fontSize="26"
          fontWeight="800"
          className="font-kpi"
        >
          {fmt(pct, 2)}%
        </text>
        <text
          x={cx}
          y={cy + 22}
          textAnchor="middle"
          fill="#cbd5e1"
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
  tariff,
  kwhInput,
  setKwhInput,
  onSubmitKwh,
  kwhNote,
  actionBusy,
  busy,
  onOpenWashModal,
  onOpenForecast,
  animateEntrance = false,
}) {
  const [hoveredBar, setHoveredBar] = useState(null);
  const soilingPct = Number(s?.current_soiling_pct || 0);
  const deliveredPct = (100 - Math.min(100, Math.max(0, soilingPct))).toFixed(2);
  const actionNeeded = soilingPct >= 5.0;

  const daysSinceWash = Math.max(0, Number(s?.days_since_last_wash ?? 0));
  const dailyRevLoss = Number(s?.daily_revenue_loss_inr || 0);
  const totalRevLoss = Math.max(
    dailyRevLoss,
    Math.round(dailyRevLoss * Math.max(1, daysSinceWash * 0.55)),
  );

  const pm10Now = Number(s?.latest_pm10_ugm3 || 0);
  const dustNow = Number(s?.latest_dust_ugm3 || 0);
  const pm10MarkerPct = Math.min(96, Math.max(4, (pm10Now / 200) * 100));

  const scaleBadge =
    profile.scale >= 600
      ? "At 3 MW Scale"
      : profile.scale >= 10
        ? "At 50 kW Scale"
        : "At 5 kW Scale";

  const rows14 = (plan?.rows || []).slice(0, 14);
  const maxBarLoss = Math.max(1, ...rows14.map((r) => Number(r.predicted_soiling_pct || 0)));

  let washBigDate = "Hold";
  let washYearDay = "Monitor dust";
  let washSubhead = "No wash needed in 14d";
  if (plan?.date) {
    const dtObj = new Date(plan.date + "T00:00:00");
    washBigDate = day(plan.date);
    washYearDay = `${dtObj.getFullYear()} ${dtObj.toLocaleDateString("en-GB", { weekday: "long" })}`;
    washSubhead = `Clean on ${plan.date}`;
  }

  const anomalyCount = Number(s?.filtered_anomalies_count || 0);
  const qualityFlag = s?.quality_flag || "VALID";
  const lastUpdatedLabel = s?.last_updated ? s.last_updated.replace("T", " ") : "Live";

  return (
    <div className="overview-hero-stage">
      {/* Atmospheric Layers: Tidewell fluted glass + Fernwood dot-matrix + Northline vertical aurora */}
      <div className="overview-fluted" aria-hidden="true" />
      <div className="overview-dots" aria-hidden="true" />
      <div className="overview-aurora" aria-hidden="true" />

      <div className="relative z-10">
        {/* TOP EDITORIAL HERO ZONE */}
        <div className="px-5 sm:px-8 pt-7 pb-6">
          {/* Metadata Pill Strip */}
          <div className="flex flex-wrap items-center justify-center gap-2.5 mb-6">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-3.5 py-1 rounded-full bg-white/5 border border-white/10 text-slate-200 backdrop-blur-md">
              <Sun className="w-3.5 h-3.5 text-[#F27457]" />
              {site} &bull; {profile.label}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-3.5 py-1 rounded-full bg-white/5 border border-white/10 text-slate-200 backdrop-blur-md">
              <Cpu className="w-3.5 h-3.5 text-[#F27457]" />
              {forecast?.model_source || s?.model_source || "XGBoost Soiling Forecaster"}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-3.5 py-1 rounded-full bg-white/5 border border-white/10 text-emerald-300 backdrop-blur-md">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              Data Hygiene: Active ({anomalyCount} scrubbed)
            </span>
          </div>

          {/* 3-Column Hero: Flanking Stats + Center Headline & Dual CTAs */}
          <div className="grid grid-cols-1 lg:grid-cols-12 items-center gap-6">
            {/* Left Flanking Callouts */}
            <div
              className={`lg:col-span-3 grid grid-cols-2 lg:grid-cols-1 gap-4 lg:gap-6 order-2 lg:order-1 text-center lg:text-left ${
                animateEntrance ? "reveal-hero-wipe" : ""
              }`}
            >
              <div>
                <div className="font-kpi text-3xl sm:text-4xl font-bold tracking-tight text-white">
                  {fmt(soilingPct, 2)}%
                </div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300 mt-1">
                  SOILING LOSS
                </div>
              </div>
              <div>
                <div className="font-kpi text-3xl sm:text-4xl font-bold tracking-tight text-[#F27457]">
                  {fmt(s?.last_24h_lost_kwh, 0)} <span className="text-lg font-bold">kWh</span>
                </div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300 mt-1">
                  LOST IN 24H ({scaleBadge.toUpperCase()})
                </div>
              </div>
            </div>

            {/* Center Editorial Headline + Dual Pill CTAs */}
            <div
              className={`lg:col-span-6 text-center order-1 lg:order-2 ${
                animateEntrance ? "reveal-hero-wipe" : ""
              }`}
            >
              <h1 className="overview-hero-title">
                <span className="font-kpi font-bold">{deliveredPct}%</span> of clean-sky output{" "}
                <span className="overview-editorial-accent px-1">
                  reaching the grid.
                </span>
              </h1>
              <p className="mt-4 mb-0 text-sm sm:text-base text-slate-200/90 max-w-lg mx-auto leading-relaxed">
                Live clean-sky digital twin &amp; XGBoost soiling analytics &mdash;{" "}
                <span className="text-white font-semibold">{daysSinceWash} days</span>{" "}
                since last array wash.
              </p>

              <div className="relative z-20 flex flex-wrap items-center justify-center gap-3 mt-6">
                <button
                  type="button"
                  className="overview-cta-primary"
                  disabled={busy || actionBusy}
                  onClick={onOpenWashModal}
                >
                  <Sparkles className="w-4 h-4" />
                  <span>LOG WASH COMPLETED</span>
                </button>

                {onOpenForecast && (
                  <button
                    type="button"
                    className="overview-cta-secondary"
                    onClick={onOpenForecast}
                  >
                    <span>14-Day Forecast</span>
                    <ArrowRight className="w-4 h-4 text-[#F27457]" />
                  </button>
                )}
              </div>
            </div>

            {/* Right Flanking Callouts */}
            <div
              className={`lg:col-span-3 grid grid-cols-2 lg:grid-cols-1 gap-4 lg:gap-6 order-3 text-center lg:text-right ${
                animateEntrance ? "reveal-hero-wipe" : ""
              }`}
            >
              <div>
                <div className="font-kpi text-3xl sm:text-4xl font-bold tracking-tight text-[#F27457]">
                  {money(dailyRevLoss)}
                </div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300 mt-1">
                  DAILY REVENUE BLEED
                </div>
              </div>
              <div>
                <div className="font-kpi text-3xl sm:text-4xl font-bold tracking-tight text-white">
                  {money(totalRevLoss)}
                </div>
                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300 mt-1">
                  TOTAL REVENUE LOST ({daysSinceWash} DAYS)
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* BOTTOM 3 EQUAL-HEIGHT BENTO CARDS */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 px-5 sm:px-8 pt-2 pb-8 items-stretch">
          {/* Card 1: Clean-Sky Energy Flow + Quick Log kWh */}
          <ScrollRevealCard delay={0} className="h-full">
            <FloatingTiltCard
              className={`overview-fan-card p-5 flex flex-col justify-between gap-4 ${
                animateEntrance ? "reveal-card-curtain reveal-delay-1" : ""
              }`}
            >
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-semibold text-white m-0 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  Clean-sky energy flow
                </h2>
                <span className="text-[11px] font-mono text-slate-300">
                  {deliveredPct}% grid
                </span>
              </div>

              <FlowBar soilingLossPct={soilingPct} />

              <div className="grid grid-cols-2 gap-2.5 mt-4">
                <div className="bento-subbox">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Delivered 24h</span>
                  </div>
                  <div className="text-base font-bold text-emerald-400 mt-1">
                    {energyFmt(s?.last_24h_actual_kwh)}
                  </div>
                </div>
                <div className="bento-subbox">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#F27457] shrink-0" />
                    <span>Lost 24h</span>
                  </div>
                  <div className="text-base font-bold text-[#F27457] mt-1">
                    {fmt(s?.last_24h_lost_kwh, 0)} kWh
                  </div>
                </div>
              </div>
            </div>

            <form onSubmit={onSubmitKwh} className="bento-subbox">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-200">
                <span className="flex items-center gap-1.5 font-medium">
                  <Zap className="w-3.5 h-3.5 text-[#F27457]" />
                  Quick Log Today&apos;s kWh
                </span>
                <span className="text-[10.5px] text-slate-400">Zero-CSV</span>
              </div>
              <div className="flex items-center gap-1.5 mt-2">
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="Enter kWh"
                  aria-label="Quick Log Today's kWh"
                  className="bento-kwh-input"
                  value={kwhInput}
                  onChange={(e) => setKwhInput(e.target.value)}
                />
                <button
                  type="submit"
                  className="bento-kwh-save"
                  disabled={busy || actionBusy || kwhInput === "" || Number(kwhInput) < 0}
                >
                  Save
                </button>
              </div>
              {kwhNote && (
                <div
                  className={`text-[11px] mt-1.5 ${
                    kwhNote.ok ? "text-emerald-400" : "text-[#F27457]"
                  }`}
                >
                  {kwhNote.text}
                </div>
              )}
            </form>
            </FloatingTiltCard>
          </ScrollRevealCard>

          {/* Card 2: Array Soiling State + Ambient Dust */}
          <ScrollRevealCard delay={80} className="h-full">
            <FloatingTiltCard
              className={`overview-fan-card overview-fan-center p-5 flex flex-col justify-between gap-3 ${
                animateEntrance ? "reveal-card-curtain reveal-delay-2" : ""
              }`}
            >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white m-0 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#F27457]" />
                Array soiling state
              </h2>
              <span className={actionNeeded ? "bento-pill-coral" : "bento-pill-emerald"}>
                <i />
                {actionNeeded ? "Action Needed" : "Optimal"}
              </span>
            </div>

            <RadialSoilingGauge pct={soilingPct} actionNeeded={actionNeeded} />

            <div className="bento-subbox space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-slate-300">
                  <Wind className="w-3.5 h-3.5 text-slate-300" />
                  Ambient PM10 now
                </span>
                <strong className="text-white font-bold">
                  {fmt(pm10Now, 1)} µg/m³
                </strong>
              </div>
              <div className="bento-dust-track" aria-hidden="true">
                <span
                  className="bento-dust-marker"
                  style={{ left: `${pm10MarkerPct}%` }}
                />
              </div>
              <div className="flex justify-between items-center text-[11px] text-slate-300">
                <span>Coarse dust</span>
                <span className="text-white font-semibold">{fmt(dustNow, 0)} µg/m³</span>
              </div>
            </div>
            </FloatingTiltCard>
          </ScrollRevealCard>

          {/* Card 3: AI Wash Timeline + 14-Day Strip */}
          <ScrollRevealCard delay={160} className="h-full">
            <FloatingTiltCard
              className={`overview-fan-card p-5 flex flex-col justify-between gap-4 ${
                animateEntrance ? "reveal-card-curtain reveal-delay-3" : ""
              }`}
            >
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <h2 className="text-sm font-semibold text-white m-0 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  AI wash timeline
                </h2>
                <span className="w-7 h-7 rounded-lg bg-white/5 border border-white/10 inline-flex items-center justify-center text-[#F27457]" aria-hidden="true">
                  <Calendar className="w-4 h-4" />
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <div className="text-3xl font-extrabold tracking-tight text-white">
                  {washBigDate}
                </div>
                <div className="text-xs text-slate-300">{washYearDay}</div>
              </div>
              <div className="text-sm font-semibold text-[#F27457] mt-1">{washSubhead}</div>
              <p className="text-xs text-slate-300 mt-1 mb-0 leading-relaxed">
                {plan?.reason ||
                  `Cumulative energy loss exceeds ${money(cost)} wash cost with no heavy rain forecast.`}
              </p>

              <div className="grid grid-cols-2 gap-2.5 mt-3">
                <div className="rounded-xl bg-emerald-400/15 border border-emerald-400/30 px-3 py-2.5">
                  <div className="text-[11px] text-emerald-200">Net savings</div>
                  <div className="text-base font-extrabold text-emerald-300 mt-0.5">
                    {money(plan?.savings || 0)}
                  </div>
                </div>
                <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2.5">
                  <div className="text-[11px] text-slate-300">Wash cost</div>
                  <div className="text-base font-extrabold text-white mt-0.5">
                    {money(cost)}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="bento-bars-strip" role="list" aria-label="14-day soiling forecast bars">
                {rows14.map((r, idx) => {
                  const isWash = plan?.date && r.date === plan.date;
                  const isRain = Number(r.forecast_rain_mm || 0) >= 5.0;
                  const hPct = Math.max(
                    18,
                    Math.round((Number(r.predicted_soiling_pct || 0) / maxBarLoss) * 100),
                  );
                  const barTone = isWash ? "wash" : isRain ? "rain" : "soil";
                  return (
                    <button
                      key={r.date}
                      type="button"
                      role="listitem"
                      className={`bento-vbar ${barTone}`}
                      style={{ height: `${hPct}%` }}
                      onMouseEnter={() => setHoveredBar(idx)}
                      onFocus={() => setHoveredBar(idx)}
                      onMouseLeave={() => setHoveredBar(null)}
                      onBlur={() => setHoveredBar(null)}
                      aria-label={`${day(r.date, true)}: ${fmt(r.predicted_soiling_pct, 2)}% soiling, ${r.forecast_rain_mm}mm rain`}
                    />
                  );
                })}
              </div>

              {hoveredBar != null && rows14[hoveredBar] ? (
                <div className="text-xs text-slate-100 bg-slate-900/70 border border-white/10 rounded-lg px-3 py-1.5 flex justify-between">
                  <span>{day(rows14[hoveredBar].date, true)}</span>
                  <span>
                    {fmt(rows14[hoveredBar].predicted_soiling_pct, 2)}% &middot;{" "}
                    {rows14[hoveredBar].forecast_rain_mm}mm rain
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <i className="w-2.5 h-2.5 rounded-sm bg-white/15 inline-block" />
                    Soiling
                  </span>
                  <span className="flex items-center gap-1.5">
                    <i className="w-2.5 h-2.5 rounded-sm bg-sky-400/60 inline-block" />
                    Rain &ge;5mm
                  </span>
                  <span className="flex items-center gap-1.5">
                    <i className="w-2.5 h-2.5 rounded-sm bg-emerald-400 inline-block" />
                    Wash day
                  </span>
                </div>
              )}
            </div>
            </FloatingTiltCard>
          </ScrollRevealCard>
        </div>

        {/* BOTTOM 5-COLUMN TIDEWELL-STYLE TELEMETRY STRIP */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 border-t border-white/10 bg-[#1E2736]/60 backdrop-blur-md">
          <div className="px-5 py-4 border-t-2 border-[#F27457]">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F27457]">
              <Activity className="w-3.5 h-3.5" />
              <span>Clean-Sky Twin</span>
            </div>
            <div className="text-sm font-bold text-white mt-1">{scaleBadge}</div>
            <div className="text-[11px] text-slate-300">{daysSinceWash}d since last wash</div>
          </div>

          <div className="px-5 py-4 border-t-2 border-transparent">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <IndianRupee className="w-3.5 h-3.5 text-[#F27457]" />
              <span>Total Revenue Lost</span>
            </div>
            <div className="font-kpi text-sm font-bold text-white mt-1">{money(totalRevLoss)}</div>
            <div className="font-kpi text-[11px] text-slate-300">
              At ₹{fmt(tariff, 1)}/kWh tariff
            </div>
          </div>

          <div className="px-5 py-4 border-t-2 border-transparent">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <Wind className="w-3.5 h-3.5 text-slate-300" />
              <span>Ambient Dust</span>
            </div>
            <div className="font-kpi text-sm font-bold text-white mt-1">{fmt(pm10Now, 1)} µg/m³</div>
            <div className="font-kpi text-[11px] text-slate-300">Coarse {fmt(dustNow, 0)} µg/m³</div>
          </div>

          <div className="px-5 py-4 border-t-2 border-transparent">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Telemetry Quality</span>
            </div>
            <div className="font-kpi text-sm font-bold text-white mt-1">{qualityFlag}</div>
            <div className="text-[11px] text-slate-300">{anomalyCount} intervals scrubbed</div>
          </div>

          <div className="px-5 py-4 border-t-2 border-transparent col-span-2 sm:col-span-1">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <Clock className="w-3.5 h-3.5 text-[#F27457]" />
              <span>Gateway Sync</span>
            </div>
            <div className="font-kpi text-sm font-bold text-white mt-1 truncate">{lastUpdatedLabel}</div>
            <div className="text-[11px] text-slate-300">Uno Q HIL &bull; Open-Meteo</div>
          </div>
        </div>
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
    <section className="bento-card p-6 space-y-6">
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
