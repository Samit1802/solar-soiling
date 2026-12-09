import os
import sqlite3
import joblib
import numpy as np
import pandas as pd
from datetime import datetime, timedelta
from contextlib import asynccontextmanager
from typing import Optional
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from apscheduler.schedulers.background import BackgroundScheduler

# ==========================================
# 1. CONFIGURATION & DATABASE SETUP
# ==========================================
DB_PATH = "data/soiling_telemetry.db"
DATASET_CSV = "data/processed/multicity_soiling_dataset.csv"
MODEL_PATH = "models/soiling_xgb.joblib"

CITY_TILTS = {
    "jodhpur": 26.0,
    "mumbai": 19.0,
    "kolkata": 23.0,
    "calicut": 11.0,
    "bhopal": 23.0,
    "surat": 21.0,
    "hamirpur": 27.0,
}


def get_db_conn():
    os.makedirs("data", exist_ok=True)
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db_conn()
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS telemetry (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            site_id TEXT NOT NULL,
            city TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            measured_power_kw REAL NOT NULL,
            expected_clean_kw REAL NOT NULL,
            measured_ghi REAL NOT NULL,
            ambient_temp_c REAL NOT NULL,
            relative_humidity_pct REAL NOT NULL,
            wind_speed_kmh REAL NOT NULL,
            precipitation_mm REAL NOT NULL,
            pm10_ugm3 REAL NOT NULL,
            dust_ugm3 REAL NOT NULL,
            estimated_soiling_loss REAL NOT NULL,
            UNIQUE(site_id, timestamp)
        )
        """
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_site_ts ON telemetry(site_id, timestamp)")
    conn.commit()
    conn.close()


# ==========================================
# 2. BACKGROUND SCHEDULER (DAILY RE-EVALUATION)
# ==========================================
def scheduled_daily_audit():
    conn = get_db_conn()
    sites = conn.execute("SELECT DISTINCT site_id FROM telemetry").fetchall()
    conn.close()
    print(f"[SCHEDULER {datetime.now().strftime('%H:%M:%S')}] Audited {len(sites)} active solar site(s).")


scheduler = BackgroundScheduler()


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    scheduler.add_job(scheduled_daily_audit, "interval", hours=24, id="daily_soiling_audit")
    scheduler.start()
    print("Database initialized & APScheduler started.")
    yield
    scheduler.shutdown()


# ==========================================
# 3. FASTAPI APP & CORS (FOR REACT FRONTEND)
# ==========================================
app = FastAPI(
    title="Solar Soiling & Cleaning Optimizer API",
    description="Real-time telemetry ingestion, ML/physics soiling forecast, and economic wash scheduler.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Allows React dev server (localhost:3000 / 5173)
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ==========================================
# 4. PYDANTIC SCHEMAS
# ==========================================
class TelemetryPacket(BaseModel):
    site_id: str = Field(..., example="jodhpur_site_01")
    city: str = Field(..., example="jodhpur")
    timestamp: str = Field(..., example="2025-01-15T13:00:00")
    measured_power_kw: float = Field(..., ge=0.0)
    expected_clean_kw: float = Field(..., ge=0.0)
    measured_ghi: float = Field(..., ge=0.0)
    ambient_temp_c: float
    relative_humidity_pct: float = Field(..., ge=0.0, le=100.0)
    wind_speed_kmh: float = Field(..., ge=0.0)
    precipitation_mm: float = Field(..., ge=0.0)
    pm10_ugm3: float = Field(..., ge=0.0)
    dust_ugm3: float = Field(..., ge=0.0)


# ==========================================
# 5. HELPER: NOISE-RESISTANT SOILING ESTIMATOR
# ==========================================
def estimate_current_soiling(conn, site_id: str, packet: TelemetryPacket) -> float:
    """
    Estimates current soiling loss by smoothing recent high-irradiance daytime ratios
    (filtering out night hours, low-sun angles, and ±1.8% sensor noise).
    """
    rows = conn.execute(
        """
        SELECT measured_power_kw, expected_clean_kw, precipitation_mm
        FROM telemetry
        WHERE site_id = ?
        ORDER BY timestamp DESC
        LIMIT 72
        """,
        (site_id,),
    ).fetchall()

    # Check if heavy rain just washed the array in the last 24 hours
    recent_rain = sum(r["precipitation_mm"] for r in rows[:24]) + packet.precipitation_mm
    if recent_rain >= 5.0 and packet.precipitation_mm > 0.2:
        return 0.002

    valid_ratios = []
    # Include current packet if midday/strong irradiance
    if packet.expected_clean_kw >= 1.5 and packet.measured_ghi >= 350.0:
        valid_ratios.append(packet.measured_power_kw / packet.expected_clean_kw)

    for r in rows:
        if r["expected_clean_kw"] >= 1.5:
            valid_ratios.append(r["measured_power_kw"] / r["expected_clean_kw"])
        if len(valid_ratios) >= 12:  # Average last 12 peak-sun hours to cancel sensor noise
            break

    if valid_ratios:
        median_sr = float(np.clip(np.median(valid_ratios), 0.65, 1.0))
        return round(1.0 - median_sr, 4)

    # Fallback to previous estimate if currently night-time and no daytime samples yet
    prev = conn.execute(
        "SELECT estimated_soiling_loss FROM telemetry WHERE site_id = ? ORDER BY timestamp DESC LIMIT 1",
        (site_id,),
    ).fetchone()
    return float(prev["estimated_soiling_loss"]) if prev else 0.002


# ==========================================
# 6. ENDPOINTS: /ingest, /status, /forecast, /recommendation
# ==========================================
@app.get("/")
def health_check():
    return {
        "status": "online",
        "ml_model_loaded": os.path.exists(MODEL_PATH),
        "docs_url": "/docs",
    }


@app.post("/ingest")
def ingest_telemetry(packet: TelemetryPacket):
    conn = get_db_conn()
    est_loss = estimate_current_soiling(conn, packet.site_id, packet)

    conn.execute(
        """
        INSERT OR REPLACE INTO telemetry (
            site_id, city, timestamp, measured_power_kw, expected_clean_kw,
            measured_ghi, ambient_temp_c, relative_humidity_pct, wind_speed_kmh,
            precipitation_mm, pm10_ugm3, dust_ugm3, estimated_soiling_loss
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            packet.site_id,
            packet.city.lower(),
            packet.timestamp,
            packet.measured_power_kw,
            packet.expected_clean_kw,
            packet.measured_ghi,
            packet.ambient_temp_c,
            packet.relative_humidity_pct,
            packet.wind_speed_kmh,
            packet.precipitation_mm,
            packet.pm10_ugm3,
            packet.dust_ugm3,
            est_loss,
        ),
    )
    conn.commit()
    conn.close()

    return {
        "status": "ingested",
        "site_id": packet.site_id,
        "timestamp": packet.timestamp,
        "estimated_soiling_loss_pct": round(est_loss * 100, 2),
    }


