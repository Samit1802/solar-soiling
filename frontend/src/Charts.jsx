import { useState } from "react";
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
} from "lucide-react";
import { day, fmt, money } from "./economics";
import { FlowBar } from "./FlowBar";

const energyFmt = (kwh) =>
  kwh >= 1000 ? `${fmt(kwh / 1000, 2)} MWh` : `${fmt(kwh, 1)} kWh`;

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
  const strokeColor = actionNeeded ? "#fb7185" : pct >= 4 ? "#fbbf24" : "#34d399";

  const ticks = Array.from({ length: 21 }, (_, i) => {
    const a = startDeg + (sweepDeg * i) / 20;
    const p1 = pt(a, r + 9);
    const p2 = pt(a, r + 15);
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, major: i % 5 === 0 };
  });

  return (
    <div className="relative flex items-center justify-center my-1">
      <svg viewBox="0 0 200 170" className="w-48 h-40" aria-label={`Array soiling ${fmt(pct, 2)}%`}>
        <defs>
          <filter id="gaugeGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {ticks.map((t, idx) => (
          <line
            key={idx}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={t.major ? "#475569" : "#1e293b"}
            strokeWidth={t.major ? 2 : 1.2}
            strokeLinecap="round"
          />
        ))}
        <path
          d={trackPath}
          fill="none"
          stroke="#1e293b"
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
            filter="url(#gaugeGlow)"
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
          fill="#f8fafc"
          fontSize="26"
          fontWeight="800"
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
  tariff,
  kwhInput,
  setKwhInput,
  onSubmitKwh,
  kwhNote,
  actionBusy,
  busy,
  onOpenWashModal,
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

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
      {/* LEFT SECTION (lg:col-span-8) */}
      <div className="lg:col-span-8 flex flex-col gap-5">
        {/* Top Hero Card: Clean-Sky Energy Flow */}
        <section className="bento-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <span className="text-xs font-medium text-slate-400">
              {site} &bull; {profile.label}
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1 rounded-full bg-slate-900/90 border border-slate-700/80 text-slate-300">
              <Cpu className="w-3.5 h-3.5 text-amber-400" />
              {forecast?.model_source || s?.model_source || "XGBoost Soiling Forecaster"}
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white mb-5">
            <span className="text-sky-400">{deliveredPct}%</span> of clean-sky output is reaching the grid
          </h1>

          <FlowBar soilingLossPct={soilingPct} />

          {/* 3 Embedded Sub-Metric Boxes */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5">
            <div className="bento-subbox">
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                <span>Lost in 24h</span>
              </div>
              <div className="text-lg font-bold text-rose-400 mt-1">
                {fmt(s?.last_24h_lost_kwh, 0)} kWh
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">{scaleBadge}</div>
            </div>

            <div className="bento-subbox">
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>Delivered in 24h</span>
              </div>
              <div className="text-lg font-bold text-emerald-400 mt-1">
                {energyFmt(s?.last_24h_actual_kwh)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                Estimated From The Loss Ratio
              </div>
            </div>

            <form onSubmit={onSubmitKwh} className="bento-subbox flex flex-col justify-between">
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span>Quick Log Today&apos;s kWh</span>
              </div>
              <div className="flex items-center gap-1.5 mt-1.5">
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
              <div className="text-[11px] text-slate-400 mt-1 truncate">
                {kwhNote ? (
                  <span className={kwhNote.ok ? "text-emerald-400" : "text-rose-400"}>
                    {kwhNote.text}
                  </span>
                ) : (
                  `Sync: ${s?.last_updated ? s.last_updated.replace("T", " ") : "Live"}`
                )}
              </div>
            </form>
          </div>
        </section>

        {/* Bottom Row: 3 Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 flex-1">
          {/* Card 1: Array soiling state */}
          <section className="bento-card p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-200 m-0">
                Array soiling state
              </h2>
              <span className={actionNeeded ? "bento-pill-coral" : "bento-pill-emerald"}>
                <i />
                {actionNeeded ? "Action Needed" : "Optimal"}
              </span>
            </div>

            <RadialSoilingGauge pct={soilingPct} actionNeeded={actionNeeded} />
          </section>

          {/* Card 2: Revenue bleed (Daily & Total Lost) */}
          <section className="bento-card p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-200 m-0">
                Revenue bleed
              </h2>
              <span className="bento-badge-icon coral" aria-hidden="true">
                <IndianRupee className="w-4 h-4" />
              </span>
            </div>

            <div className="my-3">
              <div className="text-2xl sm:text-3xl font-extrabold tracking-tight text-rose-400">
                {money(dailyRevLoss)}{" "}
                <span className="text-sm font-medium text-slate-400">/ day</span>
              </div>
              <div className="text-xs text-slate-400 mt-1">
                {fmt(s?.last_24h_lost_kwh, 0)} kWh lost in 24h at ₹{fmt(tariff, 1)}/kWh
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800/90 flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Total Revenue Lost
                </div>
                <div className="text-xs text-slate-500">
                  Accumulated since last wash ({daysSinceWash}d)
                </div>
              </div>
              <div className="text-base font-bold text-amber-300">
                {money(totalRevLoss)}
              </div>
            </div>
          </section>

          {/* Card 3: Ambient dust */}
          <section className="bento-card p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-200 m-0">
                Ambient dust
              </h2>
              <span className="bento-badge-icon sky" aria-hidden="true">
                <Wind className="w-4 h-4" />
              </span>
            </div>

            <div className="my-3">
              <div className="flex items-baseline gap-1.5">
                <span className="text-2xl sm:text-3xl font-extrabold text-white">
                  {fmt(pm10Now, 1)}
                </span>
                <span className="text-sm text-slate-400">µg/m³</span>
              </div>
              <div className="text-xs text-slate-400 mt-1">PM10 now</div>
            </div>

            <div className="space-y-2">
              <div className="bento-dust-track" aria-hidden="true">
                <span
                  className="bento-dust-marker"
                  style={{ left: `${pm10MarkerPct}%` }}
                />
              </div>
              <div className="flex justify-between items-center text-xs text-slate-400">
                <span>Coarse dust</span>
                <strong className="text-slate-200">{fmt(dustNow, 0)} µg/m³</strong>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* RIGHT TALL SIDEBAR CARD (lg:col-span-4) */}
      <aside className="lg:col-span-4 bento-card p-6 flex flex-col justify-between gap-4">
        <div>
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="text-sm font-semibold text-slate-200 m-0">
              AI wash recommendation
            </h2>
            <span className="bento-badge-icon amber" aria-hidden="true">
              <Calendar className="w-4 h-4" />
            </span>
          </div>

          <div className="text-4xl font-extrabold tracking-tight text-white leading-none">
            {washBigDate}
          </div>
          <div className="text-xs text-slate-400 mt-1.5">{washYearDay}</div>

          <div className="text-base font-bold text-white mt-4">{washSubhead}</div>
          <p className="text-xs text-slate-400 mt-1.5 mb-0 leading-relaxed">
            {plan?.reason ||
              `Cumulative energy loss exceeds ${money(cost)} wash cost with no heavy rain forecast.`}
          </p>

          {/* 2 Financial Boxes */}
          <div className="grid grid-cols-2 gap-3 my-5">
            <div className="bento-subbox">
              <div className="text-xs text-slate-400">14-day net savings</div>
              <div className="text-xl font-extrabold text-emerald-400 mt-1">
                {money(plan?.savings || 0)}
              </div>
            </div>
            <div className="bento-subbox">
              <div className="text-xs text-slate-400">Wash cost</div>
              <div className="text-xl font-extrabold text-white mt-1">
                {money(cost)}
              </div>
            </div>
          </div>
        </div>

        {/* 14-Day Vertical Bar Strip */}
        <div className="space-y-3">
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
            <div className="text-xs text-slate-200 bg-slate-900/90 border border-slate-700/80 rounded-lg px-3 py-1.5 flex justify-between">
              <span>{day(rows14[hoveredBar].date, true)}</span>
              <span>
                {fmt(rows14[hoveredBar].predicted_soiling_pct, 2)}% ·{" "}
                {rows14[hoveredBar].forecast_rain_mm}mm rain
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5">
                <i className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" />
                Soiling
              </span>
              <span className="flex items-center gap-1.5">
                <i className="w-2.5 h-2.5 rounded-sm bg-sky-400 inline-block" />
                Rain of 5 mm or more
              </span>
              <span className="flex items-center gap-1.5">
                <i className="w-2.5 h-2.5 rounded-sm bg-emerald-400 inline-block" />
                Wash day
              </span>
            </div>
          )}

          <button
            type="button"
            className="tab-btn-primary w-full justify-center"
            disabled={busy || actionBusy}
            onClick={onOpenWashModal}
          >
            <Sparkles className="w-4 h-4" />
            <span>+ LOG WASH COMPLETED</span>
          </button>
        </div>
      </aside>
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
