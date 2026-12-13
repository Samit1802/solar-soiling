import { utility, project, day } from "./economics";

// Development only. No simulated record is ever submitted to FastAPI.
export function preview(site, { cost, scale }) {
  const stamp = (i) =>
    new Date(Date.UTC(2026, 11, 13 + i)).toISOString().slice(0, 10);
  const sites = [utility, "surat_site_01", "bhopal_site_01"].map(
    (site_id, i) => {
      const current_soiling_pct = [8.42, 3.21, 10.57][i];
      const daily_economics = Array.from({ length: 14 }, (_, j) => {
        const pct = current_soiling_pct + j * 0.34;
        return {
          date: stamp(j + 1),
          predicted_soiling_pct: pct,
          forecast_rain_mm: j === 9 ? 1.4 : 0,
          predicted_lost_kwh: (scale * 26.04 * pct) / 100,
        };
      });
      const rec = project(daily_economics, cost, 6.5);
      return {
        site_id,
        city: ["Jodhpur", "Surat", "Bhopal"][i],
        current_soiling_pct,
        status_badge: ["Moderate", "Clean", "Action Needed"][i],
        latest_pm10_ugm3: [146, 84, 172][i],
        latest_dust_ugm3: 57 + i,
        soiling_ratio: 1 - current_soiling_pct / 100,
        daily_revenue_loss_inr:
          (scale * 26.04 * 6.5 * current_soiling_pct) / 100,
        recommendation: rec.date ? day(rec.date) : "Hold",
        estimated_net_savings_inr: rec.savings,
        daily_economics,
        recommended_date: rec.date,
        reason: rec.reason,
      };
    },
  );
  const active = sites.find((s) => s.site_id === site) ?? sites[0];
  const daily = [
    62, 82, 70, 104, 96, 133, 112, 155, 139, 116, 157, 132, 169, 146,
  ].map((p, i) => ({
    date: stamp(i - 13),
    avg_pm10: (p * active.latest_pm10_ugm3) / 146,
    soiling_pct:
      ([
        0.2, 0.8, 1.6, 1.85, 2.9, 3.1, 3.95, 4.6, 4.9, 5.7, 6.8, 7.45, 7.62,
        8.42,
      ][i] *
        active.current_soiling_pct) /
      8.42,
    was_washed: i === 0,
    rain_mm: 0,
  }));
  const intraday = [
    0, 0, 0, 0, 0, 0, 0, 126, 552, 1120, 1650, 2240, 2490, 2670, 2400, 1940,
    1380, 680, 120, 0, 0, 0, 0, 0,
  ].map((p, i) => {
    const clean_kw = (p * scale) / 600;
    const actual_kw =
      clean_kw * (active.soiling_ratio - [0, 0.02, 0, 0.05, 0.01][i % 5]);
    return {
      time: String(i).padStart(2, "0") + ":00",
      clean_kw,
      actual_kw,
      lost_kw: clean_kw - actual_kw,
      ghi: p / 3,
    };
  });
  const last_updated = stamp(0) + "T23:00:00";
  return {
    demo: true,
    site: active.site_id,
    fleet: {
      sites,
      total_sites: 3,
      action_needed_count: 1,
      fleet_daily_loss_inr: sites.reduce(
        (a, b) => a + b.daily_revenue_loss_inr,
        0,
      ),
      fleet_14d_potential_savings_inr: sites.reduce(
        (a, b) => a + b.estimated_net_savings_inr,
        0,
      ),
    },
    status: {
      ...active,
      clean_baseline_pr: 0.86,
      commissioning_year: 2026,
      last_wash_date: "2026-10-25",
      last_updated,
      last_24h_actual_kwh: intraday.reduce((a, b) => a + b.actual_kw, 0),
      last_24h_lost_kwh: active.daily_revenue_loss_inr / 6.5,
    },
    forecast: { model_source: "physics_state_forecaster" },
    rec: active,
    history: {
      latest_timestamp: last_updated,
      intraday,
      daily,
      cleaning_events: [-13, -32, -50].map((i, j) => ({
        id: j,
        cleaned_at: stamp(i) + "T06:30:00",
        notes: "Scheduled array wash",
        daily_revenue_loss_inr: ([4830, 5214, 3980][j] * scale) / 600,
      })),
    },
  };
}