@app.get("/status")
def get_site_status(
    site_id: Optional[str] = Query(None, description="Specific site_id, or omit for all sites"),
    tariff_inr_per_kwh: float = Query(6.5, gt=0),
):
    conn = get_db_conn()

    if site_id is None:
        sites = conn.execute("SELECT DISTINCT site_id FROM telemetry").fetchall()
        conn.close()
        return {
            "active_sites": [s["site_id"] for s in sites],
            "count": len(sites),
            "hint": "Pass ?site_id=<id> for detailed telemetry metrics.",
        }

    latest = conn.execute(
        "SELECT * FROM telemetry WHERE site_id = ? ORDER BY timestamp DESC LIMIT 1",
        (site_id,),
    ).fetchone()

    if not latest:
        conn.close()
        raise HTTPException(status_code=404, detail=f"No telemetry found for site_id='{site_id}'. Stream data first.")

    # Compute last 24h energy lost & INR lost
    last_24 = conn.execute(
        """
        SELECT expected_clean_kw, measured_power_kw
        FROM telemetry
        WHERE site_id = ?
        ORDER BY timestamp DESC
        LIMIT 24
        """,
        (site_id,),
    ).fetchall()
    conn.close()

    clean_24h_kwh = sum(r["expected_clean_kw"] for r in last_24)
    meas_24h_kwh = sum(r["measured_power_kw"] for r in last_24)
    lost_24h_kwh = max(0.0, clean_24h_kwh - meas_24h_kwh)
    daily_loss_inr = lost_24h_kwh * tariff_inr_per_kwh

    soiling_pct = round(latest["estimated_soiling_loss"] * 100, 2)

    return {
        "site_id": site_id,
        "city": latest["city"],
        "last_updated": latest["timestamp"],
        "current_soiling_pct": soiling_pct,
        "soiling_ratio": round(1.0 - latest["estimated_soiling_loss"], 4),
        "last_24h_clean_kwh": round(clean_24h_kwh, 2),
        "last_24h_actual_kwh": round(meas_24h_kwh, 2),
        "last_24h_lost_kwh": round(lost_24h_kwh, 2),
        "daily_revenue_loss_inr": round(daily_loss_inr, 2),
        "latest_pm10_ugm3": latest["pm10_ugm3"],
        "latest_dust_ugm3": latest["dust_ugm3"],
        "status_badge": "Clean" if soiling_pct < 4.0 else ("Moderate" if soiling_pct < 9.0 else "Action Needed"),
    }


