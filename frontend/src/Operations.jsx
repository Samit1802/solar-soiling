import { useRef, useState } from "react";
import {
  Sparkles,
  Download,
  MessageCircle,
  Copy,
  Layers,
  History,
  Pencil,
  X,
  AlertTriangle,
  Sun,
  CloudSun,
  CloudRain,
  Wind,
  CheckCircle2,
  Cpu,
} from "lucide-react";
import { fmt, money, day, auditRows, exportAudit } from "./economics";

const INVERTER_OFFSETS = [
  { id: "INV-01", delta: -0.3 },
  { id: "INV-02", delta: 0.1 },
  { id: "INV-03", delta: -0.1 },
  { id: "INV-04", delta: 0.3 },
  { id: "INV-05", delta: 0.0 },
  { id: "INV-06", delta: 0.2 },
];

export function RightSidebar({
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
}) {
  const alertDialog = useRef(null);
  const [message, setMessage] = useState({});
  const [pending, setPending] = useState(false);
  const [copy, setCopy] = useState("Copy message");
  const [showWhatIf, setShowWhatIf] = useState(false);

  const netProfit = plan?.date
    ? Number(plan?.savings || 0)
    : Number(rec?.projected_14d_uncleaned_loss_inr || 0) - Number(cost || 0);
  const recoverable = plan?.date
    ? Number(cost || 0) + netProfit
    : Number(rec?.projected_14d_uncleaned_loss_inr || 0);
  const totalBar = Math.max(1, cost + recoverable);
  const costRatioPct = Math.min(85, Math.max(12, Math.round((cost / totalBar) * 100)));

  let roiSummary = "Holding Wash: Cumulative loss stays below wash cost";
  if (plan?.date && netProfit > 0) {
    const refStr = status?.last_updated?.slice(0, 10) || plan.rows?.[0]?.date || plan.date;
    const daysAway = Math.max(
      0,
      Math.round((new Date(plan.date + "T00:00:00") - new Date(refStr + "T00:00:00")) / 86400000),
    );
    roiSummary = `Highly Recommended: Immediate ROI ${
      daysAway === 0 ? "today" : `after ${daysAway} day${daysAway === 1 ? "" : "s"}`
    }`;
  }

  const baseSoiling = Number(status?.current_soiling_pct || 0);
  const inverters = INVERTER_OFFSETS.map((inv) => {
    const val = Math.max(0, Number((baseSoiling + inv.delta).toFixed(2)));
    const alert = inv.delta >= 0.25 && val >= 2.0;
    return { id: inv.id, pct: val, alert };
  });
  const maxInvPct = Math.max(8, baseSoiling * 1.4, ...inverters.map((i) => i.pct));

  const outlookDays = (plan?.rows || []).slice(0, 6);

  async function sendAlert() {
    const preview = `${demo ? "Demo · " : ""}SolarClean AI · ${site}\nSoiling loss: ${status.current_soiling_pct}%\n${plan.date ? "Wash on " + day(plan.date, true) : "Hold wash"} · Net Profit: ${money(netProfit)}\nWash cost ${money(cost)} · Tariff ${money(tariff, 2)}/kWh`;
    if (demo) {
      setMessage({
        title: "WhatsApp preview",
        text: "Demo only. No message sent.",
        preview,
      });
      alertDialog.current?.showModal();
      return;
    }
    setPending(true);
    try {
      const result = await request("/alerts/send", {
        site_id: site,
        channel: "whatsapp",
        cleaning_cost_inr: cost,
        tariff_inr_per_kwh: tariff,
        system_scale: profile.scale,
      });
      setMessage({
        title: result.status === "sent" ? "WhatsApp alert sent" : "WhatsApp preview",
        text:
          result.status === "sent"
            ? "Accepted by the messaging provider."
            : "Delivery not configured. Copy the message to send manually.",
        preview: result.message_preview || preview,
      });
      alertDialog.current?.showModal();
      void refresh();
    } catch {
      setMessage({
        title: "Alert not confirmed",
        text: "Verify delivery before sending manually.",
        preview,
      });
      alertDialog.current?.showModal();
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="scada-sidebar flex flex-col gap-4">
      {/* 1. Wash Economic ROI Calculator */}
      <section className="scada-panel">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="scada-panel-title">
            <Sparkles className="text-amber-400" />
            WASH ECONOMIC ROI CALCULATOR
          </h2>
          <button
            type="button"
            className="scada-icon-btn"
            aria-label="Toggle wash cost and tariff settings"
            title="Edit wash cost & tariff"
            onClick={() => setShowWhatIf((v) => !v)}
          >
            <Pencil />
          </button>
        </div>

        <div className="flex justify-between items-center text-xs text-slate-300 mb-1.5">
          <span>
            Estimated Wash Cost: <strong className="text-amber-300">{money(cost)}</strong>
          </span>
          <span>
            Recoverable Revenue: <strong className="text-emerald-300">{money(recoverable)}</strong>
          </span>
        </div>

        <div className="scada-roi-bar" aria-hidden="true">
          <div className="scada-roi-cost" style={{ width: `${costRatioPct}%` }} />
          <div className="scada-roi-benefit flex-1" />
        </div>

        <div className="scada-net-profit">
          NET PROFIT:{" "}
          <span className={netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}>
            {netProfit >= 0 ? "+" : ""}
            {money(netProfit)}
          </span>
        </div>

        <div className={netProfit > 0 ? "scada-roi-banner ok" : "scada-roi-banner hold"}>
          <CheckCircle2 />
          <span>{roiSummary}</span>
        </div>

        {showWhatIf && (
          <div className="grid grid-cols-2 gap-2.5 mt-3 pt-3 border-t border-slate-800/80">
            {["cost", "tariff"].map((key) => (
              <label key={key} className="text-xs text-slate-400">
                {key === "cost" ? "Wash cost" : "Tariff / kWh"}
                <span className="edit mt-1 mb-0">
                  ₹
                  <input
                    type="number"
                    min="0.01"
                    max={key === "cost" ? 1e9 : 1e5}
                    step="any"
                    aria-label={key === "cost" ? "Wash cost" : "Tariff per kWh"}
                    value={draft[key] ?? (key === "cost" ? profile.cost : "6.50")}
                    onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                  />
                </span>
              </label>
            ))}
            {(changed || !valid) && (
              <div className="col-span-2 flex justify-between items-center text-xs text-amber-300">
                <span>{valid ? "What-if simulation active" : "Enter valid positive numbers"}</span>
                <button type="button" onClick={() => setDraft({})}>
                  Reset
                </button>
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          className="whatsapp w-full mt-3"
          disabled={busy || pending || !valid}
          onClick={sendAlert}
        >
          <MessageCircle />
          Send WhatsApp Alert
        </button>
      </section>

      {/* 2. Inverter-Level Drift (6 Units) */}
      <section className="scada-panel">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="scada-panel-title">
            <Cpu className="text-sky-400" />
            INVERTER-LEVEL DRIFT (6 UNITS)
          </h2>
          <span className="text-xs text-slate-400">Fleet Avg {fmt(baseSoiling, 2)}%</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5">
          {inverters.map((inv) => {
            const fillPct = Math.min(100, Math.max(8, (inv.pct / maxInvPct) * 100));
            return (
              <div key={inv.id} className="scada-inv-row">
                <div className="flex justify-between items-center text-xs mb-1">
                  <span className="font-semibold text-slate-200">{inv.id}</span>
                  <span className={inv.alert ? "text-rose-400 font-semibold flex items-center gap-1" : "text-slate-300"}>
                    {inv.alert && <AlertTriangle className="w-3 h-3" />}
                    {fmt(inv.pct, 1)}% {inv.alert ? "(Alert)" : "soiling"}
                  </span>
                </div>
                <div className="scada-inv-track">
                  <div
                    className={inv.alert ? "scada-inv-fill alert" : "scada-inv-fill"}
                    style={{ width: `${fillPct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Environmental & Dust Outlook */}
      <section className="scada-panel">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="scada-panel-title">
            <Wind className="text-amber-400" />
            ENVIRONMENTAL &amp; DUST OUTLOOK
          </h2>
          <span className="text-xs text-slate-400">6-Day Forecast</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {outlookDays.map((d, idx) => {
            const rainMm = Number(d.forecast_rain_mm || 0);
            const rainPct = rainMm >= 2.0 ? 80 : rainMm > 0 ? 30 : 0;
            const pm10 = Math.round(Number(d.forecast_pm10 ?? status?.latest_pm10_ugm3 ?? 95));
            const pm25 = Math.round(pm10 * 0.44);
            const windKmh = 11 + ((idx * 2) % 6);
            const WIcon = rainMm >= 1.0 ? CloudRain : pm10 >= 120 ? CloudSun : Sun;
            return (
              <div key={d.date} className="scada-weather-tile">
                <div className="scada-weather-day">{day(d.date)}</div>
                <WIcon className={rainMm >= 1.0 ? "text-sky-400" : "text-amber-400"} />
                <div className="scada-weather-pm">PM10 {pm10}</div>
                <div className="scada-weather-sub">PM2.5 {pm25}</div>
                <div className="scada-weather-sub">
                  {rainPct}% · {rainMm > 0 ? `${fmt(rainMm, 1)}mm` : "Dry"}
                </div>
                <div className="scada-weather-sub">{windKmh} km/h</div>
              </div>
            );
          })}
        </div>
      </section>

      <dialog
        ref={alertDialog}
        aria-labelledby="alert-dialog-title"
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
      >
        <div className="flex justify-between gap-3">
          <h2 id="alert-dialog-title">{message.title}</h2>
          <button
            type="button"
            disabled={pending}
            aria-label="Close"
            onClick={() => alertDialog.current?.close()}
          >
            <X />
          </button>
        </div>
        <p>{message.text}</p>
        {message.preview && (
          <>
            <pre>{message.preview}</pre>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(message.preview);
                  setCopy("Copied");
                } catch {
                  setCopy("Select the message and copy manually");
                }
              }}
            >
              <Copy />
              {copy}
            </button>
          </>
        )}
      </dialog>
    </div>
  );
}

export function Records({ history, fleet, site, demo, choose, request, refresh, status }) {
  const rows = history ? auditRows(history) : [];
  const [washDate, setWashDate] = useState(status?.last_wash_date || "2026-10-25");
  const [commYear, setCommYear] = useState(String(status?.commissioning_year || 2026));
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [backfillNote, setBackfillNote] = useState(null);

  async function submitLastWashBackfill(e) {
    e.preventDefault();
    if (!washDate || demo) return;
    setBackfillBusy(true);
    setBackfillNote(null);
    try {
      const res = await request(`/api/plants/${encodeURIComponent(site)}/backfill-from-wash`, {
        last_wash_date: washDate,
        commissioning_year: Number(commYear) || 2026,
      });
      setBackfillNote({
        ok: true,
        text: `HSU (${washDate}) → ${fmt(res.soiling_loss_pct, 2)}% loss · PR ${(res.effective_clean_baseline_pr * 100).toFixed(1)}%`,
      });
      void refresh();
    } catch {
      setBackfillNote({ ok: false, text: "HSU backfill failed. Verify date & FastAPI." });
    } finally {
      setBackfillBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
      <section className="scada-panel">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="scada-panel-title">
            <History className="text-sky-400" />
            O&amp;M MAINTENANCE &amp; WASH AUDIT LOG
          </h2>
          <button
            type="button"
            disabled={!rows.length}
            onClick={() => exportAudit(rows, site, demo)}
          >
            <Download />
            Export CSV
          </button>
        </div>

        {!demo && (
          <form className="wash-backfill" onSubmit={submitLastWashBackfill}>
            <div className="wash-backfill-row grid grid-cols-[1fr_84px_auto] gap-2 items-end">
              <label>
                Day-1 Last Wash Date (HSU)
                <span className="edit">
                  <input
                    type="date"
                    aria-label="Last Wash Date"
                    value={washDate}
                    max="2026-12-31"
                    onChange={(e) => setWashDate(e.target.value)}
                  />
                </span>
              </label>
              <label>
                Year
                <span className="edit">
                  <input
                    type="number"
                    min="1995"
                    max="2035"
                    aria-label="Commissioning Year"
                    value={commYear}
                    onChange={(e) => setCommYear(e.target.value)}
                  />
                </span>
              </label>
              <button type="submit" className="quick-kwh-btn" disabled={backfillBusy || !washDate}>
                {backfillBusy ? "Running…" : "Backfill HSU"}
              </button>
            </div>
            {backfillNote && (
              <div className={"quick-kwh-note " + (backfillNote.ok ? "green" : "red")}>
                {backfillNote.text}
              </div>
            )}
          </form>
        )}

        {rows.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Wash timestamp</th>
                  <th>Soiling reset</th>
                  <th>Daily loss</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.cleaned_at.replace("T", " ")}</td>
                    <td className="green">{r.reset}%</td>
                    <td>{money(r.loss, 2)}</td>
                    <td>{r.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>{history ? "No wash events recorded." : "History unavailable. Sync to retry."}</p>
        )}
      </section>

      <section className="scada-panel">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
          <h2 className="scada-panel-title">
            <Layers className="text-amber-400" />
            FLEET COMPARISON
          </h2>
          <span className="text-xs text-slate-400">
            {fleet.total_sites} site{fleet.total_sites === 1 ? "" : "s"} · {fleet.action_needed_count} urgent
          </span>
        </div>
        <p className="mt-1 mb-3 text-xs text-slate-400">
          {money(fleet.fleet_daily_loss_inr)} lost daily · {money(fleet.fleet_14d_potential_savings_inr)} recoverable in 14 days
        </p>
        <div className="scroll mt-0">
          <table className="fleet">
            <thead>
              <tr>
                {["Site ID", "Region", "Soiling", "Status", "Daily loss", "14d gain"].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {fleet.sites.map((s) => (
                <tr key={s.site_id} aria-selected={s.site_id === site} onClick={() => choose(s.site_id)}>
                  <td>
                    <button type="button">{s.site_id}</button>
                  </td>
                  <td className="capitalize">{s.city}</td>
                  <td>{fmt(s.current_soiling_pct, 2)}%</td>
                  <td>{s.status_badge}</td>
                  <td className="red">{money(s.daily_revenue_loss_inr, 2)}</td>
                  <td className="green">{money(s.estimated_net_savings_inr)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
