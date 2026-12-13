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
  Activity,
  Zap,
  Wind,
  IndianRupee,
  SunDim,
  ChartSpline,
  CloudRain,
  TrendingDown,
} from "lucide-react";
import { day, fmt, money } from "./economics";

const energy = (n) =>
  n >= 1000 ? `${fmt(n / 1000, 2)} MWh` : `${fmt(n, 2)} kWh`;
function Fade({ id, color }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={color} stopOpacity={0.32} />
        <stop offset="1" stopColor={color} stopOpacity={0.01} />
      </linearGradient>
    </defs>
  );
}
function Metric({ title, value, unit, sub, icon: Icon, color, data, field }) {
  return (
    <section className="metric" style={{ "--accent": `var(--${color})` }}>
      <div className="flex items-center gap-2">
        <Icon />
        {title}
      </div>
      <div className="value">
        {value}
        <small>{unit}</small>
      </div>
      <div className="sub">{sub}</div>
      {data.length > 1 && (
        <div className="spark" aria-hidden="true">
          <ResponsiveContainer>
            <AreaChart
              data={data}
              margin={{ left: 0, top: 3, right: 0, bottom: 0 }}
              accessibilityLayer={false}
            >
              <Fade id={field} color="var(--accent)" />
              <YAxis hide domain={["dataMin", "dataMax"]} />
              <Area
                type="monotone"
                dataKey={field}
                stroke="var(--accent)"
                fill={`url(#${field})`}
                strokeWidth={1.7}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
export function Metrics({ status: s, hours, daily }) {
  return (
    <div className="metrics grid grid-cols-2 md:grid-cols-4">
      <Metric
        title="Grid delivery"
        icon={Zap}
        value={fmt(s.soiling_ratio * 100, 2)}
        unit="%"
        sub={`${energy(s.last_24h_actual_kwh)} · 24h`}
        color="green"
        data={hours}
        field="actual_kw"
      />
      <Metric
        title="Soiling loss"
        icon={SunDim}
        value={fmt(s.current_soiling_pct, 2)}
        unit="%"
        sub={s.status_badge}
        color="gold"
        data={daily}
        field="soiling_pct"
      />
      <Metric
        title="Daily revenue loss"
        icon={IndianRupee}
        value={money(s.daily_revenue_loss_inr)}
        sub={`${energy(s.last_24h_lost_kwh)} lost`}
        color="red"
        data={hours}
        field="lost_kw"
      />
      <Metric
        title="Ambient PM10"
        icon={Wind}
        value={fmt(s.latest_pm10_ugm3, 1)}
        unit="µg/m³"
        sub={`Dust ${fmt(s.latest_dust_ugm3, 1)} µg/m³`}
        color="blue"
        data={daily}
        field="avg_pm10"
      />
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
      : [];
  if (kind === "power" || kind === "history") {
    if (kind === "history")
      items.push(
        ["Soiling", fmt(r.soiling_pct, 2) + "%"],
        ["Rain", fmt(r.rain_mm, 1) + " mm"],
      );
    items.push([
      "Daily PM10",
      r.avg_pm10 == null ? "Unavailable" : fmt(r.avg_pm10, 1) + " µg/m³",
    ]);
  } else
    items.push(
      ["Soiling loss", fmt(r.predicted_soiling_pct, 2) + "%"],
      ["Cumulative loss", money(r.cumulative_loss_inr, 2)],
      ["Rain forecast", fmt(r.forecast_rain_mm, 2) + " mm"],
      ["Net if washed", money(r.net, 2)],
      ["Net ROI", fmt((r.net / cost) * 100, 2) + "%"],
    );
  return (
    <div className="tip">
      <b>
        {day(r.date, true)}{" "}
        {r.time ? `${r.time} IST` : r.was_washed ? "· Washed" : ""}
      </b>
      {items.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3">
          <span>{k}</span>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}
const config = {
  power: [
    Activity,
    "Digital Twin vs. Actual Inverter",
    "24h",
    "actual_kw",
    "Actual inverter",
    "clean_kw",
    "Digital twin",
  ],
  history: [
    ChartSpline,
    "Historical Soiling & Dust Accumulation",
    "14d",
    "soiling_pct",
    "Soiling loss",
    "avg_pm10",
    "PM10 (µg/m³)",
  ],
  forecast: [
    CloudRain,
    "Soiling & rain forecast",
    "14d",
    "predicted_soiling_pct",
    "Soiling loss",
    "forecast_rain_mm",
    "Rain (mm)",
  ],
  cost: [
    TrendingDown,
    "Cumulative loss vs. wash cost",
    "14d",
    "cumulative_loss_inr",
    "Revenue loss",
    null,
    "Wash cost",
  ],
};
const axis = {
  axisLine: false,
  tickLine: false,
  tick: { fill: "var(--muted)", fontSize: 11 },
};
export function Trend({ kind, rows, status, wash, cost }) {
  const [Icon, title, range, field, label, other, label2] = config[kind];
  const power = kind === "power",
    finance = kind === "cost";
  const color = power ? "var(--blue)" : finance ? "var(--red)" : "var(--gold)";
  const secondary = power
    ? "var(--gold)"
    : finance
      ? "var(--green)"
      : "var(--blue)";
  const peak = (k) => Math.max(...rows.map((r) => r[k]));
  return (
    <section className={"trend " + kind}>
      <div className="flex justify-between items-center gap-2">
        <h2>
          <Icon />
          {title}
          {power ? " (kW)" : ""}
        </h2>
        <span className="range">{range}</span>
      </div>
      <div className="legend flex flex-wrap gap-4">
        <span style={{ "--key": color }}>{label}</span>
        <span
          className={power || finance ? "dashed" : "barKey"}
          style={{ "--key": secondary }}
        >
          {label2}
          {finance ? " " + money(cost) : ""}
        </span>
        {wash && (
          <span style={{ "--key": "var(--green)" }}>Wash {day(wash)}</span>
        )}
      </div>
      {rows.length ? (
        <>
          <div className="plot">
            <ResponsiveContainer>
              <ComposedChart
                data={rows}
                margin={{ top: 10, left: 0, right: 12, bottom: 0 }}
              >
                <Fade id={kind} color={color} />
                <CartesianGrid
                  stroke="var(--grid)"
                  strokeDasharray="3 4"
                  vertical={false}
                />
                <XAxis
                  {...axis}
                  dataKey={power ? "time" : "date"}
                  tickFormatter={power ? undefined : (d) => day(d)}
                  minTickGap={18}
                  tickMargin={10}
                />
                <YAxis
                  {...axis}
                  width={power ? 41 : 45}
                  tickFormatter={(v) =>
                    power
                      ? fmt(v, v % 1 ? 1 : 0)
                      : finance
                        ? v >= 1000
                          ? `₹${+(v / 1000).toFixed(1)}k`
                          : money(v)
                        : `${v}%`
                  }
                />
                {!power && !finance && (
                  <YAxis
                    {...axis}
                    width={32}
                    orientation="right"
                    yAxisId="right"
                  />
                )}
                <Tooltip
                  isAnimationActive={false}
                  cursor={{ stroke: "var(--muted)", strokeDasharray: "4 3" }}
                  content={({ active, payload }) =>
                    active && payload?.length ? (
                      <Details
                        row={payload[0].payload}
                        kind={kind}
                        cost={cost}
                      />
                    ) : null
                  }
                />
                {power ? (
                  <Line
                    dataKey={other}
                    type="monotone"
                    dot={false}
                    stroke={secondary}
                    strokeWidth={2.2}
                    strokeDasharray="6 4"
                    isAnimationActive={false}
                  />
                ) : finance ? (
                  <ReferenceLine
                    y={cost}
                    ifOverflow="extendDomain"
                    stroke={secondary}
                    strokeDasharray="6 4"
                  />
                ) : (
                  <Bar
                    yAxisId="right"
                    dataKey={other}
                    fill={secondary}
                    opacity={0.52}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={20}
                    isAnimationActive={false}
                  />
                )}
                {wash && (
                  <ReferenceLine
                    x={wash}
                    stroke="var(--green)"
                    strokeDasharray="4 4"
                  />
                )}
                <Area
                  dataKey={field}
                  type="monotone"
                  dot={rows.length < 3}
                  stroke={color}
                  strokeWidth={2.5}
                  fill={`url(#${kind})`}
                  isAnimationActive={false}
                  activeDot={({ cx, cy }) => (
                    <g pointerEvents="none">
                      <line
                        x1={0}
                        x2="100%"
                        y1={cy}
                        y2={cy}
                        stroke="var(--muted)"
                        strokeDasharray="4 4"
                        opacity={0.65}
                      />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={4}
                        fill={color}
                        stroke="var(--text)"
                      />
                    </g>
                  )}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          {power && (
            <div className="summary grid grid-cols-3">
              <div>
                Peak twin<strong>{fmt(peak(other), 1)} kW</strong>
              </div>
              <div>
                Peak actual<strong>{fmt(peak(field), 1)} kW</strong>
              </div>
              <div>
                Energy lost
                <strong className="red">
                  {energy(status.last_24h_lost_kwh)}
                </strong>
              </div>
            </div>
          )}
        </>
      ) : (
        <p>No readings in this window.</p>
      )}
    </section>
  );
}
