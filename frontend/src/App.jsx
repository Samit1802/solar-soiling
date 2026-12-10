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
  IndianRupee,
  CalendarCheck,
  AlertTriangle,
  CheckCircle2,
  Wind,
  RefreshCw,
  Send,
  Layers,
} from "lucide-react";

const API_BASE = "http://127.0.0.1:8000";

export default function App() {
  const [fleetData, setFleetData] = useState(null);
  const [selectedSite, setSelectedSite] = useState("jodhpur_site_01");
  const [systemProfile, setSystemProfile] = useState("commercial");

  const [statusData, setStatusData] = useState(null);
  const [forecastData, setForecastData] = useState(null);
  const [recData, setRecData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // WhatsApp Alert state
  const [sendingAlert, setSendingAlert] = useState(false);
  const [alertResult, setAlertResult] = useState(null);

  const scale = systemProfile === "commercial" ? 10.0 : 1.0;
  const cleaningCost = systemProfile === "commercial" ? 1500 : 500;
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

      const [statusRes, forecastRes, recRes] = await Promise.all([
        fetch(`${API_BASE}/status?site_id=${activeSite}&tariff_inr_per_kwh=${tariff}`),
        fetch(`${API_BASE}/forecast?site_id=${activeSite}&days=14&system_scale=${scale}`),
        fetch(
          `${API_BASE}/recommendation?site_id=${activeSite}&cleaning_cost_inr=${cleaningCost}&tariff_inr_per_kwh=${tariff}&system_scale=${scale}`
        ),
      ]);

      if (!statusRes.ok) throw new Error(`Site '${activeSite}' has no telemetry yet.`);

      const [statusJson, forecastJson, recJson] = await Promise.all([
        statusRes.json(),
        forecastRes.json(),
        recRes.json(),
      ]);

      setStatusData(statusJson);
      setForecastData(forecastJson);
      setRecData(recJson);
    } catch (err) {
      setError(err.message || "Failed to connect to FastAPI backend.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFleetAndSite(selectedSite);
  }, [selectedSite, systemProfile]);

  const handleSendAlert = async () => {
    setSendingAlert(true);
    setAlertResult(null);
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
      setSendingAlert(false);
    }
  };

  const getBadgeColor = (badge) =>
    badge === "Clean" ? "#10b981" : badge === "Moderate" ? "#f59e0b" : "#ef4444";

  return (
    <div style={{ maxWidth: "1320px", margin: "0 auto", padding: "24px" }}>
      {/* Top Header */}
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
              Multi-Site Fleet Analytics, Soiling Forecast & Automated WhatsApp Alerts
            </p>
          </div>
        </div>

        {/* Global Controls & WhatsApp Alert Trigger */}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px" }}>
          <select
            value={systemProfile}
            onChange={(e) => setSystemProfile(e.target.value)}
            style={selectStyle}
          >
            <option value="rooftop">5 kW Rooftop (₹500/wash)</option>
            <option value="commercial">50 kW Commercial (₹1,500/wash)</option>
          </select>

          <button
            onClick={handleSendAlert}
            disabled={sendingAlert}
            style={{ ...buttonStyle, background: "#059669" }}
          >
            <Send size={15} />
            {sendingAlert
              ? "Sending..."
              : `WhatsApp Alert (${selectedSite.split("_")[0].toUpperCase()})`}
          </button>

          <button onClick={() => loadFleetAndSite(selectedSite)} style={buttonStyle}>
            <RefreshCw size={15} />
            Refresh
          </button>
        </div>
      </header>

      {/* WhatsApp Alert Delivery Feedback Banner */}
      {alertResult && (
        <div
          style={{
            background: alertResult.status === "error" ? "#450a0a" : "#064e3b",
            border: `1px solid ${alertResult.status === "error" ? "#dc2626" : "#10b981"}`,
            borderRadius: "12px",
            padding: "16px 20px",
            marginBottom: "20px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "16px",
          }}
        >
          <div>
            <div style={{ fontWeight: 700, marginBottom: "6px", color: "#ecfdf5" }}>
              {alertResult.status === "sent"
                ? "Live WhatsApp Alert Delivered!"
                : alertResult.status === "simulated"
                ? `WhatsApp Alert Preview (${alertResult.mode})`
                : "WhatsApp Alert Delivery Error"}
            </div>
            {alertResult.note && (
              <div style={{ fontSize: "0.82rem", color: "#a7f3d0", marginBottom: "8px" }}>
                {alertResult.note}
              </div>
            )}
            {alertResult.message_preview && (
              <pre
                style={{
                  background: "#022c22",
                  padding: "10px 14px",
                  borderRadius: "8px",
                  fontSize: "0.82rem",
                  whiteSpace: "pre-wrap",
                  color: "#d1fae5",
                  fontFamily: "inherit",
                }}
              >
                {alertResult.message_preview}
              </pre>
            )}
          </div>
          <button
            onClick={() => setAlertResult(null)}
            style={{
              background: "transparent",
              border: "none",
              color: "#a7f3d0",
              cursor: "pointer",
              fontWeight: 700,
              fontSize: "1rem",
            }}
          >
            ✕
          </button>
        </div>
      )}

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
          <strong>Connection Notice:</strong> {error}
        </div>
      )}

      {/* Multi-Site Installer Fleet Table */}
      {fleetData && fleetData.sites && fleetData.sites.length > 0 && (
        <section style={{ ...cardStyle, marginBottom: "24px" }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "12px",
              marginBottom: "16px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <Layers size={20} color="#38bdf8" />
              <div>
                <h2 style={{ fontSize: "1.1rem", fontWeight: 700 }}>
                  Multi-Site Fleet Overview ({fleetData.total_sites} Active Sites)
                </h2>
                <p style={{ fontSize: "0.8rem", color: "#94a3b8" }}>
                  Click any site row below to inspect its 14-day soiling forecast and break-even curves
                </p>
              </div>
            </div>

            <div style={{ display: "flex", gap: "20px", fontSize: "0.88rem" }}>
              <div>
                <span style={{ color: "#94a3b8" }}>Sites Needing Action: </span>
                <strong style={{ color: "#ef4444" }}>{fleetData.action_needed_count}</strong>
              </div>
              <div>
                <span style={{ color: "#94a3b8" }}>Fleet Daily Loss: </span>
                <strong style={{ color: "#f87171" }}>
                  ₹{fleetData.fleet_daily_loss_inr.toLocaleString("en-IN")}/day
                </strong>
              </div>
              <div>
                <span style={{ color: "#94a3b8" }}>14-Day Fleet Savings: </span>
                <strong style={{ color: "#10b981" }}>
                  ₹{fleetData.fleet_14d_potential_savings_inr.toLocaleString("en-IN")}
                </strong>
              </div>
            </div>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid #334155", color: "#94a3b8", fontSize: "0.82rem" }}>
                  <th style={thStyle}>Site ID</th>
                  <th style={thStyle}>City</th>
                  <th style={thStyle}>Soiling %</th>
                  <th style={thStyle}>Status</th>
                  <th style={thStyle}>Daily Loss</th>
                  <th style={thStyle}>Recommended Action</th>
                  <th style={thStyle}>14d Net Savings</th>
                </tr>
              </thead>
              <tbody>
                {fleetData.sites.map((site) => {
                  const isSelected = site.site_id === selectedSite;
                  const bColor = getBadgeColor(site.status_badge);
                  return (
                    <tr
                      key={site.site_id}
                      onClick={() => setSelectedSite(site.site_id)}
                      style={{
                        borderBottom: "1px solid #1e293b",
                        background: isSelected ? "#0f172a" : "transparent",
                        cursor: "pointer",
                        transition: "background 0.15s",
                      }}
                    >
                      <td style={{ ...tdStyle, fontWeight: 700, color: isSelected ? "#f59e0b" : "#f8fafc" }}>
                        {isSelected ? "▶ " : ""}
                        {site.site_id}
                      </td>
                      <td style={{ ...tdStyle, textTransform: "capitalize" }}>{site.city}</td>
                      <td style={{ ...tdStyle, fontWeight: 700 }}>{site.current_soiling_pct}%</td>
                      <td style={tdStyle}>
                        <span
                          style={{
                            background: `${bColor}22`,
                            color: bColor,
                            padding: "3px 10px",
                            borderRadius: "999px",
                            fontSize: "0.75rem",
                            fontWeight: 700,
                          }}
                        >
                          {site.status_badge}
                        </span>
                      </td>
                      <td style={{ ...tdStyle, color: "#f87171" }}>
                        ₹{site.daily_revenue_loss_inr.toFixed(1)}/day
                      </td>
                      <td style={{ ...tdStyle, fontWeight: 600 }}>{site.recommendation}</td>
                      <td style={{ ...tdStyle, color: "#10b981", fontWeight: 700 }}>
                        ₹{site.estimated_net_savings_inr.toLocaleString("en-IN")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {loading || !statusData || !recData ? (
        <div style={{ textAlign: "center", padding: "60px", color: "#94a3b8" }}>
          Loading site telemetry and 14-day optimization forecast...
        </div>
      ) : (
        <>
          {/* Selected Site Action Banner */}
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
                  {selectedSite.toUpperCase()} • {forecastData?.model_source}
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

          {/* 4 Live Site KPI Cards */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: "16px",
              marginBottom: "24px",
            }}
          >
            <div style={cardStyle}>
              <div style={cardHeaderStyle}>
                <span>Current Soiling Loss</span>
                <span
                  style={{
                    background: `${getBadgeColor(statusData.status_badge)}22`,
                    color: getBadgeColor(statusData.status_badge),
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

          {/* Dual Interactive Charts */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(480px, 1fr))",
              gap: "20px",
            }}
          >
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
                    <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", color: "#f8fafc" }} />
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
                    <Tooltip contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", color: "#f8fafc" }} />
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
  fontSize: "0.88rem",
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
  fontSize: "0.88rem",
  fontWeight: 600,
  cursor: "pointer",
};

const thStyle = {
  padding: "10px 12px",
  fontWeight: 600,
};

const tdStyle = {
  padding: "12px",
  fontSize: "0.9rem",
};