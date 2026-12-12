import { useState, useEffect, useRef } from "react";
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ReferenceDot,
} from "recharts";
import {
  Sun,
  IndianRupee,
  CalendarCheck,
  AlertTriangle,
  CheckCircle2,
  Wind,
  RefreshCw,
  Send,
  Layers,
  Zap,
  Sparkles,
  Activity,
  Copy,
  Check,
  CheckCheck,
  X,
  MessageCircle,
  Cpu,
  History,
  Droplets,
  ShieldCheck,
} from "lucide-react";

const API_BASE = "http://127.0.0.1:8000";

const PROFILES = {
  rooftop: { label: "5 kW Rooftop", cost: 500, scale: 1.0, capacity: "5 kW" },
  commercial: { label: "50 kW Commercial", cost: 1500, scale: 10.0, capacity: "50 kW" },
  utility: { label: "3 MW Utility Plant", cost: 45000, scale: 600.0, capacity: "3 MW" },
};

const TONES = {
  ok: { hex: "#34e2a0", rgb: "52, 226, 160" },
  warn: { hex: "#ffb224", rgb: "255, 178, 36" },
  crit: { hex: "#ff5a6e", rgb: "255, 90, 110" },
};

const toneOf = (badge) => {
  if (badge === "Clean") return "ok";
  if (badge === "Moderate") return "warn";
  return "crit";
};

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

const fmt = (n, digits = 0) =>
  Number(n || 0).toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

const fmtEnergy = (kwh) => (kwh >= 10000 ? `${fmt(kwh / 1000, 2)} MWh` : `${fmt(kwh, kwh < 100 ? 1 : 0)} kWh`);

const compactInr = (v) => {
  const n = Number(v) || 0;
  if (n >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`;
  if (n >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  if (n >= 1000) return `₹${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  return `₹${Math.round(n)}`;
};

const parseDay = (d) => {
  const dt = new Date(`${String(d).slice(0, 10)}T00:00:00`);
  return Number.isNaN(dt.getTime()) ? null : dt;
};

const fmtDay = (d) => {
  const dt = parseDay(d);
  return dt ? dt.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }) : String(d);
};

const fmtShort = (d) => {
  const dt = parseDay(d);
  return dt ? dt.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : String(d);
};

function useCountUp(target, duration = 900) {
  const [value, setValue] = useState(0);
  const prev = useRef(0);

  useEffect(() => {
    const end = Number.isFinite(target) ? target : 0;
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      prev.current = end;
      setValue(end);
      return undefined;
    }
    const from = prev.current;
    let raf;
    let t0;
    const tick = (t) => {
      if (t0 === undefined) t0 = t;
      const p = Math.min((t - t0) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      const v = from + (end - from) * eased;
      prev.current = v;
      setValue(v);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  return value;
}

function Card({ tone, pulse, className = "", style, index = 0, children, ...rest }) {
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty("--my", `${e.clientY - r.top}px`);
  };
  return (
    <section
      className={`card rise ${className}`}
      data-tone={tone}
      data-pulse={pulse ? "true" : undefined}
      onMouseMove={onMove}
      style={{ "--i": index, ...style }}
      {...rest}
    >
      {children}
    </section>
  );
}

function PulseDot({ cx, cy, color }) {
  if (cx == null || cy == null) return null;
  return (
    <g>
      <circle cx={cx} cy={cy} r={6} fill="none" stroke={color} strokeWidth={2} opacity={0.6}>
        <animate attributeName="r" values="6;17;6" dur="1.8s" repeatCount="indefinite" />
        <animate attributeName="opacity" values="0.6;0;0.6" dur="1.8s" repeatCount="indefinite" />
      </circle>
      <circle cx={cx} cy={cy} r={5.5} fill={color} stroke="#06080c" strokeWidth={2.5} />
    </g>
  );
}

function WashMarker({ cx, cy }) {
  if (cx == null || cy == null) return null;
  return (
    <g>
      <circle cx={cx} cy={cy} r={8} fill="none" stroke="#34e2a0" strokeWidth={2}>
        <animate attributeName="r" values="8;20;8" dur="2s" repeatCount="indefinite" />
        <animate attributeName="opacity" values="0.8;0;0.8" dur="2s" repeatCount="indefinite" />
      </circle>
      <circle cx={cx} cy={cy} r={7} fill="#34e2a0" stroke="#06080c" strokeWidth={3} />
    </g>
  );
}

function WashLabel({ viewBox }) {
  if (!viewBox) return null;
  const { x, y } = viewBox;
  return (
    <g>
      <rect x={x - 38} y={y - 26} width={76} height={20} rx={10} fill="rgba(52,226,160,0.16)" stroke="rgba(52,226,160,0.65)" />
      <text x={x} y={y - 12} textAnchor="middle" fill="#34e2a0" fontSize="11" fontWeight="700">
        Wash day
      </text>
    </g>
  );
}

function ChartTip({ active, payload, fields, recommendedDate }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0].payload;
  return (
    <div className="chart-tip">
      <div className="chart-tip-date">
        <span>{fmtDay(row.date)}</span>
        {recommendedDate && row.date === recommendedDate && <span className="tip-flag">Wash day</span>}
      </div>
      {fields.map((f) => (
        <div className="chart-tip-row" key={f.key}>
          <span className="dot" style={{ background: f.color }} />
          <span>{f.label}</span>
          <strong>{f.fmt(row[f.key])}</strong>
        </div>
      ))}
    </div>
  );
}

function SoilingGauge({ pct, tone }) {
  const animPct = useCountUp(pct, 1100);
  const size = 184;
  const c = size / 2;
  const r = 64;
  const START = 135;
  const SWEEP = 270;
  const circ = 2 * Math.PI * r;
  const arc = (circ * SWEEP) / 360;
  const frac = clamp(animPct, 0, 35) / 35;
  const hex = TONES[tone].hex;

  const ticks = Array.from({ length: 28 }, (_, i) => {
    const t = i / 27;
    const a = ((START + SWEEP * t) * Math.PI) / 180;
    const major = i % 9 === 0;
    const r1 = r + 12;
    const r2 = r + (major ? 23 : 18);
    return {
      key: i,
      x1: c + r1 * Math.cos(a),
      y1: c + r1 * Math.sin(a),
      x2: c + r2 * Math.cos(a),
      y2: c + r2 * Math.sin(a),
      on: t <= frac + 0.0001,
    };
  });

  const knobAngle = ((START + SWEEP * frac) * Math.PI) / 180;
  const knobX = c + r * Math.cos(knobAngle);
  const knobY = c + r * Math.sin(knobAngle);

  return (
    <div className="gauge">
      <svg viewBox={`0 0 ${size} ${size}`} width="100%" role="img" aria-label={`Soiling loss ${pct.toFixed(1)} percent`}>
        <defs>
          <filter id="gaugeGlow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {ticks.map((t) => (
          <line
            key={t.key}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={t.on ? hex : "#2a3647"}
            strokeWidth={2}
            strokeLinecap="round"
            opacity={t.on ? 0.95 : 0.8}
          />
        ))}
        <circle
          cx={c}
          cy={c}
          r={r}
          fill="none"
          stroke="rgba(140,152,170,0.14)"
          strokeWidth={10}
          strokeLinecap="round"
          strokeDasharray={`${arc} ${circ}`}
          transform={`rotate(${START} ${c} ${c})`}
        />
        <circle
          cx={c}
          cy={c}
          r={r}
          fill="none"
          stroke={hex}
          strokeWidth={10}
          strokeLinecap="round"
          strokeDasharray={`${Math.max(arc * frac, 0.001)} ${circ}`}
          transform={`rotate(${START} ${c} ${c})`}
          filter="url(#gaugeGlow)"
        />
        <circle cx={knobX} cy={knobY} r={5} fill="#fff" stroke="#06080c" strokeWidth={2} />
        <text x={c - 52} y={c + 84} fill="#5d6a7e" fontSize="10" textAnchor="middle">
          0%
        </text>
        <text x={c + 52} y={c + 84} fill="#5d6a7e" fontSize="10" textAnchor="middle">
          35%+
        </text>
      </svg>
      <div className="gauge-center">
        <span className="gauge-value" style={{ color: hex }}>
          {animPct.toFixed(1)}%
        </span>
        <span className="gauge-cap">soiling loss</span>
      </div>
    </div>
  );
}

