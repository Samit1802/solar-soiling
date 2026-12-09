import os
import time
import argparse
import requests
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
    rain wash-off, and realistic inverter/pyranometer sensor noise.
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
    ghi = df_city["shortwave_radiation"].to_numpy()
    clean_kw = df_city["clean_power_kw"].to_numpy()

    rain_24h = pd.Series(precip).rolling(24, min_periods=1).sum().to_numpy()

    soiling_loss = np.zeros(n, dtype=np.float64)
    days_since_clean = np.zeros(n, dtype=np.float64)

    k_dep = 2.6e-6
    current_loss = 0.002
    hours_uncleaned = 0.0

    for t in range(n):
        # 1. Rain Wash-Off Regimes
        if rain_24h[t] >= 5.0 and precip[t] > 0.2:
            current_loss = 0.002
            hours_uncleaned = 0.0
        elif 2.0 <= rain_24h[t] < 5.0 and precip[t] > 0.2:
            current_loss *= 0.85
            hours_uncleaned += 1.0
        else:
            hours_uncleaned += 1.0

            # 2. Light Drizzle Mud-Spotting Penalty
            if 0.1 <= precip[t] < 1.0 and current_loss > 0.01:
                current_loss += 0.0004

            # 3. Dry Dust Deposition + Dew Cementation
            effective_particulate = 0.7 * dust[t] + 0.3 * pm10[t]
            dew_multiplier = 1.35 if rh[t] >= 80.0 else 1.0
            noise = rng.normal(1.0, 0.10)
            deposition = k_dep * effective_particulate * tilt_factor * dew_multiplier * max(noise, 0.5)
            current_loss += deposition

            # 4. Dry Wind Resuspension
            if wind[t] > 22.0 and rh[t] < 65.0 and current_loss > 0.02:
                resuspension = 0.00015 * (wind[t] - 22.0)
                current_loss = max(0.015, current_loss - resuspension)

        current_loss = float(np.clip(current_loss, 0.0, 0.35))
        soiling_loss[t] = current_loss
        days_since_clean[t] = hours_uncleaned / 24.0

    soiling_ratio = 1.0 - soiling_loss
    true_soiled_kw = clean_kw * soiling_ratio

    # 5. Realistic Sensor Noise (Hardware Stand-In Telemetry)
    # Inverter CT/voltage noise (~1.8% relative Gaussian noise during generation)
    power_noise_factor = rng.normal(1.0, 0.018, size=n)
    measured_power_kw = np.where(
        true_soiled_kw > 0.02,
        np.clip(true_soiled_kw * power_noise_factor, 0.0, None),
        0.0,
    )

    # Pyranometer irradiance sensor noise (~2.0% relative noise during daylight)
    ghi_noise_factor = rng.normal(1.0, 0.020, size=n)
    measured_ghi = np.where(
        ghi > 5.0,
        np.clip(ghi * ghi_noise_factor, 0.0, None),
        0.0,
    )

    return soiling_loss, soiling_ratio, true_soiled_kw, measured_power_kw, measured_ghi, days_since_clean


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
        print(f"  [{idx+1}/6] Simulating clean, soiled & noisy sensor data for {city.upper()}...")
        df_city = df_city.copy()
        df_city["clean_power_kw"] = simulate_city_clean_power(df_city, system_kw=system_kw)

        loss, sr, true_soiled_kw, meas_kw, meas_ghi, dry_days = simulate_city_soiling(df_city, seed=42 + idx)
        df_city["soiling_loss"] = loss
        df_city["soiling_ratio"] = sr
        df_city["soiled_power_kw"] = true_soiled_kw
        df_city["measured_power_kw"] = meas_kw
        df_city["measured_ghi"] = meas_ghi
        df_city["energy_lost_kwh"] = df_city["clean_power_kw"] - df_city["soiled_power_kw"]
        df_city["days_since_clean"] = dry_days

        results.append(df_city)

    df_final = pd.concat(results, axis=0)
    df_final.to_csv(output_csv)

    print("\n==================================================================")
    print("PHASE 2 SOILING & SENSOR SIMULATION SUMMARY (5 kW SYSTEM)")
    print("==================================================================")
    print(f"Saved {len(df_final):,} rows to {output_csv}\n")

    summary = df_final.groupby("city").agg(
        clean_kwh_yr=("clean_power_kw", lambda x: x.sum() / 3.5),
        soiled_kwh_yr=("soiled_power_kw", lambda x: x.sum() / 3.5),
        measured_kwh_yr=("measured_power_kw", lambda x: x.sum() / 3.5),
        lost_kwh_yr=("energy_lost_kwh", lambda x: x.sum() / 3.5),
        avg_loss_pct=("soiling_loss", lambda x: x.mean() * 100),
    ).round(2)
    print(summary)


