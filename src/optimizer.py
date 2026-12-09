import os
import numpy as np
import pandas as pd


def simulate_cleaning_strategy(
    df_city,
    system_scale=10.0,            # 10x a 5 kW array = 50 kW commercial rooftop
    cleaning_cost_inr=1500.0,     # ₹1,500 per full array wash (₹30/kW)
    tariff_inr_per_kwh=6.5,
    rain_lookahead_days=4,
    rain_wash_threshold_mm=5.0,
    loss_trigger_pct=0.06,        # Trigger check once soiling reaches 6%
    payback_horizon_days=14,      # Wash if saved energy over next 14 days pays for the wash
):
    """
    Compares three maintenance policies over a city's timeline using exact daily physics:
      1. Never Clean (rely purely on natural rainfall)
      2. Fixed 30-Day Schedule (clean every 30 days regardless of weather)
      3. Smart Economic Optimizer (clean when 14-day projected savings > wash cost
         AND no >=5mm rain is forecasted in the next 4 days)
    """
    tilt_rad = np.deg2rad(float(df_city["optimal_tilt"].iloc[0]))
    tilt_factor = np.cos(tilt_rad)

    # Calculate exact hourly deposition increments matching Phase 2 physics
    eff_particulate = 0.7 * df_city["dust"] + 0.3 * df_city["pm10"]
    dew_mult = np.where(df_city["relative_humidity_2m"] >= 80.0, 1.35, 1.0)
    hourly_dep = 2.6e-6 * eff_particulate * tilt_factor * dew_mult

    df_calc = df_city.copy()
    df_calc["hourly_dep"] = hourly_dep
    df_calc["scaled_clean_kw"] = df_calc["clean_power_kw"] * system_scale

    # Aggregate to daily resolution
    daily = df_calc.resample("D").agg(
        clean_kwh=("scaled_clean_kw", "sum"),
        precip_mm=("precipitation", "sum"),
        daily_dep=("hourly_dep", "sum"),
    )

    n_days = len(daily)
    clean_kwh = daily["clean_kwh"].to_numpy()
    precip = daily["precip_mm"].to_numpy()
    daily_dep = daily["daily_dep"].to_numpy()

    def run_policy(mode):
        loss = 0.002
        washes = 0
        total_energy = 0.0

        for d in range(n_days):
            # Natural rain wash-off check
            if precip[d] >= rain_wash_threshold_mm:
                loss = 0.002
            else:
                loss = min(0.35, loss + daily_dep[d])

            # Maintenance decision
            if mode == "fixed" and (d + 1) % 30 == 0:
                loss = 0.002
                washes += 1
            elif mode == "smart":
                upcoming_rain = precip[d + 1 : min(n_days, d + 1 + rain_lookahead_days)].sum()
                upcoming_kwh = clean_kwh[d : min(n_days, d + payback_horizon_days)].sum()
                projected_savings_inr = upcoming_kwh * (loss - 0.002) * tariff_inr_per_kwh

                if (
                    loss >= loss_trigger_pct
                    and projected_savings_inr > cleaning_cost_inr
                    and upcoming_rain < rain_wash_threshold_mm
                ):
                    loss = 0.002
                    washes += 1

            total_energy += clean_kwh[d] * (1.0 - loss)

        net_profit_inr = (total_energy * tariff_inr_per_kwh) - (washes * cleaning_cost_inr)
        return net_profit_inr, washes

    never_net, _ = run_policy("never")
    fixed_net, fixed_washes = run_policy("fixed")
    smart_net, smart_washes = run_policy("smart")

    years = n_days / 365.25
    return {
        "never_clean_inr_yr": round(never_net / years, 0),
        "fixed_washes_yr": round(fixed_washes / years, 1),
        "fixed_net_inr_yr": round(fixed_net / years, 0),
        "smart_washes_yr": round(smart_washes / years, 1),
        "smart_net_inr_yr": round(smart_net / years, 0),
        "gain_vs_never_inr_yr": round((smart_net - never_net) / years, 0),
        "gain_vs_fixed_inr_yr": round((smart_net - fixed_net) / years, 0),
    }


def run_multicity_optimization(input_csv="data/processed/multicity_soiling_dataset.csv"):
    if not os.path.exists(input_csv):
        raise FileNotFoundError(f"Missing {input_csv}. Run simulator.py first.")

    df = pd.read_csv(input_csv, index_col="time", parse_dates=True)

    rows = []
    for city, df_city in df.groupby("city", sort=False):
        res = simulate_cleaning_strategy(df_city)
        res["city"] = city.title()
        rows.append(res)

    summary = pd.DataFrame(rows).set_index("city")
    pd.set_option("display.width", 1000)
    pd.set_option("display.max_columns", 10)

    print("\n=========================================================================================================")
    print("PHASE 4 ECONOMIC CLEANING OPTIMIZER (50 kW COMMERCIAL SYSTEM | ₹1,500/WASH | ₹6.5/kWh TARIFF)")
    print("=========================================================================================================")
    print(summary.to_string())


if __name__ == "__main__":
    run_multicity_optimization()