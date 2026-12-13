import { useRef, useState } from "react";
import {
  Sparkles,
  Download,
  Droplets,
  MessageCircle,
  Copy,
  Layers,
  History,
  Pencil,
  CalendarDays,
  X,
  Zap,
} from "lucide-react";
import { fmt, money, day, auditRows, exportAudit } from "./economics";
import { Details } from "./Charts";

function Outlook({ plan, cost }) {
  const [point, setPoint] = useState(null);
  const { rows, date } = plan;
  const max = Math.max(0.01, ...rows.map((r) => r.predicted_soiling_pct));
  return (
    <div
      className="outlook"
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") setPoint(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") setPoint(null);
      }}
    >
      <div className="flex items-center justify-between">
        <strong>14-day projection</strong>
        <span>Soiling loss (%)</span>
      </div>
      <div className="bars">
        {rows.map((r, i) => (
          <button
            key={r.date}
            className={
              r.date === date ? "wash" : r.forecast_rain_mm >= 5 ? "rain" : ""
            }
            onPointerEnter={() => setPoint(i)}
            onFocus={() => setPoint(i)}
            onClick={() => setPoint(i)}
            onBlur={() => setPoint(null)}
            aria-label={`${day(r.date, true)}, ${fmt(r.predicted_soiling_pct, 2)}% loss, cumulative ${money(r.cumulative_loss_inr, 2)}, ${r.forecast_rain_mm} mm rain, net ${money(r.net, 2)}, ROI ${fmt((r.net / cost) * 100, 2)}%`}
          >
            <i
              style={{
                height: `${Math.max(3, (100 * r.predicted_soiling_pct) / max)}%`,
              }}
            />
          </button>
        ))}
      </div>
      <div className="flex justify-between">
        {rows
          .filter((_, i) => [0, 4, 9, 13].includes(i))
          .map((r) => (
            <span key={r.date}>{day(r.date)}</span>
          ))}
      </div>
      {rows[point] && <Details row={rows[point]} cost={cost} />}
    </div>
  );
}
export function Recommendation({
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
}) {
  const dialog = useRef(null);
  const [message, setMessage] = useState({});
  const [pending, setPending] = useState(false);
  const [copy, setCopy] = useState("Copy message");
  const [kwhInput, setKwhInput] = useState("");
  const [kwhNote, setKwhNote] = useState(null);
  const [washDate, setWashDate] = useState(status?.last_wash_date || "2026-10-25");
  const [commYear, setCommYear] = useState(String(status?.commissioning_year || 2026));
  const [backfillNote, setBackfillNote] = useState(null);
  function show(next) {
    setMessage(next);
    setCopy("Copy message");
    dialog.current.showModal();
  }
  async function submitLastWashBackfill(e) {
    e.preventDefault();
    if (!washDate) return;
    if (demo) {
      show({
        title: "Demo telemetry",
        text: "Connect FastAPI to run Open-Meteo + pvlib.soiling.hsu backfill.",
      });
      return;
    }
    setPending(true);
    setBackfillNote(null);
    setKwhNote(null);
    try {
      const res = await request(`/api/plants/${encodeURIComponent(site)}/backfill-from-wash`, {
        last_wash_date: washDate,
        commissioning_year: Number(commYear) || 2026,
        system_scale: profile.scale,
      });
      setBackfillNote({
        ok: true,
        text: `HSU (${washDate}) → ${fmt(res.soiling_loss_pct, 2)}% loss · PR ${(res.effective_clean_baseline_pr * 100).toFixed(1)}%`,
      });
      void refresh();
    } catch {
      setBackfillNote({ ok: false, text: "HSU backfill failed. Verify date (YYYY-MM-DD) & FastAPI." });
    } finally {
      setPending(false);
    }
  }
  async function submitManualKwh(e) {
    e.preventDefault();
    const val = Number(kwhInput);
    if (!Number.isFinite(val) || val < 0) return;
    if (demo) {
      show({
        title: "Demo telemetry",
        text: "No kWh logged. Connect FastAPI to log today's generation.",
      });
      return;
    }
    setPending(true);
    setKwhNote(null);
    try {
      const res = await request(`/api/plants/${encodeURIComponent(site)}/manual-kwh`, {
        actual_kwh: val,
        system_scale: profile.scale,
      });
      setKwhNote({
        ok: true,
        text: `${fmt(val)} kWh logged → ${fmt(res.soiling_loss_pct, 2)}% loss (Baseline PR ${(res.clean_baseline_pr * 100).toFixed(1)}%)`,
      });
      setKwhInput("");
      void refresh();
    } catch {
      setKwhNote({ ok: false, text: "Failed to log today's kWh. Check FastAPI." });
    } finally {
      setPending(false);
    }
  }
  async function submit(wash) {
    const preview = `${demo ? "Demo · " : ""}SolarClean AI · ${site}\nSoiling loss: ${status.current_soiling_pct}%\n${plan.date ? "Wash on " + day(plan.date, true) : "Hold wash"} · Savings: ${money(plan.savings)}\nWash cost ${money(cost)} · Tariff ${money(tariff, 2)}/kWh`;
    if (demo) {
      show(
        wash
          ? {
              title: "Demo telemetry",
              text: "No wash recorded. Connect FastAPI to log an actual cleaning.",
            }
          : {
              title: "WhatsApp preview",
              text: "Demo only. No message sent.",
              preview,
            },
      );
      return;
    }
    setPending(true);
    try {
      const result = await request(
        wash ? `/api/plants/${encodeURIComponent(site)}/wash` : "/alerts/send",
        wash
          ? {
              notes: "Marked washed via SolarClean AI Dashboard",
            }
          : {
              site_id: site,
              channel: "whatsapp",
              cleaning_cost_inr: cost,
              tariff_inr_per_kwh: tariff,
              system_scale: profile.scale,
            },
      );
      if (wash) {
        setKwhNote(null);
        show({
          title: "Wash recorded",
          text: `${site} · ${result.cleaned_at}. Soiling reset to 0.0%; baseline PR (${(result.clean_baseline_pr * 100).toFixed(1)}%) will auto-recalibrate on next clean reading.`,
        });
        void refresh();
      } else
        show({
          title:
            result.status === "sent"
              ? "WhatsApp alert sent"
              : "WhatsApp preview",
          text:
            result.status === "sent"
              ? "Accepted by the messaging provider."
              : "Delivery not configured. Copy the message to send manually.",
          preview: result.message_preview || preview,
        });
    } catch {
      show({
        title: wash ? "Wash not confirmed" : "Alert not confirmed",
        text: wash
          ? "Check the audit log before retrying."
          : "Verify delivery before sending manually.",
        preview: wash ? null : preview,
      });
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="recommend">
      <h2>
        <Sparkles />
        AI wash recommendation
      </h2>
      <div className="decision grid grid-cols-2" aria-live="polite">
        <div>
          Recommended wash
          <strong className="gold">
            <CalendarDays />
            {plan.date ? day(plan.date) : "Hold"}
          </strong>
        </div>
        <div>
          14-day net savings
          <strong className="green">{money(plan.savings)}</strong>
        </div>
      </div>
      <p>{plan.reason}</p>
      <div className="grid grid-cols-2 gap-3">
        {["cost", "tariff"].map((key) => (
          <label key={key}>
            {key === "cost" ? "Wash cost" : "Tariff / kWh"}
            <span className="edit">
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
              <Pencil />
            </span>
          </label>
        ))}
      </div>
      {(changed || !valid) && (
        <div className="flex items-center justify-between gold">
          {valid ? "What-if · not saved" : "Enter positive values within range"}
          <button onClick={() => setDraft({})}>Reset</button>
        </div>
      )}
      <Outlook plan={plan} cost={valid ? cost : profile.cost} />
      <form className="wash-backfill" onSubmit={submitLastWashBackfill}>
        <div className="wash-backfill-row grid grid-cols-[1fr_76px_auto] gap-1.5 items-end">
          <label>
            Last wash date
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
          <button
            type="submit"
            className="quick-kwh-btn"
            disabled={busy || pending || !washDate}
            title="Fetch Open-Meteo PM10, PM2.5 & rain since last wash and run pvlib HSU + XGBoost"
          >
            Backfill HSU
          </button>
        </div>
        {backfillNote && (
          <div className={"quick-kwh-note " + (backfillNote.ok ? "green" : "red")}>
            {backfillNote.text}
          </div>
        )}
      </form>
      <div className="actions grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-2 items-center">
        <button
          className="primary"
          disabled={busy || pending}
          onClick={() =>
            show({
              title: "Log wash?",
              text: `Reset days since wash to 0 and soiling to 0.0% for ${site}? Clean baseline PR will auto-recalibrate on the next clean daytime entry.`,
              wash: true,
            })
          }
        >
          <Droplets />
          Log Wash
        </button>
        <form className="quick-kwh flex items-center gap-1.5" onSubmit={submitManualKwh}>
          <label className="quick-kwh-box edit" title="Quick Log Today's kWh">
            <Zap />
            <input
              type="number"
              min="0"
              step="any"
              placeholder="Today's kWh"
              aria-label="Quick Log Today's kWh"
              value={kwhInput}
              onChange={(e) => setKwhInput(e.target.value)}
            />
            <span className="quick-kwh-unit">kWh</span>
          </label>
          <button
            type="submit"
            className="quick-kwh-btn"
            disabled={busy || pending || kwhInput === "" || Number(kwhInput) < 0}
          >
            Log kWh
          </button>
        </form>
      </div>
      {kwhNote && (
        <div className={"quick-kwh-note " + (kwhNote.ok ? "green" : "red")}>
          {kwhNote.text}
        </div>
      )}
      <button
        className="whatsapp w-full mt-2"
        disabled={busy || pending || !valid}
        onClick={() =>
          show({
            title: "Send WhatsApp alert?",
            text: `${site} · ${changed ? "What-if values" : "Plant defaults"}: ${money(cost)} per wash, ${money(tariff, 2)}/kWh.`,
            alert: true,
          })
        }
      >
        <MessageCircle />
        Send WhatsApp alert
      </button>
      <dialog
        ref={dialog}
        aria-labelledby="confirmation"
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
      >
        <div className="flex justify-between gap-3">
          <h2 id="confirmation">{message.title}</h2>
          <button
            disabled={pending}
            aria-label="Close"
            onClick={() => dialog.current.close()}
          >
            <X />
          </button>
        </div>
        <p>{message.text}</p>
        {message.preview && (
          <>
            <pre>{message.preview}</pre>
            <button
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
        {(message.wash || message.alert) && (
          <button
            className="primary"
            disabled={pending}
            onClick={() => submit(!!message.wash)}
          >
            {pending
              ? "Working…"
              : message.wash
                ? "Confirm wash"
                : "Confirm alert"}
          </button>
        )}
      </dialog>
    </section>
  );
}
export function Records({ history, fleet, site, demo, choose }) {
  const rows = history ? auditRows(history) : [];
  return (
    <>
      <section className="records">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2>
            <History />
            O&amp;M Maintenance &amp; Wash Audit Log
          </h2>
          <button
            disabled={!rows.length}
            onClick={() => exportAudit(rows, site, demo)}
          >
            <Download />
            Export CSV
          </button>
        </div>
        {rows.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Wash timestamp</th>
                  <th>Soiling reset</th>
                  <th>Daily revenue loss</th>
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
          <p>
            {history
              ? "No wash events recorded."
              : "History unavailable. Sync to retry."}
          </p>
        )}
      </section>
      <section className="records">
        <h2>
          <Layers />
          Fleet comparison
        </h2>
        <p>
          {fleet.total_sites} sites · {fleet.action_needed_count} urgent ·{" "}
          {money(fleet.fleet_daily_loss_inr)} lost daily ·{" "}
          {money(fleet.fleet_14d_potential_savings_inr)} recoverable in 14 days
        </p>
        <div className="scroll">
          <table className="fleet">
            <thead>
              <tr>
                {[
                  "Site ID",
                  "Region",
                  "Soiling loss",
                  "Condition",
                  "Daily loss",
                  "Wash schedule",
                  "14-day net gain",
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {fleet.sites.map((s) => (
                <tr
                  key={s.site_id}
                  aria-selected={s.site_id === site}
                  onClick={() => choose(s.site_id)}
                >
                  <td>
                    <button>{s.site_id}</button>
                  </td>
                  <td className="capitalize">{s.city}</td>
                  <td>{fmt(s.current_soiling_pct, 2)}%</td>
                  <td>{s.status_badge}</td>
                  <td className="red">{money(s.daily_revenue_loss_inr, 2)}</td>
                  <td>{s.recommendation}</td>
                  <td className="green">
                    {money(s.estimated_net_savings_inr)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
