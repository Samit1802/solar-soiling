import os
import time
import requests
import pandas as pd

# ==========================================
# 1. MULTI-CITY CONFIGURATION (6 Cities x 3.5 Years)
# ==========================================
START_DATE = "2022-07-01"
END_DATE = "2025-12-31"
TIMEZONE = "Asia/Kolkata"

CITIES = {
    "jodhpur": {"lat": 26.2389, "lon": 73.0243, "altitude": 231, "tilt": 26.0},
    "mumbai":  {"lat": 19.0760, "lon": 72.8777, "altitude": 14,  "tilt": 19.0},
    "kolkata": {"lat": 22.5726, "lon": 88.3639, "altitude": 9,   "tilt": 23.0},
    "calicut": {"lat": 11.2588, "lon": 75.7804, "altitude": 1,   "tilt": 11.0},
    "bhopal":  {"lat": 23.2599, "lon": 77.4126, "altitude": 527, "tilt": 23.0},
    "surat":   {"lat": 21.1702, "lon": 72.8311, "altitude": 13,  "tilt": 21.0},
}

os.makedirs("data/raw/multicity", exist_ok=True)
os.makedirs("data/processed", exist_ok=True)


# ==========================================
# 2. FETCH FUNCTIONS PER CITY
# ==========================================
def fetch_city_data(city_name, meta):
    print(f"\n>>> Processing {city_name.upper()} (Lat: {meta['lat']}, Lon: {meta['lon']})...")

    # --- A. Historical Weather & Irradiance ---
    weather_url = "https://archive-api.open-meteo.com/v1/archive"
    weather_params = {
        "latitude": meta["lat"],
        "longitude": meta["lon"],
        "start_date": START_DATE,
        "end_date": END_DATE,
        "hourly": [
            "temperature_2m",
            "relative_humidity_2m",
            "precipitation",
            "wind_speed_10m",
            "shortwave_radiation",
            "direct_normal_irradiance",
            "diffuse_radiation",
        ],
        "timezone": TIMEZONE,
    }
    w_res = requests.get(weather_url, params=weather_params, timeout=45)
    w_res.raise_for_status()
    df_w = pd.DataFrame(w_res.json()["hourly"])
    df_w["time"] = pd.to_datetime(df_w["time"])
    df_w.set_index("time", inplace=True)

    # Small pause to stay polite to Open-Meteo rate limits
    time.sleep(1.5)

    # --- B. Historical Air Quality (PM10, PM2.5, Dust) ---
    aq_url = "https://air-quality-api.open-meteo.com/v1/air-quality"
    aq_params = {
        "latitude": meta["lat"],
        "longitude": meta["lon"],
        "start_date": START_DATE,
        "end_date": END_DATE,
        "hourly": ["pm10", "pm2_5", "dust"],
        "timezone": TIMEZONE,
    }
    aq_res = requests.get(aq_url, params=aq_params, timeout=45)
    aq_res.raise_for_status()
    df_aq = pd.DataFrame(aq_res.json()["hourly"])
    df_aq["time"] = pd.to_datetime(df_aq["time"])
    df_aq.set_index("time", inplace=True)

    # --- C. Merge & Add Location Features ---
    df_city = df_w.join(df_aq, how="inner")
    df_city.ffill(inplace=True)
    df_city.bfill(inplace=True)

    df_city["city"] = city_name
    df_city["latitude"] = meta["lat"]
    df_city["longitude"] = meta["lon"]
    df_city["altitude"] = meta["altitude"]
    df_city["optimal_tilt"] = meta["tilt"]

    raw_path = f"data/raw/multicity/{city_name}_3.5yr.csv"
    df_city.to_csv(raw_path)
    print(f"    Saved {len(df_city):,} rows -> {raw_path}")
    return df_city


# ==========================================
# 3. EXECUTE PIPELINE & COMBINE
# ==========================================
if __name__ == "__main__":
    all_dfs = []

    for city_name, meta in CITIES.items():
        df_city = fetch_city_data(city_name, meta)
        all_dfs.append(df_city)
        time.sleep(2.0)  # Rate-limit buffer between cities

    df_master = pd.concat(all_dfs, axis=0)

    print("\n==========================================")
    print("MULTI-CITY DATASET AUDIT")
    print("==========================================")
    print(f"Total Combined Rows: {len(df_master):,}")
    print(f"Total Columns:       {df_master.shape[1]}")
    print("\nRows per City:")
    print(df_master["city"].value_counts())
    print("\nMissing Values:")
    print(df_master.isna().sum())

    out_path = "data/processed/multicity_hourly_merged.csv"
    df_master.to_csv(out_path)
    print(f"\nSuccess! Combined dataset saved to: {out_path}")