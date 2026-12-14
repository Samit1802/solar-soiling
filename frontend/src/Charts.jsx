import { useState } from "react";
import {
  AreaChart,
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
  Zap,
  IndianRupee,
  SunDim,
  Clock,
  CalendarCheck,
  Activity,
} from "lucide-react";
import { day, fmt, money } from "./economics";

const energy = (n) =>
  n >= 1000 ? `${fmt(n / 1000, 2)} MWh` : `${fmt(n, 2)} kWh`;

const powerFmt = (kw) =>
  kw >= 1000 ? `${fmt(kw / 1000, 2)} MW` : `${fmt(kw, 1)} kW`;

function Fade({ id, color, topOpacity = 0.34 }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={color} stopOpacity={topOpacity} />
        <stop offset="100%" stopColor={color} stopOpacity={0.01} />
      </linearGradient>
    </defs>
  );
}

export function Metrics({ status: s, hours, daily, plan, cost, rec, history }) {
  const isGenerating = (s.latest_measured_power_kw || 0) > 1.0;
  const peakActualKw = hours.length
    ? Math.max(0, ...hours.map((h) => Number(h.actual_kw) || 0))
    : 0;
  const peakCleanKw = hours.length
    ? Math.max(0, ...hours.map((h) => Number(h.clean_kw) || 0))
    : 0;

  const displayPowerKw = isGenerating ? s.latest_measured_power_kw : peakActualKw;
  const displayTargetKw = isGenerating
    ? s.latest_expected_clean_kw * (s.clean_baseline_pr || 0.86)
    : peakCleanKw;
  const powerDeltaPct =
    displayTargetKw > 0
      ? Math.max(0, ((displayTargetKw - displayPowerKw) / displayTargetKw) * 100)
      : s.current_soiling_pct;

  const prevDayLoss =
    daily.length >= 2 ? Number(daily[daily.length - 2].soiling_pct) : null;
  const currDayLoss =
    daily.length >= 1
      ? Number(daily[daily.length - 1].soiling_pct)
      : Number(s.current_soiling_pct || 0);
  const dailyDrift =
    prevDayLoss != null ? currDayLoss - prevDayLoss : 0.28;

  const daysSinceWash = Math.max(0, Number(s.days_since_last_wash ?? 0));
  const estAccumulatedLoss = Math.max(
    Number(s.daily_revenue_loss_inr || 0),
    Math.round(Number(s.daily_revenue_loss_inr || 0) * Math.max(1, daysSinceWash * 0.55)),
  );

  const lastWashRaw =
    s.last_wash_date || history?.cleaning_events?.[0]?.cleaned_at?.slice(0, 10);
  const lastWashNote =
    history?.cleaning_events?.[0]?.notes || "Manual water rinse";

  let washHeadline = "HOLD WASH";
  let daysAway = null;
  if (plan?.date) {
    const refStr = s.last_updated?.slice(0, 10) || plan.rows?.[0]?.date || plan.date;
    const diffMs =
      new Date(plan.date + "T00:00:00") - new Date(refStr + "T00:00:00");
    daysAway = Math.max(0, Math.round(diffMs / 86400000));
    washHeadline = `${day(plan.date).toUpperCase()} • ${
      daysAway === 0 ? "TODAY" : `IN ${daysAway} DAY${daysAway === 1 ? "" : "S"}`
    }`;
  }

  const netSavings = Number(plan?.savings || 0);
  const recoveryInr = plan?.date
    ? Number(cost || 0) + netSavings
    : Number(rec?.projected_14d_uncleaned_loss_inr || 0);

  return (
    <div className="scada-kpi-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
      {/* 1. Live Power Output */}
      <section className="scada-kpi scada-kpi-amber">
        <div className="scada-kpi-head">
          <Zap className="text-amber-400" />
          <span>LIVE POWER OUTPUT</span>
          {!isGenerating && <em className="scada-mini-tag">24h Peak</em>}
        </div>
        <div className="scada-kpi-body">
          <div className="scada-kpi-val">{powerFmt(displayPowerKw)}</div>
          {hours.length > 1 && (
            <div className="scada-spark" aria-hidden="true">
              <ResponsiveContainer>
                <AreaChart
                  data={hours}
                  margin={{ left: 0, top: 3, right: 0, bottom: 0 }}
                  accessibilityLayer={false}
                >
                  <Fade id="kpiPowerGrad" color="#f59e0b" />
                  <YAxis hide domain={["dataMin", "dataMax"]} />
                  <Area
                    type="monotone"
                    dataKey="actual_kw"
                    stroke="#f59e0b"
                    fill="url(#kpiPowerGrad)"
                    strokeWidth={1.8}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
        <div className="scada-kpi-sub">
          Clean-Sky Target: {powerFmt(displayTargetKw)}{" "}
          <span className="text-rose-400 font-medium">
            (-{fmt(powerDeltaPct, 1)}% loss)
          </span>
        </div>
      </section>

      {/* 2. Current Soiling Loss */}
      <section className="scada-kpi">
        <div className="scada-kpi-head">
          <SunDim className="text-amber-400" />
          <span>CURRENT SOILING LOSS</span>
        </div>
        <div className="scada-kpi-val-row">
          <span className="scada-kpi-val">{fmt(s.current_soiling_pct, 2)}%</span>
          <span className="scada-amber-pill">
            {dailyDrift >= 0 ? "+" : ""}
            {fmt(dailyDrift, 2)}% today
          </span>
        </div>
        <div className="scada-kpi-sub">
          Estimated dust accumulation • {energy(s.last_24h_lost_kwh)} lost/24h
        </div>
      </section>

      {/* 3. Revenue Loss */}
      <section className="scada-kpi">
        <div className="scada-kpi-head">
          <IndianRupee className="text-rose-400" />
          <span>REVENUE LOSS</span>
        </div>
        <div className="scada-kpi-val">{money(estAccumulatedLoss)}</div>
        <div className="scada-kpi-sub">
          Accumulated since wash • {money(s.daily_revenue_loss_inr)}/day lost
        </div>
      </section>

      {/* 4. Days Since Wash */}
      <section className="scada-kpi">
        <div className="scada-kpi-head">
          <Clock className="text-sky-400" />
          <span>DAYS SINCE WASH</span>
        </div>
        <div className="scada-kpi-val">{daysSinceWash} Days</div>
        <div className="scada-kpi-sub truncate" title={lastWashNote}>
          Last wash: {lastWashRaw ? day(lastWashRaw, true) : "Pending"} ({lastWashNote})
        </div>
      </section>

      {/* 5. Optimal Wash Date (Gold Highlight Card) */}
      <section className="scada-kpi scada-kpi-highlight">
        <div className="scada-kpi-head">
          <CalendarCheck className="text-amber-400" />
          <span>OPTIMAL WASH DATE</span>
        </div>
        <div className="scada-kpi-val-gold">{washHeadline}</div>
        <div>
          <span className={plan?.date ? "scada-green-pill" : "scada-neutral-pill"}>
            {plan?.date
              ? `RECOMMENDED • NET ROI ${money(plan.savings)}`
              : "HOLD • WITHIN THRESHOLD"}
          </span>
        </div>
        <div className="scada-kpi-sub">
          Wash cost: {money(cost)} | Recovery: {money(recoveryInr)}
        </div>
      </section>
    </div>
  );
}

export function Details({ row: r, kind, cost }) {
  const items =
    kind === "power"
      ? [
          ["Digital twin", fmt(r.clean_kw, 2) + " kW"],
          ["Actual inverter", fmt(r.actual_kw, 2) + " kW"],
          ["Δ Power lost", fmt(r.lost_kw, 2) + " kW"],
          ["GHI", fmt(r.ghi, 1) + " W/m²"],
        ]
      : [
          ["Soiling loss", fmt(r.predicted_soiling_pct ?? r.soiling_pct, 2) + "%"],
          ["Cumulative loss", money(r.cumulative_loss_inr, 2)],
          ["Rain forecast", fmt(r.forecast_rain_mm ?? r.rain_mm, 2) + " mm"],
          ["Net if washed", money(r.net, 2)],
          ["Net ROI", fmt(((r.net ?? 0) / (cost || 1)) * 100, 1) + "%"],
        ];
  return (
    <div className="tip">
      <b>{day(r.date, true)}</b>
      {items.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3">
          <span>{k}</span>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}

function SoilingTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  const isForecast = r.pred_soiling_pct != null && r.hist_soiling_pct == null;
  const pct = r.pred_soiling_pct ?? r.hist_soiling_pct;
  return (
    <div className="tip">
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

function PowerTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  return (
    <div className="tip">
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

const axisStyle = {
  axisLine: false,
  tickLine: false,
  tick: { fill: "#94a3b8", fontSize: 11 },
};

export function PerformanceHub({ hours, daily, plan, forecast, status }) {
  const [seriesVis, setSeriesVis] = useState({
    actual: true,
    twin: true,
    forecast: true,
    wash: true,
  });

  const histTail = (daily || []).slice(-10);
  const fcRows = plan?.rows || [];
  const washIdx = plan?.date ? fcRows.findIndex((r) => r.date === plan.date) : -1;

  const combinedSoiling = [];
  histTail.forEach((d, idx) => {
    const isBridge = idx === histTail.length - 1 && fcRows.length > 0;
    combinedSoiling.push({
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
    combinedSoiling.push({
      date: r.date,
      hist_soiling_pct: null,
      pred_soiling_pct: Number(r.predicted_soiling_pct),
      roi_shaded: afterWash ? Number(r.predicted_soiling_pct) : null,
      post_wash_floor: afterWash ? 0.2 : null,
      pm10: r.forecast_pm10,
      rain_mm: r.forecast_rain_mm,
    });
  });

  const toggle = (key) =>
    setSeriesVis((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <section className="scada-panel scada-chart-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h2 className="scada-panel-title">
          <Activity className="text-amber-400" />
          XGBOOST 14-DAY SOILING FORECAST &amp; DIGITAL TWIN PERFORMANCE
        </h2>
        <span className="scada-range-badge">
          {forecast?.model_source || status?.model_source || "XGBoost Soiling Forecaster"}
        </span>
      </div>

      {/* Top Chart: Soiling Accumulation (Historical Solid + Forecast Dashed + Wash Beacon) */}
      <div className="scada-subchart-label flex justify-between items-center">
        <span>Soiling Accumulation (%)</span>
        {plan?.date && (
          <span className="scada-beacon-pill">
            OPTIMAL WASH DATE: {day(plan.date).toUpperCase()} (Net Benefit: {money(plan.savings)})
          </span>
        )}
      </div>
      <div className="scada-plot-top">
        <ResponsiveContainer>
          <ComposedChart
            data={combinedSoiling}
            margin={{ top: 14, left: -4, right: 16, bottom: 0 }}
          >
            <defs>
              <linearGradient id="histGoldFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.32} />
                <stop offset="100%" stopColor="#f59e0b" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="roiGreenFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10b981" stopOpacity={0.34} />
                <stop offset="100%" stopColor="#10b981" stopOpacity={0.05} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#1e293b" strokeDasharray="3 4" vertical={false} />
            <XAxis
              {...axisStyle}
              dataKey="date"
              tickFormatter={(d) => day(d)}
              minTickGap={22}
              tickMargin={8}
            />
            <YAxis
              {...axisStyle}
              width={44}
              tickFormatter={(v) => `${v}%`}
              domain={[0, "auto"]}
            />
            <Tooltip
              isAnimationActive={false}
              cursor={{ stroke: "#64748b", strokeDasharray: "4 3" }}
              content={<SoilingTooltip />}
            />
            {seriesVis.wash && plan?.date && (
              <Area
                type="monotone"
                dataKey="roi_shaded"
                stroke="#10b981"
                strokeWidth={1.2}
                strokeDasharray="3 3"
                fill="url(#roiGreenFill)"
                connectNulls={false}
                isAnimationActive={false}
              />
            )}
            <Area
              type="monotone"
              dataKey="hist_soiling_pct"
              stroke="#f59e0b"
              strokeWidth={2.5}
              fill="url(#histGoldFill)"
              connectNulls={false}
              isAnimationActive={false}
            />
            {seriesVis.forecast && (
              <Line
                type="monotone"
                dataKey="pred_soiling_pct"
                stroke="#fbbf24"
                strokeWidth={2.5}
                strokeDasharray="6 4"
                dot={false}
                connectNulls={false}
                isAnimationActive={false}
              />
            )}
            {seriesVis.wash && plan?.date && (
              <ReferenceLine
                x={plan.date}
                stroke="#f59e0b"
                strokeWidth={2}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* Bottom Synchronized Chart: Power & Irradiance */}
      <div className="scada-subchart-label mt-3 flex justify-between items-center">
        <span>Actual Power vs. Clean-Sky Twin Target (kW) &amp; Irradiance (W/m²)</span>
        <span className="text-slate-400">24h Diurnal Window</span>
      </div>
      <div className="scada-plot-bottom">
        <ResponsiveContainer>
          <ComposedChart
            data={hours}
            margin={{ top: 8, left: -4, right: 8, bottom: 0 }}
          >
            <defs>
              <linearGradient id="powerAmberFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.34} />
                <stop offset="100%" stopColor="#f59e0b" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#1e293b" strokeDasharray="3 4" vertical={false} />
            <XAxis
              {...axisStyle}
              dataKey="time"
              minTickGap={22}
              tickMargin={6}
            />
            <YAxis
              {...axisStyle}
              width={44}
              tickFormatter={(v) => (v >= 1000 ? `${+(v / 1000).toFixed(1)}M` : `${v}`)}
            />
            <YAxis
              {...axisStyle}
              yAxisId="ghi"
              orientation="right"
              width={36}
              tickFormatter={(v) => `${v}`}
            />
            <Tooltip
              isAnimationActive={false}
              cursor={{ stroke: "#64748b", strokeDasharray: "4 3" }}
              content={<PowerTooltip />}
            />
            <Bar
              yAxisId="ghi"
              dataKey="ghi"
              fill="#38bdf8"
              opacity={0.18}
              radius={[2, 2, 0, 0]}
              maxBarSize={14}
              isAnimationActive={false}
            />
            {seriesVis.twin && (
              <Line
                type="monotone"
                dataKey="clean_kw"
                stroke="#38bdf8"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            )}
            {seriesVis.actual && (
              <Area
                type="monotone"
                dataKey="actual_kw"
                stroke="#f59e0b"
                strokeWidth={2.4}
                fill="url(#powerAmberFill)"
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* Interactive Legend */}
      <div className="scada-chart-legend flex flex-wrap justify-center gap-3 mt-3">
        <button
          type="button"
          className={seriesVis.actual ? "active" : ""}
          onClick={() => toggle("actual")}
        >
          <i style={{ background: "#f59e0b" }} />
          Actual Power
        </button>
        <button
          type="button"
          className={seriesVis.twin ? "active" : ""}
          onClick={() => toggle("twin")}
        >
          <i style={{ background: "#38bdf8" }} />
          Clean-Sky Twin Target
        </button>
        <button
          type="button"
          className={seriesVis.forecast ? "active" : ""}
          onClick={() => toggle("forecast")}
        >
          <i className="dashed" style={{ borderColor: "#fbbf24" }} />
          XGBoost Soiling Forecast
        </button>
        <button
          type="button"
          className={seriesVis.wash ? "active" : ""}
          onClick={() => toggle("wash")}
        >
          <i className="dot" style={{ background: "#10b981" }} />
          Optimal Wash Target
        </button>
      </div>
    </section>
  );
}