function EnergyFlow({ status, profile, scale, site, modelSource, tone, index }) {
  const lossPct = clamp(Number(status.current_soiling_pct) || 0, 0, 100);
  const lossAnim = useCountUp(lossPct, 1100);
  const deliveredAnim = 100 - lossAnim;

  const lostKwh = (Number(status.last_24h_lost_kwh) || 0) * scale;
  const cleanKwh = lossPct >= 0.5 ? lostKwh / (lossPct / 100) : null;
  const deliveredKwh = cleanKwh !== null ? cleanKwh - lostKwh : null;
  const flowDur = (2.2 + lossPct / 10).toFixed(2);

  return (
    <Card tone={tone} pulse={tone === "crit"} index={index} className="c-flow">
      <div className="flow-head">
        <div>
          <div className="small muted">
            {site} · {profile.label}
          </div>
          <h2 className="flow-title">
            <span className="num">{deliveredAnim.toFixed(1)}%</span> of clean-sky output is reaching the grid
          </h2>
        </div>
        {modelSource && (
          <span className="model-chip">
            <Cpu size={13} />
            {modelSource}
          </span>
        )}
      </div>

      <div className="flow" style={{ "--flow-dur": `${flowDur}s` }}>
        <div className="flow-node">
          <div className="node-ic sun">
            <Sun size={24} />
          </div>
          Sunlight
        </div>

        <div>
          <div
            className="pipe"
            role="img"
            aria-label={`${deliveredAnim.toFixed(1)} percent delivered, ${lossAnim.toFixed(1)} percent lost to dust`}
          >
            <div className="pipe-ok" style={{ width: `${deliveredAnim}%` }}>
              {[0, 1, 2, 3, 4, 5].map((p) => (
                <span key={p} className="particle" style={{ "--p": p }} />
              ))}
            </div>
            <div className="pipe-loss" style={{ width: `${lossAnim}%` }} />
          </div>
          <div className="pipe-legend">
            <span className="lg">
              Delivered <strong>{deliveredAnim.toFixed(1)}%</strong>
            </span>
            <span className="lg loss">
              Lost to dust <strong>{lossAnim.toFixed(1)}%</strong>
            </span>
          </div>
        </div>

        <div className="flow-node">
          <div className="node-ic grid">
            <Zap size={24} />
          </div>
          Grid
        </div>
      </div>

      <div className="stats">
        <div className="stat">
          <div className="stat-label">
            <AlertTriangle size={13} color="#ff5a6e" />
            Lost in 24h
          </div>
          <div className="stat-value" style={{ color: "#ff7d8c" }}>
            {fmtEnergy(lostKwh)}
          </div>
          <div className="stat-sub">at {profile.capacity} scale</div>
        </div>
        <div className="stat">
          <div className="stat-label">
            <CheckCircle2 size={13} color="#34e2a0" />
            Delivered in 24h
          </div>
          <div className="stat-value" style={{ color: "#5bf0b5" }}>
            {deliveredKwh !== null ? fmtEnergy(deliveredKwh) : "Near full output"}
          </div>
          <div className="stat-sub">{deliveredKwh !== null ? "estimated from the loss ratio" : "loss below 0.5%"}</div>
        </div>
        <div className="stat">
          <div className="stat-label">
            <Activity size={13} color="#5cc8ff" />
            Gateway sync
          </div>
          <div className="stat-value" style={{ fontSize: "0.95rem", lineHeight: 1.7 }}>
            {String(status.last_updated || "").replace("T", " ")}
          </div>
          <div className="stat-sub">
            {status.city} array · {profile.capacity}
          </div>
        </div>
      </div>
    </Card>
  );
}

