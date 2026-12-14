import { useEffect, useRef, useState } from "react";
import useSWR from "swr";
import {
  LayoutDashboard,
  TrendingUp,
  Cpu,
  Settings,
  ChevronDown,
  AlertTriangle,
  Plus,
  LogOut,
  X,
  PlugZap,
  CheckCircle2,
  Sparkles,
  Droplets,
} from "lucide-react";
import { utility, profiles, project, hourly, fmt } from "./economics";
import { OverviewHero, ForecastChartCard } from "./Charts";
import { ForecastRoiCard, InvertersWashLogTab, PlantSettingsTab } from "./Operations";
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

const TABS = [
  { id: "overview", label: "Overview", mobileLabel: "Overview", icon: LayoutDashboard },
  { id: "forecast", label: "14-Day Forecast", mobileLabel: "Forecast", icon: TrendingUp },
  { id: "inverters", label: "Inverters & Wash Log", mobileLabel: "Inverters", icon: Cpu },
  { id: "settings", label: "Plant Settings", mobileLabel: "Settings", icon: Settings },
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

function TopNav({
  data,
  activeTab,
  onSelectTab,
  selectedSite,
  onSelectSite,
  onSignOut,
  error,
}) {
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

  return (
    <header className="tab-topbar">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
        {/* Left: Logo + Plant Selector */}
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="flex items-center gap-2.5 shrink-0">
            <SolarCleanLogo />
            <span className="text-base sm:text-lg font-bold tracking-tight text-white">
              SolarClean <b className="text-amber-400">AI</b>
            </span>
          </div>

          {plantOptions.length > 0 && (
            <div className="tab-plant-pill flex items-center gap-2 min-w-0">
              <span className={"tab-dot " + (error ? "off" : "on")} aria-hidden="true" />
              <label className="relative inline-flex items-center min-w-0">
                <select
                  aria-label="Select plant"
                  className="tab-plant-select"
                  value={data?.site ?? selectedSite}
                  onChange={(e) => onSelectSite(e.target.value)}
                >
                  {plantOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none shrink-0" />
              </label>
              <span className="hidden lg:inline text-sm font-medium text-emerald-400 shrink-0">
                {error ? "Offline" : "Online"}
              </span>
            </div>
          )}
        </div>

        {/* Center: Desktop 4-Tab Nav */}
        <nav className="hidden md:flex items-center gap-1.5" aria-label="Dashboard sections">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? "page" : undefined}
                className={"tab-nav-btn " + (active ? "active" : "")}
                onClick={() => onSelectTab(tab.id)}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Sign Out */}
        <button
          type="button"
          className="tab-signout-btn shrink-0"
          onClick={onSignOut}
          aria-label="Sign Out"
        >
          <LogOut className="w-4 h-4" />
          <span className="hidden sm:inline">Sign Out</span>
        </button>
      </div>
    </header>
  );
}

