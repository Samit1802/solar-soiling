import { useEffect, useRef, useState } from "react";
import {
  Calculator,
  CalendarClock,
  Download,
  MessageCircle,
  Copy,
  Layers,
  History,
  X,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  PhoneCall,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { fmt, money, day, auditRows, exportAudit, profiles } from "./economics";
import { ScrollRevealCard } from "./ScrollReveal";
import { useInViewOnce } from "./useInViewOnce";

const INVERTER_OFFSETS = [
  { id: "INV-01", delta: -0.3 },
  { id: "INV-02", delta: 0.1 },
  { id: "INV-03", delta: -0.1 },
  { id: "INV-04", delta: 0.3 },
  { id: "INV-05", delta: 0.0 },
  { id: "INV-06", delta: 0.2 },
];

function useCountUp(target, duration = 1150) {
  const reduced =
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [value, setValue] = useState(() => (reduced ? target : 0));

  useEffect(() => {
    if (reduced) return undefined;
    let raf = 0;
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(target * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, duration]);

  return reduced ? target : value;
}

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
  const [roiRef, roiInView] = useInViewOnce({ threshold: 0.4 });
  const [message, setMessage] = useState({});
  const [pending, setPending] = useState(false);
  const [copy, setCopy] = useState("Copy message");

  const netProfit = plan?.date
    ? Number(plan?.savings || 0)
    : Number(rec?.projected_14d_uncleaned_loss_inr || 0) - Number(cost || 0);
  const netAnimated = useCountUp(netProfit, 1250);
  const netDisplay = netProfit >= 0 ? Math.max(0, netAnimated) : -Math.abs(netAnimated);
  const recoverable = plan?.date
    ? Number(cost || 0) + netProfit
    : Number(rec?.projected_14d_uncleaned_loss_inr || 0);

  const totalBar = Math.max(1, Number(cost || 0) + Math.max(0, recoverable));
  const costRatioPct = Math.min(82, Math.max(14, Math.round((Number(cost || 0) / totalBar) * 100)));

  let roiSummary = "Holding wash — projected 14-day dust loss stays below the wash cost.";
  if (plan?.date && netProfit > 0) {
    const refStr = status?.last_updated?.slice(0, 10) || plan.rows?.[0]?.date || plan.date;
    const daysAway = Math.max(
      0,
      Math.round((new Date(plan.date + "T00:00:00") - new Date(refStr + "T00:00:00")) / 86400000),
    );
    roiSummary = `Highly recommended — net gain unlocked after ${
      daysAway === 0 ? "today" : `${daysAway} day${daysAway === 1 ? "" : "s"}`
    }.`;
  }

  async function sendAlert() {
    const preview = `${demo ? "Demo · " : ""}Solglint · ${site}\nSoiling loss: ${status.current_soiling_pct}%\n${plan.date ? "Wash on " + day(plan.date, true) : "Hold wash"} · Net Profit: ${money(netProfit)}\nWash cost ${money(cost)} · Tariff ${money(tariff, 2)}/kWh`;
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
    <section className="da-card da-panel ov2-rise" style={{ animationDelay: "180ms" }}>
      <div className="da-card-head">
        <div>
          <h2 className="da-card-title">
            <span className="da-iconbox">
              <Calculator className="w-5 h-5" />
            </span>
            Wash ROI calculator
          </h2>
          <p className="da-card-sub">14-day wash cost vs. recovered generation revenue</p>
        </div>
        <div className="da-roi-net">
          <span className="da-roi-net-label">Net profit</span>
          <span className={"da-roi-net-val " + (netProfit >= 0 ? "is-pos" : "is-neg")}>
            {netProfit >= 0 ? "+" : ""}
            {money(netDisplay)}
          </span>
        </div>
      </div>

      <div ref={roiRef} className={`da-roi-barwrap ${roiInView ? "is-in" : ""}`}>
        <div className="da-roi-amounts">
          <span>
            Wash cost <b className="da-amber">{money(cost)}</b>
          </span>
          <span>
            Recovered revenue <b className="da-green">{money(recoverable)}</b>
          </span>
        </div>
        <div className="da-roi-bar" aria-hidden="true">
          <div className="da-roi-cost" style={{ width: `${costRatioPct}%` }} />
          <div className="da-roi-benefit" />
        </div>
        <div className="da-roi-scale" aria-hidden="true">
          <span>Cost</span>
          <span>Recovered</span>
        </div>
      </div>

      <div className="da-roi-foot">
        <div className={"da-verdict " + (netProfit > 0 ? "is-go" : "is-hold")}>
          <CheckCircle2 className="w-4 h-4" />
          <span>{roiSummary}</span>
        </div>
        <button
          type="button"
          className="da-btn-wa"
          disabled={busy || pending || !valid}
          onClick={sendAlert}
        >
          <MessageCircle className="w-4 h-4" />
          Send WhatsApp alert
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
          <h2 id="alert-dialog-title" className="da-dialog-title">{message.title}</h2>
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
            <pre className="da-pre">{message.preview}</pre>
            <button
              type="button"
              className="ov2-btn-ghost da-btn-sm"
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
  const [invGridRef, invGridInView] = useInViewOnce({ threshold: 0.18 });
  const [manualRef, manualInView] = useInViewOnce({ threshold: 0.2 });
  const [auditRef, auditInView] = useInViewOnce({ threshold: 0.15 });
  const rows = history ? auditRows(history) : [];
  const fleetAvg = Number(status?.current_soiling_pct || 0);
  const apiInverters = Array.isArray(status?.inverters) && status.inverters.length > 0
    ? status.inverters
    : null;
  const inverters = apiInverters
    ? apiInverters.map((inv) => ({
        id: inv.inverter_id,
        pct: Number(inv.soiling_pct ?? 0),
        devPct: Number(inv.deviation_from_median_pct ?? 0),
        status: inv.status || "NORMAL",
        excluded: Boolean(inv.excluded_from_soiling),
        measuredKw: Number(inv.measured_kw ?? 0),
      }))
    : INVERTER_OFFSETS.map((inv) => {
        const val = Math.max(0, Number((fleetAvg + inv.delta).toFixed(2)));
        return {
          id: inv.id,
          pct: val,
          devPct: Number((-inv.delta).toFixed(2)),
          status: "NORMAL",
          excluded: false,
          measuredKw: 0,
        };
      });
  const outlierCount = Number(status?.outlier_count || inverters.filter((i) => i.excluded).length);
  const maxBar = Math.max(8, fleetAvg * 1.4, ...inverters.map((i) => i.pct));

  return (
    <div className="da-stack">
      <header className="da-head ov2-rise">
        <div className="da-head-eyebrow">
          <span className="ov2-live">
            <i aria-hidden="true" /> Fleet health
          </span>
          <span className="da-head-eyebrowtext">6 string inverters · 500 kW each</span>
        </div>
        <h1 className="da-head-title">
          Inverter drift &amp; <span className="da-grad">wash audit trail</span>
        </h1>
        <p className="da-head-sub">
          String-group soiling variance and recorded cleaning resets across the Jodhpur 3 MW array.
        </p>
        <div className="da-head-chips">
          <span className="da-chip">
            <Cpu className="w-3.5 h-3.5" />6 string inverters · 500 kW each
          </span>
          <span className="da-chip">
            Fleet avg soiling <b>{fmt(fleetAvg, 2)}%</b>
          </span>
        </div>
      </header>

      <ScrollRevealCard delay={0}>
        <section className="da-card da-panel">
          <div className="da-card-head">
            <div>
              <h2 className="da-card-title">
                <span className="da-iconbox">
                  <Cpu className="w-5 h-5" />
                </span>
                Inverter-level drift
              </h2>
              <p className="da-card-sub">
                String-group soiling relative to the fleet average ({fmt(fleetAvg, 2)}%)
              </p>
            </div>
            <span className={outlierCount > 0 ? "ov2-pill ov2-pill-hot" : "ov2-pill ov2-pill-calm"}>
              <i aria-hidden="true" />
              {outlierCount > 0
                ? `${outlierCount} flagged · excluded`
                : `Fleet median ${fmt(fleetAvg, 2)}%`}
            </span>
          </div>

          <div ref={invGridRef} className={`da-inv-grid ${invGridInView ? "is-in" : ""}`}>
            {inverters.map((inv, idx) => {
              const widthPct =
                inv.status === "OFFLINE"
                  ? 4
                  : Math.min(100, Math.max(6, (inv.pct / maxBar) * 100));
              const isFlagged = inv.excluded;
              const isOffline = inv.status === "OFFLINE";
              const pillCls = isOffline
                ? "ov2-pill ov2-pill-muted"
                : isFlagged
                  ? "ov2-pill ov2-pill-hot"
                  : "ov2-pill ov2-pill-calm";
              const pillLabel = isOffline
                ? "OFFLINE"
                : isFlagged
                  ? "LIKELY FAULT / SHADING"
                  : "NORMAL";
              return (
                <div
                  key={inv.id}
                  className={
                    "da-inv" +
                    (isOffline ? " is-offline" : isFlagged ? " is-hot" : "")
                  }
                  style={{ "--sp-i": idx, "--kt-i": idx }}
                >
                  <span className="da-inv-ghost" aria-hidden="true">
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  <div className="da-inv-top">
                    <span className="da-inv-id">
                      <i aria-hidden="true" />
                      {inv.id}
                    </span>
                    <span className="da-inv-valwrap">
                      <span className={pillCls}>
                        {isFlagged && !isOffline && <AlertTriangle className="w-3 h-3" />}
                        {pillLabel}
                      </span>
                      <span className="da-inv-val">
                        {isOffline ? "0.0" : fmt(inv.pct, 2)}
                        <small>{isOffline ? "kW" : "% soiling"}</small>
                      </span>
                    </span>
                  </div>
                  <div className="da-inv-track" aria-hidden="true">
                    <div
                      className={
                        "da-inv-fill" +
                        (isOffline ? " is-offline" : isFlagged ? " is-hot" : "")
                      }
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                  <div className="da-inv-foot">
                    <span className={inv.excluded ? "da-inv-excluded" : ""}>
                      {inv.excluded ? "Excluded from soiling" : "Healthy fleet baseline"}
                    </span>
                    <b>
                      {inv.devPct >= 0 ? "+" : ""}
                      {fmt(inv.devPct, 1)}% vs median
                    </b>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </ScrollRevealCard>

      {manualLogs.length > 0 && (
        <ScrollRevealCard delay={80}>
          <section className="da-card da-panel">
            <h2 className="da-card-title">
              <span className="da-iconbox">
                <History className="w-5 h-5" />
              </span>
              Recent manual kWh entries
            </h2>
            <div ref={manualRef} className={`da-tablewrap kt-rows ${manualInView ? "is-in" : ""}`}>
              <table className="da-table">
                <thead>
                  <tr>
                    <th>Logged time</th>
                    <th>Actual generation</th>
                    <th>Calculated loss</th>
                    <th>Effective baseline PR</th>
                  </tr>
                </thead>
                <tbody>
                  {manualLogs.map((m, idx) => (
                    <tr key={idx} style={{ "--kt-i": idx }}>
                      <td className="da-num">{m.time}</td>
                      <td className="da-num da-strong">{fmt(m.kwh)} kWh</td>
                      <td className="da-num da-hot">{fmt(m.lossPct, 2)}%</td>
                      <td className="da-num">{(m.pr * 100).toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </ScrollRevealCard>
      )}

      <ScrollRevealCard delay={160}>
        <section className="da-card da-panel">
          <div className="da-card-head">
            <div>
              <h2 className="da-card-title">
                <span className="da-iconbox">
                  <History className="w-5 h-5" />
                </span>
                Wash event audit log
              </h2>
              <p className="da-card-sub">Recorded array cleanings and soiling baseline resets</p>
            </div>
            <button
              type="button"
              className="ov2-btn-ghost da-btn-sm"
              disabled={!rows.length}
              onClick={() => exportAudit(rows, site, demo)}
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
          </div>

          {rows.length ? (
            <div ref={auditRef} className={`da-tablewrap kt-rows ${auditInView ? "is-in" : ""}`}>
              <table className="da-table">
                <thead>
                  <tr>
                    <th>Wash timestamp</th>
                    <th>Soiling reset</th>
                    <th>Daily revenue loss</th>
                    <th>Notes</th>
                    {!demo && onDeleteWash && <th className="da-th-r">Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, idx) => (
                    <tr key={r.id} style={{ "--kt-i": idx }}>
                      <td className="da-num">{r.cleaned_at.replace("T", " ")}</td>
                      <td>
                        <span className="ov2-pill ov2-pill-calm">{r.reset}%</span>
                      </td>
                      <td className="da-num">{money(r.loss, 2)}</td>
                      <td className="da-notes">{r.notes}</td>
                      {!demo && onDeleteWash && (
                        <td className="da-td-r">
                          {confirmDeleteId === r.id ? (
                            <span className="da-delconfirm">
                              <button
                                type="button"
                                className="da-btn-danger-sm"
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
                                className="ov2-btn-ghost da-btn-xs"
                                disabled={deleteBusy}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="da-iconbtn-danger"
                              aria-label={`Delete wash event ${r.cleaned_at}`}
                              title="Delete wash event"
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
            <p className="da-empty">
              {history ? "No wash events recorded yet." : "History unavailable. Sync to retry."}
            </p>
          )}
        </section>
      </ScrollRevealCard>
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
  const [fleetRef, fleetInView] = useInViewOnce({ threshold: 0.15 });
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
    <div className="da-stack">
      <header className="da-head ov2-rise">
        <div className="da-head-eyebrow">
          <span className="ov2-live">
            <i aria-hidden="true" /> Configuration
          </span>
          <span className="da-head-eyebrowtext">{site}</span>
        </div>
        <h1 className="da-head-title">
          Plant calibration &amp; <span className="da-grad">operator alerts</span>
        </h1>
        <p className="da-head-sub">
          System scale, wash-cost economics, Day-1 HSU backfill, and primary O&amp;M contact settings.
        </p>
        <div className="da-head-chips">
          <span className="da-chip">
            Site <b>{site ?? "utility_3mw_plant_01"}</b>
          </span>
          <span className="da-chip">
            Tariff <b>₹{fmt(tariff ?? 6.5, 1)}/kWh</b>
          </span>
          <span className="da-chip">
            Wash cost <b>{money(cost ?? profile?.cost ?? 15000)}</b>
          </span>
        </div>
      </header>

      <section className="da-card da-panel ov2-rise" style={{ animationDelay: "80ms" }}>
        <div className="da-card-head">
          <div>
            <h2 className="da-card-title">
              <span className="da-iconbox">
                <SlidersHorizontal className="w-5 h-5" />
              </span>
              Plant configuration &amp; economics
            </h2>
            <p className="da-card-sub">
              Capacity profile, tariff, wash cost, baseline PR — or connect a new inverter site
            </p>
          </div>
          <button type="button" className="ov2-btn-primary da-btn-sm" onClick={onOpenConnect}>
            <Plus className="w-4 h-4" />
            Connect plant
          </button>
        </div>

        <div className="da-formgrid">
          <label className="da-fieldwrap">
            <span className="da-fieldlabel">
              Plant capacity profile <em>{capacityMw}</em>
            </span>
            <select
              aria-label="Plant capacity profile"
              className="da-select"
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

          <label className="da-fieldwrap">
            <span className="da-fieldlabel">Tariff (₹ / kWh)</span>
            <span className="da-field">
              <span className="da-fieldcur">₹</span>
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

          <label className="da-fieldwrap">
            <span className="da-fieldlabel">Wash cost (₹ / wash)</span>
            <span className="da-field">
              <span className="da-fieldcur">₹</span>
              <input
                type="number"
                min="1"
                max="1000000000"
                step="any"
                aria-label="Wash cost"
                value={draft?.cost ?? status?.wash_cost_inr ?? profile?.cost ?? 15000}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setDraft({ ...draft, cost: nextVal });
                }}
                onBlur={async (e) => {
                  const num = Number(e.target.value);
                  if (!demo && Number.isFinite(num) && num > 0 && num <= 1e9) {
                    try {
                      await request(
                        `/api/plants/${encodeURIComponent(site)}/wash-cost`,
                        { wash_cost_inr: num },
                        "PATCH",
                      );
                      void refresh();
                    } catch {
                      // Keep client-side draft active even if persist fails
                    }
                  }
                }}
              />
            </span>
          </label>

          <div className="da-fieldwrap">
            <span className="da-fieldlabel">Effective baseline PR</span>
            <div className="da-stat-tile">
              {((status?.clean_baseline_pr || 0.86) * 100).toFixed(1)}%
              <small>({status?.commissioning_year || 2026})</small>
            </div>
          </div>
        </div>

        {(changed || !valid) && (
          <div className="da-notice">
            <span>
              {valid
                ? "Custom tariff / wash cost active for ROI calculations."
                : "Enter positive numbers within range."}
            </span>
            <button
              type="button"
              className="ov2-btn-ghost da-btn-sm"
              onClick={async () => {
                setDraft({});
                if (!demo && profile?.cost) {
                  try {
                    await request(
                      `/api/plants/${encodeURIComponent(site)}/wash-cost`,
                      { wash_cost_inr: profile.cost },
                      "PATCH",
                    );
                    void refresh();
                  } catch {
                    // Ignore reset persist failure
                  }
                }
              }}
            >
              Reset defaults
            </button>
          </div>
        )}

        {!demo && (
          <form onSubmit={runDay1Backfill} className="da-subpanel">
            <div className="da-subpanel-title">
              <CalendarClock className="w-4 h-4" />
              Day-1 last wash backfill
              <small>Open-Meteo · pvlib HSU · XGBoost</small>
            </div>
            <div className="da-backfillgrid">
              <label className="da-fieldwrap">
                <span className="da-fieldlabel">Last wash date</span>
                <span className="da-field">
                  <input
                    type="date"
                    aria-label="Last Wash Date"
                    value={washDate}
                    max="2026-12-31"
                    onChange={(e) => setWashDate(e.target.value)}
                  />
                </span>
              </label>
              <label className="da-fieldwrap">
                <span className="da-fieldlabel">Commissioned</span>
                <span className="da-field">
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
                className="ov2-btn-primary da-btn-sm"
                disabled={backfillBusy || !washDate}
              >
                {backfillBusy ? "Running HSU…" : "Run Day-1 HSU backfill"}
              </button>
            </div>
            {backfillNote && (
              <p className={"da-note " + (backfillNote.ok ? "is-ok" : "is-err")} aria-live="polite">
                {backfillNote.text}
              </p>
            )}
          </form>
        )}
      </section>

      {fleet?.sites?.length > 0 && (
        <section className="da-card da-panel ov2-rise" style={{ animationDelay: "160ms" }}>
          <h2 className="da-card-title">
            <span className="da-iconbox">
              <Layers className="w-5 h-5" />
            </span>
            Connected fleet sites
            <span className="da-count">{fleet.total_sites}</span>
          </h2>
          <div ref={fleetRef} className={`da-tablewrap kt-rows ${fleetInView ? "is-in" : ""}`}>
            <table className="da-table fleet-table">
              <thead>
                <tr>
                  <th>Site ID</th>
                  <th>City</th>
                  <th>Soiling loss</th>
                  <th>Condition</th>
                  <th>Daily loss</th>
                  <th>14-day net gain</th>
                </tr>
              </thead>
              <tbody>
                {fleet.sites.map((s, idx) => {
                  const badgeCls = /action/i.test(s.status_badge || "")
                    ? "ov2-pill-hot"
                    : /clean/i.test(s.status_badge || "")
                      ? "ov2-pill-calm"
                      : "ov2-pill-amber";
                  return (
                    <tr key={s.site_id} style={{ "--kt-i": idx }} aria-selected={s.site_id === site} onClick={() => choose(s.site_id)}>
                      <td>
                        <button type="button" className="da-sitebtn">
                          {s.site_id}
                        </button>
                      </td>
                      <td className="capitalize">{s.city}</td>
                      <td className="da-num">{fmt(s.current_soiling_pct, 2)}%</td>
                      <td>
                        <span className={"ov2-pill " + badgeCls}>
                          <i aria-hidden="true" />
                          {s.status_badge}
                        </span>
                      </td>
                      <td className="da-num da-hot">{money(s.daily_revenue_loss_inr, 2)}</td>
                      <td className="da-num da-green">{money(s.estimated_net_savings_inr)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="da-hint">Select a row to switch the dashboard to that site.</p>
        </section>
      )}

      <section className="da-card da-panel ov2-rise" style={{ animationDelay: "240ms" }}>
        <div>
          <h2 className="da-card-title">
            <span className="da-iconbox">
              <PhoneCall className="w-5 h-5" />
            </span>
            Operator &amp; alert contact
          </h2>
          <p className="da-card-sub">
            Primary on-site O&amp;M contact for wash dispatch and break-even alerts
          </p>
        </div>

        <form onSubmit={saveOperatorContact} className="da-contactgrid">
          <label className="da-fieldwrap">
            <span className="da-fieldlabel">Primary operator phone</span>
            <span className="da-field">
              <input
                type="tel"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="+91 7878137821"
                aria-label="Primary operator phone"
              />
            </span>
          </label>

          <label className="da-checkrow">
            <input
              type="checkbox"
              className="da-check"
              checked={smsAlerts}
              onChange={(e) => setSmsAlerts(e.target.checked)}
            />
            <span>Wash recommendation SMS / WhatsApp alerts</span>
          </label>

          <button type="submit" className="ov2-btn-primary da-btn-sm">
            Save contact
          </button>
        </form>

        {contactSaved && (
          <p role="status" className="da-saved">
            <CheckCircle2 className="w-4 h-4" />
            Operator contact saved ({contactPhone}).
          </p>
        )}
      </section>
    </div>
  );
}
