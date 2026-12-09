import os
import pandas as pd
from pvlib.pvsystem import PVSystem
from pvlib.location import Location
from pvlib.modelchain import ModelChain
from pvlib.temperature import TEMPERATURE_MODEL_PARAMETERS


def simulate_city_clean_power(df_city, system_kw=5.0, azimuth=180.0, tz="Asia/Kolkata"):
    """
    Runs a clean-sky pvlib ModelChain simulation for a single city slice.
    Uses that city's specific latitude, longitude, altitude, and optimal tilt.
    """
    city_name = df_city["city"].iloc[0]
    lat = float(df_city["latitude"].iloc[0])
    lon = float(df_city["longitude"].iloc[0])
    alt = float(df_city["altitude"].iloc[0])
    tilt = float(df_city["optimal_tilt"].iloc[0])

    # Localize timestamps for exact solar elevation & azimuth geometry
    df_local = df_city.copy()
    df_local.index = df_local.index.tz_localize(tz)

    # 1. Define Location
    site = Location(latitude=lat, longitude=lon, tz=tz, altitude=alt, name=city_name)

    # 2. Define 5 kW Rooftop System (PVWatts DC & AC model)
    temp_params = TEMPERATURE_MODEL_PARAMETERS["sapm"]["open_rack_glass_glass"]
    system = PVSystem(
        surface_tilt=tilt,
        surface_azimuth=azimuth,
        module_parameters={"pdc0": system_kw * 1000, "gamma_pdc": -0.004},  # -0.4%/°C temp loss
        inverter_parameters={"pdc0": system_kw * 1000},
        temperature_model_parameters=temp_params,
    )

    # 3. Configure ModelChain
    mc = ModelChain(
        system,
        site,
        aoi_model="physical",
        spectral_model="no_loss",
    )

    # 4. Map columns to pvlib's expected naming & units
    weather_pvlib = pd.DataFrame(
        {
            "ghi": df_local["shortwave_radiation"],
            "dni": df_local["direct_normal_irradiance"],
            "dhi": df_local["diffuse_radiation"],
            "temp_air": df_local["temperature_2m"],
            "wind_speed": df_local["wind_speed_10m"] / 3.6,  # km/h -> m/s
        },
        index=df_local.index,
    )

    # 5. Run simulation and extract AC power in kW
    mc.run_model(weather_pvlib)
    clean_kw = (mc.results.ac / 1000.0).clip(lower=0.0)

    # Return values without timezone so index aligns cleanly with original DataFrame
    return clean_kw.values


def build_clean_dataset(
    input_csv="data/processed/multicity_hourly_merged.csv",
    output_csv="data/processed/multicity_clean_dataset.csv",
    system_kw=5.0,
):
    if not os.path.exists(input_csv):
        raise FileNotFoundError(f"Missing {input_csv}. Run fetch_multicity.py first.")

    print(f"Loading {input_csv}...")
    df = pd.read_csv(input_csv, index_col="time", parse_dates=True)

    results = []
    for city, df_city in df.groupby("city", sort=False):
        print(f"  Simulating 5 kW clean baseline for {city.upper()} (tilt={df_city['optimal_tilt'].iloc[0]}°)...")
        df_city = df_city.copy()
        df_city["clean_power_kw"] = simulate_city_clean_power(df_city, system_kw=system_kw)
        results.append(df_city)

    df_final = pd.concat(results, axis=0)
    df_final.to_csv(output_csv)

    print("\n==========================================")
    print("PVLIB CLEAN BASELINE SUMMARY (5 kW SYSTEM)")
    print("==========================================")
    print(f"Saved {len(df_final):,} rows to {output_csv}\n")

    # Compute average annual yield (kWh/year) and peak kW per city
    summary = df_final.groupby("city").agg(
        tilt_deg=("optimal_tilt", "first"),
        peak_ac_kw=("clean_power_kw", "max"),
        avg_annual_kwh=("clean_power_kw", lambda x: x.sum() / 3.5),  # 3.5 years total
    ).round(1)
    print(summary)


if __name__ == "__main__":
    build_clean_dataset()