import { useState, useEffect } from "react";
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  Legend,
} from "recharts";
import {
  Sun,
  Droplets,
  IndianRupee,
  CalendarCheck,
  AlertTriangle,
  CheckCircle2,
  Wind,
  RefreshCw,
} from "lucide-react";

const API_BASE = "http://127.0.0.1:8000";

export default function App() {
  const [sites, setSites] = useState([]);
  const [selectedSite, setSelectedSite] = useState("jodhpur_site_01");
  const [systemProfile, setSystemProfile] = useState("commercial"); // "rooftop" (5kW) or "commercial" (50kW)

  const [statusData, setStatusData] = useState(null);
  const [forecastData, setForecastData] = useState(null);
  const [recData, setRecData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const scale = systemProfile === "commercial" ? 10.0 : 1.0;
  const cleaningCost = systemProfile === "commercial" ? 1500 : 500;
  const tariff = 6.5;

  // Fetch list of active sites in SQLite
  useEffect(() => {
    fetch(`${API_BASE}/status`)
      .then((res) => res.json())
      .then((data) => {
        if (data.active_sites && data.active_sites.length > 0) {
          setSites(data.active_sites);
          if (!data.active_sites.includes(selectedSite)) {
            setSelectedSite(data.active_sites[0]);
          }
        }
      })
      .catch(() => setError("Cannot reach FastAPI backend at http://127.0.0.1:8000"));
  }, []);

  // Fetch status, 14-day forecast, and economic recommendation for selected site
  const loadDashboardData = async () => {
    if (!selectedSite) return;
    setLoading(true);
    setError("");
    try {
      const [statusRes, forecastRes, recRes] = await Promise.all([
        fetch(`${API_BASE}/status?site_id=${selectedSite}&tariff_inr_per_kwh=${tariff}`),
        fetch(`${API_BASE}/forecast?site_id=${selectedSite}&days=14&system_scale=${scale}`),
        fetch(
          `${API_BASE}/recommendation?site_id=${selectedSite}&cleaning_cost_inr=${cleaningCost}&tariff_inr_per_kwh=${tariff}&system_scale=${scale}`
        ),
      ]);

      if (!statusRes.ok) throw new Error(`Site '${selectedSite}' has no telemetry yet.`);

      const [statusJson, forecastJson, recJson] = await Promise.all([
        statusRes.json(),
        forecastRes.json(),
        recRes.json(),
      ]);

      setStatusData(statusJson);
      setForecastData(forecastJson);
      setRecData(recJson);
    } catch (err) {
      setError(err.message || "Failed to load telemetry from backend.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboardData();
  }, [selectedSite, systemProfile]);

  const badgeColor =
    statusData?.status_badge === "Clean"
      ? "#10b981"
      : statusData?.status_badge === "Moderate"
      ? "#f59e0b"
      : "#ef4444";

  return (
    <div style={{ maxWidth: "1280px", margin: "0 auto", padding: "24px" }}>
      {/* Top Navigation & Controls */}
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "16px",
          paddingBottom: "20px",
          borderBottom: "1px solid #1e293b",
          marginBottom: "24px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <div
            style={{
              background: "linear-gradient(135deg, #f59e0b, #ea580c)",
              padding: "10px",
              borderRadius: "12px",
              display: "flex",
            }}
          >
            <Sun size={26} color="#fff" />
          </div>
          <div>
            <h1 style={{ fontSize: "1.4rem", fontWeight: 700 }}>SolarClean AI Optimizer</h1>
            <p style={{ fontSize: "0.85rem", color: "#94a3b8" }}>
              Predictive Soiling Analytics & Economic Wash Scheduler
            </p>
          </div>
        </div>

        {/* Multi-Site Selector & Array Scale Switcher */}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px" }}>
          <select
            value={selectedSite}
            onChange={(e) => setSelectedSite(e.target.value)}
            style={selectStyle}
          >
            {sites.length > 0 ? (
              sites.map((s) => (
                <option key={s} value={s}>
                  Site: {s.toUpperCase()}
                </option>
              ))
            ) : (
              <option value="jodhpur_site_01">Site: JODHPUR_SITE_01</option>
            )}
          </select>

          <select
            value={systemProfile}
            onChange={(e) => setSystemProfile(e.target.value)}
            style={selectStyle}
          >
            <option value="rooftop">5 kW Rooftop (₹500/wash)</option>
            <option value="commercial">50 kW Commercial (₹1,500/wash)</option>
          </select>

          <button onClick={loadDashboardData} style={buttonStyle} title="Refresh live data">
            <RefreshCw size={16} />
            Refresh
          </button>
        </div>
      </header>

      {error && (
        <div
          style={{
            background: "#450a0a",
            border: "1px solid #dc2626",
            padding: "14px 18px",
            borderRadius: "10px",
            marginBottom: "20px",
            color: "#fecaca",
          }}
        >
          <strong>Connection / Data Notice:</strong> {error}
        </div>
      )}

      {loading || !statusData || !recData ? (
        <div style={{ textAlign: "center", padding: "60px", color: "#94a3b8" }}>
          Loading live site telemetry and 14-day optimization forecast...
        </div>
      ) : (
        <>
          {/* Row 1: Actionable Cleaning Recommendation Banner */}
          <div
            style={{
              background: recData.recommended_date
                ? "linear-gradient(135deg, #1e293b 0%, #0f172a 100%)"
                : "#1e293b",
              border: recData.recommended_date ? "1px solid #f59e0b" : "1px solid #334155",
              borderRadius: "14px",
              padding: "22px 26px",
              marginBottom: "24px",
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "20px",
            }}
          >
            <div style={{ flex: "1 1 500px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
                <CalendarCheck size={20} color="#f59e0b" />
                <span
                  style={{
                    fontSize: "0.8rem",
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                    color: "#f59e0b",
                    fontWeight: 700,
                  }}
                >
                  Maintenance Decision Engine ({forecastData?.model_source})
                </span>
              </div>
              <h2 style={{ fontSize: "1.75rem", fontWeight: 800, marginBottom: "6px" }}>
                {recData.recommendation}
              </h2>
              <p style={{ color: "#cbd5e1", fontSize: "0.95rem" }}>{recData.reason}</p>
            </div>

            <div
              style={{
                display: "flex",
                gap: "16px",
                background: "#0f172a",
                padding: "16px 22px",
                borderRadius: "12px",
                border: "1px solid #1e293b",
              }}
            >
              <div>
                <div style={{ fontSize: "0.8rem", color: "#94a3b8" }}>14-Day Net Savings</div>
                <div style={{ fontSize: "1.5rem", fontWeight: 800, color: "#10b981" }}>
                  ₹{recData.estimated_net_savings_inr.toLocaleString("en-IN")}
                </div>
              </div>
              <div style={{ width: "1px", background: "#334155" }} />
              <div>
                <div style={{ fontSize: "0.8rem", color: "#94a3b8" }}>Wash Cost</div>
                <div style={{ fontSize: "1.5rem", fontWeight: 700, color: "#f8fafc" }}>
                  ₹{recData.cleaning_cost_inr.toLocaleString("en-IN")}
                </div>
              </div>
            </div>
          </div>

          {/* Row 2: 4 Live Site KPI Cards */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: "16px",
              marginBottom: "24px",
            }}
          >
            {/* Card 1: Current Soiling % */}
            <div style={cardStyle}>
              <div style={cardHeaderStyle}>
                <span>Current Soiling Loss</span>
                <span
                  style={{
                    background: `${badgeColor}22`,
                    color: badgeColor,
                    padding: "2px 10px",
                    borderRadius: "999px",
                    fontSize: "0.75rem",
                    fontWeight: 700,
                  }}
                >
                  {statusData.status_badge}
                </span>
              </div>
              <div style={{ fontSize: "2rem", fontWeight: 800, margin: "6px 0" }}>
                {statusData.current_soiling_pct}%
              </div>
              <div style={{ fontSize: "0.82rem", color: "#94a3b8" }}>
                Soiling Ratio: {(statusData.soiling_ratio * 100).toFixed(1)}% efficiency
              </div>
            </div>

            {/* Card 2: Daily Revenue Loss in INR */}
            <div style={cardStyle}>
              <div style={cardHeaderStyle}>
                <span>Daily Revenue Lost</span>
                <IndianRupee size={18} color="#ef4444" />
              </div>
              <div style={{ fontSize: "2rem", fontWeight: 800, margin: "6px 0", color: "#f87171" }}>
                ₹{(statusData.daily_revenue_loss_inr * scale).toFixed(1)}
              </div>
              <div style={{ fontSize: "0.82rem", color: "#94a3b8" }}>
                {(statusData.last_24h_lost_kwh * scale).toFixed(2)} kWh lost in last 24h (@ ₹{tariff}/kWh)
              </div>
            </div>

            {/* Card 3: Air Quality / Particulate Load */}
            <div style={cardStyle}>
              <div style={cardHeaderStyle}>
                <span>Ambient Dust & PM10</span>
                <Wind size={18} color="#38bdf8" />
              </div>
              <div style={{ fontSize: "2rem", fontWeight: 800, margin: "6px 0" }}>
                {statusData.latest_pm10_ugm3} <span style={{ fontSize: "1rem", fontWeight: 400 }}>µg/m³</span>
              </div>
              <div style={{ fontSize: "0.82rem", color: "#94a3b8" }}>
                Coarse Dust: {statusData.latest_dust_ugm3} µg/m³
              </div>
            </div>

            {/* Card 4: Last Telemetry Timestamp */}
            <div style={cardStyle}>
              <div style={cardHeaderStyle}>
                <span>Latest Sensor Sync</span>
                {statusData.status_badge === "Clean" ? (
                  <CheckCircle2 size={18} color="#10b981" />
                ) : (
                  <AlertTriangle size={18} color="#f59e0b" />
                )}
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 700, margin: "12px 0 8px" }}>
                {statusData.last_updated.replace("T", " ")}
              </div>
              <div style={{ fontSize: "0.82rem", color: "#94a3b8", textTransform: "capitalize" }}>
                Location: {statusData.city} ({scale === 10 ? "50 kW" : "5 kW"})
              </div>
            </div>
          </div>

          {/* Row 3: Dual Interactive Charts */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(480px, 1fr))",
              gap: "20px",
            }}
          >
            {/* Chart 1: 14-Day Soiling Loss % & Forecast Rain */}
            <div style={cardStyle}>
              <h3 style={{ fontSize: "1.05rem", fontWeight: 700, marginBottom: "4px" }}>
                14-Day Soiling Trajectory & Rain Wash-Off Forecast
              </h3>
              <p style={{ fontSize: "0.82rem", color: "#94a3b8", marginBottom: "16px" }}>
                Predicted panel soiling (%) vs. daily rainfall (mm)
              </p>
              <div style={{ width: "100%", height: 300 }}>
                <ResponsiveContainer>
                  <ComposedChart data={recData.daily_economics}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                    <XAxis dataKey="date" tick={{ fill: "#94a3b8", fontSize: 11 }} tickFormatter={(d) => d.slice(5)} />
                    <YAxis yAxisId="left" tick={{ fill: "#94a3b8", fontSize: 11 }} unit="%" />
                    <YAxis yAxisId="right" orientation="right" tick={{ fill: "#38bdf8", fontSize: 11 }} unit="mm" />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", color: "#f8fafc" }}
                    />
                    <Legend />
                    <Bar
                      yAxisId="right"
                      dataKey="forecast_rain_mm"
                      name="Forecast Rain (mm)"
                      fill="#38bdf8"
                      opacity={0.5}
                      radius={[4, 4, 0, 0]}
                    />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="predicted_soiling_pct"
                      name="Soiling Loss (%)"
                      stroke="#f59e0b"
                      strokeWidth={3}
                      dot={{ r: 3 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Chart 2: Cumulative Revenue Loss vs. Cleaning Cost Break-Even */}
            <div style={cardStyle}>
              <h3 style={{ fontSize: "1.05rem", fontWeight: 700, marginBottom: "4px" }}>
                Cumulative Financial Loss vs. Wash Break-Even (₹)
              </h3>
              <p style={{ fontSize: "0.82rem", color: "#94a3b8", marginBottom: "16px" }}>
                Optimal clean triggers once cumulative lost revenue crosses the ₹{cleaningCost} wash line
              </p>
              <div style={{ width: "100%", height: 300 }}>
                <ResponsiveContainer>
                  <AreaChart data={recData.daily_economics}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                    <XAxis dataKey="date" tick={{ fill: "#94a3b8", fontSize: 11 }} tickFormatter={(d) => d.slice(5)} />
                    <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} unit="₹" />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", color: "#f8fafc" }}
                    />
                    <Legend />
                    <ReferenceLine
                      y={cleaningCost}
                      stroke="#10b981"
                      strokeDasharray="5 5"
                      label={{ value: `Wash Cost (₹${cleaningCost})`, fill: "#10b981", fontSize: 11 }}
                    />
                    <Area
                      type="monotone"
                      dataKey="cumulative_loss_inr"
                      name="Cumulative Loss (₹)"
                      stroke="#ef4444"
                      fill="#ef444433"
                      strokeWidth={2.5}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const cardStyle = {
  background: "#1e293b",
  border: "1px solid #334155",
  borderRadius: "14px",
  padding: "20px",
};

const cardHeaderStyle = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  fontSize: "0.88rem",
  color: "#94a3b8",
  fontWeight: 600,
};

const selectStyle = {
  background: "#1e293b",
  color: "#f8fafc",
  border: "1px solid #334155",
  borderRadius: "8px",
  padding: "8px 14px",
  fontSize: "0.9rem",
  cursor: "pointer",
};

const buttonStyle = {
  display: "flex",
  alignItems: "center",
  gap: "6px",
  background: "#2563eb",
  color: "#fff",
  border: "none",
  borderRadius: "8px",
  padding: "8px 14px",
  fontSize: "0.9rem",
  fontWeight: 600,
  cursor: "pointer",
};