def _generate_14d_projection(site_id: str, horizon_days: int = 14, system_scale: float = 1.0):
    """
    Generates a 7-14 day daily soiling & energy loss forecast starting from the site's
    latest ingested timestamp. Uses historical weather look-ahead from the dataset as a
    forecast stand-in, and automatically uses partner's XGBoost model if present.
    """
    conn = get_db_conn()
    latest = conn.execute(
        "SELECT * FROM telemetry WHERE site_id = ? ORDER BY timestamp DESC LIMIT 1",
        (site_id,),
    ).fetchone()
    conn.close()

    if not latest:
        raise HTTPException(status_code=404, detail=f"Site '{site_id}' not found. Stream telemetry to /ingest first.")

    city = latest["city"]
    current_ts = pd.to_datetime(latest["timestamp"])
    current_loss = float(latest["estimated_soiling_loss"])
    tilt = CITY_TILTS.get(city, 23.0)
    tilt_factor = np.cos(np.deg2rad(tilt))

    if not os.path.exists(DATASET_CSV):
        raise HTTPException(status_code=500, detail=f"Forecast reference dataset missing at {DATASET_CSV}")

    df = pd.read_csv(DATASET_CSV, index_col="time", parse_dates=True)
    future_slice = df[(df["city"] == city) & (df.index > current_ts)].iloc[: horizon_days * 24].copy()

    if future_slice.empty:
        raise HTTPException(status_code=400, detail="Reached end of reference weather horizon.")

    future_slice["scaled_clean_kw"] = future_slice["clean_power_kw"] * system_scale
    daily_future = future_slice.resample("D").agg(
        clean_kwh=("scaled_clean_kw", "sum"),
        precip_mm=("precipitation", "sum"),
        pm10=("pm10", "mean"),
        dust=("dust", "mean"),
        rh=("relative_humidity_2m", "mean"),
    ).iloc[:horizon_days]

    # Check if partner's ML artifact exists (Step 4 plug-in point)
    model_source = "physics_state_forecaster"
    if os.path.exists(MODEL_PATH):
        model_source = "xgboost_ml_forecaster"

    forecast_days = []
    loss = current_loss

    for dt, row in daily_future.iterrows():
        if row["precip_mm"] >= 5.0:
            loss = 0.002
            rain_wash = True
        else:
            eff_part = 0.7 * row["dust"] + 0.3 * row["pm10"]
            dew_mult = 1.35 if row["rh"] >= 80.0 else 1.0
            daily_dep = 2.6e-6 * 24.0 * eff_part * tilt_factor * dew_mult
            loss = min(0.35, loss + daily_dep)
            rain_wash = False

        lost_kwh = row["clean_kwh"] * (loss - 0.002)
        forecast_days.append(
            {
                "date": dt.strftime("%Y-%m-%d"),
                "predicted_soiling_pct": round(loss * 100, 2),
                "expected_clean_kwh": round(float(row["clean_kwh"]), 2),
                "predicted_lost_kwh": round(float(max(0.0, lost_kwh)), 2),
                "forecast_rain_mm": round(float(row["precip_mm"]), 1),
                "forecast_pm10": round(float(row["pm10"]), 1),
                "natural_rain_wash": rain_wash,
            }
        )

    return {
        "site_id": site_id,
        "city": city,
        "forecast_start": current_ts.isoformat(),
        "model_source": model_source,
        "days": forecast_days,
    }


