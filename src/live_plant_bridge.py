import time
import argparse
import requests
import pandas as pd
import pvlib
from pvlib.location import Location
from pvlib.pvsystem import PVSystem, Array, FixedMount
from pvlib.modelchain import ModelChain
from pvlib.temperature import TEMPERATURE_MODEL_PARAMETERS

API_INGEST_URL = "http://127.0.0.1:8000/ingest"

# Default coordinates (near Jodhpur / Western Rajasthan — update to exact plant GPS)
DEFAULT_LAT = 26.2389
DEFAULT_LON = 73.0243
DEFAULT_ALT = 231.0


def fetch_live_weather_and_air(lat: float, lon: float) -> dict:
    """Fetches current-hour irradiance, weather, and PM10/dust from Open-Meteo."""
    weather_url = (
        f"https://api.open-meteo.com/v1/forecast"
        f"?latitude={lat}&longitude={lon}"
        f"&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,"
        f"shortwave_radiation,direct_normal_irradiance,diffuse_radiation"
        f"&timezone=auto"
    )
    aq_url = (
        f"https://air-quality-api.open-meteo.com/v1/air-quality"
        f"?latitude={lat}&longitude={lon}"
        f"&current=pm10,dust"
        f"&timezone=auto"
    )

    w_resp = requests.get(weather_url, timeout=10).json()
    aq_resp = requests.get(aq_url, timeout=10).json()

    wc = w_resp["current"]
    aqc = aq_resp["current"]

    return {
        "timestamp": wc["time"],
        "ambient_temp_c": float(wc.get("temperature_2m", 28.0)),
        "relative_humidity_pct": float(wc.get("relative_humidity_2m", 40.0)),
        "precipitation_mm": float(wc.get("precipitation", 0.0)),
        "wind_speed_kmh": float(wc.get("wind_speed_10m", 10.0)),
        "ghi": float(wc.get("shortwave_radiation", 0.0)),
        "dni": float(wc.get("direct_normal_irradiance", 0.0)),
        "dhi": float(wc.get("diffuse_radiation", 0.0)),
        "pm10_ugm3": float(aqc.get("pm10") or 45.0),
        "dust_ugm3": float(aqc.get("dust") or 20.0),
    }


def compute_pvlib_clean_baseline_kw(
    weather: dict,
    lat: float,
    lon: float,
    altitude: float,
    tilt: float = 26.0,
    azimuth: float = 180.0,
    plant_capacity_kw: float = 3000.0,
) -> float:
    """
    Digital Twin: uses pvlib ModelChain (PVWatts + SAPM open-rack thermal model)
    to calculate exact clean-panel AC output (in kW) under current irradiance & temp.
    """
    if weather["ghi"] <= 5.0:
        return 0.0

    ts = pd.DatetimeIndex([pd.to_datetime(weather["timestamp"])], tz="Asia/Kolkata")
    loc = Location(latitude=lat, longitude=lon, tz="Asia/Kolkata", altitude=altitude)

    temp_params = TEMPERATURE_MODEL_PARAMETERS["sapm"]["open_rack_glass_glass"]
    mount = FixedMount(surface_tilt=tilt, surface_azimuth=azimuth)

    # DC-to-AC ratio ~1.15 typical for 3 MW utility plants (3,450 kWp DC -> 3,000 kW AC)
    array = Array(
        mount=mount,
        module_parameters={"pdc0": plant_capacity_kw * 1.15, "gamma_pdc": -0.0038},
        temperature_model_parameters=temp_params,
    )
    system = PVSystem(
        arrays=[array],
        inverter_parameters={"pdc0": plant_capacity_kw, "eta_inv_nom": 0.985},
    )

    mc = ModelChain(system, loc, aoi_model="no_loss", spectral_model="no_loss")
    weather_df = pd.DataFrame(
        {
            "ghi": [weather["ghi"]],
            "dni": [weather["dni"]],
            "dhi": [weather["dhi"]],
            "temp_air": [weather["ambient_temp_c"]],
            "wind_speed": [weather["wind_speed_kmh"] / 3.6],
        },
        index=ts,
    )
    mc.run_model(weather_df)
    clean_ac_kw = float(mc.results.ac.iloc[0])
    return max(0.0, round(clean_ac_kw, 2))


