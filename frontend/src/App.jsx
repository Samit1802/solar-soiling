import { useState } from "react";
import useSWR from "swr";
import {
  Sun,
  RefreshCw,
  ShieldCheck,
  Cpu,
  ChevronDown,
  Server,
  Hash,
  Clock3,
  AlertTriangle,
} from "lucide-react";
import { utility, profiles, project, hourly, day } from "./economics";
import { Metrics, Trend } from "./Charts";
import { FlowBar } from "./FlowBar";
import { Recommendation, Records } from "./Operations";

const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";
async function request(path, body) {
  const res = await fetch(
    API_BASE + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  if (!res.ok)
    throw new Error(`Request to ${path.split("?")[0]} failed (${res.status})`);
  return res.json();
}
async function loadFleetAndSite([target, systemProfile]) {
  const profile = profiles[systemProfile];
  const params = `cleaning_cost_inr=${profile.cost}&tariff_inr_per_kwh=6.5&system_scale=${profile.scale}`;
  let fleet;
  try {
    fleet = await request("/fleet?" + params);
  } catch (err) {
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
  const site = fleet.sites.some((s) => s.site_id === target)
    ? target
    : (fleet.sites[0]?.site_id ?? target);
  const query = "site_id=" + encodeURIComponent(site);
  const historyQuery = `${query}&days=14&system_scale=${profile.scale}`;
  const [status, forecast, rec, history] = await Promise.all([
    request(
      `/status?${query}&tariff_inr_per_kwh=6.5&system_scale=${profile.scale}`,
    ),
    request("/forecast?" + historyQuery),
    request(`/recommendation?${query}&${params}`),
    request("/history?" + historyQuery).catch(() => null),
  ]);
  return { site, fleet, status, forecast, rec, history };
}
function Header({ data, sync, busy, error }) {
  const flag = data?.status.quality_flag;
  const held = ["GRID_TRIP_OR_CURTAILMENT", "CLOUD_TRANSIENT"].includes(flag);
  const model = data?.forecast.model_source;
  return (
    <header>
      <div className="wrap flex flex-wrap items-center justify-between gap-3">
        <div className="brand flex items-center gap-2">
          <Sun size={30} strokeWidth={2.4} />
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
          {data && (
            <span
              className={"pill " + (held ? "gold" : "blue")}
              title={`${data.status.filtered_anomalies_count ?? 0} anomalies scrubbed · ${flag || "VALID"}`}
            >
              <ShieldCheck />
              {held
                ? `Data Hygiene: ${flag === "CLOUD_TRANSIENT" ? "Cloud" : "Grid trip"} held`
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
        <button aria-label="Sync telemetry" onClick={sync} disabled={busy}>
          <RefreshCw className={busy ? "animate-spin" : ""} />
          Sync
        </button>
      </div>
    </header>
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
  const [selectedSite, setSelectedSite] = useState(utility);
  const [systemProfile, setSystemProfile] = useState("utility");
  const profile = profiles[systemProfile];
  const { data, error, isValidating, mutate } = useSWR(
    [selectedSite, systemProfile],
    loadFleetAndSite,
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const site = data?.site ?? selectedSite;
  const last = data?.status.last_updated;
  return (
    <>
      <Header
        data={data}
        error={error}
        busy={isValidating}
        sync={() => mutate()}
      />
      <main className="wrap">
        <div className="intro flex flex-wrap justify-between items-center gap-3">
          <div>
            <h1>
              {site === utility
                ? "Mehriya Green Energy Pvt Ltd — 3 MW Utility Plant, Jodhpur"
                : `${site} — ${profile.label}, ${data?.status.city ?? ""}`}
            </h1>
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
              {last && (
                <span>
                  <Clock3 />
                  {day(last)}, {last.slice(11, 16)} IST
                </span>
              )}
            </div>
          </div>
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
        </div>
        {error ? (
          <section role="alert" className="flex flex-wrap items-center gap-3">
            <AlertTriangle />
            Telemetry unavailable. Check FastAPI and retry.{" "}
            <button onClick={() => mutate()}>Retry</button>
          </section>
        ) : data ? (
          <Dashboard
            key={`${site}-${systemProfile}-${!!data.demo}`}
            data={data}
            profile={profile}
            refresh={mutate}
            busy={isValidating}
            choose={(s) => {
              setSelectedSite(s);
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