function Spotlight({ rec, rows, onSend, sending, onMarkWashed, loggingWash, index }) {
  const hasDate = Boolean(rec.recommended_date);
  const dt = hasDate ? parseDay(rec.recommended_date) : null;
  const maxSoil = Math.max(...rows.map((r) => Number(r.predicted_soiling_pct) || 0), 1);
  const savings = useCountUp(Number(rec.estimated_net_savings_inr) || 0, 1200);

  return (
    <Card tone={hasDate ? "warn" : "ok"} pulse={hasDate} index={index} className="c-spot">
      <div className="spot">
        <div className="card-head" style={{ marginBottom: 0 }}>
          <span className="card-title">AI wash recommendation</span>
          <div className={`ic ${hasDate ? "amber" : "green"}`}>
            {hasDate ? <CalendarCheck size={16} /> : <CheckCircle2 size={16} />}
          </div>
        </div>

        <div>
          {hasDate && dt ? (
            <>
              <div className="spot-date">{dt.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</div>
              <div className="spot-day">{dt.toLocaleDateString("en-IN", { weekday: "long", year: "numeric" })}</div>
            </>
          ) : (
            <>
              <div className="spot-date" style={{ color: "#34e2a0" }}>
                Hold
              </div>
              <div className="spot-day">No wash is worth the cost in the next 14 days</div>
            </>
          )}
        </div>

        <div>
          <h2>{rec.recommendation}</h2>
          <p>{rec.reason}</p>
        </div>

        <div className="spot-split">
          <div className="stat">
            <div className="stat-label">14-day net savings</div>
            <div className="stat-value" style={{ color: "#5bf0b5" }}>
              ₹{fmt(savings)}
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">Wash cost</div>
            <div className="stat-value">₹{fmt(rec.cleaning_cost_inr)}</div>
          </div>
        </div>

        {rows.length > 0 && (
          <div>
            <div className="strip" role="img" aria-label="14-day soiling outlook">
              {rows.map((r, k) => {
                const rain = Number(r.forecast_rain_mm) || 0;
                return (
                  <div
                    key={r.date}
                    className="strip-cell"
                    data-rain={rain >= 5 ? "true" : "false"}
                    data-wash={r.date === rec.recommended_date ? "true" : "false"}
                    title={`${fmtDay(r.date)} · ${Number(r.predicted_soiling_pct).toFixed(1)}% loss · ${rain.toFixed(1)} mm rain`}
                  >
                    <span style={{ "--k": k, height: `${14 + 86 * ((Number(r.predicted_soiling_pct) || 0) / maxSoil)}%` }} />
                  </div>
                );
              })}
            </div>
            <div className="strip-legend">
              <span>
                <i style={{ "--sw": "rgba(255,178,36,0.6)" }} />
                Soiling
              </span>
              <span>
                <i style={{ "--sw": "rgba(92,200,255,0.7)" }} />
                Rain of 5 mm or more
              </span>
              <span>
                <i style={{ "--sw": "#34e2a0" }} />
                Wash day
              </span>
            </div>
          </div>
        )}

        <div className="spot-foot">
          <button className="btn btn-primary" onClick={onSend} disabled={sending}>
            <Send size={15} />
            {sending ? "Dispatching..." : "Send WhatsApp alert"}
          </button>
          <button
  onClick={onMarkWashed}
  disabled={loggingWash}
  style={{
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "8px",
    padding: "10px 16px",
    borderRadius: "10px",
    border: "1px solid rgba(56, 189, 248, 0.4)",
    background: "rgba(14, 165, 233, 0.15)",
    color: "#38bdf8",
    fontWeight: 700,
    fontSize: "0.85rem",
    cursor: "pointer",
    marginTop: "8px",
    width: "100%",
  }}
>
  <CheckCircle2 size={16} />
  {loggingWash ? "Resetting..." : "Mark Array Washed"}
</button>
        </div>
      </div>
    </Card>
  );
}

function RevenueCard({ status, scale, tariff, tone, index }) {
  const revenue = (Number(status.daily_revenue_loss_inr) || 0) * scale;
  const anim = useCountUp(revenue, 1100);
  const lost = (Number(status.last_24h_lost_kwh) || 0) * scale;
  return (
    <Card tone={tone} index={index} className="c-rev">
      <div className="card-head">
        <span className="card-title">Daily revenue bleed</span>
        <div className="ic red">
          <IndianRupee size={16} />
        </div>
      </div>
      <div className="kpi-value" style={{ color: "#ff7d8c" }}>
        ₹{fmt(anim, revenue < 1000 ? 1 : 0)}
      </div>
      <div className="kpi-sub">
        {fmtEnergy(lost)} lost in 24h at ₹{tariff}/kWh
      </div>
    </Card>
  );
}

function DustCard({ status, index }) {
  const pm10 = Number(status.latest_pm10_ugm3) || 0;
  const pos = clamp((pm10 / 300) * 100, 0, 100);
  return (
    <Card index={index} className="c-dust">
      <div className="card-head">
        <span className="card-title">Ambient dust</span>
        <div className="ic">
          <Wind size={16} />
        </div>
      </div>
      <div className="kpi-value">
        {status.latest_pm10_ugm3} <span className="kpi-unit">µg/m³</span>
      </div>
      <div className="kpi-sub">PM10 now</div>
      <div className="meter" role="img" aria-label={`PM10 ${pm10} micrograms per cubic metre`}>
        <span className="meter-limit" style={{ left: `${(100 / 300) * 100}%` }} title="24-hour PM10 limit of 100 µg/m³" />
        <span className="meter-pin" style={{ left: `${pos}%` }} />
      </div>
      <div className="kpi-row">
        <span>Coarse dust</span>
        <strong>{status.latest_dust_ugm3} µg/m³</strong>
      </div>
    </Card>
  );
}

function renderWhatsApp(text) {
  return text.split(/(\*[^*\n]+\*)/g).map((part, i) =>
    part.length > 2 && part.startsWith("*") && part.endsWith("*") ? <strong key={i}>{part.slice(1, -1)}</strong> : part
  );
}

function IntradayTip({ active, payload, capacity }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0].payload;
  return (
    <div className="chart-tip">
      <div className="chart-tip-date">
        <span>{row.time}</span>
        <span className="small muted">{capacity}</span>
      </div>
      <div className="chart-tip-row">
        <span className="dot" style={{ background: "#34e2a0" }} />
        <span>Digital twin</span>
        <strong>{fmt(row.clean_kw, 2)} kW</strong>
      </div>
      <div className="chart-tip-row">
        <span className="dot" style={{ background: "#ffb224" }} />
        <span>Actual inverter</span>
        <strong>{fmt(row.actual_kw, 2)} kW</strong>
      </div>
      <div className="chart-tip-row">
        <span className="dot" style={{ background: "#ff5a6e" }} />
        <span>Power lost</span>
        <strong>{fmt(row.lost_kw, 2)} kW</strong>
      </div>
      <div className="chart-tip-row">
        <span className="dot" style={{ background: "#5cc8ff" }} />
        <span>GHI</span>
        <strong>{fmt(row.ghi, 0)} W/m²</strong>
      </div>
    </div>
  );
}