function MobileBottomNav({ activeTab, onSelectTab }) {
  return (
    <nav className="tab-bottom-nav md:hidden" aria-label="Mobile dashboard sections">
      {TABS.map((tab) => {
        const Icon = tab.icon;
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            aria-current={active ? "page" : undefined}
            className={"tab-bottom-btn " + (active ? "active" : "")}
            onClick={() => {
              onSelectTab(tab.id);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            <Icon className="w-5 h-5" />
            <span>{tab.mobileLabel}</span>
          </button>
        );
      })}
    </nav>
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
      <p className="setup-sub text-sm">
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
          <div className={"text-sm mt-3 flex items-center gap-1.5 " + (testResult.ok ? "green" : "red")}>
            {testResult.ok && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            <span>{testResult.text}</span>
          </div>
        )}
        {errMsg && <div className="text-sm mt-2 red">{errMsg}</div>}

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

function Dashboard({
  data,
  activeTab,
  setActiveTab,
  profile,
  systemProfile,
  setSystemProfile,
  choose,
  refresh,
  busy,
  onOpenConnect,
}) {
  const { site, plants, status, history, rec, fleet, forecast, demo } = data;
  const [draft, setDraft] = useState({});
  const [kwhInput, setKwhInput] = useState("");
  const [kwhNote, setKwhNote] = useState(null);
  const [manualLogs, setManualLogs] = useState([]);
  const [actionBusy, setActionBusy] = useState(false);
  const [washBanner, setWashBanner] = useState(null);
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
  const activePlant = plants?.find((p) => p.plant_id === site);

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
      setManualLogs((prev) => [
        {
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          kwh: val,
          lossPct: res.soiling_loss_pct,
          pr: res.clean_baseline_pr,
        },
        ...prev.slice(0, 9),
      ]);
      setKwhInput("");
      void refresh();
    } catch {
      setKwhNote({ ok: false, text: "Failed to log today's kWh. Check FastAPI." });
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
        notes: "Manual water rinse via SolarClean AI",
      });
      setWashBanner(
        `Wash logged (${res.cleaned_at}) — soiling reset to 0.0% and baseline PR auto-recalibration armed.`,
      );
      washDialog.current?.close();
      void refresh();
    } catch {
      setWashBanner("Unable to log wash right now.");
      washDialog.current?.close();
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {activeTab === "overview" && (
        <>
          {/* Overview Top Action Strip (2 Clear Controls) */}
          <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <button
              type="button"
              className="tab-btn-primary"
              disabled={busy || actionBusy}
              onClick={() => washDialog.current?.showModal()}
            >
              <Sparkles className="w-5 h-5" />
              <span>+ LOG WASH COMPLETED</span>
            </button>

            <form
              onSubmit={submitManualKwh}
              className="tab-card p-3.5 sm:px-4 sm:py-3 flex flex-col sm:flex-row sm:items-center gap-3"
            >
              <span className="text-sm font-semibold text-slate-200 whitespace-nowrap">
                Quick Log Today&apos;s kWh
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="Enter kWh"
                  aria-label="Quick Log Today's kWh"
                  className="tab-kwh-input"
                  value={kwhInput}
                  onChange={(e) => setKwhInput(e.target.value)}
                />
                <button
                  type="submit"
                  className="tab-btn-save"
                  disabled={busy || actionBusy || kwhInput === "" || Number(kwhInput) < 0}
                >
                  Save
                </button>
              </div>
            </form>
          </section>

          {kwhNote && (
            <div
              role="status"
              className={`px-4 py-3 rounded-xl border text-sm font-medium ${
                kwhNote.ok
                  ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-300"
                  : "bg-rose-500/15 border-rose-500/35 text-rose-300"
              }`}
            >
              {kwhNote.text}
            </div>
          )}

          {washBanner && (
            <div
              role="status"
              className="px-4 py-3 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-sm text-emerald-300 flex justify-between items-center gap-3"
            >
              <span>{washBanner}</span>
              <button
                type="button"
                aria-label="Dismiss wash notice"
                className="border-0 bg-transparent p-1 text-emerald-300"
                onClick={() => setWashBanner(null)}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <OverviewHero
            status={status}
            hours={hours}
            daily={daily}
            plan={plan}
            cost={valid ? cost : profile.cost}
            rec={rec}
            history={history}
            onGoForecast={() => setActiveTab("forecast")}
          />
        </>
      )}

      {activeTab === "forecast" && (
        <div className="space-y-6">
          <ForecastChartCard
            daily={daily}
            plan={plan}
            forecast={forecast}
            status={status}
            hours={hours}
          />
          <ForecastRoiCard
            {...{
              plan,
              cost,
              tariff,
              valid,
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
      )}

      {activeTab === "inverters" && (
        <InvertersWashLogTab
          history={history}
          site={site}
          demo={demo}
          status={status}
          manualLogs={manualLogs}
        />
      )}

      {activeTab === "settings" && (
        <PlantSettingsTab
          site={site}
          activePlant={activePlant}
          systemProfile={systemProfile}
          setSystemProfile={setSystemProfile}
          draft={draft}
          setDraft={setDraft}
          profile={profile}
          valid={valid}
          changed={changed}
          status={status}
          fleet={fleet}
          choose={choose}
          request={request}
          refresh={refresh}
          demo={demo}
          onOpenConnect={onOpenConnect}
        />
      )}

      <dialog
        ref={washDialog}
        aria-labelledby="wash-confirm-title"
        onCancel={(e) => {
          if (actionBusy) e.preventDefault();
        }}
      >
        <div className="flex justify-between gap-3 mb-3">
          <h2 id="wash-confirm-title" className="text-base font-bold flex items-center gap-2 text-white">
            <Droplets className="w-5 h-5 text-amber-400" />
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
        <p className="text-sm text-slate-300 mb-4">
          Reset days since wash to <b>0</b> and soiling loss to <b>0.0%</b> for <b>{site}</b>? Baseline PR will auto-recalibrate on the next clean daytime reading.
        </p>
        <button
          type="button"
          className="tab-btn-primary w-full justify-center"
          disabled={actionBusy}
          onClick={confirmLogWash}
        >
          {actionBusy ? "Recording Wash…" : "Confirm Wash Completed"}
        </button>
      </dialog>
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [activeTab, setActiveTab] = useState("overview");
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
    setActiveTab("overview");
    void mutate(undefined, { revalidate: false });
  }

  if (!token) {
    return (
      <Login
        onAuthenticated={(newToken) => {
          setToken(newToken);
          setSelectedSite(utility);
          setActiveTab("overview");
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
    <div className="tab-app-shell">
      <TopNav
        data={data}
        error={error}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        selectedSite={selectedSite}
        onSelectSite={handleSelectPlant}
        onSignOut={handleSignOut}
      />

      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 pb-24 md:pb-12">
        <ConnectPlantDialog
          dialogRef={connectDialog}
          onConnected={(newPlantId, profKey) => {
            setSelectedSite(newPlantId);
            if (profKey && profiles[profKey]) setSystemProfile(profKey);
            setActiveTab("overview");
            void mutate();
          }}
        />

        {error && !(error instanceof UnauthorizedError) ? (
          <section role="alert" className="tab-card p-6 flex flex-wrap items-center gap-3 text-sm">
            <AlertTriangle className="text-amber-400" />
            <span>Telemetry unavailable. Check FastAPI and retry.</span>
            <button type="button" onClick={() => mutate()}>
              Retry
            </button>
          </section>
        ) : data?.empty ? (
          <section className="tab-card p-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <strong className="text-base text-white">Welcome to SolarClean AI</strong>
              <p className="m-0 mt-1 text-sm text-slate-400">
                Connect your first inverter or simulator plant to start Day-1 HSU soiling estimation and wash ROI tracking.
              </p>
            </div>
            <button
              type="button"
              className="tab-btn-primary"
              onClick={() => connectDialog.current?.showModal()}
            >
              <Plus className="w-4 h-4" />
              + Connect Plant
            </button>
          </section>
        ) : data ? (
          <Dashboard
            key={`${site}-${systemProfile}-${!!data.demo}`}
            data={data}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            profile={profile}
            systemProfile={systemProfile}
            setSystemProfile={setSystemProfile}
            refresh={mutate}
            busy={isValidating}
            onOpenConnect={() => connectDialog.current?.showModal()}
            choose={(s) => {
              handleSelectPlant(s);
              setActiveTab("overview");
              window.scrollTo({ top: 0 });
            }}
          />
        ) : (
          <section role="status" className="tab-card p-6 text-sm text-slate-300">
            Connecting to plant gateway…
          </section>
        )}
      </main>

      <MobileBottomNav activeTab={activeTab} onSelectTab={setActiveTab} />
    </div>
  );
}
