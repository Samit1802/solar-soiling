export const utility = "utility_3mw_plant_01";
export const profiles = {
  rooftop: { label: "5 kW Rooftop", scale: 1, cost: 500 },
  commercial: { label: "50 kW Commercial", scale: 10, cost: 1500 },
  utility: { label: "3 MW Utility Plant", scale: 600, cost: 15000 },
};
export const fmt = (v, n = 0) =>
  v == null
    ? "—"
    : Number(v).toLocaleString("en-IN", {
        minimumFractionDigits: n,
        maximumFractionDigits: n,
      });
export const money = (v, n = 0) =>
  v == null ? "Unavailable" : `${v < 0 ? "−" : ""}₹${fmt(Math.abs(v), n)}`;
export const day = (d, full = false) =>
  new Date(d.slice(0, 10) + "T00:00:00").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(full ? { year: "numeric" } : {}),
  });
export function project(days, cost, tariff, baseline) {
  // Match FastAPI's cumulative threshold and four-day rain veto.
  const losses = days.map((d) => d.predicted_lost_kwh * tariff);
  let cumulative = 0;
  const rows = days.map((d, i) => {
    cumulative += losses[i];
    const net = losses.slice(i).reduce((a, b) => a + b, 0) - cost;
    return {
      ...d,
      daily_loss_inr: losses[i],
      cumulative_loss_inr: cumulative,
      net,
      rainWindow: days
        .slice(i, i + 4)
        .reduce((s, r) => s + Number(r.forecast_rain_mm), 0),
    };
  });
  const wash = rows.find(
    (r) => r.cumulative_loss_inr >= cost && r.rainWindow < 5,
  );
  const breakevenRow = rows.find((r) => r.cumulative_loss_inr >= cost);
  const breakevenDate = baseline?.breakeven_date ?? breakevenRow?.date ?? null;
  const date = baseline ? baseline.recommended_date : wash?.date;
  const savings =
    baseline?.estimated_net_savings_inr ?? Math.max(0, wash?.net ?? 0);
  const reason =
    baseline?.reason ||
    (wash
      ? "Projected loss covers the wash cost with less than 5 mm of rain expected over four days."
      : cumulative < cost
        ? "Projected losses stay below the wash cost."
        : "Forecast rain may clean the array. Hold off on a paid wash.");
  return {
    rows,
    date,
    breakevenDate,
    washCostInr: baseline?.wash_cost_inr ?? cost,
    cumulativeLossInr: baseline?.cumulative_loss_inr ?? cumulative,
    savings,
    reason,
  };
}
export function hourly(history) {
  if (!history?.latest_timestamp) return [];
  let date = new Date(history.latest_timestamp.slice(0, 10) + "T00:00:00Z");
  let time = history.latest_timestamp.slice(11, 16);
  return [...history.intraday]
    .reverse()
    .map((r) => {
      if (r.time > time) date.setUTCDate(date.getUTCDate() - 1);
      time = r.time;
      const stamp = r.date || date.toISOString().slice(0, 10);
      return {
        ...r,
        date: stamp,
        avg_pm10: history.daily.find((d) => d.date === stamp)?.avg_pm10,
      };
    })
    .reverse();
}
export function auditRows(history) {
  return history.cleaning_events.map((e) => ({
    ...e,
    reset: e.reset_pct ?? 0.2,
    loss:
      e.daily_revenue_loss_inr ??
      history.daily.find((d) => d.date === e.cleaned_at.slice(0, 10))
        ?.daily_revenue_loss_inr,
  }));
}
export function exportAudit(rows, site, demo) {
  const escape = (v) =>
    '"' +
    String(v)
      .replace(/^([\s]*[=+@-])/, "'$1")
      .replaceAll('"', '""') +
    '"';
  const csv = [
    [
      "Site ID",
      "Wash timestamp",
      "Reset (%)",
      "Daily revenue loss (INR)",
      "Notes",
    ],
    ...rows.map((r) => [
      site,
      r.cleaned_at,
      r.reset,
      r.loss ?? "Unavailable",
      r.notes,
    ]),
  ]
    .map((r) => r.map(escape).join(","))
    .join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }),
  );
  link.download = `${demo ? "demo-" : ""}${site}-wash-audit.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
