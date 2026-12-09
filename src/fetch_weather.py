import os
import requests
import pandas as pd

# ==========================================
# 1. CONFIGURATION
# ==========================================
LOCATION_NAME = "hamirpur"
LAT = 31.6862
LON = 76.5213
TIMEZONE = "Asia/Kolkata"

# Fetch 2 full calendar years (2024 and 2025)
START_DATE = "2024-01-01"
END_DATE = "2025-12-31"

# Ensure output directories exist
os.makedirs("data/raw", exist_ok=True)
os.makedirs("data/processed", exist_ok=True)


# ==========================================
# 2. OPEN-METEO HISTORICAL WEATHER & IRRADIANCE
# ==========================================
def fetch_open_meteo_weather():
    print(f"[1/2] Fetching Open-Meteo hourly weather for {LOCATION_NAME.title()}...")
    url = "https://archive-api.open-meteo.com/v1/archive"
    
    params = {
        "latitude": LAT,
        "longitude": LON,
        "start_date": START_DATE,
        "end_date": END_DATE,
        "hourly": [
            "temperature_2m",
            "relative_humidity_2m",
            "precipitation",
            "wind_speed_10m",
            "shortwave_radiation",      # GHI (W/m²)
            "direct_normal_irradiance", # DNI (W/m²)
            "diffuse_radiation"         # DHI (W/m²)
        ],
        "timezone": TIMEZONE
    }
    
    response = requests.get(url, params=params, timeout=30)
    response.raise_for_status()  # Stops immediately if the API returns an error (e.g. 400 or 500)
    
    raw_json = response.json()
    df = pd.DataFrame(raw_json["hourly"])
    
    # Convert ISO timestamp strings to proper Pandas DatetimeIndex
    df["time"] = pd.to_datetime(df["time"])
    df.set_index("time", inplace=True)
    
    raw_path = f"data/raw/{LOCATION_NAME}_openmeteo_weather.csv"
    df.to_csv(raw_path)
    print(f"      Saved {len(df)} rows to {raw_path}")
    return df


# ==========================================
# 3. NASA POWER IRRADIANCE CROSS-CHECK
# ==========================================
def fetch_nasa_power():
    print(f"[2/2] Fetching NASA POWER irradiance cross-check...")
    url = "https://power.larc.nasa.gov/api/temporal/hourly/point"
    
    # NASA expects YYYYMMDD format without hyphens
    params = {
        "parameters": "ALLSKY_SFC_SW_DWN",  # All-sky Surface Shortwave Downward Irradiance (GHI in W/m²)
        "community": "RE",                  # Renewable Energy community parameters
        "longitude": LON,
        "latitude": LAT,
        "start": START_DATE.replace("-", ""),
        "end": END_DATE.replace("-", ""),
        "format": "JSON",
        "time-standard": "LST"              # Local Standard Time (aligns with Asia/Kolkata)
    }
    
    response = requests.get(url, params=params, timeout=60)
    response.raise_for_status()
    
    records = response.json()["properties"]["parameter"]["ALLSKY_SFC_SW_DWN"]
    
    # Convert dictionary {"2024010100": 0.0, ...} into DataFrame
    df = pd.DataFrame(list(records.items()), columns=["timestamp", "nasa_ghi"])
    df["time"] = pd.to_datetime(df["timestamp"], format="%Y%m%d%H")
    df.set_index("time", inplace=True)
    df = df[["nasa_ghi"]]
    
    # NASA uses -999 to represent missing sensor/satellite values; convert to NaN
    df.replace(-999, pd.NA, inplace=True)
    
    raw_path = f"data/raw/{LOCATION_NAME}_nasa_power.csv"
    df.to_csv(raw_path)
    print(f"      Saved {len(df)} rows to {raw_path}")
    return df


# ==========================================
# 4. MERGE & DATA QUALITY AUDIT
# ==========================================
if __name__ == "__main__":
    df_om = fetch_open_meteo_weather()
    df_nasa = fetch_nasa_power()
    
    # Join both datasets on their exact hourly timestamps
    df_combined = df_om.join(df_nasa, how="inner")
    
    print("\n--- DATA QUALITY AUDIT ---")
    print(f"Date Range:  {df_combined.index.min()} to {df_combined.index.max()}")
    print(f"Total Hours: {len(df_combined)} (Expected for 2024-2025: 17,544 hours)")
    print("\nMissing Values per Column:")
    print(df_combined.isna().sum())
    
    # Check agreement between Open-Meteo GHI and NASA POWER GHI
    correlation = df_combined["shortwave_radiation"].corr(df_combined["nasa_ghi"])
    mean_om = df_combined["shortwave_radiation"].mean()
    mean_nasa = df_combined["nasa_ghi"].mean()
    
    print(f"\nIrradiance Cross-Check:")
    print(f"  Hourly Correlation (R): {correlation:.4f} (Target: > 0.90)")
    print(f"  Open-Meteo Mean GHI:    {mean_om:.2f} W/m²")
    print(f"  NASA POWER Mean GHI:    {mean_nasa:.2f} W/m²")
    
    # Fill any isolated missing values (if any exist)
    df_combined.ffill(inplace=True)
    
    processed_path = f"data/processed/{LOCATION_NAME}_weather_merged.csv"
    df_combined.to_csv(processed_path)
    print(f"\nSuccess! Clean weather dataset saved to: {processed_path}")