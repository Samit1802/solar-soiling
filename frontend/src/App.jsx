import { Component, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import {
  LayoutDashboard,
  TrendingUp,
  Cpu,
  Settings,
  AlertTriangle,
  Plus,
  LogOut,
  X,
  PlugZap,
  CheckCircle2,
  Droplets,
  RefreshCw,
  Sun,
} from "lucide-react";
import { utility, profiles, project, hourly, fmt } from "./economics";
import { OverviewBento, ForecastChartCard } from "./Charts";
import { ForecastRoiCard, InvertersWashLogTab, PlantSettingsTab } from "./Operations";
import { Login } from "./Login";
import { SolarBootSequence } from "./SolarBootSequence";
import { ScrollProgressBar } from "./ScrollReveal";
import { useScrollProgressAndParallax } from "./useScrollProgress";
import { SoffitBackground } from "./SoffitBackground";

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

class TabErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, message: error?.message || "Unexpected rendering error." };
  }

  render() {
    if (this.state.hasError) {
      return (
        <section
          role="alert"
          className="bg-[#0F172A]/55 backdrop-blur-xl border border-white/15 rounded-2xl p-6 text-sm text-slate-200 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-[#F27457] shrink-0" />
            <span>Unable to render this view: {this.state.message}</span>
          </div>
          <button
            type="button"
            className="px-4 py-2 rounded-xl bg-[#F27457] text-white font-semibold text-xs border-0"
            onClick={() => this.setState({ hasError: false, message: "" })}
          >
            Retry
          </button>
        </section>
      );
    }
    return this.props.children;
  }
}

class UnauthorizedError extends Error {}

function clearAuthToken() {
  localStorage.removeItem(TOKEN_KEY);
  window.dispatchEvent(new Event("solarclean:unauthorized"));
}

