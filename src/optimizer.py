import os
import numpy as np
import pandas as pd


def simulate_cleaning_strategy(
    df_city,
    cleaning_cost_inr=500.0,
    tariff_inr_per_kwh=6.5,
    rain_lookahead_days=4,
    rain_wash_threshold_mm=5.0,
    loss_trigger_pct=0.08,
    use_predicted=False,
):
    """
    Compares three maintenance policies over a city's timeline:
      1. Never Clean (rely purely on natural rainfall)
      2. Fixed Schedule (clean every 30 days regardless of weather)
      3. Smart Economic Optimizer (clean when projected energy loss justifies cost
         AND no >=5mm rain is forecasted in the next N days)
    """
    df = df_city.copy()
    loss_col = "predicted_soiling_loss" if use_predicted and "predicted_soiling_loss" in df.columns else "soiling_loss"

    # Aggregate hourly data to daily resolution for cleaning decisions
    daily = df.resample("D").agg(
        clean_kwh=("clean_power_kw", "sum"),
        precip_mm=("precipitation", "sum"),
        raw_soiling_loss=(loss_col, "mean"),
    )

    n_days = len(daily)
    clean_kwh = daily["clean_kwh"].to_numpy()
    precip = daily["precip_mm"].to_numpy()
    raw_loss = daily["raw_soiling_loss"].to_numpy()

    # Estimate daily new dust accumulation rate from the uncleaned curve
    daily_delta_loss = np.diff(raw_loss, prepend=raw_loss[0])
    daily_delta_loss = np.clip(daily_delta_loss, 0.0, 0.05)

    # --- Policy 1: Never Clean (Rain Only) ---
    never_soiled_kwh = clean_kwh * (1.0 - raw_loss)
    never_rev = never_soiled_kwh.sum() * tariff_inr_per_kwh

    # --- Policy 2: Fixed 30-Day Schedule ---
    fixed_loss = 0.002
    fixed_washes = 0
    fixed_energy = 0.0

    for d in range(n_days):
        if precip[d] >= rain_wash_threshold_mm:
            fixed_loss = 0.002
        else:
            fixed_loss = min(0.35, fixed_loss + daily_delta_loss[d])

        if (d + 1) % 30 == 0:
            fixed_loss = 0.002
            fixed_washes += 1

        fixed_energy += clean_kwh[d] * (1.0 - fixed_loss)

    fixed_net_inr = (fixed_energy * tariff_inr_per_kwh) - (fixed_washes * cleaning_cost_inr)

    # --- Policy 3: Smart Economic Optimizer ---
    opt_loss = 0.002
    opt_washes = 0
    opt_energy = 0.0
    wash_dates = []

    for d in range(n_days):
        # Natural rain wash-off check
        if precip[d] >= rain_wash_threshold_mm:
            opt_loss = 0.002
        else:
            opt_loss = min(0.35, opt_loss + daily_delta_loss[d])

        # Look ahead at upcoming rain (next 4 days)
        upcoming_rain = precip[d + 1 : min(n_days, d + 1 + rain_lookahead_days)].sum()

        # Projected revenue lost over next 7 days if we DO NOT clean today
        upcoming_clean_kwh = clean_kwh[d : min(n_days, d + 7)].sum()
        projected_7d_loss_inr = upcoming_clean_kwh * opt_loss * tariff_inr_per_kwh

        # Trigger wash only if:
        # (a) Soiling exceeds threshold, (b) 7-day saved revenue > cleaning cost, (c) No heavy rain imminent
        if (
            opt_loss >= loss_trigger_pct
            and projected_7d_loss_inr > cleaning_cost_inr
            and upcoming_rain < rain_wash_threshold_mm
        ):
            opt_loss = 0.002
            opt_washes += 1
            wash_dates.append(daily.index[d].strftime("%Y-%m-%d"))

        opt_energy += clean_kwh[d] * (1.0 - opt_loss)

    opt_net_inr = (opt_energy * tariff_inr_per_kwh) - (opt_washes * cleaning_cost_inr)

    years = n_days / 365.25
    return {
        "never_clean_net_yr": round(never_rev / years, 0),
        "fixed_30d_washes_yr": round(fixed_washes / years, 1),
        "fixed_30d_net_yr": round(fixed_net_inr / years, 0),
        "smart_opt_washes_yr": round(opt_washes / years, 1),
        "smart_opt_net_yr": round(opt_net_inr / years, 0),
        "extra_profit_vs_never_yr": round((opt_net_inr - never_rev) / years, 0),
        "extra_profit_vs_fixed_yr": round((opt_net_inr - fixed_net_inr) / years, 0),
    }


def run_multicity_optimization(input_csv="data/processed/multicity_soiling_dataset.csv"):
    if not os.path.exists(input_csv):
        raise FileNotFoundError(f"Missing {input_csv}. Run simulator.py first.")

    df = pd.read_csv(input_csv, index_col="time", parse_dates=True)

    rows = []
    for city, df_city in df.groupby("city", sort=False):
        res = simulate_cleaning_strategy(
            df_city,
            cleaning_cost_inr=500.0,
            tariff_inr_per_kwh=6.5,
        )
        res["city"] = city.title()
        rows.append(res)

    summary = pd.DataFrame(rows).set_index("city")
    print("\n==================================================================================")
    print("PHASE 4 ECONOMIC CLEANING OPTIMIZER (5 kW SYSTEM | ₹500/WASH | ₹6.5/kWh TARIFF)")
    print("==================================================================================")
    print(summary.to_string())


if __name__ == "__main__":
    run_multicity_optimization()