def stream_telemetry(
    city="jodhpur",
    dataset_csv="data/processed/multicity_soiling_dataset.csv",
    api_url="http://127.0.0.1:8000/ingest",
    start_date="2025-01-01",
    interval_sec=0.5,
    max_rows=None,
):
    """
    Hardware Stand-In Mode: Streams hourly simulated sensor readings sequentially
    to the FastAPI /ingest endpoint just like an edge IoT gateway / inverter logger.
    """
    if not os.path.exists(dataset_csv):
        raise FileNotFoundError(f"Missing {dataset_csv}. Run `python src/simulator.py` first.")

    df = pd.read_csv(dataset_csv, index_col="time", parse_dates=True)
    df_city = df[(df["city"] == city.lower()) & (df.index >= start_date)].copy()

    if df_city.empty:
        raise ValueError(f"No data found for city='{city}' starting from {start_date}.")

    if max_rows is not None:
        df_city = df_city.iloc[:max_rows]

    print(f"Streaming {len(df_city):,} sensor packets for {city.upper()} -> {api_url}")
    print("Press Ctrl+C to stop streaming.\n")

    sent = 0
    for ts, row in df_city.iterrows():
        payload = {
            "site_id": f"{city.lower()}_site_01",
            "city": city.lower(),
            "timestamp": ts.isoformat(),
            "measured_power_kw": round(float(row["measured_power_kw"]), 4),
            "expected_clean_kw": round(float(row["clean_power_kw"]), 4),
            "measured_ghi": round(float(row["measured_ghi"]), 2),
            "ambient_temp_c": round(float(row["temperature_2m"]), 2),
            "relative_humidity_pct": round(float(row["relative_humidity_2m"]), 2),
            "wind_speed_kmh": round(float(row["wind_speed_10m"]), 2),
            "precipitation_mm": round(float(row["precipitation"]), 2),
            "pm10_ugm3": round(float(row["pm10"]), 2),
            "dust_ugm3": round(float(row["dust"]), 2),
        }

        try:
            res = requests.post(api_url, json=payload, timeout=5)
            res.raise_for_status()
            sent += 1
            if sent % 24 == 0 or sent == 1:
                print(
                    f"[{sent:>5}/{len(df_city)}] {ts} | "
                    f"Meas: {payload['measured_power_kw']:.2f} kW vs Clean: {payload['expected_clean_kw']:.2f} kW | "
                    f"Status: {res.status_code}"
                )
        except requests.exceptions.ConnectionError:
            print(f"[ERROR] Cannot connect to {api_url}. Make sure FastAPI is running first!")
            break
        except requests.exceptions.HTTPError as e:
            print(f"[HTTP ERROR] {e} -> {res.text}")
            break

        if interval_sec > 0:
            time.sleep(interval_sec)

    print(f"\nStream finished. Total packets ingested: {sent}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Solar Soiling Simulator & Hardware Telemetry Streamer")
    parser.add_argument("--stream", action="store_true", help="Stream telemetry to FastAPI /ingest instead of batch CSV generation")
    parser.add_argument("--city", type=str, default="jodhpur", help="City to stream (jodhpur, mumbai, kolkata, calicut, bhopal, surat)")
    parser.add_argument("--url", type=str, default="http://127.0.0.1:8000/ingest", help="Target FastAPI /ingest URL")
    parser.add_argument("--start", type=str, default="2025-01-01", help="Start date for streaming replay (YYYY-MM-DD)")
    parser.add_argument("--interval", type=float, default=0.25, help="Delay in seconds between streamed hourly readings")
    parser.add_argument("--max-rows", type=int, default=None, help="Optional cap on number of rows to stream")

    args = parser.parse_args()

    if args.stream:
        stream_telemetry(
            city=args.city,
            api_url=args.url,
            start_date=args.start,
            interval_sec=args.interval,
            max_rows=args.max_rows,
        )
    else:
        build_soiling_dataset()