import os
import numpy as np
import pandas as pd
from pvlib.pvsystem import PVSystem
from pvlib.location import Location
from pvlib.modelchain import ModelChain
from pvlib.temperature import TEMPERATURE_MODEL_PARAMETERS


def simulate_city_clean_power(df_city, system_kw=5.0, azimuth=180.0, tz="Asia/Kolkata"):
    """
    Runs a clean-sky pvlib ModelChain simulation for a single city slice.
    """
    city_name = df_city["city"].iloc[0]
    lat = float(df_city["latitude"].iloc[0])
    lon = float(df_city["longitude"].iloc[0])
    alt = float(df_city["altitude"].iloc[0])
    tilt = float(df_city["optimal_tilt"].iloc[0])

    df_local = df_city.copy()
    df_local.index = df_local.index.tz_localize(tz)

    site = Location(latitude=lat, longitude=lon, tz=tz, altitude=alt, name=city_name)
    temp_params = TEMPERATURE_MODEL_PARAMETERS["sapm"]["open_rack_glass_glass"]

    system = PVSystem(
        surface_tilt=tilt,
        surface_azimuth=azimuth,
        module_parameters={"pdc0": system_kw * 1000, "gamma_pdc": -0.004},
        inverter_parameters={"pdc0": system_kw * 1000},
        temperature_model_parameters=temp_params,
    )

    mc = ModelChain(system, site, aoi_model="physical", spectral_model="no_loss")

    weather_pvlib = pd.DataFrame(
        {
            "ghi": df_local["shortwave_radiation"],
            "dni": df_local["direct_normal_irradiance"],
            "dhi": df_local["diffuse_radiation"],
            "temp_air": df_local["temperature_2m"],
            "wind_speed": df_local["wind_speed_10m"] / 3.6,
        },
        index=df_local.index,
    )

    mc.run_model(weather_pvlib)
    clean_kw = (mc.results.ac / 1000.0).clip(lower=0.0)
    return clean_kw.values


def simulate_city_soiling(df_city, seed=42):
    """
    Simulates hourly soiling accumulation, dew cementation, wind resuspension,
    and rain wash-off for a single city's time series.
    Returns arrays for: soiling_loss, soiling_ratio, soiled_power_kw, days_since_clean
    """
    rng = np.random.default_rng(seed)
    n = len(df_city)

    tilt_rad = np.deg2rad(float(df_city["optimal_tilt"].iloc[0]))
    tilt_factor = np.cos(tilt_rad)

    pm10 = df_city["pm10"].to_numpy()
    dust = df_city["dust"].to_numpy()
    rh = df_city["relative_humidity_2m"].to_numpy()
    wind = df_city["wind_speed_10m"].to_numpy()
    precip = df_city["precipitation"].to_numpy()
    clean_kw = df_city["clean_power_kw"].to_numpy()

    # Rolling 24-hour rainfall sum to capture sustained storm wash-off
    rain_24h = pd.Series(precip).rolling(24, min_periods=1).sum().to_numpy()

    soiling_loss = np.zeros(n, dtype=np.float64)
    days_since_clean = np.zeros(n, dtype=np.float64)

    # Calibrated deposition constant (yields ~0.15% to 0.45% daily loss in dusty dry spells)
    k_dep = 2.6e-6
    current_loss = 0.002  # Start nearly clean
    hours_uncleaned = 0.0

    for t in range(n):
        # 1. Check Rain Wash-Off Regimes
        if rain_24h[t] >= 5.0 and precip[t] > 0.2:
            # Full wash-off reset
            current_loss = 0.002
            hours_uncleaned = 0.0
        elif 2.0 <= rain_24h[t] < 5.0 and precip[t] > 0.2:
            # Partial rinse
            current_loss *= 0.85
            hours_uncleaned += 1.0
        else:
            hours_uncleaned += 1.0

            # 2. Light Drizzle Mud-Spotting Penalty (0.1 to 1.0 mm/hr without runoff)
            if 0.1 <= precip[t] < 1.0 and current_loss > 0.01:
                current_loss += 0.0004

            # 3. Dry Dust Deposition + Dew Cementation
            effective_particulate = 0.7 * dust[t] + 0.3 * pm10[t]
            dew_multiplier = 1.35 if rh[t] >= 80.0 else 1.0

            # Small stochastic turbulence noise (+/- 10%)
            noise = rng.normal(1.0, 0.10)
            deposition = k_dep * effective_particulate * tilt_factor * dew_multiplier * max(noise, 0.5)
            current_loss += deposition

            # 4. Wind Resuspension (strong dry wind blows off loose un-cemented dust)
            if wind[t] > 22.0 and rh[t] < 65.0 and current_loss > 0.02:
                resuspension = 0.00015 * (wind[t] - 22.0)
                current_loss = max(0.015, current_loss - resuspension)

        # Physical saturation cap (panels rarely exceed 35% uniform soiling loss)
        current_loss = float(np.clip(current_loss, 0.0, 0.35))

        soiling_loss[t] = current_loss
        days_since_clean[t] = hours_uncleaned / 24.0

    soiling_ratio = 1.0 - soiling_loss
    soiled_power_kw = clean_kw * soiling_ratio

    return soiling_loss, soiling_ratio, soiled_power_kw, days_since_clean


def build_soiling_dataset(
    input_csv="data/processed/multicity_hourly_merged.csv",
    output_csv="data/processed/multicity_soiling_dataset.csv",
    system_kw=5.0,
):
    if not os.path.exists(input_csv):
        raise FileNotFoundError(f"Missing {input_csv}. Run fetch_multicity.py first.")

    print(f"Loading {input_csv}...")
    df = pd.read_csv(input_csv, index_col="time", parse_dates=True)

    results = []
    for idx, (city, df_city) in enumerate(df.groupby("city", sort=False)):
        print(f"  [{idx+1}/6] Simulating clean & soiled generation for {city.upper()}...")
        df_city = df_city.copy()
        df_city["clean_power_kw"] = simulate_city_clean_power(df_city, system_kw=system_kw)

        loss, sr, soiled_kw, dry_days = simulate_city_soiling(df_city, seed=42 + idx)
        df_city["soiling_loss"] = loss
        df_city["soiling_ratio"] = sr
        df_city["soiled_power_kw"] = soiled_kw
        df_city["energy_lost_kwh"] = df_city["clean_power_kw"] - df_city["soiled_power_kw"]
        df_city["days_since_clean"] = dry_days

        results.append(df_city)

    df_final = pd.concat(results, axis=0)
    df_final.to_csv(output_csv)

    print("\n==================================================================")
    print("PHASE 2 SOILING SIMULATION SUMMARY (5 kW SYSTEM, 3.5-YR AVERAGE)")
    print("==================================================================")
    print(f"Saved {len(df_final):,} rows to {output_csv}\n")

    summary = df_final.groupby("city").agg(
        clean_kwh_yr=("clean_power_kw", lambda x: x.sum() / 3.5),
        soiled_kwh_yr=("soiled_power_kw", lambda x: x.sum() / 3.5),
        lost_kwh_yr=("energy_lost_kwh", lambda x: x.sum() / 3.5),
        avg_loss_pct=("soiling_loss", lambda x: x.mean() * 100),
        max_loss_pct=("soiling_loss", lambda x: x.max() * 100),
    ).round(2)
    print(summary)


if __name__ == "__main__":
    build_soiling_dataset()