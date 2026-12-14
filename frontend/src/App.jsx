import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import {
  RefreshCw,
  ShieldCheck,
  ChevronDown,
  AlertTriangle,
  Plus,
  LogOut,
  X,
  PlugZap,
  CheckCircle2,
  Check,
  Sparkles,
  Bell,
  User,
  Droplets,
} from "lucide-react";
import { utility, profiles, project, hourly, day, fmt } from "./economics";
import { Metrics, PerformanceHub } from "./Charts";
import { RightSidebar, Records } from "./Operations";
import { Login, SolarCleanLogo } from "./Login";

const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";
const TOKEN_KEY = "solarclean_jwt";
const CITIES = ["jodhpur", "mumbai", "kolkata", "calicut", "bhopal", "surat", "hamirpur"];
const PROVIDERS = [
  { id: "demo_simulator", label: "Demo Simulator (HIL Bridge)" },
  { id: "solplanet", label: "Solplanet (Cloud / Ai-Dongle)" },
  { id: "solaredge", label: "SolarEdge Monitoring API" },
  { id: "huawei", label: "Huawei FusionSolar" },
  { id: "growatt", label: "Growatt ShineServer" },
];

class UnauthorizedError extends Error {}

function clearAuthToken() {
  localStorage.removeItem(TOKEN_KEY);
  window.dispatchEvent(new Event("solarclean:unauthorized"));
}

async function request(path, body) {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";

  const res = await fetch(
    API_BASE + path,
    body ? { method: "POST", headers, body: JSON.stringify(body) } : { headers },
  );
  if (res.status === 401) {
    clearAuthToken();
    throw new UnauthorizedError("Session expired. Please sign in again.");
  }
  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    const msg =
      typeof errJson.detail === "string"
        ? errJson.detail
        : `Request to ${path.split("?")[0]} failed (${res.status})`;
    throw new Error(msg);
  }
  return res.json();
}

function profileKeyFromScale(scale) {
  const n = Number(scale);
  if (Math.abs(n - 600) < 1) return "utility";
  if (Math.abs(n - 10) < 1) return "commercial";
  if (Math.abs(n - 1) < 1) return "rooftop";
  return null;
}

function formatCoords(plant, city) {
  const lat = Number(plant?.lat ?? 26.2389).toFixed(4);
  const lon = Number(plant?.lon ?? 73.0243).toFixed(4);
  const cityCap = city ? city[0].toUpperCase() + city.slice(1) : "Jodhpur";
  const region = cityCap.toLowerCase() === "jodhpur" ? `${cityCap}, Rajasthan` : cityCap;
  return `${region} (${lat}°N, ${lon}°E)`;
}

async function loadFleetAndSite([target, systemProfile, token]) {
  if (!token) return null;
  const profile = profiles[systemProfile];
  const params = `cleaning_cost_inr=${profile.cost}&tariff_inr_per_kwh=6.5&system_scale=${profile.scale}`;
  let plantsResp;
  let fleet;
  try {
    [plantsResp, fleet] = await Promise.all([
      request("/api/plants"),
      request("/fleet?" + params),
    ]);
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    if (
      import.meta.env.DEV &&
      !import.meta.env.VITE_API_BASE &&
      err instanceof TypeError
    ) {
      const { preview } = await import("./preview");
      return preview(target, profile);
    }
    throw err;
  }

  const ownedPlants = plantsResp?.plants ?? [];
  if (!ownedPlants.length && !fleet?.sites?.length) {
    return {
      empty: true,
      plants: [],
      fleet: fleet ?? { total_sites: 0, sites: [] },
    };
  }

  const candidateIds = ownedPlants.length
    ? ownedPlants.map((p) => p.plant_id)
    : fleet.sites.map((s) => s.site_id);
  const site = candidateIds.includes(target) ? target : candidateIds[0];
  const query = "site_id=" + encodeURIComponent(site);
  const historyQuery = `${query}&days=14&system_scale=${profile.scale}`;
  const [status, forecast, rec, history] = await Promise.all([
    request(`/status?${query}&tariff_inr_per_kwh=6.5&system_scale=${profile.scale}`),
    request("/forecast?" + historyQuery),
    request(`/recommendation?${query}&${params}`),
    request("/history?" + historyQuery).catch(() => null),
  ]);
  return { site, plants: ownedPlants, fleet, status, forecast, rec, history };
}

