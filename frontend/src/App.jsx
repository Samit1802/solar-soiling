import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import {
  RefreshCw,
  ShieldCheck,
  Cpu,
  ChevronDown,
  Server,
  Hash,
  Clock3,
  AlertTriangle,
  Plus,
  LogOut,
  X,
  PlugZap,
  CheckCircle2,
} from "lucide-react";
import { utility, profiles, project, hourly, day } from "./economics";
import { Metrics, Trend } from "./Charts";
import { FlowBar } from "./FlowBar";
import { Recommendation, Records } from "./Operations";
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
  selectedSite,
  onSelectSite,
  onOpenConnect,
  onSignOut,
  sync,
  busy,
  error,
}) {
  const flag = data?.status?.quality_flag;
  const held = ["GRID_TRIP_OR_CURTAILMENT", "CLOUD_TRANSIENT", "INVERTER_FAULT"].includes(flag);
  const model = data?.forecast?.model_source;
  const plantOptions =
    data?.plants?.length > 0
      ? data.plants.map((p) => ({ id: p.plant_id, label: p.site_name || p.plant_id, scale: p.system_scale }))
      : (data?.fleet?.sites ?? []).map((s) => ({ id: s.site_id, label: s.site_id }));

  return (
    <header>
      <div className="wrap flex flex-wrap items-center justify-between gap-3">
        <div className="brand flex items-center gap-2.5">
          <SolarCleanLogo />
          <span>
            SolarClean <b>AI</b>
          </span>
        </div>
        <div className="statuses flex flex-wrap items-center gap-2">
          <span className={"pill " + (error || data?.demo ? "gold" : "green")}>
            <i />
            {error
              ? "Offline"
              : data?.demo
                ? "Demo telemetry"
                : data
                  ? "Live telemetry"
                  : "Connecting"}
          </span>
          {data?.status && (
            <span
              className={"pill " + (held ? "gold" : "blue")}
              title={`${data.status.filtered_anomalies_count ?? 0} anomalies scrubbed · ${flag || "VALID"}`}
            >
              <ShieldCheck />
              {held
                ? `Data Hygiene: ${flag === "CLOUD_TRANSIENT" ? "Cloud" : flag === "INVERTER_FAULT" ? "Fault" : "Grid trip"} held`
                : "Data Hygiene: Active"}
            </span>
          )}
          {model && (
            <span className="pill capitalize">
              <Cpu />
              {model === "xgboost_ml_forecaster"
                ? "XGBoost ML Forecaster"
                : model.replaceAll("_", " ")}
            </span>
          )}
        </div>
        <div className="header-controls flex flex-wrap items-center gap-2">
          {plantOptions.length > 0 && (
            <label className="select header-plant-select">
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
          )}
          <button type="button" className="setup-btn" onClick={onOpenConnect}>
            <Plus />
            Connect Plant
          </button>
          <button type="button" aria-label="Sync telemetry" onClick={sync} disabled={busy}>
            <RefreshCw className={busy ? "animate-spin" : ""} />
            Sync
          </button>
          <button type="button" className="signout-btn" onClick={onSignOut} title="Sign Out">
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

function Dashboard({ data, profile, choose, refresh, busy }) {
  const { site, status, history, rec, fleet, demo } = data;
  const [draft, setDraft] = useState({});
  const cost = Number(draft.cost ?? profile.cost),
    tariff = Number(draft.tariff ?? 6.5);
  const valid = cost > 0 && cost <= 1e9 && tariff > 0 && tariff <= 1e5;
  const changed = valid && (cost !== profile.cost || tariff !== 6.5);
  const plan = project(
    rec.daily_economics,
    valid ? cost : profile.cost,
    valid ? tariff : 6.5,
    changed ? null : rec,
  );
  const hours = hourly(history);
  return (
    <>
      <FlowBar soilingLossPct={status.current_soiling_pct} />
      <Metrics status={status} hours={hours} daily={history?.daily ?? []} />
      <div className="board">
        <Trend kind="power" rows={hours} status={status} />
        <Recommendation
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
          }}
        />
        <Trend kind="history" rows={history?.daily ?? []} />
        <Trend
          kind="forecast"
          cost={valid ? cost : profile.cost}
          rows={plan.rows}
          wash={plan.date}
        />
        <Trend
          kind="cost"
          rows={plan.rows}
          wash={plan.date}
          cost={valid ? cost : profile.cost}
        />
      </div>
      <Records {...{ history, fleet, site, demo, choose }} />
    </>
  );
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [selectedSite, setSelectedSite] = useState(utility);
  const [systemProfile, setSystemProfile] = useState("utility");
  const connectDialog = useRef(null);
  const profile = profiles[systemProfile];

  useEffect(() => {
    const handleUnauth = () => setToken(null);
    window.addEventListener("solarclean:unauthorized", handleUnauth);
    return () => window.removeEventListener("solarclean:unauthorized", handleUnauth);
  }, []);

  useEffect(() => {
    if (!token) return;
    request("/api/auth/me").catch(() => {});
  }, [token]);

  const { data, error, isValidating, mutate } = useSWR(
    token ? [selectedSite, systemProfile, token] : null,
    loadFleetAndSite,
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  function handleSignOut() {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setSelectedSite(utility);
    void mutate(undefined, { revalidate: false });
  }

  if (!token) {
    return (
      <Login
        onAuthenticated={(newToken) => {
          setToken(newToken);
          setSelectedSite(utility);
        }}
      />
    );
  }

  const site = data?.site ?? selectedSite;
  const last = data?.status?.last_updated;
  const siteTitle = data?.empty
    ? "No plants connected yet"
    : site === utility
      ? "3MW real site — 3 MW Utility Plant, Jodhpur"
      : `${data?.status?.site_name && data.status.site_name !== site ? data.status.site_name : site} — ${profile.label}, ${data?.status?.city ?? ""}`;

  function handleSelectPlant(newPlantId) {
    setSelectedSite(newPlantId);
    const matched = data?.plants?.find((p) => p.plant_id === newPlantId);
    const profKey = matched ? profileKeyFromScale(matched.system_scale) : null;
    if (profKey) setSystemProfile(profKey);
  }

  return (
    <>
      <Header
        data={data}
        error={error}
        busy={isValidating}
        selectedSite={selectedSite}
        onSelectSite={handleSelectPlant}
        onOpenConnect={() => connectDialog.current?.showModal()}
        onSignOut={handleSignOut}
        sync={() => mutate()}
      />
      <main className="wrap">
        <div className="intro flex flex-wrap justify-between items-center gap-3">
          <div>
            <h1>{siteTitle}</h1>
            {!data?.empty && (
              <div className="meta flex items-center flex-wrap gap-x-4 gap-y-2">
                <span>
                  <Hash />
                  {site}
                </span>
                {site === utility && (
                  <span className="hardware">
                    <Server />
                    Solplanet ASW350K-HT
                  </span>
                )}
                {data?.status?.clean_baseline_pr != null && (
                  <span className="hardware">
                    Baseline PR {(data.status.clean_baseline_pr * 100).toFixed(1)}%
                    {data?.status.commissioning_year ? ` · ${data.status.commissioning_year}` : ""}
                  </span>
                )}
                {last && (
                  <span>
                    <Clock3 />
                    {day(last)}, {last.slice(11, 16)} IST
                  </span>
                )}
              </div>
            )}
          </div>
          {!data?.empty && (
            <label className="select">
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
          )}
        </div>
        <ConnectPlantDialog
          dialogRef={connectDialog}
          onConnected={(newPlantId, profKey) => {
            setSelectedSite(newPlantId);
            if (profKey && profiles[profKey]) setSystemProfile(profKey);
            void mutate();
          }}
        />
        {error && !(error instanceof UnauthorizedError) ? (
          <section role="alert" className="flex flex-wrap items-center gap-3">
            <AlertTriangle />
            Telemetry unavailable. Check FastAPI and retry.{" "}
            <button onClick={() => mutate()}>Retry</button>
          </section>
        ) : data?.empty ? (
          <section className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <strong>Welcome to SolarClean AI</strong>
              <p className="m-0 mt-1">
                Connect your first inverter or simulator plant to start Day-1 HSU soiling estimation and wash ROI tracking.
              </p>
            </div>
            <button
              type="button"
              className="primary"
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
            refresh={mutate}
            busy={isValidating}
            choose={(s) => {
              handleSelectPlant(s);
              window.scrollTo({ top: 0 });
            }}
          />
        ) : (
          <section role="status">Connecting to plant gateway…</section>
        )}
      </main>
    </>
  );
}
