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
  SunDim,
  IndianRupee,
  TrendingUp,
  CalendarCheck,
  ArrowRight,
  Activity,
} from "lucide-react";
import { day, fmt, money } from "./economics";

const powerFmt = (kw) =>
  kw >= 1000 ? `${fmt(kw / 1000, 2)} MW` : `${fmt(kw, 1)} kW`;

const energyFmt = (kwh) =>
  kwh >= 1000 ? `${fmt(kwh / 1000, 2)} MWh` : `${fmt(kwh, 1)} kWh`;

function getDustLabel(pct) {
  if (pct >= 9.0) return { text: "High Dust Accumulation", tone: "amber" };
  if (pct >= 4.0) return { text: "Moderate Dust", tone: "blue" };
  return { text: "Clean", tone: "green" };
}

export function OverviewHero({
  status: s,
  hours,
  daily,
  plan,
  cost,
  rec,
  history,
  onGoForecast,
}) {
  const isGenerating = (s.latest_measured_power_kw || 0) > 1.0;
  const peakActualKw = hours.length
    ? Math.max(0, ...hours.map((h) => Number(h.actual_kw) || 0))
    : 0;
  const peakCleanKw = hours.length
    ? Math.max(0, ...hours.map((h) => Number(h.clean_kw) || 0))
    : 0;

  const actualPowerKw = isGenerating ? s.latest_measured_power_kw : peakActualKw;
  const targetPowerKw = isGenerating
    ? s.latest_expected_clean_kw * (s.clean_baseline_pr || 0.86)
    : peakCleanKw;

  const prevDayLoss =
    daily.length >= 2 ? Number(daily[daily.length - 2].soiling_pct) : null;
  const currDayLoss =
    daily.length >= 1
      ? Number(daily[daily.length - 1].soiling_pct)
      : Number(s.current_soiling_pct || 0);
  const dailyDrift =
    prevDayLoss != null ? currDayLoss - prevDayLoss : 0.28;

  const daysSinceWash = Math.max(0, Number(s.days_since_last_wash ?? 0));
  const dailyRevLoss = Number(s.daily_revenue_loss_inr || 0);
  const totalRevLoss = Math.max(
    dailyRevLoss,
    Math.round(dailyRevLoss * Math.max(1, daysSinceWash * 0.55)),
  );

  const lastWashRaw =
    s.last_wash_date || history?.cleaning_events?.[0]?.cleaned_at?.slice(0, 10);
  const dustStatus = getDustLabel(Number(s.current_soiling_pct || 0));

  let washBannerTitle = "NO URGENT WASH NEEDED — MONITORING DUST LEVELS";
  if (plan?.date) {
    const refStr = s.last_updated?.slice(0, 10) || plan.rows?.[0]?.date || plan.date;
    const daysAway = Math.max(
      0,
      Math.round((new Date(plan.date + "T00:00:00") - new Date(refStr + "T00:00:00")) / 86400000),
    );
    washBannerTitle = `RECOMMENDED WASH: ${day(plan.date).toUpperCase()} (${
      daysAway === 0 ? "TODAY" : `IN ${daysAway} DAY${daysAway === 1 ? "" : "S"}`
    }) • NET PROFIT +${money(plan.savings)}`;
  }

  const recovery = plan?.date
    ? Number(cost || 0) + Number(plan.savings || 0)
    : Number(rec?.projected_14d_uncleaned_loss_inr || 0);

  return (
    <div className="space-y-6">
      {/* Hero Spotlight Row: 3 Large, High-Contrast Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr] gap-6">
        {/* 1. Primary Spotlight: Current Soiling Loss */}
        <section className="tab-card tab-card-spotlight md:col-span-2 lg:col-span-1 p-6 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-amber-300">
              <SunDim className="w-5 h-5" />
              Current Soiling Loss
            </span>
            <span className={`tab-status-pill ${dustStatus.tone}`}>
              {dustStatus.text}
            </span>
          </div>

          <div className="flex items-baseline gap-3 flex-wrap">
            <span className="text-4xl sm:text-5xl font-extrabold tracking-tight text-white">
              {fmt(s.current_soiling_pct, 2)}%
            </span>
            <span className="text-sm font-semibold text-amber-300 bg-amber-500/15 border border-amber-400/30 px-3 py-1 rounded-full">
              {dailyDrift >= 0 ? "+" : ""}
              {fmt(dailyDrift, 2)}% today
            </span>
          </div>

          <div className="pt-3 border-t border-slate-800 text-sm text-slate-300 flex items-center justify-between gap-2 flex-wrap">
            <span>
              Output: <strong className="text-white">{powerFmt(actualPowerKw)}</strong> vs{" "}
              <strong className="text-slate-200">{powerFmt(targetPowerKw)}</strong> target
            </span>
            <span className="text-slate-400">
              {isGenerating ? "Live" : "24h Peak"}
            </span>
          </div>
        </section>

        {/* 2. Daily Revenue Lost */}
        <section className="tab-card p-6 flex flex-col justify-between gap-4">
          <div className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-slate-400">
            <IndianRupee className="w-5 h-5 text-rose-400" />
            Daily Revenue Lost
          </div>

          <div className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            {money(dailyRevLoss)}{" "}
            <span className="text-lg font-medium text-slate-400">/ day</span>
          </div>

          <div className="pt-3 border-t border-slate-800 text-sm text-slate-400">
            Lost every 24h at current soiling rate ({energyFmt(s.last_24h_lost_kwh)} lost/day)
          </div>
        </section>

        {/* 3. Total Revenue Lost */}
        <section className="tab-card p-6 flex flex-col justify-between gap-4">
          <div className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wider text-slate-400">
            <TrendingUp className="w-5 h-5 text-amber-400" />
            Total Revenue Lost
          </div>

          <div className="text-3xl sm:text-4xl font-extrabold tracking-tight text-rose-300">
            {money(totalRevLoss)}
          </div>

          <div className="pt-3 border-t border-slate-800 text-sm text-slate-400">
            Accumulated over {daysSinceWash} day{daysSinceWash === 1 ? "" : "s"} since{" "}
            {lastWashRaw ? day(lastWashRaw, true) : "last wash"}
          </div>
        </section>
      </div>

      {/* Recommended Wash Banner */}
      <section className="tab-card tab-wash-banner p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5 text-base sm:text-lg font-bold text-white">
            <CalendarCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>{washBannerTitle}</span>
          </div>
          <p className="m-0 text-sm text-slate-300">
            Wash cost: <strong className="text-white">{money(cost)}</strong> &bull; Projected 14-day recovery:{" "}
            <strong className="text-emerald-300">{money(recovery)}</strong> &bull; Model:{" "}
            {s.model_source || "XGBoost Soiling Forecaster"}
          </p>
        </div>

        <button
          type="button"
          className="tab-btn-secondary shrink-0"
          onClick={onGoForecast}
        >
          <span>View 14-Day Forecast</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </section>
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
    <section className="tab-card p-6 space-y-6">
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
                  width={52}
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