function Header({
  data,
  user,
  selectedSite,
  onSelectSite,
  onOpenConnect,
  onSignOut,
  sync,
  busy,
  error,
}) {
  const [bellOpen, setBellOpen] = useState(false);
  const flag = data?.status?.quality_flag;
  const anomalies = data?.status?.filtered_anomalies_count ?? 0;
  const plantOptions =
    data?.plants?.length > 0
      ? data.plants.map((p) => ({
          id: p.plant_id,
          label:
            p.plant_id === utility
              ? "Jodhpur 3 MW - Array 01"
              : p.site_name || p.plant_id,
        }))
      : (data?.fleet?.sites ?? []).map((s) => ({
          id: s.site_id,
          label: s.site_id === utility ? "Jodhpur 3 MW - Array 01" : s.site_id,
        }));

  const activePlant = data?.plants?.find((p) => p.plant_id === (data?.site ?? selectedSite));
  const coordsText = formatCoords(activePlant, data?.status?.city);
  const userName = user?.full_name?.toLowerCase().includes("admin")
    ? "Admin"
    : user?.full_name?.split(" ")[0] || "Admin";

  return (
    <header className="scada-topbar">
      <div className="wrap flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <div className="brand flex items-center gap-2.5">
            <SolarCleanLogo />
            <div className="leading-tight">
              <div className="text-[16px] font-bold tracking-tight text-slate-50">
                SolarClean <b className="text-amber-400">AI</b>
              </div>
              <div className="text-[9.5px] uppercase tracking-[0.14em] text-slate-400">
                SOLARCLEAN AI
              </div>
            </div>
          </div>

          {plantOptions.length > 0 && (
            <div className="scada-plant-pill">
              <div className="flex items-center gap-2">
                <label className="scada-plant-select">
                  <select
                    aria-label="Select plant"
                    value={data?.site ?? selectedSite}
                    onChange={(e) => onSelectSite(e.target.value)}
                  >
                    {plantOptions.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown />
                </label>
                <span className={"scada-conn-badge " + (error ? "off" : "on")}>
                  <i />
                  {error ? "Offline" : "Online • Connected"}
                </span>
              </div>
              <div className="scada-plant-coords">{coordsText}</div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 relative">
          <button type="button" className="scada-btn-ghost" onClick={onOpenConnect}>
            <Plus />
            Connect Plant
          </button>

          <button
            type="button"
            className="scada-icon-btn"
            aria-label="Sync telemetry"
            title="Sync telemetry"
            onClick={sync}
            disabled={busy}
          >
            <RefreshCw className={busy ? "animate-spin" : ""} />
          </button>

          <div className="relative">
            <button
              type="button"
              className="scada-icon-btn"
              aria-label="System notifications"
              title="Telemetry & Data Hygiene Alerts"
              onClick={() => setBellOpen((v) => !v)}
            >
              <Bell />
              {anomalies > 0 && <span className="scada-bell-dot" />}
            </button>
            {bellOpen && (
              <div className="scada-bell-pop" role="status">
                <div className="flex justify-between items-center mb-1.5">
                  <strong className="text-xs text-slate-100">SCADA Hygiene Status</strong>
                  <button
                    type="button"
                    aria-label="Close notifications"
                    className="border-0 p-0 bg-transparent text-slate-400"
                    onClick={() => setBellOpen(false)}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-slate-300 m-0">
                  Flag: <b>{flag || "VALID"}</b> · {anomalies} anomalies scrubbed over 30d.
                </p>
              </div>
            )}
          </div>

          <div className="scada-user-badge">
            <User />
            <div>
              <div className="text-xs font-semibold text-slate-100 leading-none">
                {userName}
              </div>
              <div className="text-[10px] text-slate-400 leading-none mt-1">
                Operator
              </div>
            </div>
          </div>

          <button type="button" className="signout-btn" onClick={onSignOut}>
            <LogOut />
            Sign Out
          </button>
        </div>
      </div>
    </header>
  );
}

function ConnectPlantDialog({ dialogRef, onConnected }) {
  const [form, setForm] = useState({
    site_name: "",
    city: "jodhpur",
    profileKey: "commercial",
    commissioning_year: "2024",
    clean_baseline_pr: "0.86",
    last_wash_date: "2026-11-15",
    provider: "demo_simulator",
    inverter_plant_sn: "",
    api_key: "",
    username: "",
    password: "",
    dongle_host: "",
  });
  const [pending, setPending] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [errMsg, setErrMsg] = useState("");

  async function handleTestConnection() {
    setTesting(true);
    setTestResult(null);
    setErrMsg("");
    try {
      const res = await request("/api/plants/test-connection", {
        provider: form.provider,
        inverter_plant_sn: form.inverter_plant_sn.trim() || null,
        api_key: form.api_key.trim() || null,
        username: form.username.trim() || null,
        password: form.password || null,
        dongle_host: form.dongle_host.trim() || null,
        site_name: form.site_name.trim() || null,
      });
      setTestResult({ ok: true, text: res.message || "Connection verified." });
    } catch (err) {
      setTestResult({ ok: false, text: err.message || "Connection test failed." });
    } finally {
      setTesting(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setPending(true);
    setErrMsg("");
    try {
      const prof = profiles[form.profileKey] || profiles.commercial;
      const res = await request("/api/plants", {
        site_name: form.site_name.trim(),
        city: form.city,
        system_scale: prof.scale,
        wash_cost_inr: prof.cost,
        commissioning_year: Number(form.commissioning_year) || 2026,
        clean_baseline_pr: Number(form.clean_baseline_pr) || 0.86,
        last_wash_date: form.last_wash_date,
        provider: form.provider,
        inverter_plant_sn: form.inverter_plant_sn.trim() || null,
        api_key: form.api_key.trim() || null,
        username: form.username.trim() || null,
        password: form.password || null,
        dongle_host: form.dongle_host.trim() || null,
      });
      dialogRef.current?.close();
      setTestResult(null);
      onConnected(res.plant_id, form.profileKey);
    } catch (err) {
      setErrMsg(err.message || "Failed to connect plant.");
    } finally {
      setPending(false);
    }
  }

  const needsCloudCreds = form.provider !== "demo_simulator";

  return (
    <dialog
      ref={dialogRef}
      className="setup-dialog"
      aria-labelledby="connect-dialog-title"
      onCancel={(e) => {
        if (pending || testing) e.preventDefault();
      }}
    >
      <div className="flex justify-between items-center gap-3 mb-3">
        <h2 id="connect-dialog-title">+ Connect Plant &amp; Day-1 HSU</h2>
        <button
          type="button"
          disabled={pending || testing}
          aria-label="Close connect plant"
          onClick={() => dialogRef.current?.close()}
        >
          <X />
        </button>
      </div>
      <p className="setup-sub">
        Onboard a plant via Cloud Inverter Connector (encrypted at rest) and compute immediate Day-1 HSU + XGBoost ROI.
      </p>
      <form className="setup-form" onSubmit={handleSubmit}>
        <div className="setup-grid grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="sm:col-span-2">
            Site Name
            <input
              required
              minLength={2}
              placeholder="e.g. Bikaner 500 kW Array"
              value={form.site_name}
              onChange={(e) => setForm({ ...form, site_name: e.target.value })}
            />
          </label>
          <label>
            Cloud Connector
            <select
              value={form.provider}
              onChange={(e) => {
                setForm({ ...form, provider: e.target.value });
                setTestResult(null);
              }}
            >
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Inverter / Site SN
            <input
              placeholder={form.provider === "demo_simulator" ? "Optional (auto)" : "e.g. DR035015U2610272"}
              value={form.inverter_plant_sn}
              onChange={(e) => setForm({ ...form, inverter_plant_sn: e.target.value })}
            />
          </label>
          {needsCloudCreds && (
            <>
              <label>
                {form.provider === "solplanet" ? "API Key / Token" : "API Key"}
                <input
                  type="password"
                  placeholder="Encrypted with Fernet"
                  value={form.api_key}
                  onChange={(e) => setForm({ ...form, api_key: e.target.value })}
                />
              </label>
              <label>
                {form.provider === "solplanet" ? "Ai-Dongle Host (optional)" : "Portal Username"}
                <input
                  placeholder={form.provider === "solplanet" ? "http://192.168.1.50" : "Portal user"}
                  value={form.provider === "solplanet" ? form.dongle_host : form.username}
                  onChange={(e) =>
                    setForm(
                      form.provider === "solplanet"
                        ? { ...form, dongle_host: e.target.value }
                        : { ...form, username: e.target.value },
                    )
                  }
                />
              </label>
            </>
          )}
          <label>
            City
            <select
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c[0].toUpperCase() + c.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label>
            System Size
            <select
              value={form.profileKey}
              onChange={(e) => setForm({ ...form, profileKey: e.target.value })}
            >
              {Object.entries(profiles).map(([key, p]) => (
                <option key={key} value={key}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Commissioning Year
            <input
              type="number"
              min="1995"
              max="2035"
              required
              value={form.commissioning_year}
              onChange={(e) => setForm({ ...form, commissioning_year: e.target.value })}
            />
          </label>
          <label>
            Base Clean PR
            <input
              type="number"
              min="0.55"
              max="1.05"
              step="0.01"
              required
              value={form.clean_baseline_pr}
              onChange={(e) => setForm({ ...form, clean_baseline_pr: e.target.value })}
            />
          </label>
          <label className="sm:col-span-2">
            Last Wash Date
            <input
              type="date"
              required
              max="2026-12-31"
              value={form.last_wash_date}
              onChange={(e) => setForm({ ...form, last_wash_date: e.target.value })}
            />
          </label>
        </div>

        {testResult && (
          <div className={"quick-kwh-note flex items-center gap-1.5 " + (testResult.ok ? "green" : "red")}>
            {testResult.ok && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            <span>{testResult.text}</span>
          </div>
        )}
        {errMsg && <div className="quick-kwh-note red">{errMsg}</div>}

        <div className="flex flex-wrap gap-2 mt-4">
          <button
            type="button"
            className="quick-kwh-btn"
            disabled={testing || pending}
            onClick={handleTestConnection}
          >
            <PlugZap />
            {testing ? "Testing…" : "Test Connection"}
          </button>
          <button type="submit" className="primary flex-1" disabled={pending || testing}>
            {pending ? "Connecting & Running HSU…" : "Connect & Run Day-1 HSU"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function Dashboard({ data, profile, systemProfile, setSystemProfile, choose, refresh, busy }) {
  const { site, status, history, rec, fleet, forecast, demo } = data;
  const [draft, setDraft] = useState({});
  const [kwhInput, setKwhInput] = useState("");
  const [kwhNote, setKwhNote] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [washNote, setWashNote] = useState(null);
  const washDialog = useRef(null);

  const cost = Number(draft.cost ?? profile.cost);
  const tariff = Number(draft.tariff ?? 6.5);
  const valid = cost > 0 && cost <= 1e9 && tariff > 0 && tariff <= 1e5;
  const changed = valid && (cost !== profile.cost || tariff !== 6.5);
  const plan = project(
    rec.daily_economics,
    valid ? cost : profile.cost,
    valid ? tariff : 6.5,
    changed ? null : rec,
  );
  const hours = hourly(history);
  const daily = history?.daily ?? [];

  const titlePrefix =
    site === utility
      ? "JODHPUR 3 MW SOLAR PLANT"
      : `${(status?.site_name && status.site_name !== site ? status.site_name : site).toUpperCase()}`;

  const flag = status?.quality_flag;
  const held = ["GRID_TRIP_OR_CURTAILMENT", "CLOUD_TRANSIENT", "INVERTER_FAULT"].includes(flag);
  const lastSync = status?.last_updated
    ? `${day(status.last_updated)}, ${status.last_updated.slice(11, 16)} IST`
    : "Live";

  async function submitManualKwh(e) {
    e.preventDefault();
    const val = Number(kwhInput);
    if (!Number.isFinite(val) || val < 0 || demo) return;
    setActionBusy(true);
    setKwhNote(null);
    try {
      const res = await request(`/api/plants/${encodeURIComponent(site)}/manual-kwh`, {
        actual_kwh: val,
        system_scale: profile.scale,
      });
      setKwhNote({
        ok: true,
        text: `${fmt(val)} kWh logged → ${fmt(res.soiling_loss_pct, 2)}% loss`,
      });
      setKwhInput("");
      void refresh();
    } catch {
      setKwhNote({ ok: false, text: "Failed to log kWh. Check FastAPI." });
    } finally {
      setActionBusy(false);
    }
  }

  async function confirmLogWash() {
    if (demo) {
      washDialog.current?.close();
      return;
    }
    setActionBusy(true);
    try {
      const res = await request(`/api/plants/${encodeURIComponent(site)}/wash`, {
        notes: "Manual water rinse via SolarClean SCADA",
      });
      setWashNote(
        `Wash logged (${res.cleaned_at}) · Soiling reset to 0.0%; Baseline PR auto-recalibration armed.`,
      );
      washDialog.current?.close();
      void refresh();
    } catch {
      setWashNote("Unable to record wash right now.");
      washDialog.current?.close();
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <>
      {/* Subtitle Banner & Center-Right Quick Actions */}
      <div className="scada-banner flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="scada-banner-title">
              {titlePrefix} &bull; DIGITAL TWIN &amp; SOILING FORECAST
            </h1>
            <span className={"pill " + (held ? "gold" : "blue")}>
              <ShieldCheck />
              {held ? `Data Hygiene: ${flag}` : "Data Hygiene: Active"}
            </span>
            {status?.clean_baseline_pr != null && (
              <span className="pill">
                Baseline PR {(status.clean_baseline_pr * 100).toFixed(1)}%
                {status.commissioning_year ? ` · ${status.commissioning_year}` : ""}
              </span>
            )}
          </div>
          <p className="scada-banner-sub">
            Live clean-sky modeling &amp; predictive XGBoost soiling analytics &bull; Last sync:{" "}
            {lastSync} &bull; Open-Meteo: Clear Sky, PM10:{" "}
            {fmt(status?.latest_pm10_ugm3, 0)} µg/m³
          </p>
        </div>

        <div className="scada-quick-actions flex flex-wrap items-center gap-3">
          <form className="scada-quick-form" onSubmit={submitManualKwh}>
            <span className="scada-quick-label">Quick Log Today&apos;s Generation</span>
            <div className="scada-quick-row">
              <input
                type="number"
                min="0"
                step="any"
                placeholder="Enter Today's kWh"
                aria-label="Quick Log Today's Generation"
                value={kwhInput}
                onChange={(e) => setKwhInput(e.target.value)}
              />
              <button
                type="submit"
                className="scada-quick-submit"
                aria-label="Submit today's generation kWh"
                disabled={busy || actionBusy || kwhInput === "" || Number(kwhInput) < 0}
              >
                <Check />
              </button>
            </div>
            {kwhNote && (
              <div className={"text-[11px] mt-1 " + (kwhNote.ok ? "text-emerald-400" : "text-rose-400")}>
                {kwhNote.text}
              </div>
            )}
          </form>

          <button
            type="button"
            className="scada-wash-cta"
            disabled={busy || actionBusy}
            onClick={() => washDialog.current?.showModal()}
          >
            <Sparkles />
            + LOG WASH COMPLETED
          </button>

          <label className="select scada-scale-select">
            <select
              aria-label="System size"
              value={systemProfile}
              onChange={(e) => setSystemProfile(e.target.value)}
            >
              {Object.entries(profiles).map(([key, p]) => (
                <option key={key} value={key}>
                  {p.label}
                </option>
              ))}
            </select>
            <ChevronDown />
          </label>
        </div>
      </div>

      {washNote && (
        <div className="mb-3 px-3.5 py-2 rounded-xl bg-emerald-950/60 border border-emerald-500/35 text-xs text-emerald-300 flex justify-between items-center">
          <span>{washNote}</span>
          <button
            type="button"
            aria-label="Dismiss wash notice"
            className="border-0 bg-transparent p-0 text-emerald-300"
            onClick={() => setWashNote(null)}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 5 Top-Row KPI Metric Cards */}
      <Metrics
        status={status}
        hours={hours}
        daily={daily}
        plan={plan}
        cost={valid ? cost : profile.cost}
        rec={rec}
        history={history}
      />

      {/* Main Asymmetric SCADA Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.55fr_1fr] gap-4 mt-4 items-start">
        <PerformanceHub
          hours={hours}
          daily={daily}
          plan={plan}
          forecast={forecast}
          status={status}
        />
        <RightSidebar
          {...{
            plan,
            cost,
            tariff,
            valid,
            changed,
            draft,
            setDraft,
            profile,
            site,
            demo,
            refresh,
            busy,
            request,
            status,
            rec,
          }}
        />
      </div>

      <Records {...{ history, fleet, site, demo, choose, request, refresh, status }} />

      <footer className="scada-footer">
        SolarClean AI Utility Platform &bull; Model: {forecast?.model_source || "XGBoost Soiling Forecaster"} &bull;
        pvlib Digital Twin Active &bull; Secure End-to-End Encryption
      </footer>

      <dialog
        ref={washDialog}
        aria-labelledby="wash-confirm-title"
        onCancel={(e) => {
          if (actionBusy) e.preventDefault();
        }}
      >
        <div className="flex justify-between gap-3 mb-2">
          <h2 id="wash-confirm-title" className="text-base font-semibold flex items-center gap-2">
            <Droplets className="text-amber-400" />
            Log Wash Completed?
          </h2>
          <button
            type="button"
            disabled={actionBusy}
            aria-label="Close wash confirmation"
            onClick={() => washDialog.current?.close()}
          >
            <X />
          </button>
        </div>
        <p className="text-xs text-slate-300 mb-4">
          Reset days since wash to <b>0</b> and soiling loss to <b>0.0%</b> for <b>{site}</b>? Clean baseline PR will auto-recalibrate on the next clean daytime reading.
        </p>
        <button
          type="button"
          className="scada-wash-cta w-full justify-center"
          disabled={actionBusy}
          onClick={confirmLogWash}
        >
          {actionBusy ? "Recording Wash…" : "Confirm Wash Completed"}
        </button>
      </dialog>
    </>
  );
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState(null);
  const [selectedSite, setSelectedSite] = useState(utility);
  const [systemProfile, setSystemProfile] = useState("utility");
  const connectDialog = useRef(null);
  const profile = profiles[systemProfile];

  useEffect(() => {
    const handleUnauth = () => {
      setToken(null);
      setUser(null);
    };
    window.addEventListener("solarclean:unauthorized", handleUnauth);
    return () => window.removeEventListener("solarclean:unauthorized", handleUnauth);
  }, []);

  useEffect(() => {
    if (!token) return;
    request("/api/auth/me")
      .then((u) => setUser(u))
      .catch(() => {});
  }, [token]);

  const { data, error, isValidating, mutate } = useSWR(
    token ? [selectedSite, systemProfile, token] : null,
    loadFleetAndSite,
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  function handleSignOut() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setSelectedSite(utility);
    void mutate(undefined, { revalidate: false });
  }

  if (!token) {
    return (
      <Login
        onAuthenticated={(newToken, authUser) => {
          setToken(newToken);
          setUser(authUser || null);
          setSelectedSite(utility);
        }}
      />
    );
  }

  const site = data?.site ?? selectedSite;

  function handleSelectPlant(newPlantId) {
    setSelectedSite(newPlantId);
    const matched = data?.plants?.find((p) => p.plant_id === newPlantId);
    const profKey = matched ? profileKeyFromScale(matched.system_scale) : null;
    if (profKey) setSystemProfile(profKey);
  }

  return (
    <div className="scada-app-shell">
      <Header
        data={data}
        user={user}
        error={error}
        busy={isValidating}
        selectedSite={selectedSite}
        onSelectSite={handleSelectPlant}
        onOpenConnect={() => connectDialog.current?.showModal()}
        onSignOut={handleSignOut}
        sync={() => mutate()}
      />
      <main className="wrap pb-10">
        <ConnectPlantDialog
          dialogRef={connectDialog}
          onConnected={(newPlantId, profKey) => {
            setSelectedSite(newPlantId);
            if (profKey && profiles[profKey]) setSystemProfile(profKey);
            void mutate();
          }}
        />
        {error && !(error instanceof UnauthorizedError) ? (
          <section role="alert" className="scada-panel mt-5 flex flex-wrap items-center gap-3">
            <AlertTriangle className="text-amber-400" />
            Telemetry unavailable. Check FastAPI and retry.{" "}
            <button type="button" onClick={() => mutate()}>
              Retry
            </button>
          </section>
        ) : data?.empty ? (
          <section className="scada-panel mt-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <strong>Welcome to SolarClean AI</strong>
              <p className="m-0 mt-1 text-slate-400">
                Connect your first inverter or simulator plant to start Day-1 HSU soiling estimation and wash ROI tracking.
              </p>
            </div>
            <button
              type="button"
              className="scada-wash-cta"
              onClick={() => connectDialog.current?.showModal()}
            >
              <Plus />
              Connect First Plant
            </button>
          </section>
        ) : data ? (
          <Dashboard
            key={`${site}-${systemProfile}-${!!data.demo}`}
            data={data}
            profile={profile}
            systemProfile={systemProfile}
            setSystemProfile={setSystemProfile}
            refresh={mutate}
            busy={isValidating}
            choose={(s) => {
              handleSelectPlant(s);
              window.scrollTo({ top: 0 });
            }}
          />
        ) : (
          <section role="status" className="scada-panel mt-5">
            Connecting to plant gateway…
          </section>
        )}
      </main>
    </div>
  );
}