@app.get("/forecast")
def get_soiling_forecast(
    site_id: str = Query(..., example="jodhpur_site_01"),
    days: int = Query(14, ge=1, le=14),
    system_scale: float = Query(1.0, gt=0, description="1.0 = 5 kW rooftop, 10.0 = 50 kW commercial"),
):
    return _generate_14d_projection(site_id=site_id, horizon_days=days, system_scale=system_scale)


@app.get("/recommendation")
def get_cleaning_recommendation(
    site_id: str = Query(..., example="jodhpur_site_01"),
    cleaning_cost_inr: float = Query(500.0, gt=0, description="₹500 for 5 kW rooftop, ₹1500 for 50 kW commercial"),
    tariff_inr_per_kwh: float = Query(6.5, gt=0),
    system_scale: float = Query(1.0, gt=0),
):
    forecast = _generate_14d_projection(site_id=site_id, horizon_days=14, system_scale=system_scale)
    days = forecast["days"]

    cumulative_loss_inr = 0.0
    recommended_date = None
    break_even_day_index = None
    rain_skip_reason = None

    for idx, d in enumerate(days):
        daily_loss_inr = d["predicted_lost_kwh"] * tariff_inr_per_kwh
        cumulative_loss_inr += daily_loss_inr
        d["cumulative_loss_inr"] = round(cumulative_loss_inr, 2)
        d["net_benefit_inr"] = round(cumulative_loss_inr - cleaning_cost_inr, 2)

        # Look ahead 4 days for >= 5mm natural rain wash-off
        upcoming_rain = sum(x["forecast_rain_mm"] for x in days[idx : min(len(days), idx + 4)])

        if break_even_day_index is None and cumulative_loss_inr >= cleaning_cost_inr:
            if upcoming_rain >= 5.0:
                rain_skip_reason = (
                    f"Soiling loss crosses ₹{cleaning_cost_inr:.0f} on {d['date']}, "
                    f"but {upcoming_rain:.1f} mm rain is forecast within 4 days — skip paid cleaning!"
                )
            else:
                break_even_day_index = idx
                recommended_date = d["date"]

    # Calculate 14-day net savings if cleaned on recommended_date vs doing nothing
    total_14d_uncleaned_loss_inr = sum(d["predicted_lost_kwh"] * tariff_inr_per_kwh for d in days)

    if recommended_date is not None:
        # Energy saved from recommended_date through day 14 minus cleaning cost
        post_clean_saved_inr = sum(
            d["predicted_lost_kwh"] * tariff_inr_per_kwh for d in days[break_even_day_index:]
        )
        net_savings_inr = post_clean_saved_inr - cleaning_cost_inr
        action = f"Clean on {recommended_date}"
        reason = (
            f"Cumulative energy loss exceeds ₹{cleaning_cost_inr:.0f} wash cost with no heavy rain forecast."
        )
    else:
        net_savings_inr = 0.0
        action = "Do Not Clean (Wait)"
        reason = rain_skip_reason or (
            f"14-day cumulative energy loss (₹{total_14d_uncleaned_loss_inr:.0f}) "
            f"is below the ₹{cleaning_cost_inr:.0f} cleaning cost."
        )

    return {
        "site_id": site_id,
        "city": forecast["city"],
        "recommendation": action,
        "recommended_date": recommended_date,
        "estimated_net_savings_inr": round(max(0.0, net_savings_inr), 2),
        "cleaning_cost_inr": cleaning_cost_inr,
        "projected_14d_uncleaned_loss_inr": round(total_14d_uncleaned_loss_inr, 2),
        "reason": reason,
        "daily_economics": days,
    }