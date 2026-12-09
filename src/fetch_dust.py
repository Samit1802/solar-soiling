import os
import requests
import pandas as pd

# ==========================================
# 1. CONFIGURATION (Must match fetch_weather.py)
# ==========================================
LOCATION_NAME = "hamirpur"
LAT = 31.6862
LON = 76.5213
TIMEZONE = "Asia/Kolkata"
START_DATE = "2024-01-01"
END_DATE = "2025-12-31"

WEATHER_CSV = f"data/processed/{LOCATION_NAME}_weather_merged.csv"
RAW_AQ_CSV = f"data/raw/{LOCATION_NAME}_openmeteo_aq.csv"
MASTER_OUT_CSV = f"data/processed/{LOCATION_NAME}_hourly_merged.csv"


# ==========================================
# 2. FETCH AIR QUALITY / DUST DATA
# ==========================================
def fetch_air_quality():
    print(f"[1/2] Fetching Open-Meteo hourly Air Quality (PM10, PM2.5, Dust) for {LOCATION_NAME.title()}...")
    url = "https://air-quality-api.open-meteo.com/v1/air-quality"
    
    params = {
        "latitude": LAT,
        "longitude": LON,
        "start_date": START_DATE,
        "end_date": END_DATE,
        "hourly": [
            "pm10",
            "pm2_5",
            "dust"
        ],
        "timezone": TIMEZONE
    }
    
    response = requests.get(url, params=params, timeout=30)
    response.raise_for_status()
    
    raw_json = response.json()
    df = pd.DataFrame(raw_json["hourly"])
    
    df["time"] = pd.to_datetime(df["time"])
    df.set_index("time", inplace=True)
    
    df.to_csv(RAW_AQ_CSV)
    print(f"      Saved {len(df)} rows to {RAW_AQ_CSV}")
    return df


# ==========================================
# 3. MERGE WITH WEATHER & AUDIT
# ==========================================
if __name__ == "__main__":
    if not os.path.exists(WEATHER_CSV):
        raise FileNotFoundError(f"Could not find {WEATHER_CSV}. Run fetch_weather.py first.")
        
    df_weather = pd.read_csv(WEATHER_CSV, index_col="time", parse_dates=True)
    df_aq = fetch_air_quality()
    
    print("[2/2] Merging weather and dust datasets...")
    df_master = df_weather.join(df_aq, how="inner")
    
    print("\n--- AIR QUALITY DATA AUDIT ---")
    print(f"Total Merged Rows: {len(df_master)} (Expected: 17,544)")
    print("\nMissing Values in Dust Columns:")
    print(df_master[["pm10", "pm2_5", "dust"]].isna().sum())
    
    # Fill any occasional missing hours if present
    df_master.ffill(inplace=True)
    df_master.bfill(inplace=True)
    
    print("\nSummary Statistics (µg/m³):")
    print(df_master[["pm10", "pm2_5", "dust"]].describe().round(2))
    
    df_master.to_csv(MASTER_OUT_CSV)
    print(f"\nSuccess! Master hourly dataset saved to: {MASTER_OUT_CSV}")