def read_inverter_scada_kw(csv_export_path: str | None, fallback_clean_kw: float, simulated_soiling: float = 0.085) -> float:
    """
    Reads the latest inverter AC power (kW) from a SCADA CSV export.
    Expected CSV columns: timestamp, active_power_kw (or active_power_mw).
    Falls back to a realistic soiled reading if no SCADA file is connected yet.
    """
    if csv_export_path:
        df = pd.read_csv(csv_export_path)
        latest = df.iloc[-1]
        if "active_power_kw" in df.columns:
            return float(latest["active_power_kw"])
        if "active_power_mw" in df.columns:
            return float(latest["active_power_mw"]) * 1000.0
        raise ValueError("SCADA CSV must contain 'active_power_kw' or 'active_power_mw'.")

    return round(fallback_clean_kw * (1.0 - simulated_soiling), 2)


def push_plant_packet(
    site_id: str,
    city: str,
    lat: float,
    lon: float,
    tilt: float,
    plant_kw: float,
    scada_csv: str | None,
):
    weather = fetch_live_weather_and_air(lat, lon)
    clean_plant_kw = compute_pvlib_clean_baseline_kw(
        weather=weather, lat=lat, lon=lon, altitude=DEFAULT_ALT, tilt=tilt, plant_capacity_kw=plant_kw
    )
    measured_plant_kw = read_inverter_scada_kw(scada_csv, fallback_clean_kw=clean_plant_kw)

    # Normalize to 5 kW base unit so backend estimator & 3 MW scale (600x) stay consistent
    norm_factor = 5.0 / plant_kw

    payload = {
        "site_id": site_id,
        "city": city.lower(),
        "timestamp": weather["timestamp"],
        "measured_power_kw": round(measured_plant_kw * norm_factor, 4),
        "expected_clean_kw": round(clean_plant_kw * norm_factor, 4),
        "measured_ghi": weather["ghi"],
        "ambient_temp_c": weather["ambient_temp_c"],
        "relative_humidity_pct": weather["relative_humidity_pct"],
        "wind_speed_kmh": weather["wind_speed_kmh"],
        "precipitation_mm": weather["precipitation_mm"],
        "pm10_ugm3": weather["pm10_ugm3"],
        "dust_ugm3": weather["dust_ugm3"],
    }

    resp = requests.post(API_INGEST_URL, json=payload, timeout=10)
    resp.raise_for_status()
    res = resp.json()
    print(
        f"[{weather['timestamp']}] {site_id} ({plant_kw/1000:.1f} MW) | "
        f"Clean: {clean_plant_kw:.1f} kW | Inverter: {measured_plant_kw:.1f} kW | "
        f"PM10: {weather['pm10_ugm3']} ug/m3 | Est. Soiling: {res['estimated_soiling_loss_pct']}%"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Live 3 MW Solar Plant Weather & Inverter Bridge")
    parser.add_argument("--site-id", default="utility_3mw_plant_01")
    parser.add_argument("--city", default="jodhpur")
    parser.add_argument("--lat", type=float, default=DEFAULT_LAT)
    parser.add_argument("--lon", type=float, default=DEFAULT_LON)
    parser.add_argument("--tilt", type=float, default=26.0)
    parser.add_argument("--capacity-kw", type=float, default=3000.0)
    parser.add_argument("--scada-csv", default=None, help="Path to live SCADA inverter CSV export")
    parser.add_argument("--loop-minutes", type=int, default=0, help="Set to 15 or 60 for continuous polling")
    args = parser.parse_args()

    while True:
        push_plant_packet(
            site_id=args.site_id,
            city=args.city,
            lat=args.lat,
            lon=args.lon,
            tilt=args.tilt,
            plant_kw=args.capacity_kw,
            scada_csv=args.scada_csv,
        )
        if args.loop_minutes <= 0:
            break
        time.sleep(args.loop_minutes * 60)