function DailyHistoryTip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0].payload;
  return (
    <div className="chart-tip">
      <div className="chart-tip-date">
        <span>{fmtDay(row.date)}</span>
        {row.was_washed && <span className="tip-flag">Washed</span>}
      </div>
      <div className="chart-tip-row">
        <span className="dot" style={{ background: "#ffb224" }} />
        <span>Soiling loss</span>
        <strong>{Number(row.soiling_pct).toFixed(2)}%</strong>
      </div>
      <div className="chart-tip-row">
        <span className="dot" style={{ background: "#5cc8ff" }} />
        <span>Avg PM10</span>
        <strong>{Number(row.avg_pm10).toFixed(1)} µg/m³</strong>
      </div>
      <div className="chart-tip-row">
        <span className="dot" style={{ background: "#34e2a0" }} />
        <span>Rainfall</span>
        <strong>{Number(row.rain_mm).toFixed(1)} mm</strong>
      </div>
    </div>
  );
}

function DeepTelemetrySection({ history, site, profile }) {
  if (!history) return null;
  const intraday = Array.isArray(history.intraday) ? history.intraday : [];
  const daily = Array.isArray(history.daily) ? history.daily : [];
  const events = Array.isArray(history.cleaning_events) ? history.cleaning_events : [];

  const axisTick = { fill: "#8c98aa", fontSize: 11 };
  const peakClean = intraday.reduce((m, r) => Math.max(m, Number(r.clean_kw) || 0), 0);
  const peakActual = intraday.reduce((m, r) => Math.max(m, Number(r.actual_kw) || 0), 0);
  const maxSoil = daily.reduce((m, r) => Math.max(m, Number(r.soiling_pct) || 0), 0);
  const avgPm10 =
    daily.length > 0 ? daily.reduce((s, r) => s + (Number(r.avg_pm10) || 0), 0) / daily.length : 0;

  const fmtKwTick = (v) => {
    const n = Number(v) || 0;
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
    return `${Math.round(n)}`;
  };

  return (
    <div className="deep-row" aria-label="Deep telemetry and maintenance audit">
      <Card index={8} className="c-deep">
        <div className="chart-top">
          <div>
            <h3>24h Digital Twin vs. Actual Inverter (kW)</h3>
            <p>Trailing 24h clean-sky model vs. measured output at {profile.capacity}.</p>
          </div>
          <div className="chips">
            <span className="chip">
              <i style={{ "--sw": "#34e2a0" }} />
              Twin <strong>{fmt(peakClean, peakClean < 20 ? 1 : 0)} kW</strong>
            </span>
            <span className="chip">
              <i style={{ "--sw": "#ffb224" }} />
              Actual <strong>{fmt(peakActual, peakActual < 20 ? 1 : 0)} kW</strong>
            </span>
          </div>
        </div>
        {intraday.length > 0 ? (
          <div className="chart-box deep-chart-box">
            <ResponsiveContainer>
              <AreaChart data={intraday} margin={{ top: 18, right: 14, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="twinFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#34e2a0" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="#34e2a0" stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="actualFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ffb224" stopOpacity={0.42} />
                    <stop offset="100%" stopColor="#ffb224" stopOpacity={0.03} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="rgba(140,152,170,0.14)" strokeDasharray="2 6" />
                <XAxis dataKey="time" tick={axisTick} axisLine={false} tickLine={false} minTickGap={16} />
                <YAxis tick={axisTick} tickFormatter={fmtKwTick} axisLine={false} tickLine={false} width={44} />
                <Tooltip content={<IntradayTip capacity={profile.capacity} />} cursor={{ stroke: "rgba(255,255,255,0.22)", strokeDasharray: "3 4" }} />
                <Area
                  type="monotone"
                  dataKey="clean_kw"
                  stroke="#34e2a0"
                  strokeWidth={2.2}
                  strokeDasharray="5 4"
                  fill="url(#twinFill)"
                  dot={intraday.length <= 3 ? { r: 4, fill: "#34e2a0", stroke: "#06080c", strokeWidth: 2 } : false}
                  activeDot={(p) => <PulseDot cx={p.cx} cy={p.cy} color="#34e2a0" />}
                  animationDuration={900}
                />
                <Area
                  type="monotone"
                  dataKey="actual_kw"
                  stroke="#ffb224"
                  strokeWidth={2.5}
                  fill="url(#actualFill)"
                  dot={intraday.length <= 3 ? { r: 4, fill: "#ffb224", stroke: "#06080c", strokeWidth: 2 } : false}
                  activeDot={(p) => <PulseDot cx={p.cx} cy={p.cy} color="#ffb224" />}
                  animationDuration={1000}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="deep-empty">No intraday readings available in the trailing 24 hours.</div>
        )}
      </Card>

      <Card index={9} className="c-deep">
        <div className="chart-top">
          <div>
            <h3>Historical Soiling &amp; Dust Accumulation</h3>
            <p>Trailing 14-day daily mean PM10 (µg/m³) against end-of-day soiling loss (%).</p>
          </div>
          <div className="chips">
            <span className="chip">
              <i style={{ "--sw": "#5cc8ff" }} />
              Avg PM10 <strong>{avgPm10.toFixed(0)}</strong>
            </span>
            <span className="chip">
              <i style={{ "--sw": "#ffb224" }} />
              Peak <strong>{maxSoil.toFixed(1)}%</strong>
            </span>
          </div>
        </div>
        {daily.length > 0 ? (
          <div className="chart-box deep-chart-box">
            <ResponsiveContainer>
              <ComposedChart data={daily} margin={{ top: 18, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="pm10Fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#5cc8ff" stopOpacity={0.78} />
                    <stop offset="100%" stopColor="#5cc8ff" stopOpacity={0.14} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="rgba(140,152,170,0.14)" strokeDasharray="2 6" />
                <XAxis dataKey="label" tick={axisTick} axisLine={false} tickLine={false} minTickGap={14} />
                <YAxis
                  yAxisId="left"
                  tick={{ fill: "#ffc247", fontSize: 11 }}
                  tickFormatter={(v) => `${v}%`}
                  axisLine={false}
                  tickLine={false}
                  width={42}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fill: "#5cc8ff", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={38}
                />
                <Tooltip content={<DailyHistoryTip />} cursor={{ stroke: "rgba(255,255,255,0.22)", strokeDasharray: "3 4" }} />
                <Bar
                  yAxisId="right"
                  dataKey="avg_pm10"
                  fill="url(#pm10Fill)"
                  radius={[4, 4, 0, 0]}
                  barSize={12}
                  animationDuration={850}
                />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="soiling_pct"
                  stroke="#ffb224"
                  strokeWidth={2.8}
                  dot={(props) => {
                    const { cx, cy, payload, index: dotIdx } = props;
                    if (cx == null || cy == null) return null;
                    if (payload && payload.was_washed) {
                      return (
                        <circle
                          key={`wash-${dotIdx}`}
                          cx={cx}
                          cy={cy}
                          r={4.5}
                          fill="#34e2a0"
                          stroke="#06080c"
                          strokeWidth={2}
                        />
                      );
                    }
                    return (
                      <circle
                        key={`pt-${dotIdx}`}
                        cx={cx}
                        cy={cy}
                        r={2.5}
                        fill="#ffb224"
                        stroke="#06080c"
                        strokeWidth={1.5}
                      />
                    );
                  }}
                  activeDot={(p) => <PulseDot cx={p.cx} cy={p.cy} color="#ffb224" />}
                  animationDuration={1050}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="deep-empty">No daily history aggregated yet.</div>
        )}
      </Card>

      <Card index={10} className="c-deep">
        <div className="chart-top">
          <div>
            <h3>O&amp;M Maintenance &amp; Wash Audit Log</h3>
            <p>Latest cleaning interventions and soiling resets recorded for {site}.</p>
          </div>
          <div className="ic" title="O&M Wash Log">
            <Droplets size={16} />
          </div>
        </div>
        {events.length > 0 ? (
          <div className="audit-wrap">
            <table className="audit-table">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Effect</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="mono audit-ts">{String(ev.cleaned_at || "").replace("T", " ").slice(0, 16)}</td>
                    <td>
                      <span className="badge reset-badge" data-tone="ok">
                        → 0.2% reset
                      </span>
                    </td>
                    <td className="audit-notes">{ev.notes || "Manual O&M wash completed"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="deep-empty">
            <History size={22} style={{ opacity: 0.65 }} />
            <span>No wash events logged for this site yet. Use Mark Array Washed above to record a cleaning.</span>
          </div>
        )}
      </Card>
    </div>
  );
}

function Skeletons() {
  return (
    <>
      <div className="card skeleton c-flow" style={{ minHeight: 340 }} />
      <div className="card skeleton c-spot" style={{ minHeight: 340 }} />
      <div className="card skeleton c-gauge" style={{ minHeight: 250 }} />
      <div className="card skeleton c-rev" style={{ minHeight: 250 }} />
      <div className="card skeleton c-dust" style={{ minHeight: 250 }} />
      <div className="card skeleton c-chart-a" style={{ minHeight: 400 }} />
      <div className="card skeleton c-chart-b" style={{ minHeight: 400 }} />
    </>
  );
}

export default function App() {
  const [fleetData, setFleetData] = useState(null);
  const [selectedSite, setSelectedSite] = useState("jodhpur_site_01");
  const [systemProfile, setSystemProfile] = useState("commercial");

  const [statusData, setStatusData] = useState(null);
  const [forecastData, setForecastData] = useState(null);
  const [recData, setRecData] = useState(null);
  const [historyData, setHistoryData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [sendingAlert, setSendingAlert] = useState(false);
  const [loggingWash, setLoggingWash] = useState(false);
  const [alertResult, setAlertResult] = useState(null);
  const [alertAt, setAlertAt] = useState(null);
  const [copied, setCopied] = useState(false);

  const profile = PROFILES[systemProfile];
  const scale = profile.scale;
  const cleaningCost = profile.cost;
  const tariff = 6.5;

  const loadFleetAndSite = async (targetSite = selectedSite) => {
    setLoading(true);
    setError("");
    try {
      const fleetRes = await fetch(
        `${API_BASE}/fleet?cleaning_cost_inr=${cleaningCost}&tariff_inr_per_kwh=${tariff}&system_scale=${scale}`
      );
      const fleetJson = await fleetRes.json();
      setFleetData(fleetJson);

      let activeSite = targetSite;
      if (fleetJson.sites && fleetJson.sites.length > 0) {
        const exists = fleetJson.sites.some((s) => s.site_id === activeSite);
        if (!exists) {
          activeSite = fleetJson.sites[0].site_id;
          setSelectedSite(activeSite);
        }
      }

      const [statusRes, forecastRes, recRes, historyRes] = await Promise.all([
        fetch(`${API_BASE}/status?site_id=${activeSite}&tariff_inr_per_kwh=${tariff}`),
        fetch(`${API_BASE}/forecast?site_id=${activeSite}&days=14&system_scale=${scale}`),
        fetch(
          `${API_BASE}/recommendation?site_id=${activeSite}&cleaning_cost_inr=${cleaningCost}&tariff_inr_per_kwh=${tariff}&system_scale=${scale}`
        ),
        fetch(`${API_BASE}/history?site_id=${activeSite}&days=14&system_scale=${scale}`),
      ]);

      if (!statusRes.ok) throw new Error(`Site '${activeSite}' has no telemetry yet.`);

      const [statusJson, forecastJson, recJson, historyJson] = await Promise.all([
        statusRes.json(),
        forecastRes.json(),
        recRes.json(),
        historyRes.ok ? historyRes.json() : Promise.resolve(null),
      ]);

      setStatusData(statusJson);
      setForecastData(forecastJson);
      setRecData(recJson);
      setHistoryData(historyJson);
    } catch (err) {
      setError(err.message || "Failed to connect to FastAPI backend.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFleetAndSite(selectedSite);
  }, [selectedSite, systemProfile]);

  useEffect(() => {
    if (!alertResult) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setAlertResult(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [alertResult]);

  const handleSendAlert = async () => {
    setSendingAlert(true);
    setAlertResult(null);
    setCopied(false);
    try {
      const res = await fetch(`${API_BASE}/alerts/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          site_id: selectedSite,
          channel: "whatsapp",
          cleaning_cost_inr: cleaningCost,
          tariff_inr_per_kwh: tariff,
          system_scale: scale,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "WhatsApp alert failed");
      setAlertResult(data);
    } catch (err) {
      setAlertResult({ status: "error", note: err.message });
    } finally {
      setAlertAt(new Date());
      setSendingAlert(false);
    }
  };
  const handleMarkWashed = async () => {
  setLoggingWash(true);
  try {
    const res = await fetch(`${API_BASE}/events/cleaned`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        site_id: selectedSite,
        notes: "Marked washed via SolarClean AI Dashboard",
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Failed to log wash event");

    await loadFleetAndSite(selectedSite);
    setAlertResult({
      status: "sent",
      note: `Wash logged for ${selectedSite.toUpperCase()} (${data.cleaned_at}). Soiling reset to 0.2%.`,
    });
  } catch (err) {
    setAlertResult({ status: "error", note: err.message });
  } finally {
    setLoggingWash(false);
  }
};

  const handleCopy = async () => {
    const text = alertResult && alertResult.message_preview ? alertResult.message_preview : "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const rows = recData && Array.isArray(recData.daily_economics) ? recData.daily_economics : [];
  const recDate = recData ? recData.recommended_date : null;
  const washRow = recDate ? rows.find((r) => r.date === recDate) : null;
  const statusTone = statusData ? toneOf(statusData.status_badge) : "ok";
  const ready = !loading && statusData && recData;

  const peakLoss = rows.reduce((m, r) => Math.max(m, Number(r.predicted_soiling_pct) || 0), 0);
  const washOffDays = rows.filter((r) => (Number(r.forecast_rain_mm) || 0) >= 5).length;
  const breakEvenRow = rows.find((r) => (Number(r.cumulative_loss_inr) || 0) >= cleaningCost);

  const soilingFields = [
    { key: "predicted_soiling_pct", label: "Soiling loss", color: "#ffb224", fmt: (v) => `${Number(v).toFixed(2)}%` },
    { key: "forecast_rain_mm", label: "Forecast rain", color: "#5cc8ff", fmt: (v) => `${Number(v || 0).toFixed(1)} mm` },
  ];
  const lossFields = [
    { key: "cumulative_loss_inr", label: "Cumulative loss", color: "#ff5a6e", fmt: (v) => `₹${fmt(v)}` },
    { key: "predicted_soiling_pct", label: "Soiling loss", color: "#ffb224", fmt: (v) => `${Number(v).toFixed(2)}%` },
  ];
  const axisTick = { fill: "#8c98aa", fontSize: 11 };

  const alertTone =
    alertResult && alertResult.status === "sent" ? "ok" : alertResult && alertResult.status === "simulated" ? "warn" : "crit";
  const alertTime = (alertAt || new Date()).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  const qFlag = statusData && statusData.quality_flag ? statusData.quality_flag : "VALID";
  const anomalyCount = statusData ? Number(statusData.filtered_anomalies_count || 0) : 0;
  const isHygieneFlagged = qFlag === "GRID_TRIP_OR_CURTAILMENT" || qFlag === "CLOUD_TRANSIENT";
  const hygieneChipLabel = isHygieneFlagged
    ? qFlag === "GRID_TRIP_OR_CURTAILMENT"
      ? "Data Hygiene: Grid Trip Held"
      : "Data Hygiene: Cloud Transient Held"
    : "Data Hygiene: Active";
  const scrubbedLabel = `${anomalyCount} ${anomalyCount === 1 ? "Anomaly" : "Anomalies"} Scrubbed`;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Sun size={24} color="#1c1000" strokeWidth={2.4} />
          </div>
          <div>
            <h1>
              SolarClean AI
              <span className="live-chip">
                <span className="live-dot" />
                Live telemetry
              </span>
              {statusData && (
                <span
                  className="hygiene-chip"
                  data-flagged={isHygieneFlagged ? "true" : undefined}
                  title={
                    isHygieneFlagged
                      ? `Latest packet flagged (${qFlag}); holding last VALID soiling ratio while reporting raw inverter telemetry.`
                      : "Deterministic physics filter excludes grid trips, wash shutdowns, and passing cloud transients from soiling & ROI calculations."
                  }
                >
                  {isHygieneFlagged ? <AlertTriangle size={12} /> : <ShieldCheck size={12} />}
                  <span>{hygieneChipLabel}</span>
                  <span className="hygiene-sep">·</span>
                  <span>{scrubbedLabel}</span>
                </span>
              )}
            </h1>
            <p>Soiling intelligence and wash scheduling for solar fleets</p>
          </div>
        </div>

        <div className="controls">
          <div className="seg" role="group" aria-label="System size">
            {Object.entries(PROFILES).map(([key, p]) => (
              <button key={key} aria-pressed={systemProfile === key} onClick={() => setSystemProfile(key)}>
                <span className="seg-name">{p.label}</span>
                <span className="seg-sub">₹{fmt(p.cost)}/wash</span>
              </button>
            ))}
          </div>

          <button
            className="btn"
            onClick={() => loadFleetAndSite(selectedSite)}
            disabled={loading}
            aria-label="Sync telemetry"
          >
            <span className={loading ? "spin" : ""} style={{ display: "flex" }}>
              <RefreshCw size={15} />
            </span>
            Sync
          </button>
        </div>
      </header>

      {error && (
        <div className="notice" role="alert">
          <span className="notice-text">
            <AlertTriangle size={17} />
            <span>
              <strong>Connection problem:</strong> {error}
            </span>
          </span>
          <button className="btn btn-sm" onClick={() => loadFleetAndSite(selectedSite)}>
            Retry
          </button>
        </div>
      )}

      <main className="bento" key={`${selectedSite}-${systemProfile}-${ready ? "ready" : "wait"}`}>
        {loading && <Skeletons />}

        {!loading && (!statusData || !recData) && (
          <Card className="empty" index={0}>
            <div className="ic amber" style={{ width: 44, height: 44, borderRadius: 13 }}>
              <Activity size={22} />
            </div>
            <h2>No telemetry to show yet</h2>
            <p>Check that the FastAPI server is running at {API_BASE} and that this site has sent readings, then sync again.</p>
            <button className="btn" onClick={() => loadFleetAndSite(selectedSite)}>
              <RefreshCw size={15} />
              Sync again
            </button>
          </Card>
        )}

        {ready && (
          <>
            <EnergyFlow
              status={statusData}
              profile={profile}
              scale={scale}
              site={selectedSite}
              modelSource={forecastData ? forecastData.model_source : null}
              tone={statusTone}
              index={0}
            />

            <Spotlight rec={recData} rows={rows} onSend={handleSendAlert} sending={sendingAlert} onMarkWashed={handleMarkWashed} loggingWash={loggingWash} index={1} />

            <Card tone={statusTone} index={2} className="c-gauge">
              <div className="card-head">
                <span className="card-title">Array soiling state</span>
                <span className="badge" data-tone={statusTone}>
                  {statusData.status_badge}
                </span>
              </div>
              <SoilingGauge pct={Number(statusData.current_soiling_pct) || 0} tone={statusTone} />
              <div className="kpi-row" style={{ marginTop: 14 }}>
                <span>Efficiency ratio</span>
                <strong>{(statusData.soiling_ratio * 100).toFixed(1)}%</strong>
              </div>
            </Card>

            <RevenueCard status={statusData} scale={scale} tariff={tariff} tone={statusTone} index={3} />

            <DustCard status={statusData} index={4} />

            <Card index={5} className="c-chart-a">
              <div className="chart-top">
                <div>
                  <h3>14-day soiling and rain wash-off</h3>
                  <p>Projected panel loss against forecast rainfall. Rain of 5 mm or more starts to clean the glass.</p>
                </div>
                <div className="chips">
                  <span className="chip">
                    <i style={{ "--sw": "#ffb224" }} />
                    Peak <strong>{peakLoss.toFixed(1)}%</strong>
                  </span>
                  <span className="chip">
                    <i style={{ "--sw": "#5cc8ff" }} />
                    Wash-off days <strong>{washOffDays}</strong>
                  </span>
                </div>
              </div>
              <div className="chart-box">
                <ResponsiveContainer>
                  <ComposedChart data={rows} margin={{ top: 34, right: 24, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="soilFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#ffb224" stopOpacity={0.5} />
                        <stop offset="100%" stopColor="#ffb224" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="rainFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#5cc8ff" stopOpacity={0.9} />
                        <stop offset="100%" stopColor="#5cc8ff" stopOpacity={0.15} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="rgba(140,152,170,0.14)" strokeDasharray="2 6" />
                    <XAxis
                      dataKey="date"
                      tickFormatter={fmtShort}
                      tick={axisTick}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={18}
                    />
                    <YAxis
                      yAxisId="left"
                      tick={{ fill: "#ffc247", fontSize: 11 }}
                      tickFormatter={(v) => `${v}%`}
                      axisLine={false}
                      tickLine={false}
                      width={44}
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      tick={{ fill: "#5cc8ff", fontSize: 11 }}
                      tickFormatter={(v) => `${v}mm`}
                      axisLine={false}
                      tickLine={false}
                      width={48}
                    />
                    <Tooltip
                      content={<ChartTip fields={soilingFields} recommendedDate={recDate} />}
                      cursor={{ stroke: "rgba(255,255,255,0.22)", strokeDasharray: "3 4" }}
                    />
                    {washRow && (
                      <ReferenceLine
                        yAxisId="left"
                        x={recDate}
                        stroke="#34e2a0"
                        strokeWidth={1.5}
                        strokeDasharray="4 4"
                        label={<WashLabel />}
                      />
                    )}
                    <Bar
                      yAxisId="right"
                      dataKey="forecast_rain_mm"
                      fill="url(#rainFill)"
                      radius={[5, 5, 0, 0]}
                      barSize={14}
                      animationDuration={900}
                    />
                    <Area
                      yAxisId="left"
                      type="monotone"
                      dataKey="predicted_soiling_pct"
                      stroke="#ffb224"
                      strokeWidth={3}
                      fill="url(#soilFill)"
                      dot={{ r: 3, fill: "#ffb224", stroke: "#06080c", strokeWidth: 2 }}
                      activeDot={(p) => <PulseDot cx={p.cx} cy={p.cy} color="#ffb224" />}
                      animationDuration={1100}
                    />
                    {washRow && (
                      <ReferenceDot
                        yAxisId="left"
                        x={recDate}
                        y={Number(washRow.predicted_soiling_pct) || 0}
                        r={0}
                        shape={(p) => <WashMarker cx={p.cx} cy={p.cy} />}
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card index={6} className="c-chart-b">
              <div className="chart-top">
                <div>
                  <h3>Cumulative loss against wash cost</h3>
                  <p>A wash pays back once lost revenue passes the ₹{fmt(cleaningCost)} cost line.</p>
                </div>
                <div className="chips">
                  <span className="chip">
                    <i style={{ "--sw": breakEvenRow ? "#34e2a0" : "#5d6a7e" }} />
                    {breakEvenRow ? (
                      <>
                        Breaks even <strong>{fmtShort(breakEvenRow.date)}</strong>
                      </>
                    ) : (
                      "Stays under wash cost"
                    )}
                  </span>
                </div>
              </div>
              <div className="chart-box">
                <ResponsiveContainer>
                  <AreaChart data={rows} margin={{ top: 34, right: 24, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="lossFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#ff5a6e" stopOpacity={0.5} />
                        <stop offset="100%" stopColor="#ff5a6e" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke="rgba(140,152,170,0.14)" strokeDasharray="2 6" />
                    <XAxis
                      dataKey="date"
                      tickFormatter={fmtShort}
                      tick={axisTick}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={18}
                    />
                    <YAxis
                      tick={axisTick}
                      tickFormatter={compactInr}
                      axisLine={false}
                      tickLine={false}
                      width={56}
                    />
                    <Tooltip
                      content={<ChartTip fields={lossFields} recommendedDate={recDate} />}
                      cursor={{ stroke: "rgba(255,255,255,0.22)", strokeDasharray: "3 4" }}
                    />
                    <ReferenceLine
                      y={cleaningCost}
                      stroke="#34e2a0"
                      strokeWidth={1.8}
                      strokeDasharray="6 4"
                      label={{
                        value: `Wash cost ₹${fmt(cleaningCost)}`,
                        position: "insideTopLeft",
                        fill: "#34e2a0",
                        fontSize: 11,
                        fontWeight: 700,
                      }}
                    />
                    {washRow && (
                      <ReferenceLine x={recDate} stroke="#34e2a0" strokeWidth={1.5} strokeDasharray="4 4" label={<WashLabel />} />
                    )}
                    <Area
                      type="monotone"
                      dataKey="cumulative_loss_inr"
                      stroke="#ff5a6e"
                      strokeWidth={3}
                      fill="url(#lossFill)"
                      dot={false}
                      activeDot={(p) => <PulseDot cx={p.cx} cy={p.cy} color="#ff5a6e" />}
                      animationDuration={1100}
                    />
                    {washRow && (
                      <ReferenceDot
                        x={recDate}
                        y={Number(washRow.cumulative_loss_inr) || 0}
                        r={0}
                        shape={(p) => <WashMarker cx={p.cx} cy={p.cy} />}
                      />
                    )}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </>
        )}

        {fleetData && fleetData.sites && fleetData.sites.length > 0 && (
          <Card index={7} className="c-fleet">
            <div className="fleet-head">
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div className="ic">
                  <Layers size={16} />
                </div>
                <div>
                  <h2>Fleet command · {fleetData.total_sites} active sites</h2>
                  <p className="small muted">Select a site to inspect its 14-day trajectory and wash economics</p>
                </div>
              </div>

              <div className="fleet-stats">
                <div className="fleet-stat">
                  <span>Urgent sites</span>
                  <span style={{ color: "#ff7d8c" }}>
                    {fleetData.action_needed_count} / {fleetData.total_sites}
                  </span>
                </div>
                <div className="fleet-stat">
                  <span>Fleet bleed</span>
                  <span style={{ color: "#ff7d8c" }}>₹{fleetData.fleet_daily_loss_inr.toLocaleString("en-IN")}/day</span>
                </div>
                <div className="fleet-stat">
                  <span>14-day recoverable</span>
                  <span style={{ color: "#5bf0b5" }}>+₹{fleetData.fleet_14d_potential_savings_inr.toLocaleString("en-IN")}</span>
                </div>
              </div>
            </div>

            <div className="table-wrap">
              <table className="matrix">
                <thead>
                  <tr>
                    <th>Site</th>
                    <th>Region</th>
                    <th>Soiling loss</th>
                    <th>Condition</th>
                    <th>Daily revenue loss</th>
                    <th>AI wash schedule</th>
                    <th>14-day net gain</th>
                  </tr>
                </thead>
                <tbody>
                  {fleetData.sites.map((site) => {
                    const isSelected = site.site_id === selectedSite;
                    const tone = toneOf(site.status_badge);
                    return (
                      <tr
                        key={site.site_id}
                        className="row"
                        data-tone={tone}
                        tabIndex={0}
                        aria-selected={isSelected}
                        onClick={() => setSelectedSite(site.site_id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedSite(site.site_id);
                          }
                        }}
                      >
                        <td>
                          <span className="site-cell" style={{ color: isSelected ? "#ffc247" : "#e8edf4" }}>
                            <span className="site-dot" />
                            {site.site_id}
                          </span>
                        </td>
                        <td style={{ textTransform: "capitalize", color: "#b4becc" }}>{site.city}</td>
                        <td>
                          <div className="loss-cell">
                            {site.current_soiling_pct.toFixed(2)}%
                            <span className="mini-bar">
                              <span style={{ width: `${clamp((site.current_soiling_pct / 35) * 100, 2, 100)}%` }} />
                            </span>
                          </div>
                        </td>
                        <td>
                          <span className="badge">{site.status_badge}</span>
                        </td>
                        <td className="mono" style={{ color: "#ff7d8c" }}>
                          ₹{site.daily_revenue_loss_inr.toFixed(1)}/d
                        </td>
                        <td style={{ fontWeight: 600 }}>{site.recommendation}</td>
                        <td className="mono" style={{ color: "#5bf0b5", fontWeight: 650 }}>
                          +₹{site.estimated_net_savings_inr.toLocaleString("en-IN")}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {!loading && historyData && (
          <DeepTelemetrySection history={historyData} site={selectedSite} profile={profile} />
        )}
      </main>

      {alertResult && (
        <>
          <div className="scrim" onClick={() => setAlertResult(null)} />
          <aside className="drawer" role="dialog" aria-modal="true" aria-label="WhatsApp alert dispatch">
            <div className="drawer-head">
              <div>
                <h2>
                  {alertResult.status === "sent" ? (
                    <Sparkles size={18} color="#34e2a0" />
                  ) : alertResult.status === "simulated" ? (
                    <MessageCircle size={18} color="#ffb224" />
                  ) : (
                    <AlertTriangle size={18} color="#ff5a6e" />
                  )}
                  {alertResult.status === "sent"
                    ? "Alert delivered"
                    : alertResult.status === "simulated"
                    ? "Alert preview"
                    : "Alert not delivered"}
                </h2>
                <div style={{ marginTop: 8 }} data-tone={alertTone}>
                  <span className="badge">
                    {alertResult.status === "simulated" && alertResult.mode ? `Simulated · ${alertResult.mode}` : alertResult.status}
                  </span>
                </div>
              </div>
              <button className="icon-btn" onClick={() => setAlertResult(null)} aria-label="Close alert panel">
                <X size={16} />
              </button>
            </div>

            {alertResult.note && <p className="drawer-note">{alertResult.note}</p>}

            {alertResult.message_preview && (
              <div className="wa-notif">
                <div className="wa-top">
                  <span className="wa-app">
                    <MessageCircle size={13} />
                  </span>
                  WhatsApp
                  <span className="when">now</span>
                </div>
                <div className="wa-sender">SolarClean AI</div>
                <div className="wa-body">{renderWhatsApp(alertResult.message_preview)}</div>
                <div className="wa-foot">
                  {alertTime}
                  {alertResult.status === "sent" ? <CheckCheck size={15} className="read" /> : <Check size={15} />}
                </div>
              </div>
            )}

            <div className="drawer-actions">
              {alertResult.message_preview ? (
                <button className="btn btn-primary" onClick={handleCopy}>
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  {copied ? "Copied" : "Copy message"}
                </button>
              ) : (
                <button className="btn btn-primary" onClick={handleSendAlert} disabled={sendingAlert}>
                  <Send size={15} />
                  {sendingAlert ? "Dispatching..." : "Try again"}
                </button>
              )}
              <button className="btn" onClick={() => setAlertResult(null)}>
                Close
              </button>
            </div>
          </aside>
        </>
      )}
    </div>
  );
}