async function request(path, body, method) {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";

  const httpMethod = method || (body ? "POST" : "GET");
  const res = await fetch(
    API_BASE + path,
    body
      ? { method: httpMethod, headers, body: JSON.stringify(body) }
      : { method: httpMethod, headers },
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
  activeTab,
  onSelectTab,
  onSync,
  busy,
  onSignOut,
}) {
  return (
    <header className="bg-transparent border-none shadow-none w-full flex justify-center sticky top-0 z-40 pointer-events-none">
      <div className="dynamic-island-nav pointer-events-auto inline-flex w-fit max-w-[95vw] items-center gap-2.5 sm:gap-3.5 bg-[#0B0D12] text-white rounded-b-2xl px-3 py-1.5 border-x border-b border-white/12 shadow-[0_10px_28px_rgba(0,0,0,0.3)]">
        {/* Left: Brand Mark */}
        <div className="flex items-center gap-2 shrink-0">
          <span
            className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#F27457] to-[#2B63D9] flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <Sun className="w-4 h-4 text-white" />
          </span>
          <span className="font-semibold text-sm tracking-tight text-white whitespace-nowrap">
            SolarClean AI
          </span>
        </div>

        {/* Center: Clean Inline Tab Links */}
        <nav
          className="flex items-center gap-3 sm:gap-4 overflow-x-auto no-scrollbar min-w-0"
          aria-label="Dashboard sections"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? "page" : undefined}
                className={`relative border-0 bg-transparent px-1 py-1 text-xs sm:text-sm font-medium whitespace-nowrap transition-colors ${
                  active ? "text-white" : "text-white/60 hover:text-white"
                }`}
                onClick={() => onSelectTab(tab.id)}
              >
                <span>{tab.label}</span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-1/2 -bottom-0.5 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-[#F27457]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right: High-Contrast White Sync Pill + Subtle Sign Out */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            className="bg-white text-[#0B0D12] hover:bg-slate-100 font-semibold text-xs px-2.5 py-1 rounded-lg shadow-sm border-0 inline-flex items-center gap-1.5 whitespace-nowrap"
            aria-label="Sync telemetry"
            onClick={onSync}
            disabled={busy}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
            <span>Sync</span>
          </button>

          <button
            type="button"
            className="bg-transparent border-0 text-white/65 hover:text-white p-1.5 rounded-lg hover:bg-white/10"
            onClick={onSignOut}
            title="Sign Out"
            aria-label="Sign Out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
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
  washDialogRef,
  actionBusy,
  washBanner,
  setWashBanner,
  animateOverviewEntrance,
}) {
  const { site, plants, status, history, rec, fleet, forecast, demo } = data;
  const [draft, setDraft] = useState({});
  const [kwhInput, setKwhInput] = useState("");
  const [kwhNote, setKwhNote] = useState(null);
  const [manualLogs, setManualLogs] = useState([]);
  const [kwhBusy, setKwhBusy] = useState(false);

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
    setKwhBusy(true);
    setKwhNote(null);
    try {
      const res = await request(`/api/plants/${encodeURIComponent(site)}/manual-kwh`, {
        actual_kwh: val,
        system_scale: profile.scale,
      });
      setKwhNote({
        ok: true,
        text: `${fmt(val)} kWh → ${fmt(res.soiling_loss_pct, 2)}% loss`,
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
      setKwhNote({ ok: false, text: "Failed to log today's kWh." });
    } finally {
      setKwhBusy(false);
    }
  }

  const [tabTransition, setTabTransition] = useState(null);
  const prevTabRef = useRef(activeTab);
  const tabTimerRef = useRef(null);

  useEffect(() => {
    const prev = prevTabRef.current;
    if (prev === activeTab) return;
    const prevIdx = TABS.findIndex((t) => t.id === prev);
    const nextIdx = TABS.findIndex((t) => t.id === activeTab);
    const dir = nextIdx >= prevIdx ? "fwd" : "bwd";
    prevTabRef.current = activeTab;
    if (tabTimerRef.current) clearTimeout(tabTimerRef.current);
    setTabTransition({ prevTab: prev, dir });
    tabTimerRef.current = setTimeout(() => {
      setTabTransition(null);
      tabTimerRef.current = null;
    }, 460);
  }, [activeTab]);

  useEffect(() => {
    return () => {
      if (tabTimerRef.current) clearTimeout(tabTimerRef.current);
    };
  }, []);

  function renderTabContent(tabId) {
    if (tabId === "overview") {
      return (
        <OverviewBento
          site={site}
          profile={profile}
          status={status}
          forecast={forecast}
          plan={plan}
          cost={valid ? cost : profile.cost}
          tariff={valid ? tariff : 6.5}
          kwhInput={kwhInput}
          setKwhInput={setKwhInput}
          onSubmitKwh={submitManualKwh}
          kwhNote={kwhNote}
          actionBusy={actionBusy || kwhBusy}
          busy={busy}
          onOpenWashModal={() => washDialogRef.current?.showModal()}
          onOpenForecast={() => setActiveTab("forecast")}
          animateEntrance={animateOverviewEntrance}
        />
      );
    }
    if (tabId === "forecast") {
      return (
        <div className="space-y-6">
          <header className="text-center px-4 pt-2 pb-2">
            <div className="flex flex-wrap items-center justify-center gap-2 mb-4">
              <span className="font-kpi inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1 rounded-full bg-white/10 border border-white/15 text-slate-100">
                XGBoost 14-Day Forecaster
              </span>
              <span className="font-kpi inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1 rounded-full bg-white/10 border border-white/15 text-slate-100">
                {site} &bull; {profile.scale >= 600 ? "3 MW" : profile.label}
              </span>
            </div>
            <h1 className="overview-hero-title">
              14-day soiling &amp;{" "}
              <span className="overview-editorial-accent">revenue projection.</span>
            </h1>
            <p className="mt-3 mb-0 text-sm sm:text-base text-white/85 max-w-2xl mx-auto leading-relaxed">
              Predictive dust accumulation, clean-sky twin comparison, and net wash ROI optimization.
            </p>
          </header>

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
      );
    }
    if (tabId === "inverters") {
      return (
        <InvertersWashLogTab
          history={history}
          site={site}
          demo={demo}
          status={status}
          manualLogs={manualLogs}
          onDeleteWash={async (washId) => {
            if (demo) return;
            await request(`/api/washes/${washId}`, undefined, "DELETE");
            setWashBanner("Wash record deleted — telemetry refreshed.");
            void refresh();
          }}
        />
      );
    }
    if (tabId === "settings") {
      return (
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
          cost={valid ? cost : profile.cost}
          tariff={valid ? tariff : 6.5}
          status={status}
          fleet={fleet}
          choose={choose}
          request={request}
          refresh={refresh}
          demo={demo}
          onOpenConnect={onOpenConnect}
        />
      );
    }
    return null;
  }

  return (
    <div className="space-y-5">
      {washBanner && (
        <div
          role="status"
          className="px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-sm text-emerald-300 flex justify-between items-center gap-3"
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

      <div className="tab-cylinder-stage">
        {tabTransition && (
          <div
            key={`out-${tabTransition.prevTab}`}
            className={`tab-cylinder-face ${
              tabTransition.dir === "fwd" ? "tab-cylinder-out-fwd" : "tab-cylinder-out-bwd"
            }`}
            aria-hidden="true"
          >
            {renderTabContent(tabTransition.prevTab)}
          </div>
        )}

        <div
          key={`in-${activeTab}`}
          className={
            tabTransition
              ? `tab-cylinder-face ${
                  tabTransition.dir === "fwd" ? "tab-cylinder-in-fwd" : "tab-cylinder-in-bwd"
                }`
              : ""
          }
          onAnimationEnd={() => {
            if (tabTransition) setTabTransition(null);
          }}
        >
          <TabErrorBoundary key={activeTab}>
            {renderTabContent(activeTab)}
          </TabErrorBoundary>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [activeTab, setActiveTab] = useState("overview");
  const [selectedSite, setSelectedSite] = useState(utility);
  const [systemProfile, setSystemProfile] = useState("utility");
  const [washBusy, setWashBusy] = useState(false);
  const [washBanner, setWashBanner] = useState(null);
  const [undoWash, setUndoWash] = useState(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [syncShowcaseHold, setSyncShowcaseHold] = useState(false);
  const [overviewRevealDone, setOverviewRevealDone] = useState(false);
  const syncTimerRef = useRef(null);
  const undoTimerRef = useRef(null);
  const connectDialog = useRef(null);
  const washDialog = useRef(null);
  const profile = profiles[systemProfile];
  const { progress, scrolled } = useScrollProgressAndParallax();

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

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
    if (syncTimerRef.current) {
      clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    setSyncShowcaseHold(false);
    setOverviewRevealDone(false);
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setSelectedSite(utility);
    setActiveTab("overview");
    void mutate(undefined, { revalidate: false });
  }

  const showPlantSyncOverlay = Boolean(token) && ((!data && !error) || (syncShowcaseHold && !error));
  const animateOverviewEntrance = Boolean(token && data && !showPlantSyncOverlay && !overviewRevealDone);

  useEffect(() => {
    if (!animateOverviewEntrance) return;
    const t = setTimeout(() => setOverviewRevealDone(true), 1150);
    return () => clearTimeout(t);
  }, [animateOverviewEntrance]);

  if (!token) {
    return (
      <Login
        onAuthenticated={(newToken) => {
          if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
          setSyncShowcaseHold(true);
          syncTimerRef.current = setTimeout(() => {
            setSyncShowcaseHold(false);
            syncTimerRef.current = null;
          }, 11000);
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

  async function confirmLogWash() {
    if (data?.demo) {
      washDialog.current?.close();
      return;
    }
    setWashBusy(true);
    try {
      const res = await request(`/api/plants/${encodeURIComponent(site)}/wash`, {
        notes: "Manual water rinse via SolarClean AI",
      });
      setWashBanner(
        `Wash logged (${res.cleaned_at}) — soiling reset to 0.0% and baseline PR auto-recalibration armed.`,
      );
      if (res.wash_id) {
        if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
        setUndoWash({ washId: res.wash_id, site, cleanedAt: res.cleaned_at });
        undoTimerRef.current = setTimeout(() => {
          setUndoWash(null);
          undoTimerRef.current = null;
        }, 10000);
      }
      washDialog.current?.close();
      void mutate();
    } catch {
      setWashBanner("Unable to log wash right now.");
      washDialog.current?.close();
    } finally {
      setWashBusy(false);
    }
  }

  async function handleUndoWash() {
    if (!undoWash?.washId || undoBusy) return;
    setUndoBusy(true);
    try {
      await request(`/api/washes/${undoWash.washId}`, undefined, "DELETE");
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      setUndoWash(null);
      setWashBanner("Wash undone — previous soiling cycle restored.");
      void mutate();
    } catch {
      setWashBanner("Unable to undo wash right now.");
    } finally {
      setUndoBusy(false);
    }
  }

  return (
    <div className="bento-app-shell relative">
      <SoffitBackground />
      <ScrollProgressBar progress={progress} />
      {showPlantSyncOverlay && (
        <SolarBootSequence
          waitingForData={!data && !error}
          onComplete={() => {
            if (syncTimerRef.current) {
              clearTimeout(syncTimerRef.current);
              syncTimerRef.current = null;
            }
            setSyncShowcaseHold(false);
          }}
          onSkip={() => {
            if (syncTimerRef.current) {
              clearTimeout(syncTimerRef.current);
              syncTimerRef.current = null;
            }
            setSyncShowcaseHold(false);
          }}
        />
      )}
      <TopNav
        data={data}
        error={error}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        selectedSite={selectedSite}
        onSelectSite={handleSelectPlant}
        onSync={() => mutate()}
        busy={isValidating}
        onSignOut={handleSignOut}
        scrolled={scrolled}
      />

      <main className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-8">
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
          <section role="alert" className="bento-card p-6 flex flex-wrap items-center gap-3 text-sm">
            <AlertTriangle className="text-amber-400" />
            <span>Telemetry unavailable. Check FastAPI and retry.</span>
            <button type="button" onClick={() => mutate()}>
              Retry
            </button>
          </section>
        ) : data?.empty ? (
          <section className="bento-card p-6 flex flex-wrap items-center justify-between gap-4">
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
              Connect Plant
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
            washDialogRef={washDialog}
            actionBusy={washBusy}
            washBanner={washBanner}
            setWashBanner={setWashBanner}
            animateOverviewEntrance={animateOverviewEntrance}
            choose={(s) => {
              handleSelectPlant(s);
              setActiveTab("overview");
              window.scrollTo({ top: 0 });
            }}
          />
        ) : null}
        <footer className="mt-12 border-t border-white/15 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
          <span>SolarClean AI &bull; Jodhpur 3 MW Utility Plant</span>
          <a
            href="tel:+917878137821"
            className="text-white hover:text-[#F27457] font-medium no-underline transition-colors"
          >
            Operator Support: +91 7878137821
          </a>
        </footer>
      </main>

      <dialog
        ref={washDialog}
        aria-labelledby="wash-confirm-title"
        onCancel={(e) => {
          if (washBusy) e.preventDefault();
        }}
      >
        <div className="flex justify-between gap-3 mb-3">
          <h2 id="wash-confirm-title" className="text-base font-bold flex items-center gap-2 text-white">
            <Droplets className="w-5 h-5 text-amber-400" />
            Log Wash Completed?
          </h2>
          <button
            type="button"
            disabled={washBusy}
            aria-label="Close wash confirmation"
            onClick={() => washDialog.current?.close()}
          >
            <X />
          </button>
        </div>
        <p className="text-sm text-slate-300 mb-5">
          Confirm array wash completed today? This will reset the current soiling loss cycle for <b>{site}</b>.
        </p>
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            className="bento-top-btn"
            disabled={washBusy}
            onClick={() => washDialog.current?.close()}
          >
            Cancel
          </button>
          <button
            type="button"
            className="tab-btn-primary"
            disabled={washBusy}
            onClick={confirmLogWash}
          >
            {washBusy ? "Recording Wash…" : "Confirm Wash"}
          </button>
        </div>
      </dialog>

      {undoWash && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-3 rounded-2xl bg-[#1E2738]/95 border border-white/15 shadow-2xl backdrop-blur-md text-sm text-white"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Wash logged ({undoWash.cleanedAt})</span>
          <button
            type="button"
            className="px-3 py-1 rounded-full bg-[#F27457] hover:bg-[#E06346] text-white font-bold text-xs border-0"
            disabled={undoBusy}
            onClick={handleUndoWash}
          >
            {undoBusy ? "Undoing…" : "Undo"}
          </button>
          <button
            type="button"
            aria-label="Dismiss undo notification"
            className="border-0 bg-transparent p-1 text-slate-400 hover:text-white"
            onClick={() => setUndoWash(null)}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <MobileBottomNav activeTab={activeTab} onSelectTab={setActiveTab} />
    </div>
  );
}
