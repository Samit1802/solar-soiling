import { lazy, Suspense, useRef, useState } from "react";
import {
  Sparkles,
  Download,
  MessageCircle,
  Copy,
  Layers,
  History,
  X,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { fmt, money, day, auditRows, exportAudit, profiles } from "./economics";
import { ScrollRevealCard } from "./ScrollReveal";
import { FloatingTiltCard } from "./Charts";

const AmbientSolarBackdrop = lazy(() => import("./AmbientSolarBackdrop"));

const INVERTER_OFFSETS = [
  { id: "INV-01", delta: -0.3 },
  { id: "INV-02", delta: 0.1 },
  { id: "INV-03", delta: -0.1 },
  { id: "INV-04", delta: 0.3 },
  { id: "INV-05", delta: 0.0 },
  { id: "INV-06", delta: 0.2 },
];

export function ForecastRoiCard({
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
}) {
  const alertDialog = useRef(null);
  const [message, setMessage] = useState({});
  const [pending, setPending] = useState(false);
  const [copy, setCopy] = useState("Copy message");

  const netProfit = plan?.date
    ? Number(plan?.savings || 0)
    : Number(rec?.projected_14d_uncleaned_loss_inr || 0) - Number(cost || 0);
  const recoverable = plan?.date
    ? Number(cost || 0) + netProfit
    : Number(rec?.projected_14d_uncleaned_loss_inr || 0);

  const totalBar = Math.max(1, Number(cost || 0) + Math.max(0, recoverable));
  const costRatioPct = Math.min(82, Math.max(14, Math.round((Number(cost || 0) / totalBar) * 100)));

  let roiSummary = "Holding Wash: Projected 14-day dust loss stays below wash cost.";
  if (plan?.date && netProfit > 0) {
    const refStr = status?.last_updated?.slice(0, 10) || plan.rows?.[0]?.date || plan.date;
    const daysAway = Math.max(
      0,
      Math.round((new Date(plan.date + "T00:00:00") - new Date(refStr + "T00:00:00")) / 86400000),
    );
    roiSummary = `Highly Recommended: Immediate net gain after ${
      daysAway === 0 ? "today" : `${daysAway} day${daysAway === 1 ? "" : "s"}`
    }.`;
  }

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
    <section className="bg-[#0F172A]/55 backdrop-blur-xl border border-white/15 rounded-2xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2.5 m-0">
            <Sparkles className="w-5 h-5 text-amber-400" />
            Wash Economic ROI Calculator
          </h2>
          <p className="text-sm text-slate-400 mt-1 mb-0">
            14-day wash cost vs. recovered generation revenue
          </p>
        </div>
        <div className="text-2xl sm:text-3xl font-extrabold text-white">
          NET PROFIT:{" "}
          <span className={netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}>
            {netProfit >= 0 ? "+" : ""}
            {money(netProfit)}
          </span>
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex justify-between items-center text-sm text-slate-200 flex-wrap gap-2">
          <span>
            Wash Cost: <strong className="text-amber-300">{money(cost)}</strong>
          </span>
          <span>
            Recovered Revenue: <strong className="text-emerald-300">{money(recoverable)}</strong>
          </span>
        </div>
        <div className="h-3.5 rounded-full overflow-hidden flex bg-slate-950 gap-1" aria-hidden="true">
          <div
            className="bg-gradient-to-r from-amber-500 to-amber-400 rounded-l-full"
            style={{ width: `${costRatioPct}%` }}
          />
          <div className="flex-1 bg-gradient-to-r from-emerald-500 to-emerald-400 rounded-r-full" />
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
        <div
          className={`flex items-center gap-2.5 text-sm font-semibold px-4 py-2.5 rounded-xl border ${
            netProfit > 0
              ? "bg-emerald-500/15 border-emerald-500/35 text-emerald-300"
              : "bg-slate-900 border-slate-700 text-slate-300"
          }`}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{roiSummary}</span>
        </div>

        <button
          type="button"
          className="whatsapp shrink-0 text-sm px-5 py-2.5"
          disabled={busy || pending || !valid}
          onClick={sendAlert}
        >
          <MessageCircle className="w-4 h-4" />
          Send WhatsApp Alert
        </button>
      </div>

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
        <p className="text-sm">{message.text}</p>
        {message.preview && (
          <>
            <pre className="text-sm">{message.preview}</pre>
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
    </section>
  );
}

export function InvertersWashLogTab({ history, site, demo, status, manualLogs, onDeleteWash }) {
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const rows = history ? auditRows(history) : [];
  const fleetAvg = Number(status?.current_soiling_pct || 0);
  const inverters = INVERTER_OFFSETS.map((inv) => {
    const val = Math.max(0, Number((fleetAvg + inv.delta).toFixed(2)));
    const aboveAvg = val > fleetAvg + 0.15;
    return { id: inv.id, pct: val, aboveAvg };
  });
  const maxBar = Math.max(8, fleetAvg * 1.4, ...inverters.map((i) => i.pct));

  return (
    <div className="relative">
      <Suspense fallback={null}>
        <AmbientSolarBackdrop />
      </Suspense>

      <div className="relative z-10 space-y-6">
        {/* Matching Editorial Hero Header */}
        <header className="text-center px-4 pt-2 pb-2">
          <div className="flex flex-wrap items-center justify-center gap-2 mb-4">
            <span className="font-kpi inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1 rounded-full bg-white/10 border border-white/15 text-slate-100">
              <Cpu className="w-3.5 h-3.5 text-[#F27457]" />
              6 String Inverters &bull; 500 kW Each
            </span>
            <span className="font-kpi inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1 rounded-full bg-white/10 border border-white/15 text-slate-100">
              Fleet Avg Soiling: {fmt(fleetAvg, 2)}%
            </span>
          </div>
          <h1 className="overview-hero-title">
            String inverter health &amp;{" "}
            <span className="overview-editorial-accent">wash audit trail.</span>
          </h1>
          <p className="mt-3 mb-0 text-sm sm:text-base text-white/85 max-w-2xl mx-auto leading-relaxed">
            String-group soiling variance and recorded cleaning resets across the Jodhpur 3 MW array.
          </p>
        </header>

        {/* Inverter-Level Drift (6 Units) */}
        <ScrollRevealCard delay={0}>
          <FloatingTiltCard className="bg-[#0F172A]/55 backdrop-blur-xl border border-white/15 rounded-2xl p-6 shadow-[0_12px_32px_rgba(15,23,42,0.18)] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2.5 m-0">
              <Cpu className="w-5 h-5 text-[#4DB6AC]" />
              Inverter-Level Drift (6 Units)
            </h2>
            <p className="text-sm text-slate-300 mt-1 mb-0">
              String-group soiling variance relative to fleet average (<span className="font-kpi">{fmt(fleetAvg, 2)}%</span>)
            </p>
          </div>
          <span className="font-kpi text-xs font-semibold px-3 py-1 rounded-full bg-[#4DB6AC]/15 border border-[#4DB6AC]/30 text-[#80CBC4]">
            Fleet Average: {fmt(fleetAvg, 2)}%
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {inverters.map((inv) => {
            const widthPct = Math.min(100, Math.max(6, (inv.pct / maxBar) * 100));
            const driftDelta = Math.max(0, inv.pct - fleetAvg);
            return (
              <div
                key={inv.id}
                className="p-4 rounded-xl bg-white/[0.04] border border-white/10 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-kpi font-bold text-white">{inv.id}</span>
                  <div className="flex items-center gap-2">
                    {inv.aboveAvg && (
                      <span className="font-kpi text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#F27457]/15 text-[#F27457] border border-[#F27457]/30 inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" />
                        +{fmt(driftDelta, 2)}% drift
                      </span>
                    )}
                    <span className="font-kpi font-semibold text-white">
                      {fmt(inv.pct, 2)}% soiling
                    </span>
                  </div>
                </div>
                <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      inv.aboveAvg ? "bg-[#F27457]" : "bg-[#4DB6AC]"
                    }`}
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
          </FloatingTiltCard>
        </ScrollRevealCard>

        {/* Manual kWh Entries (Logged this session) */}
        {manualLogs.length > 0 && (
          <ScrollRevealCard delay={80}>
            <FloatingTiltCard className="bg-[#0F172A]/55 backdrop-blur-xl border border-white/15 rounded-2xl p-6 shadow-[0_12px_32px_rgba(15,23,42,0.18)] space-y-4">
          <h2 className="text-lg font-bold text-white m-0">
            Recent Manual kWh Entries
          </h2>
          <div className="scroll mt-0">
            <table className="text-sm">
              <thead>
                <tr>
                  <th>Logged Time</th>
                  <th>Actual Generation</th>
                  <th>Calculated Loss</th>
                  <th>Effective Baseline PR</th>
                </tr>
              </thead>
              <tbody>
                {manualLogs.map((m, idx) => (
                  <tr key={idx} className="hover:bg-white/[0.04] transition-colors">
                    <td className="font-kpi">{m.time}</td>
                    <td className="font-kpi font-semibold text-white">{fmt(m.kwh)} kWh</td>
                    <td className="font-kpi text-[#F27457] font-semibold">{fmt(m.lossPct, 2)}%</td>
                    <td className="font-kpi">{(m.pr * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
            </FloatingTiltCard>
          </ScrollRevealCard>
        )}

        {/* Cleaning & Wash History */}
        <ScrollRevealCard delay={160}>
          <FloatingTiltCard className="bg-[#0F172A]/55 backdrop-blur-xl border border-white/15 rounded-2xl p-6 shadow-[0_12px_32px_rgba(15,23,42,0.18)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2.5 m-0">
              <History className="w-5 h-5 text-[#4DB6AC]" />
              Wash Event Audit Log
            </h2>
            <p className="text-sm text-slate-300 mt-1 mb-0">
              Recorded array cleanings and soiling baseline resets
            </p>
          </div>
          <button
            type="button"
            className="bg-white/10 hover:bg-white/15 border border-white/15 text-white rounded-xl text-sm font-medium px-4 py-2 inline-flex items-center gap-2 transition-colors"
            disabled={!rows.length}
            onClick={() => exportAudit(rows, site, demo)}
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
        </div>

        {rows.length ? (
          <div className="scroll mt-0">
            <table className="text-sm">
              <thead>
                <tr>
                  <th>Wash Timestamp</th>
                  <th>Soiling Reset</th>
                  <th>Daily Revenue Loss</th>
                  <th>Notes</th>
                  {!demo && onDeleteWash && <th className="text-right">Action</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-white/[0.04] transition-colors">
                    <td className="font-kpi text-slate-200">{r.cleaned_at.replace("T", " ")}</td>
                    <td>
                      <span className="font-kpi inline-block px-2.5 py-0.5 rounded-full bg-[#4DB6AC]/15 text-[#80CBC4] text-xs font-semibold">
                        {r.reset}%
                      </span>
                    </td>
                    <td className="font-kpi">{money(r.loss, 2)}</td>
                    <td className="text-slate-200">{r.notes}</td>
                    {!demo && onDeleteWash && (
                      <td className="text-right">
                        {confirmDeleteId === r.id ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              className="px-2 py-0.5 rounded bg-[#F27457] text-white text-xs font-semibold border-0"
                              disabled={deleteBusy}
                              onClick={async () => {
                                setDeleteBusy(true);
                                try {
                                  await onDeleteWash(r.id);
                                  setConfirmDeleteId(null);
                                } finally {
                                  setDeleteBusy(false);
                                }
                              }}
                            >
                              {deleteBusy ? "…" : "Delete"}
                            </button>
                            <button
                              type="button"
                              className="px-2 py-0.5 rounded bg-white/10 text-slate-200 text-xs border-0"
                              disabled={deleteBusy}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Delete wash event ${r.cleaned_at}`}
                            title="Delete wash event"
                            className="p-1.5 rounded-lg bg-transparent border-0 text-slate-400 hover:text-[#F27457] hover:bg-white/5"
                            onClick={() => setConfirmDeleteId(r.id)}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-300 m-0">
            {history ? "No wash events recorded." : "History unavailable. Sync to retry."}
          </p>
        )}
          </FloatingTiltCard>
        </ScrollRevealCard>
      </div>
    </div>
  );
}

export function PlantSettingsTab({
  site = "utility_3mw_plant_01",
  activePlant,
  systemProfile,
  setSystemProfile,
  draft = {},
  setDraft,
  profile,
  valid,
  changed,
  cost = 15000,
  tariff = 6.5,
  status,
  fleet,
  choose,
  request,
  refresh,
  demo,
  onOpenConnect,
}) {
  const [washDate, setWashDate] = useState(status?.last_wash_date || "2026-10-25");
  const [commYear, setCommYear] = useState(String(status?.commissioning_year || 2026));
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [backfillNote, setBackfillNote] = useState(null);

  const capacityMw = activePlant?.ac_capacity_kw
    ? `${fmt(activePlant.ac_capacity_kw / 1000, 2)} MW`
    : site === "utility_3mw_plant_01"
      ? "3.15 MW"
      : `${fmt((profile.scale * 5) / 1000, 2)} MW`;

  async function runDay1Backfill(e) {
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
        text: `Day-1 HSU backfill complete (${washDate}) → ${fmt(res.soiling_loss_pct, 2)}% loss · PR ${(res.effective_clean_baseline_pr * 100).toFixed(1)}%`,
      });
      void refresh();
    } catch {
      setBackfillNote({ ok: false, text: "HSU backfill failed. Verify date and backend." });
    } finally {
      setBackfillBusy(false);
    }
  }

  const [contactPhone, setContactPhone] = useState(
    () => localStorage.getItem("solarclean_operator_phone") || "+91 7878137821",
  );
  const [smsAlerts, setSmsAlerts] = useState(
    () => localStorage.getItem("solarclean_operator_sms") !== "false",
  );
  const [contactSaved, setContactSaved] = useState(false);

  function saveOperatorContact(e) {
    e.preventDefault();
    localStorage.setItem("solarclean_operator_phone", contactPhone.trim() || "+91 7878137821");
    localStorage.setItem("solarclean_operator_sms", String(smsAlerts));
    setContactSaved(true);
    setTimeout(() => setContactSaved(false), 3000);
  }

  return (
    <div className="space-y-6">
      <header className="text-center px-4 pt-2 pb-2">
        <div className="flex flex-wrap items-center justify-center gap-2 mb-4">
          <span className="font-kpi inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1 rounded-full bg-white/10 border border-white/15 text-slate-100">
            Site: {site ?? "utility_3mw_plant_01"}
          </span>
          <span className="font-kpi inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1 rounded-full bg-white/10 border border-white/15 text-slate-100">
            Tariff: ₹{fmt(tariff ?? 6.5, 1)}/kWh
          </span>
          <span className="font-kpi inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1 rounded-full bg-white/10 border border-white/15 text-slate-100">
            Wash Cost: {money(cost ?? profile?.cost ?? 15000)}
          </span>
        </div>
        <h1 className="overview-hero-title">
          Plant calibration &amp;{" "}
          <span className="overview-editorial-accent">operator alerts.</span>
        </h1>
        <p className="mt-3 mb-0 text-sm sm:text-base text-white/85 max-w-2xl mx-auto leading-relaxed">
          System scale, wash cost economics, Day-1 HSU backfill, and primary O&amp;M contact settings.
        </p>
      </header>

      <section className="bg-[#0F172A]/55 backdrop-blur-xl border border-white/15 rounded-2xl p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2.5 m-0">
              <SlidersHorizontal className="w-5 h-5 text-amber-400" />
              Plant Configuration &amp; Economics
            </h2>
            <p className="text-sm text-slate-400 mt-1 mb-0">
              Adjust capacity profile, tariff, wash cost, baseline PR, or connect a new inverter site
            </p>
          </div>
          <button type="button" className="tab-btn-primary" onClick={onOpenConnect}>
            <Plus className="w-4 h-4" />
            Connect Plant
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          <label className="space-y-2 text-sm text-slate-300">
            <span>Plant Capacity Profile ({capacityMw})</span>
            <select
              aria-label="Plant capacity profile"
              className="w-full justify-start text-sm py-2.5 px-3"
              value={systemProfile}
              onChange={(e) => setSystemProfile(e.target.value)}
            >
              {Object.entries(profiles).map(([key, p]) => (
                <option key={key} value={key}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-2 text-sm text-slate-300">
            <span>Tariff (₹ / kWh)</span>
            <span className="edit m-0 text-sm py-2 px-3">
              ₹
              <input
                type="number"
                min="0.01"
                max="100000"
                step="any"
                aria-label="Tariff per kWh"
                value={draft?.tariff ?? "6.50"}
                onChange={(e) => setDraft({ ...draft, tariff: e.target.value })}
              />
            </span>
          </label>

          <label className="space-y-2 text-sm text-slate-300">
            <span>Wash Cost (₹ / Wash)</span>
            <span className="edit m-0 text-sm py-2 px-3">
              ₹
              <input
                type="number"
                min="1"
                max="1000000000"
                step="any"
                aria-label="Wash cost"
                value={draft?.cost ?? profile?.cost ?? 15000}
                onChange={(e) => setDraft({ ...draft, cost: e.target.value })}
              />
            </span>
          </label>

          <div className="space-y-2 text-sm text-slate-300">
            <span>Effective Baseline PR</span>
            <div className="rounded-lg bg-slate-950/70 border border-slate-800 py-2.5 px-3 font-semibold text-emerald-300">
              {((status?.clean_baseline_pr || 0.86) * 100).toFixed(1)}% ({status?.commissioning_year || 2026})
            </div>
          </div>
        </div>

        {(changed || !valid) && (
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-sm text-amber-300">
            <span>
              {valid
                ? "Custom tariff / wash cost active for ROI calculations."
                : "Enter positive numbers within range."}
            </span>
            <button type="button" className="text-sm px-3 py-1" onClick={() => setDraft({})}>
              Reset Defaults
            </button>
          </div>
        )}

        {!demo && (
          <form onSubmit={runDay1Backfill} className="pt-5 border-t border-slate-800 space-y-3">
            <div className="text-sm font-semibold text-slate-200">
              Day-1 Last Wash Date Backfill (Open-Meteo + pvlib.soiling.hsu + XGBoost)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px_auto] gap-4 items-end">
              <label className="space-y-1.5 text-sm text-slate-400">
                <span>Last Wash Date</span>
                <span className="edit m-0 text-sm py-2 px-3">
                  <input
                    type="date"
                    aria-label="Last Wash Date"
                    value={washDate}
                    max="2026-12-31"
                    onChange={(e) => setWashDate(e.target.value)}
                  />
                </span>
              </label>
              <label className="space-y-1.5 text-sm text-slate-400">
                <span>Commissioned</span>
                <span className="edit m-0 text-sm py-2 px-3">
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
              <button
                type="submit"
                className="tab-btn-secondary py-2.5 px-5"
                disabled={backfillBusy || !washDate}
              >
                {backfillBusy ? "Running HSU…" : "Run Day-1 HSU Backfill"}
              </button>
            </div>
            {backfillNote && (
              <div className={"text-sm font-medium " + (backfillNote.ok ? "text-emerald-400" : "text-rose-400")}>
                {backfillNote.text}
              </div>
            )}
          </form>
        )}
      </section>

      {/* Fleet Site Switcher */}
      {fleet?.sites?.length > 0 && (
        <section className="bg-[#0F172A]/55 backdrop-blur-xl border border-white/15 rounded-2xl p-6 space-y-4">
          <h2 className="text-lg font-bold text-white flex items-center gap-2.5 m-0">
            <Layers className="w-5 h-5 text-sky-400" />
            Connected Fleet Sites ({fleet.total_sites})
          </h2>
          <div className="scroll mt-0">
            <table className="fleet text-sm">
              <thead>
                <tr>
                  <th>Site ID</th>
                  <th>City</th>
                  <th>Soiling Loss</th>
                  <th>Condition</th>
                  <th>Daily Loss</th>
                  <th>14-Day Net Gain</th>
                </tr>
              </thead>
              <tbody>
                {fleet.sites.map((s) => (
                  <tr key={s.site_id} aria-selected={s.site_id === site} onClick={() => choose(s.site_id)}>
                    <td>
                      <button type="button" className="text-sm font-semibold">
                        {s.site_id}
                      </button>
                    </td>
                    <td className="capitalize">{s.city}</td>
                    <td>{fmt(s.current_soiling_pct, 2)}%</td>
                    <td>{s.status_badge}</td>
                    <td className="red">{money(s.daily_revenue_loss_inr, 2)}</td>
                    <td className="green font-semibold">{money(s.estimated_net_savings_inr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Operator & Alert Contact */}
      <section className="bg-[#0F172A]/55 backdrop-blur-xl border border-white/15 rounded-2xl p-6 space-y-4">
        <div>
          <h2 className="text-lg font-bold text-white m-0">Operator &amp; Alert Contact</h2>
          <p className="text-sm text-slate-300 mt-1 mb-0">
            Primary on-site O&amp;M contact for wash dispatch and threshold alerts
          </p>
        </div>

        <form onSubmit={saveOperatorContact} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <label className="md:col-span-5 text-sm text-slate-200 flex flex-col gap-1.5">
            <span>Primary Operator Phone</span>
            <input
              type="tel"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="+91 7878137821"
              className="rounded-xl bg-slate-900/60 border border-white/15 px-3.5 py-2 text-sm text-white outline-none focus:border-[#F27457]"
            />
          </label>

          <label className="md:col-span-5 flex items-center gap-2.5 text-sm text-slate-200 pb-2 cursor-pointer">
            <input
              type="checkbox"
              checked={smsAlerts}
              onChange={(e) => setSmsAlerts(e.target.checked)}
              className="w-4 h-4 accent-[#F27457]"
            />
            <span>Wash Recommendation SMS/WhatsApp Alerts</span>
          </label>

          <div className="md:col-span-2 flex justify-end">
            <button
              type="submit"
              className="w-full md:w-auto px-4 py-2 rounded-xl bg-[#F27457] hover:bg-[#E06346] text-white font-bold text-sm border-0"
            >
              Save Contact
            </button>
          </div>
        </form>

        {contactSaved && (
          <p role="status" className="m-0 text-sm text-emerald-300 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            Operator contact saved ({contactPhone}).
          </p>
        )}
      </section>
    </div>
  );
}
