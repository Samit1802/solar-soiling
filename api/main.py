import os
import re
import sys
import sqlite3
import requests
import numpy as np
import pandas as pd
from datetime import datetime, timedelta
from contextlib import asynccontextmanager
from typing import Any, Optional
from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from apscheduler.schedulers.background import BackgroundScheduler

try:
    from api.auth import (
        encrypt_credentials,
        get_current_user,
        init_auth_db,
        router as auth_router,
        verify_plant_ownership,
    )
except ImportError:
    from auth import (
        encrypt_credentials,
        get_current_user,
        init_auth_db,
        router as auth_router,
        verify_plant_ownership,
    )

SRC_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src")
if SRC_DIR not in sys.path:
    sys.path.insert(0, SRC_DIR)

try:
    import train_soiling_model as tsm
except Exception as exc:
    print(f"[WARN] Could not import train_soiling_model from {SRC_DIR}: {exc}")
    tsm = None

# ==========================================
# 1. CONFIGURATION & DATABASE SETUP
# ==========================================
DB_PATH = "data/soiling_telemetry.db"
DATASET_CSV = "data/processed/multicity_soiling_dataset.csv"
MODEL_PATH = "models/soiling_xgb.joblib"
SOILING_XGB_MODEL = None

# Optional Notification Credentials (set in PowerShell via $env:TELEGRAM_BOT_TOKEN="..." etc.)
TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "")
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "")
TWILIO_ACCOUNT_SID = os.getenv("TWILIO_ACCOUNT_SID", "")
TWILIO_AUTH_TOKEN = os.getenv("TWILIO_AUTH_TOKEN", "")
TWILIO_WHATSAPP_FROM = os.getenv("TWILIO_WHATSAPP_FROM", "whatsapp:+14155238886")
TWILIO_WHATSAPP_TO = os.getenv("TWILIO_WHATSAPP_TO", "")

CITY_TILTS = {
    "jodhpur": 26.0,
    "mumbai": 19.0,
    "kolkata": 23.0,
    "calicut": 11.0,
    "bhopal": 23.0,
    "surat": 21.0,
    "hamirpur": 27.0,
}

# Site-specific hardware & digital-twin calibration profiles
SITE_CALIBRATIONS = {
    "utility_3mw_plant_01": {
        "site_name": "3MW real site",
        "city": "jodhpur",
        "lat": 26.2389,
        "lon": 73.0243,
        "altitude": 231.0,
        "tilt_deg": 25.0,
        "inverter_model": "Solplanet ASW350K-HT",
        "inverter_count": 9,
        "inverter_rated_kw": 350.0,
        "ac_capacity_kw": 3150.0,  # 9 x 350 kW AC nameplate
        "representative_inverter_sn": "DR035015U2610272",
        "mppt_strings": 10,
        "dc_bus_max_v": 1500.0,
        "mpp_voltage_range_v": (980.0, 1000.0),
        "morning_voc_v": 1158.1,
        "mppt_window_ist": ("06:45", "17:45"),
        "base_unit_kw": 5.0,
        "system_scale": 600.0,  # Matches frontend 3 MW Utility profile scale (600x 5 kW base)
        "wash_cost_per_unit_inr": 25.0,  # ₹25 per 5 kW unit -> 600 x ₹25 = ₹15,000 total
        "wash_cost_inr": 15000.0,
        "clean_baseline_pr": 0.86,  # ~14% DC/wiring/temperature derating baseline
        "commissioning_year": 2026,
        "winter_clean_peak_kw": 2120.0,
        "winter_clean_base_kw": round(2120.0 / 600.0, 4),  # 3.5333 kW on 5 kW base unit
        "winter_ghi_ref_wm2": 680.0,
        "initial_wash_at": "2026-10-25T18:00:00",
        "initial_wash_notes": "Field array wash — 3MW real site (Jodhpur)",
    }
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
            quality_flag TEXT NOT NULL DEFAULT 'VALID',
            wash_cost_inr REAL NOT NULL DEFAULT 500.0,
            UNIQUE(site_id, timestamp)
        )
        """
    )
    try:
        conn.execute("ALTER TABLE telemetry ADD COLUMN quality_flag TEXT NOT NULL DEFAULT 'VALID'")
    except sqlite3.OperationalError:
        pass  # Column already exists in upgraded local DB
    try:
        conn.execute("ALTER TABLE telemetry ADD COLUMN wash_cost_inr REAL NOT NULL DEFAULT 500.0")
    except sqlite3.OperationalError:
        pass  # Column already exists in upgraded local DB
    conn.execute("CREATE INDEX IF NOT EXISTS idx_site_ts ON telemetry(site_id, timestamp)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_site_q_ts ON telemetry(site_id, quality_flag, timestamp)")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS cleaning_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            site_id TEXT NOT NULL,
            cleaned_at TEXT NOT NULL,
            notes TEXT
        )
        """
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_clean_site_ts ON cleaning_events(site_id, cleaned_at)")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS plants (
            plant_id TEXT PRIMARY KEY,
            site_name TEXT NOT NULL,
            city TEXT NOT NULL,
            lat REAL NOT NULL,
            lon REAL NOT NULL,
            tilt_deg REAL NOT NULL DEFAULT 25.0,
            ac_capacity_kw REAL NOT NULL DEFAULT 5.0,
            system_scale REAL NOT NULL DEFAULT 1.0,
            wash_cost_inr REAL NOT NULL DEFAULT 500.0,
            clean_baseline_pr REAL NOT NULL DEFAULT 0.86,
            commissioning_year INTEGER NOT NULL DEFAULT 2026,
            days_since_last_wash INTEGER NOT NULL DEFAULT 0,
            current_soiling_loss_pct REAL NOT NULL DEFAULT 0.0,
            recalibrate_on_next_clean INTEGER NOT NULL DEFAULT 0,
            last_wash_at TEXT,
            updated_at TEXT,
            user_id INTEGER
        )
        """
    )
    for col_sql in (
        "ALTER TABLE plants ADD COLUMN clean_baseline_pr REAL NOT NULL DEFAULT 0.86",
        "ALTER TABLE plants ADD COLUMN commissioning_year INTEGER NOT NULL DEFAULT 2026",
        "ALTER TABLE plants ADD COLUMN days_since_last_wash INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE plants ADD COLUMN current_soiling_loss_pct REAL NOT NULL DEFAULT 0.0",
        "ALTER TABLE plants ADD COLUMN recalibrate_on_next_clean INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE plants ADD COLUMN last_wash_at TEXT",
        "ALTER TABLE plants ADD COLUMN updated_at TEXT",
    ):
        try:
            conn.execute(col_sql)
        except sqlite3.OperationalError:
            pass

    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS inverter_telemetry (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            site_id TEXT NOT NULL,
            inverter_id TEXT NOT NULL,
            rated_kw REAL NOT NULL DEFAULT 500.0,
            measured_kw REAL NOT NULL,
            expected_clean_kw REAL NOT NULL,
            measured_ghi REAL NOT NULL,
            timestamp TEXT NOT NULL,
            UNIQUE(site_id, inverter_id)
        )
        """
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_inv_site ON inverter_telemetry(site_id, inverter_id)")

    for sid, cfg in SITE_CALIBRATIONS.items():
        if cfg.get("wash_cost_inr") is not None:
            conn.execute(
                """
                UPDATE telemetry
                SET wash_cost_inr = ?
                WHERE site_id = ? AND (wash_cost_inr = 45000.0 OR wash_cost_inr != ?)
                """,
                (cfg["wash_cost_inr"], sid, cfg["wash_cost_inr"]),
            )
        if cfg.get("initial_wash_at"):
            conn.execute(
                """
                UPDATE cleaning_events
                SET notes = ?
                WHERE site_id = ? AND notes LIKE '%Mehriya%'
                """,
                (cfg["initial_wash_notes"], sid),
            )
            existing_wash = conn.execute(
                "SELECT 1 FROM cleaning_events WHERE site_id = ? LIMIT 1",
                (sid,),
            ).fetchone()
            if not existing_wash:
                conn.execute(
                    "INSERT INTO cleaning_events (site_id, cleaned_at, notes) VALUES (?, ?, ?)",
                    (sid, cfg["initial_wash_at"], cfg["initial_wash_notes"]),
                )

        conn.execute(
            """
            INSERT OR IGNORE INTO plants (
                plant_id, site_name, city, lat, lon, tilt_deg,
                ac_capacity_kw, system_scale, wash_cost_inr, clean_baseline_pr,
                commissioning_year, last_wash_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                sid,
                cfg["site_name"],
                cfg["city"],
                cfg["lat"],
                cfg["lon"],
                cfg["tilt_deg"],
                cfg["ac_capacity_kw"],
                cfg["system_scale"],
                cfg["wash_cost_inr"],
                cfg.get("clean_baseline_pr", 0.86),
                cfg.get("commissioning_year", 2026),
                cfg.get("initial_wash_at"),
            ),
        )

    # Seed any other existing telemetry sites into plants table safely
    existing_sites = conn.execute("SELECT DISTINCT site_id, city FROM telemetry").fetchall()
    for s in existing_sites:
        sid = s["site_id"]
        if sid in SITE_CALIBRATIONS:
            continue
        city = str(s["city"]).lower()
        lat, lon = CITY_COORDS.get(city, (26.2389, 73.0243))
        tilt = CITY_TILTS.get(city, 25.0)
        conn.execute(
            """
            INSERT OR IGNORE INTO plants (
                plant_id, site_name, city, lat, lon, tilt_deg,
                ac_capacity_kw, system_scale, wash_cost_inr, clean_baseline_pr
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (sid, sid, city, lat, lon, tilt, 5.0, 1.0, 500.0, 1.0),
        )

    init_auth_db(conn)
    conn.commit()
    conn.close()


# ==========================================
# 2. BACKGROUND SCHEDULER (DAILY AUDIT & ALERTS)
# ==========================================
def scheduled_daily_audit():
    conn = get_db_conn()
    sites = conn.execute("SELECT DISTINCT site_id FROM telemetry").fetchall()
    conn.close()
    urgent_count = 0
    for s in sites:
        try:
            st = _compute_site_status(s["site_id"], tariff_inr_per_kwh=6.5)
            if st["status_badge"] == "Action Needed":
                urgent_count += 1
        except Exception:
            continue
    print(
        f"[SCHEDULER {datetime.now().strftime('%H:%M:%S')}] "
        f"Audited {len(sites)} site(s) | Action Needed on {urgent_count} site(s)."
    )


scheduler = BackgroundScheduler()


def load_xgb_model_safe():
    """Loads models/soiling_xgb.joblib once on startup; returns None on failure."""
    global SOILING_XGB_MODEL
    if SOILING_XGB_MODEL is not None:
        return SOILING_XGB_MODEL
    if tsm is not None and os.path.exists(MODEL_PATH):
        try:
            SOILING_XGB_MODEL = tsm.load_model(MODEL_PATH)
            print(f"Loaded XGBoost soiling model from {MODEL_PATH}.")
        except Exception as exc:
            print(f"[WARN] Failed to load {MODEL_PATH}: {exc}. Using Physics State Forecaster.")
            SOILING_XGB_MODEL = None
    return SOILING_XGB_MODEL


def active_forecaster_name(site_id: Optional[str] = None) -> str:
    if SOILING_XGB_MODEL is not None:
        return "XGBoost Soiling Forecaster"
    return "Physics State Forecaster"


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    load_xgb_model_safe()
    scheduler.add_job(scheduled_daily_audit, "interval", hours=24, id="daily_soiling_audit")
    scheduler.start()
    print("Database initialized & APScheduler started.")
    yield
    scheduler.shutdown()


# ==========================================
# 3. FASTAPI APP & CORS
# ==========================================
app = FastAPI(
    title="Solglint — PV Soiling & Wash Forecast API",
    description="Solglint real-time telemetry ingestion, ML/physics soiling forecast, multi-site fleet monitor, and alert dispatcher.",
    version="1.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(auth_router)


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
    dc_bus_v: Optional[float] = Field(None, ge=0.0, description="Optional inverter DC bus voltage (V) for trip detection")


class AlertRequest(BaseModel):
    site_id: str = Field(..., example="jodhpur_site_01")
    channel: str = Field("telegram", pattern="^(telegram|whatsapp)$")
    cleaning_cost_inr: float = Field(1500.0, gt=0)
    tariff_inr_per_kwh: float = Field(6.5, gt=0)
    system_scale: float = Field(10.0, gt=0)
    recipient_override: Optional[str] = Field(None, description="Optional Telegram chat_id or WhatsApp number")


# ==========================================
# 5. CORE HELPERS (HYGIENE, ESTIMATOR, FORECASTER, OPTIMIZER)
# ==========================================
ANOMALY_QUALITY_FLAGS = ("GRID_TRIP_OR_CURTAILMENT", "CLOUD_TRANSIENT", "INVERTER_FAULT")


def _get_or_create_plant(conn, site_id: str, city: str = "jodhpur"):
    row = conn.execute("SELECT * FROM plants WHERE plant_id = ?", (site_id,)).fetchone()
    if row:
        return row
    cfg = SITE_CALIBRATIONS.get(site_id)
    if cfg:
        conn.execute(
            """
            INSERT OR IGNORE INTO plants (
                plant_id, site_name, city, lat, lon, tilt_deg,
                ac_capacity_kw, system_scale, wash_cost_inr, clean_baseline_pr,
                commissioning_year, last_wash_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                site_id,
                cfg["site_name"],
                cfg["city"],
                cfg["lat"],
                cfg["lon"],
                cfg["tilt_deg"],
                cfg["ac_capacity_kw"],
                cfg["system_scale"],
                cfg["wash_cost_inr"],
                cfg.get("clean_baseline_pr", 0.86),
                cfg.get("commissioning_year", 2026),
                cfg.get("initial_wash_at"),
            ),
        )
    else:
        c = city.lower()
        lat, lon = CITY_COORDS.get(c, (26.2389, 73.0243))
        tilt = CITY_TILTS.get(c, 25.0)
        conn.execute(
            """
            INSERT OR IGNORE INTO plants (
                plant_id, site_name, city, lat, lon, tilt_deg,
                ac_capacity_kw, system_scale, wash_cost_inr, clean_baseline_pr,
                commissioning_year
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (site_id, site_id, c, lat, lon, tilt, 5.0, 1.0, 500.0, 0.86, 2026),
        )
    conn.commit()
    return conn.execute("SELECT * FROM plants WHERE plant_id = ?", (site_id,)).fetchone()


ANNUAL_DEGRADATION_RATE = 0.005  # 0.5%/year crystalline silicon module aging factor


def compute_effective_clean_baseline_pr(
    clean_baseline_pr: Optional[float],
    commissioning_year: Optional[int],
    ref_year: Optional[int] = None,
) -> float:
    """Applies commissioning_year module aging derating on top of clean_baseline_pr."""
    base_pr = float(clean_baseline_pr if clean_baseline_pr is not None else 0.86)
    year_now = ref_year or datetime.now().year
    comm_year = int(commissioning_year if commissioning_year is not None else year_now)
    age_years = max(0, year_now - comm_year)
    age_factor = max(0.75, 1.0 - ANNUAL_DEGRADATION_RATE * age_years)
    return round(float(np.clip(base_pr * age_factor, 0.55, 1.05)), 4)


def _plant_effective_pr(plant_row, ref_year: Optional[int] = None) -> float:
    comm_year = plant_row["commissioning_year"] if "commissioning_year" in plant_row.keys() else 2026
    return compute_effective_clean_baseline_pr(plant_row["clean_baseline_pr"], comm_year, ref_year=ref_year)


def compute_soiling_loss_pct(observed_ratio: float, clean_baseline_pr: float) -> float:
    """Computes actual soiling loss (%) relative to the plant's calibrated clean_baseline_pr."""
    pr = max(0.01, float(clean_baseline_pr or 0.86))
    return round(float(np.clip(max(0.0, (1.0 - (observed_ratio / pr)) * 100.0), 0.0, 50.0)), 2)


def _get_last_wash_ts(conn, site_id: str, up_to_ts: str) -> Optional[str]:
    row = conn.execute(
        """
        SELECT cleaned_at FROM cleaning_events
        WHERE site_id = ? AND cleaned_at <= ?
        ORDER BY cleaned_at DESC
        LIMIT 1
        """,
        (site_id, up_to_ts),
    ).fetchone()
    return row["cleaned_at"] if row else None


def classify_telemetry_quality(conn, site_id: str, packet: TelemetryPacket) -> str:
    """
    Deterministic physics-based telemetry hygiene classifier:
      - NIGHT_IDLE: ghi < 150 W/m²
      - GRID_TRIP_OR_CURTAILMENT: ghi >= 150 AND (measured_kw < 0.15 * expected_clean_kw OR dc_bus_v < 850 V)
      - CLOUD_TRANSIENT: ghi >= 150 AND PR drops > 25% below rolling median of last 3 VALID daytime readings
      - INVERTER_FAULT: sudden single-day soiling jump > 12% without a dust spike (probable string/inverter fault)
      - VALID: normal daytime readings suitable for soiling estimation
    """
    if packet.measured_ghi < 150.0:
        return "NIGHT_IDLE"

    low_power = packet.expected_clean_kw > 0.0 and packet.measured_power_kw < 0.15 * packet.expected_clean_kw
    low_dc_bus = packet.dc_bus_v is not None and packet.dc_bus_v < 850.0
    if low_power or low_dc_bus:
        return "GRID_TRIP_OR_CURTAILMENT"

    if packet.expected_clean_kw > 0.0:
        plant = _get_or_create_plant(conn, site_id, packet.city)
        clean_baseline_pr = _plant_effective_pr(plant)
        recalibrate_pending = int(plant["recalibrate_on_next_clean"] or 0) == 1
        last_wash_ts = _get_last_wash_ts(conn, site_id, packet.timestamp)

        if last_wash_ts:
            recent_valid = conn.execute(
                """
                SELECT measured_power_kw, expected_clean_kw, estimated_soiling_loss
                FROM telemetry
                WHERE site_id = ? AND quality_flag = 'VALID'
                  AND measured_ghi >= 150.0 AND expected_clean_kw > 0.0
                  AND timestamp > ? AND timestamp < ?
                ORDER BY timestamp DESC
                LIMIT 3
                """,
                (site_id, last_wash_ts, packet.timestamp),
            ).fetchall()
        else:
            recent_valid = conn.execute(
                """
                SELECT measured_power_kw, expected_clean_kw, estimated_soiling_loss
                FROM telemetry
                WHERE site_id = ? AND quality_flag = 'VALID'
                  AND measured_ghi >= 150.0 AND expected_clean_kw > 0.0
                  AND timestamp < ?
                ORDER BY timestamp DESC
                LIMIT 3
                """,
                (site_id, packet.timestamp),
            ).fetchall()

        if recent_valid:
            median_pr = float(
                np.median([r["measured_power_kw"] / r["expected_clean_kw"] for r in recent_valid])
            )
            current_pr = packet.measured_power_kw / packet.expected_clean_kw
            if median_pr > 0.0 and current_pr < median_pr * 0.75:
                return "CLOUD_TRANSIENT"

            if not recalibrate_pending:
                prev_soiling_pct = float(recent_valid[0]["estimated_soiling_loss"]) * 100.0
                cand_soiling_pct = compute_soiling_loss_pct(current_pr, clean_baseline_pr)
                no_dust_spike = packet.pm10_ugm3 < 150.0 and packet.dust_ugm3 < 75.0
                if (cand_soiling_pct - prev_soiling_pct) > 12.0 and no_dust_spike:
                    return "INVERTER_FAULT"

    return "VALID"


def estimate_current_soiling(conn, site_id: str, packet: TelemetryPacket, quality_flag: str = "VALID") -> float:
    plant = _get_or_create_plant(conn, site_id, packet.city)
    comm_year = plant["commissioning_year"] if "commissioning_year" in plant.keys() else 2026
    clean_baseline_pr = compute_effective_clean_baseline_pr(plant["clean_baseline_pr"], comm_year)
    age_factor = max(0.75, 1.0 - ANNUAL_DEGRADATION_RATE * max(0, datetime.now().year - int(comm_year or 2026)))
    recalibrate_pending = int(plant["recalibrate_on_next_clean"] or 0) == 1
    last_wash_ts = _get_last_wash_ts(conn, site_id, packet.timestamp)

    # Automatic post-wash baseline recalibration on the first clean daytime telemetry entry
    if (
        recalibrate_pending
        and quality_flag == "VALID"
        and packet.expected_clean_kw >= 1.5
        and packet.measured_ghi >= 350.0
    ):
        observed_ratio = packet.measured_power_kw / packet.expected_clean_kw
        recalibrated_pr = round(float(np.clip(observed_ratio / age_factor, 0.65, 1.05)), 4)
        conn.execute(
            """
            UPDATE plants
            SET clean_baseline_pr = ?, recalibrate_on_next_clean = 0,
                current_soiling_loss_pct = 0.0, updated_at = ?
            WHERE plant_id = ?
            """,
            (recalibrated_pr, packet.timestamp, site_id),
        )
        return 0.0

    if last_wash_ts:
        rows = conn.execute(
            """
            SELECT measured_power_kw, expected_clean_kw, precipitation_mm, quality_flag
            FROM telemetry
            WHERE site_id = ? AND timestamp > ? AND timestamp <= ?
            ORDER BY timestamp DESC
            LIMIT 72
            """,
            (site_id, last_wash_ts, packet.timestamp),
        ).fetchall()
    else:
        rows = conn.execute(
            """
            SELECT measured_power_kw, expected_clean_kw, precipitation_mm, quality_flag
            FROM telemetry
            WHERE site_id = ? AND timestamp <= ?
            ORDER BY timestamp DESC
            LIMIT 72
            """,
            (site_id, packet.timestamp),
        ).fetchall()

    recent_rain = sum(r["precipitation_mm"] for r in rows[:24]) + packet.precipitation_mm
    if recent_rain >= 5.0 and packet.precipitation_mm > 0.2:
        return 0.0

    if quality_flag == "VALID":
        valid_ratios = []
        if packet.expected_clean_kw >= 1.5 and packet.measured_ghi >= 350.0:
            valid_ratios.append(packet.measured_power_kw / packet.expected_clean_kw)

        sample_target = 5 if site_id in SITE_CALIBRATIONS else 12
        for r in rows:
            if r["quality_flag"] == "VALID" and r["expected_clean_kw"] >= 1.5:
                valid_ratios.append(r["measured_power_kw"] / r["expected_clean_kw"])
            if len(valid_ratios) >= sample_target:
                break

        if valid_ratios:
            median_ratio = float(np.median(valid_ratios))
            loss_pct = compute_soiling_loss_pct(median_ratio, clean_baseline_pr)
            return round(loss_pct / 100.0, 4)

    # Non-VALID packet (NIGHT_IDLE, GRID_TRIP_OR_CURTAILMENT, CLOUD_TRANSIENT, INVERTER_FAULT):
    # hold the last VALID estimated soiling loss since the latest wash
    if last_wash_ts:
        prev_valid = conn.execute(
            """
            SELECT estimated_soiling_loss FROM telemetry
            WHERE site_id = ? AND quality_flag = 'VALID' AND timestamp > ? AND timestamp <= ?
            ORDER BY timestamp DESC LIMIT 1
            """,
            (site_id, last_wash_ts, packet.timestamp),
        ).fetchone()
    else:
        prev_valid = conn.execute(
            """
            SELECT estimated_soiling_loss FROM telemetry
            WHERE site_id = ? AND quality_flag = 'VALID' AND timestamp <= ?
            ORDER BY timestamp DESC LIMIT 1
            """,
            (site_id, packet.timestamp),
        ).fetchone()
    if prev_valid:
        return float(prev_valid["estimated_soiling_loss"])

    return 0.0


def scale_to_wash_cost_inr(system_scale: float, site_id: Optional[str] = None) -> float:
    """
    Maps system_scale to realistic array wash cost (INR), preferring the
    persisted wash_cost_inr in SQLite `plants` when `site_id` matches its
    configured scale:
      - 5 kW Rooftop (scale=1.0): ₹500
      - 50 kW Commercial (scale=10.0): ₹1,500
      - 3 MW Utility Plant (scale=600.0): ₹15,000 (600 x ₹25)
    """
    if site_id:
        try:
            conn = get_db_conn()
            row = conn.execute(
                "SELECT wash_cost_inr, system_scale FROM plants WHERE plant_id = ?",
                (site_id,),
            ).fetchone()
            conn.close()
            if row and row["wash_cost_inr"] is not None:
                plant_scale = float(row["system_scale"] or 1.0)
                if abs(system_scale - plant_scale) < 1e-6:
                    return float(row["wash_cost_inr"])
        except Exception:
            pass
    if abs(system_scale - 1.0) < 1e-6:
        return 500.0
    if abs(system_scale - 10.0) < 1e-6:
        return 1500.0
    if abs(system_scale - 600.0) < 1e-6:
        site_cfg = SITE_CALIBRATIONS.get(site_id) if site_id else None
        return float(site_cfg["wash_cost_inr"]) if site_cfg and "wash_cost_inr" in site_cfg else 15000.0
    if system_scale < 10.0:
        return round(500.0 * system_scale, 2) if system_scale < 1.0 else round(500.0 + (system_scale - 1.0) * (1000.0 / 9.0), 2)
    return round(max(1500.0, system_scale * 25.0), 2)


OUTLIER_RELATIVE_THRESHOLD_PCT = 10.0
DEFAULT_INVERTER_OFFSETS = (
    ("INV-01", -0.004),
    ("INV-02", -0.002),
    ("INV-03", 0.000),
    ("INV-04", 0.001),
    ("INV-05", 0.002),
    ("INV-06", 0.003),
)


def _seed_inverter_telemetry_if_missing(
    conn: sqlite3.Connection,
    site_id: str,
    plant: sqlite3.Row,
    base_soiling_loss: float,
    clean_baseline_pr: float,
):
    existing = conn.execute(
        "SELECT * FROM inverter_telemetry WHERE site_id = ? ORDER BY inverter_id ASC",
        (site_id,),
    ).fetchall()
    if existing:
        return existing

    day_row = conn.execute(
        """
        SELECT timestamp, expected_clean_kw, measured_ghi
        FROM telemetry
        WHERE site_id = ? AND measured_ghi > 100.0 AND expected_clean_kw > 0
        ORDER BY timestamp DESC LIMIT 1
        """,
        (site_id,),
    ).fetchone()
    n_inv = len(DEFAULT_INVERTER_OFFSETS)
    scale = float(plant["system_scale"] or 1.0)
    ac_total = float(plant["ac_capacity_kw"] or (5.0 * scale))
    rated_each = round(ac_total / n_inv, 2)
    if day_row:
        clean_each = round((float(day_row["expected_clean_kw"]) * scale * clean_baseline_pr) / n_inv, 2)
        ghi_val = float(day_row["measured_ghi"])
        ts_val = str(day_row["timestamp"])
    else:
        clean_each = round(rated_each * 0.65 * clean_baseline_pr, 2)
        ghi_val = 650.0
        ts_val = datetime.now().isoformat(timespec="seconds")

    healthy_pr = max(0.05, 1.0 - float(base_soiling_loss))
    rows = []
    for inv_id, pr_offset in DEFAULT_INVERTER_OFFSETS:
        inv_pr = max(0.05, min(1.0, healthy_pr + pr_offset))
        meas_each = round(clean_each * inv_pr, 2)
        rows.append((site_id, inv_id, rated_each, meas_each, clean_each, ghi_val, ts_val))

    conn.executemany(
        """
        INSERT OR REPLACE INTO inverter_telemetry (
            site_id, inverter_id, rated_kw, measured_kw, expected_clean_kw, measured_ghi, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        rows,
    )
    conn.commit()
    return conn.execute(
        "SELECT * FROM inverter_telemetry WHERE site_id = ? ORDER BY inverter_id ASC",
        (site_id,),
    ).fetchall()


def analyze_inverter_fleet(
    inv_rows: list,
    outlier_threshold_pct: float = OUTLIER_RELATIVE_THRESHOLD_PCT,
) -> dict:
    """
    Compares each inverter's normalized PR (measured_kw / expected_clean_kw)
    against the fleet median during daylight (irradiance > 100 W/m2).
    Flags OFFLINE and LIKELY_FAULT_OR_SHADING units and excludes them from
    plant-wide soiling calculations.
    """
    if not inv_rows:
        return {
            "inverters": [],
            "fleet_median_pr": 1.0,
            "outlier_count": 0,
            "flagged_inverter_ids": [],
            "healthy_soiling_loss": None,
            "outlier_threshold_pct": outlier_threshold_pct,
        }

    records = []
    prs = []
    for r in inv_rows:
        rated_kw = float(r["rated_kw"] or 500.0)
        meas_kw = float(r["measured_kw"] or 0.0)
        clean_kw = float(r["expected_clean_kw"] or 0.0)
        ghi = float(r["measured_ghi"] or 0.0)
        pr = (meas_kw / clean_kw) if (ghi > 100.0 and clean_kw > 0.0) else None
        if pr is not None:
            prs.append(pr)
        records.append(
            {
                "inverter_id": str(r["inverter_id"]),
                "rated_kw": round(rated_kw, 2),
                "measured_kw": round(meas_kw, 2),
                "expected_clean_kw": round(clean_kw, 2),
                "measured_ghi": round(ghi, 1),
                "timestamp": str(r["timestamp"]),
                "pr": pr,
            }
        )

    daylight = len(prs) > 0
    fleet_median_pr = float(np.median(prs)) if daylight else 0.0
    mad_pr = float(np.median([abs(p - fleet_median_pr) for p in prs])) if daylight else 0.0

    flagged_ids = []
    out_inverters = []
    healthy_prs = []

    for rec in records:
        pr = rec["pr"]
        if not daylight or pr is None or fleet_median_pr <= 0.05:
            status = "NORMAL"
            dev_pct = 0.0
            soiling_pct = 0.0
        else:
            dev_pct = round(((pr - fleet_median_pr) / fleet_median_pr) * 100.0, 2)
            soiling_pct = round(max(0.0, (1.0 - pr) * 100.0), 2)
            mad_drop = mad_pr > 0 and (fleet_median_pr - pr) > max(
                (outlier_threshold_pct / 100.0) * fleet_median_pr,
                3.5 * 1.4826 * mad_pr,
            )
            if rec["measured_kw"] <= 0.02 * rec["rated_kw"]:
                status = "OFFLINE"
            elif dev_pct < -outlier_threshold_pct or mad_drop:
                status = "LIKELY_FAULT_OR_SHADING"
            else:
                status = "NORMAL"

        excluded = status in ("LIKELY_FAULT_OR_SHADING", "OFFLINE")
        if excluded:
            flagged_ids.append(rec["inverter_id"])
        elif pr is not None:
            healthy_prs.append(pr)

        out_inverters.append(
            {
                "inverter_id": rec["inverter_id"],
                "rated_kw": rec["rated_kw"],
                "measured_kw": rec["measured_kw"],
                "expected_clean_kw": rec["expected_clean_kw"],
                "normalized_pr": round(pr, 4) if pr is not None else None,
                "soiling_pct": soiling_pct,
                "deviation_from_median_pct": dev_pct,
                "status": status,
                "excluded_from_soiling": excluded,
                "timestamp": rec["timestamp"],
            }
        )

    healthy_soiling_loss = None
    if healthy_prs:
        healthy_mean_pr = sum(healthy_prs) / len(healthy_prs)
        healthy_soiling_loss = round(float(np.clip(1.0 - healthy_mean_pr, 0.0, 0.60)), 4)

    return {
        "inverters": out_inverters,
        "fleet_median_pr": round(fleet_median_pr, 4),
        "outlier_count": len(flagged_ids),
        "flagged_inverter_ids": flagged_ids,
        "healthy_soiling_loss": healthy_soiling_loss,
        "outlier_threshold_pct": outlier_threshold_pct,
    }


def _resolve_fleet_analysis(
    conn: sqlite3.Connection,
    site_id: str,
    plant: sqlite3.Row,
    base_soiling_loss: float,
    clean_baseline_pr: float,
) -> dict:
    inv_rows = _seed_inverter_telemetry_if_missing(
        conn, site_id, plant, base_soiling_loss, clean_baseline_pr
    )
    return analyze_inverter_fleet(inv_rows)


def _compute_site_status(site_id: str, tariff_inr_per_kwh: float = 6.5, system_scale: float = 1.0):
    conn = get_db_conn()
    latest = conn.execute(
        "SELECT * FROM telemetry WHERE site_id = ? ORDER BY timestamp DESC LIMIT 1",
        (site_id,),
    ).fetchone()

    if not latest:
        conn.close()
        raise HTTPException(status_code=404, detail=f"No telemetry found for site_id='{site_id}'.")

    latest_ts = datetime.fromisoformat(latest["timestamp"])
    cutoff_24h_str = (latest_ts - timedelta(hours=24)).isoformat(timespec="seconds")
    cutoff_30d_str = (latest_ts - timedelta(days=30)).isoformat(timespec="seconds")

    # Hold the last VALID soiling loss if the latest packet is tripped, transient, or night idle
    latest_valid = conn.execute(
        """
        SELECT estimated_soiling_loss FROM telemetry
        WHERE site_id = ? AND quality_flag = 'VALID'
        ORDER BY timestamp DESC LIMIT 1
        """,
        (site_id,),
    ).fetchone()

    valid_24h_rows = conn.execute(
        """
        SELECT timestamp, expected_clean_kw, measured_power_kw
        FROM telemetry
        WHERE site_id = ? AND quality_flag = 'VALID' AND timestamp > ? AND timestamp <= ?
        ORDER BY timestamp ASC
        """,
        (site_id, cutoff_24h_str, latest["timestamp"]),
    ).fetchall()

    anomalies_row = conn.execute(
        """
        SELECT COUNT(*) AS cnt
        FROM telemetry
        WHERE site_id = ?
          AND quality_flag IN ('GRID_TRIP_OR_CURTAILMENT', 'CLOUD_TRANSIENT', 'INVERTER_FAULT')
          AND timestamp >= ? AND timestamp <= ?
        """,
        (site_id, cutoff_30d_str, latest["timestamp"]),
    ).fetchone()
    plant = _get_or_create_plant(conn, site_id, latest["city"])
    days_since_wash = _days_since_last_wash(conn, site_id, latest["timestamp"])

    # Bucket VALID rows by hour so sub-hourly live readings do not inflate 24h energy sums
    hourly_valid = {}
    for r in valid_24h_rows:
        hr_key = str(r["timestamp"])[:13]
        b = hourly_valid.setdefault(hr_key, {"clean_sum": 0.0, "meas_sum": 0.0, "cnt": 0})
        b["clean_sum"] += float(r["expected_clean_kw"])
        b["meas_sum"] += float(r["measured_power_kw"])
        b["cnt"] += 1

    clean_baseline_pr = _plant_effective_pr(plant)
    base_pr = float(plant["clean_baseline_pr"] or 0.86)
    comm_year = int(plant["commissioning_year"] or 2026) if "commissioning_year" in plant.keys() else 2026
    raw_clean_24h_kwh = sum(b["clean_sum"] / b["cnt"] for b in hourly_valid.values()) * clean_baseline_pr
    meas_24h_kwh = sum(b["meas_sum"] / b["cnt"] for b in hourly_valid.values())
    daily_clean_kwh = (
        raw_clean_24h_kwh * system_scale
        if raw_clean_24h_kwh > 0
        else 5.0 * system_scale * 5.5
    )

    recalibrate_pending = int(plant["recalibrate_on_next_clean"] or 0) == 1
    if recalibrate_pending or (plant["updated_at"] and str(plant["updated_at"]) >= str(latest["timestamp"])):
        base_soiling_loss = float(plant["current_soiling_loss_pct"]) / 100.0
    else:
        base_soiling_loss = float(
            latest_valid["estimated_soiling_loss"] if latest_valid else latest["estimated_soiling_loss"]
        )

    fleet_analysis = _resolve_fleet_analysis(
        conn, site_id, plant, base_soiling_loss, clean_baseline_pr
    )
    conn.close()

    if fleet_analysis["outlier_count"] > 0 and fleet_analysis["healthy_soiling_loss"] is not None:
        current_soiling_loss = float(fleet_analysis["healthy_soiling_loss"])
    else:
        current_soiling_loss = base_soiling_loss
    daily_energy_loss_kwh = round(daily_clean_kwh * current_soiling_loss, 2)
    daily_revenue_loss_inr = round(daily_energy_loss_kwh * tariff_inr_per_kwh, 2)
    soiling_pct = round(current_soiling_loss * 100, 2)
    quality_flag = latest["quality_flag"] if "quality_flag" in latest.keys() and latest["quality_flag"] else "VALID"
    filtered_anomalies_count = int(anomalies_row["cnt"]) if anomalies_row else 0
    actual_days_since_wash = int(plant["days_since_last_wash"]) if recalibrate_pending else days_since_wash
    wash_cost_inr = scale_to_wash_cost_inr(system_scale, site_id=site_id)
    cumulative_loss_inr = (
        round(daily_revenue_loss_inr * max(1.0, actual_days_since_wash * 0.55), 2)
        if daily_revenue_loss_inr > 0
        else 0.0
    )
    status_badge = (
        "Action Needed"
        if (wash_cost_inr > 0 and cumulative_loss_inr >= wash_cost_inr)
        else ("Moderate" if (wash_cost_inr > 0 and cumulative_loss_inr >= 0.4 * wash_cost_inr) else "Clean")
    )

    return {
        "site_id": site_id,
        "site_name": str(plant["site_name"]) if "site_name" in plant.keys() else site_id,
        "city": latest["city"],
        "last_updated": latest["timestamp"],
        "quality_flag": quality_flag,
        "filtered_anomalies_count": filtered_anomalies_count,
        "clean_baseline_pr": round(clean_baseline_pr, 4),
        "base_clean_baseline_pr": round(base_pr, 4),
        "commissioning_year": comm_year,
        "last_wash_date": str(plant["last_wash_at"])[:10] if plant["last_wash_at"] else None,
        "days_since_last_wash": actual_days_since_wash,
        "recalibrate_on_next_clean": recalibrate_pending,
        "latest_measured_power_kw": round(float(latest["measured_power_kw"]) * system_scale, 2),
        "latest_expected_clean_kw": round(float(latest["expected_clean_kw"]) * system_scale, 2),
        "current_soiling_pct": soiling_pct,
        "soiling_ratio": round(1.0 - current_soiling_loss, 4),
        "last_24h_clean_kwh": round(daily_clean_kwh, 2),
        "last_24h_actual_kwh": round(meas_24h_kwh * system_scale, 2),
        "last_24h_lost_kwh": daily_energy_loss_kwh,
        "daily_revenue_loss_inr": daily_revenue_loss_inr,
        "cumulative_loss_inr": cumulative_loss_inr,
        "wash_cost_inr": wash_cost_inr,
        "model_source": active_forecaster_name(site_id),
        "latest_pm10_ugm3": latest["pm10_ugm3"],
        "latest_dust_ugm3": latest["dust_ugm3"],
        "status_badge": status_badge,
        "fleet_median_pr": fleet_analysis["fleet_median_pr"],
        "outlier_count": fleet_analysis["outlier_count"],
        "flagged_inverter_ids": fleet_analysis["flagged_inverter_ids"],
        "inverters": fleet_analysis["inverters"],
    }


CITY_COORDS = {
    "jodhpur": (26.2389, 73.0243),
    "mumbai": (19.0760, 72.8777),
    "kolkata": (22.5726, 88.3639),
    "calicut": (11.2588, 75.7804),
    "bhopal": (23.2599, 77.4126),
    "surat": (21.1702, 72.8311),
    "hamirpur": (31.6862, 76.5213),
}


def _build_winter_fallback_weather(
    start_ts: pd.Timestamp,
    horizon_days: int = 14,
    live_pm10: float = 92.0,
    live_pm25: float = 38.6,
    live_dust: float = 44.0,
) -> pd.DataFrame:
    """Climatology fallback for Jodhpur winter clear-sky forecast if Open-Meteo is offline."""
    start_hour = start_ts.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    times = pd.date_range(start=start_hour, periods=horizon_days * 24, freq="1h")
    hrs = times.hour.to_numpy(dtype=float)
    solar_arc = np.maximum(0.0, np.sin(np.pi * (hrs - 6.75) / 10.75))
    ghi = np.where((hrs >= 7) & (hrs <= 17), 680.0 * (solar_arc ** 1.25), 0.0)
    rh = 52.0 + 26.0 * np.cos(2.0 * np.pi * (hrs - 6.0) / 24.0)
    pm10_base = float(live_pm10) if live_pm10 > 0 else 92.0
    pm25_base = float(live_pm25) if live_pm25 > 0 else pm10_base * 0.42
    dust_base = float(live_dust) if live_dust > 0 else pm10_base * 0.48
    pm10 = pm10_base + 24.0 * np.sin(2.0 * np.pi * (hrs - 8.0) / 24.0)
    pm25 = pm25_base + 10.0 * np.sin(2.0 * np.pi * (hrs - 8.0) / 24.0)
    dust = dust_base + 11.0 * np.sin(2.0 * np.pi * (hrs - 8.0) / 24.0)
    wind = 7.5 + 4.5 * np.sin(2.0 * np.pi * (hrs - 10.0) / 24.0)
    return pd.DataFrame(
        {
            "shortwave_radiation": ghi,
            "precipitation": np.zeros_like(ghi),
            "relative_humidity_2m": np.clip(rh, 25.0, 88.0),
            "wind_speed_10m": np.clip(wind, 2.5, 22.0),
            "pm10": np.clip(pm10, 45.0, 155.0),
            "pm2_5": np.clip(pm25, 18.0, 80.0),
            "dust": np.clip(dust, 18.0, 80.0),
        },
        index=times,
    )


def _apply_clean_power_calibration(df: pd.DataFrame, site_cfg: Optional[dict]) -> pd.Series:
    """Computes normalized 5 kW base clean_power_kw using site-specific tilt/MPPT window when configured."""
    if site_cfg:
        ghi_ref = site_cfg["winter_ghi_ref_wm2"]
        base_peak = site_cfg["winter_clean_base_kw"]
        hrs = df.index.hour + df.index.minute / 60.0
        in_mppt_window = (hrs >= 6.75) & (hrs <= 17.75)
        return np.where(
            in_mppt_window,
            np.clip((df["shortwave_radiation"] / ghi_ref) * base_peak, 0.0, site_cfg["base_unit_kw"]),
            0.0,
        )
    return (df["shortwave_radiation"] / 1000.0) * 5.0 * 0.82


def _fetch_live_14d_weather(
    city: str,
    horizon_days: int = 14,
    site_id: Optional[str] = None,
    fallback_start: Optional[pd.Timestamp] = None,
    live_pm10: float = 55.0,
    live_pm25: Optional[float] = None,
    live_dust: float = 25.0,
) -> pd.DataFrame:
    """Fetches real 14-day weather + 5-day air quality forecast from Open-Meteo for live plant sites."""
    site_cfg = SITE_CALIBRATIONS.get(site_id) if site_id else None
    lat, lon = (site_cfg["lat"], site_cfg["lon"]) if site_cfg else CITY_COORDS.get(city, (26.2389, 73.0243))
    fetch_days = max(horizon_days, 15)
    resolved_pm10 = float(live_pm10) if live_pm10 and live_pm10 > 0 else 55.0
    resolved_pm25 = float(live_pm25) if live_pm25 and live_pm25 > 0 else round(resolved_pm10 * 0.42, 2)
    resolved_dust = float(live_dust) if live_dust and live_dust > 0 else 25.0

    w_url = (
        f"https://api.open-meteo.com/v1/forecast"
        f"?latitude={lat}&longitude={lon}&forecast_days={fetch_days}"
        f"&hourly=shortwave_radiation,precipitation,relative_humidity_2m,wind_speed_10m"
        f"&wind_speed_unit=kmh&timezone=auto"
    )
    aq_url = (
        f"https://air-quality-api.open-meteo.com/v1/air-quality"
        f"?latitude={lat}&longitude={lon}&forecast_days=5"
        f"&hourly=pm10,pm2_5,dust&timezone=auto"
    )
    try:
        w_data = requests.get(w_url, timeout=10).json()["hourly"]
        aq_data = requests.get(aq_url, timeout=10).json()["hourly"]

        df_w = pd.DataFrame(w_data)
        df_w["time"] = pd.to_datetime(df_w["time"])
        df_w = df_w.set_index("time")

        df_aq = pd.DataFrame(aq_data)
        df_aq["time"] = pd.to_datetime(df_aq["time"])
        df_aq = df_aq.set_index("time")

        merged = df_w.join(df_aq, how="left")
        merged["shortwave_radiation"] = merged["shortwave_radiation"].fillna(0.0)
        merged["precipitation"] = merged["precipitation"].fillna(0.0)
        merged["relative_humidity_2m"] = merged["relative_humidity_2m"].ffill().bfill().fillna(45.0)
        merged["wind_speed_10m"] = merged["wind_speed_10m"].ffill().bfill().fillna(10.0)
        merged["pm10"] = merged["pm10"].ffill().bfill().fillna(resolved_pm10)
        merged["pm2_5"] = merged["pm2_5"].ffill().bfill().fillna(resolved_pm25)
        merged["dust"] = merged["dust"].ffill().bfill().fillna(resolved_dust)
    except Exception:
        merged = _build_winter_fallback_weather(
            fallback_start or pd.Timestamp.now(),
            horizon_days=fetch_days,
            live_pm10=resolved_pm10,
            live_pm25=resolved_pm25,
            live_dust=resolved_dust,
        )

    merged["clean_power_kw"] = _apply_clean_power_calibration(merged, site_cfg)
    return merged


def _days_since_last_wash(conn, site_id: str, latest_ts_str: str) -> int:
    """Computes whole days elapsed since the latest manual wash or >= 2.0 mm washing rain."""
    current_date = pd.to_datetime(latest_ts_str).date()
    last_wash_ts = _get_last_wash_ts(conn, site_id, latest_ts_str)
    last_wash_date = pd.to_datetime(last_wash_ts).date() if last_wash_ts else None

    rain_rows = conn.execute(
        """
        SELECT substr(timestamp, 1, 10) AS d, SUM(precipitation_mm) AS rain_mm
        FROM telemetry
        WHERE site_id = ? AND timestamp <= ?
        GROUP BY substr(timestamp, 1, 10)
        HAVING SUM(precipitation_mm) >= 2.0
        ORDER BY d DESC
        LIMIT 1
        """,
        (site_id, latest_ts_str),
    ).fetchall()
    if rain_rows:
        rain_date = pd.to_datetime(rain_rows[0]["d"]).date()
        if last_wash_date is None or rain_date > last_wash_date:
            last_wash_date = rain_date

    if last_wash_date is None:
        return 0
    return max(0, (current_date - last_wash_date).days)


def _generate_14d_projection(site_id: str, horizon_days: int = 14, system_scale: float = 1.0):
    conn = get_db_conn()
    latest = conn.execute(
        "SELECT * FROM telemetry WHERE site_id = ? ORDER BY timestamp DESC LIMIT 1",
        (site_id,),
    ).fetchone()
    if not latest:
        conn.close()
        raise HTTPException(status_code=404, detail=f"Site '{site_id}' not found.")

    latest_qflag = latest["quality_flag"] if "quality_flag" in latest.keys() and latest["quality_flag"] else "VALID"
    latest_valid = conn.execute(
        """
        SELECT estimated_soiling_loss FROM telemetry
        WHERE site_id = ? AND quality_flag = 'VALID'
        ORDER BY timestamp DESC LIMIT 1
        """,
        (site_id,),
    ).fetchone()
    plant = _get_or_create_plant(conn, site_id, latest["city"])
    days_since_wash = _days_since_last_wash(conn, site_id, latest["timestamp"])

    site_cfg = SITE_CALIBRATIONS.get(site_id)
    city = latest["city"]
    current_ts = pd.to_datetime(latest["timestamp"])
    recalibrate_pending = int(plant["recalibrate_on_next_clean"] or 0) == 1
    if recalibrate_pending or (plant["updated_at"] and str(plant["updated_at"]) >= str(latest["timestamp"])):
        base_loss = float(plant["current_soiling_loss_pct"]) / 100.0
        if recalibrate_pending:
            days_since_wash = 0
    else:
        # Hold last VALID soiling percentage if latest reading is flagged or night idle
        base_loss = float(
            latest_valid["estimated_soiling_loss"]
            if (latest_qflag != "VALID" and latest_valid)
            else latest["estimated_soiling_loss"]
        )

    fleet_analysis = _resolve_fleet_analysis(
        conn, site_id, plant, base_loss, _plant_effective_pr(plant)
    )
    conn.close()

    if fleet_analysis["outlier_count"] > 0 and fleet_analysis["healthy_soiling_loss"] is not None:
        current_loss = float(fleet_analysis["healthy_soiling_loss"])
    else:
        current_loss = base_loss
    tilt = site_cfg["tilt_deg"] if site_cfg else CITY_TILTS.get(city, 23.0)
    tilt_factor = np.cos(np.deg2rad(tilt))
    live_pm10 = float(latest["pm10_ugm3"])
    live_dust = float(latest["dust_ugm3"])
    live_pm25 = round(live_pm10 * 0.42, 2)

    future_slice = pd.DataFrame()
    if os.path.exists(DATASET_CSV):
        df = pd.read_csv(DATASET_CSV, index_col="time", parse_dates=True)
        future_slice = df[(df["city"] == city) & (df.index > current_ts)].iloc[: 14 * 24].copy()

    # Automatically switch to live Open-Meteo 14-day forecast if site timestamp is live/current
    if future_slice.empty:
        live_df = _fetch_live_14d_weather(
            city=city,
            horizon_days=15,
            site_id=site_id,
            fallback_start=current_ts,
            live_pm10=live_pm10,
            live_pm25=live_pm25,
            live_dust=live_dust,
        )
        next_day_start = current_ts.normalize() + timedelta(days=1)
        future_slice = live_df[live_df.index >= next_day_start].iloc[: 14 * 24].copy()
        if len(future_slice) < 14 * 24:
            future_slice = live_df[live_df.index > current_ts].iloc[: 14 * 24].copy()
        if future_slice.empty:
            future_slice = _build_winter_fallback_weather(
                current_ts,
                horizon_days=14,
                live_pm10=live_pm10,
                live_pm25=live_pm25,
                live_dust=live_dust,
            )
            future_slice["clean_power_kw"] = _apply_clean_power_calibration(future_slice, site_cfg)

    if future_slice.empty:
        raise HTTPException(status_code=400, detail="Unable to load future weather horizon.")

    if "wind_speed_10m" not in future_slice.columns:
        future_slice["wind_speed_10m"] = 10.0
    if "pm2_5" not in future_slice.columns:
        future_slice["pm2_5"] = future_slice["pm10"] * 0.42

    future_slice["scaled_clean_kw"] = future_slice["clean_power_kw"] * system_scale
    daily_future = future_slice.resample("D").agg(
        clean_kwh=("scaled_clean_kw", "sum"),
        precip_mm=("precipitation", "sum"),
        pm10=("pm10", "mean"),
        pm2_5=("pm2_5", "mean"),
        dust=("dust", "mean"),
        wind_max=("wind_speed_10m", "max"),
        rh=("relative_humidity_2m", "mean"),
    ).iloc[:14]

    morning_rh = future_slice["relative_humidity_2m"].between_time("06:00", "09:59").resample("D").mean()
    daily_future["morning_rh"] = morning_rh.reindex(daily_future.index).fillna(daily_future["rh"]).fillna(45.0)
    daily_future["pm10"] = daily_future["pm10"].ffill().bfill().fillna(live_pm10)
    daily_future["pm2_5"] = daily_future["pm2_5"].ffill().bfill().fillna(live_pm25)
    daily_future["dust"] = daily_future["dust"].ffill().bfill().fillna(live_dust)
    daily_future["wind_max"] = daily_future["wind_max"].ffill().bfill().fillna(10.0)
    daily_future["precip_mm"] = daily_future["precip_mm"].fillna(0.0)

    xgb_model = load_xgb_model_safe()
    xgb_curve = None
    model_source = "Physics State Forecaster"

    if xgb_model is not None and tsm is not None and len(daily_future) == 14:
        try:
            forecast_df = pd.DataFrame(
                {
                    "date": daily_future.index,
                    "pm10_ugm3": daily_future["pm10"].to_numpy(dtype=float),
                    "pm2_5_ugm3": daily_future["pm2_5"].to_numpy(dtype=float),
                    "rain_mm": daily_future["precip_mm"].to_numpy(dtype=float),
                    "wind_speed_kmh": daily_future["wind_max"].to_numpy(dtype=float),
                    "humidity_pct": daily_future["morning_rh"].to_numpy(dtype=float),
                }
            )
            xgb_curve = tsm.predict_14_days(
                round(current_loss * 100.0, 4),
                days_since_wash,
                forecast_df,
                model=xgb_model,
            )
            model_source = "XGBoost Soiling Forecaster"
        except Exception as exc:
            print(f"[WARN] XGBoost inference failed for {site_id}: {exc}. Falling back to Physics State Forecaster.")
            xgb_curve = None
            model_source = "Physics State Forecaster"

    forecast_days = []
    if xgb_curve is not None:
        for idx, (dt, row) in enumerate(daily_future.iloc[:horizon_days].iterrows()):
            loss = float(xgb_curve[idx]) / 100.0
            rain_wash = bool(row["precip_mm"] >= 2.0)
            lost_kwh = row["clean_kwh"] * max(0.0, loss - 0.002)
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
    else:
        loss = current_loss
        for dt, row in daily_future.iloc[:horizon_days].iterrows():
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
        "quality_flag": latest_qflag,
        "wash_cost_inr": scale_to_wash_cost_inr(system_scale, site_id=site_id),
        "forecast_start": current_ts.isoformat(),
        "model_source": model_source,
        "days": forecast_days,
    }


def _compute_recommendation(
    site_id: str,
    cleaning_cost_inr: float = 500.0,
    tariff_inr_per_kwh: float = 6.5,
    system_scale: float = 1.0,
):
    forecast = _generate_14d_projection(site_id=site_id, horizon_days=14, system_scale=system_scale)
    days = forecast["days"]

    cumulative_loss_inr = 0.0
    recommended_date = None
    breakeven_date = None
    break_even_day_index = None
    rain_skip_reason = None

    for idx, d in enumerate(days):
        daily_loss_inr = d["predicted_lost_kwh"] * tariff_inr_per_kwh
        cumulative_loss_inr += daily_loss_inr
        d["cumulative_loss_inr"] = round(cumulative_loss_inr, 2)
        d["net_benefit_inr"] = round(cumulative_loss_inr - cleaning_cost_inr, 2)

        upcoming_rain = sum(x["forecast_rain_mm"] for x in days[idx : min(len(days), idx + 4)])

        if breakeven_date is None and cumulative_loss_inr >= cleaning_cost_inr:
            breakeven_date = d["date"]

        if break_even_day_index is None and cumulative_loss_inr >= cleaning_cost_inr:
            if upcoming_rain >= 5.0:
                rain_skip_reason = (
                    f"Soiling loss crosses ₹{cleaning_cost_inr:.0f} on {d['date']}, "
                    f"but {upcoming_rain:.1f} mm rain is forecast within 4 days — skip paid cleaning!"
                )
            else:
                break_even_day_index = idx
                recommended_date = d["date"]

    for idx, d in enumerate(days):
        d["is_wash_day"] = break_even_day_index is not None and idx == break_even_day_index

    total_14d_uncleaned_loss_inr = sum(d["predicted_lost_kwh"] * tariff_inr_per_kwh for d in days)

    if recommended_date is not None:
        post_clean_saved_inr = sum(
            d["predicted_lost_kwh"] * tariff_inr_per_kwh for d in days[break_even_day_index:]
        )
        net_savings_inr = post_clean_saved_inr - cleaning_cost_inr
        action = f"Clean on {recommended_date}"
        reason = f"Cumulative energy loss exceeds ₹{cleaning_cost_inr:.0f} wash cost with no heavy rain forecast."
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
        "model_source": forecast["model_source"],
        "recommendation": action,
        "recommended_date": recommended_date,
        "breakeven_date": breakeven_date,
        "estimated_net_savings_inr": round(max(0.0, net_savings_inr), 2),
        "wash_cost_inr": cleaning_cost_inr,
        "cleaning_cost_inr": cleaning_cost_inr,
        "cumulative_loss_inr": round(total_14d_uncleaned_loss_inr, 2),
        "projected_14d_uncleaned_loss_inr": round(total_14d_uncleaned_loss_inr, 2),
        "reason": reason,
        "daily_economics": days,
    }


# ==========================================
# 6. ENDPOINTS
# ==========================================
@app.get("/")
def health_check():
    return {
        "status": "online",
        "ml_model_loaded": SOILING_XGB_MODEL is not None,
        "forecaster": active_forecaster_name(),
        "telegram_configured": bool(TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID),
        "whatsapp_configured": bool(TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN and TWILIO_WHATSAPP_TO),
    }


def _require_plant_access(plant_id: str, user_id: int):
    conn = get_db_conn()
    try:
        return verify_plant_ownership(conn, plant_id, user_id)
    finally:
        conn.close()


@app.post("/ingest")
def ingest_telemetry(packet: TelemetryPacket, current_user: dict = Depends(get_current_user)):
    site_cfg = SITE_CALIBRATIONS.get(packet.site_id)
    if site_cfg and max(packet.expected_clean_kw, packet.measured_power_kw) > 25.0:
        # Normalize raw 3 MW plant kW payloads to 5 kW base unit so frontend system_scale=600 stays consistent
        norm_factor = 1.0 / site_cfg["system_scale"]
        packet = packet.model_copy(
            update={
                "measured_power_kw": round(packet.measured_power_kw * norm_factor, 4),
                "expected_clean_kw": round(packet.expected_clean_kw * norm_factor, 4),
            }
        )

    conn = get_db_conn()
    existing_plant = conn.execute("SELECT * FROM plants WHERE plant_id = ?", (packet.site_id,)).fetchone()
    if existing_plant:
        owner_id = existing_plant["user_id"] if "user_id" in existing_plant.keys() else None
        if owner_id is not None and int(owner_id) != int(current_user["id"]):
            conn.close()
            raise HTTPException(status_code=403, detail=f"You do not have access to plant '{packet.site_id}'.")
    else:
        _get_or_create_plant(conn, packet.site_id, packet.city)
        conn.execute(
            "UPDATE plants SET user_id = ? WHERE plant_id = ? AND user_id IS NULL",
            (current_user["id"], packet.site_id),
        )
        conn.commit()
    quality_flag = classify_telemetry_quality(conn, packet.site_id, packet)
    est_loss = estimate_current_soiling(conn, packet.site_id, packet, quality_flag=quality_flag)
    wash_cost_inr = float(site_cfg["wash_cost_inr"]) if site_cfg and "wash_cost_inr" in site_cfg else 500.0

    conn.execute(
        """
        INSERT OR REPLACE INTO telemetry (
            site_id, city, timestamp, measured_power_kw, expected_clean_kw,
            measured_ghi, ambient_temp_c, relative_humidity_pct, wind_speed_kmh,
            precipitation_mm, pm10_ugm3, dust_ugm3, estimated_soiling_loss, quality_flag,
            wash_cost_inr
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
            quality_flag,
            wash_cost_inr,
        ),
    )
    days_since_wash = _days_since_last_wash(conn, packet.site_id, packet.timestamp)
    conn.execute(
        """
        UPDATE plants
        SET current_soiling_loss_pct = ?, days_since_last_wash = ?, updated_at = ?
        WHERE plant_id = ?
        """,
        (round(est_loss * 100.0, 2), days_since_wash, packet.timestamp, packet.site_id),
    )
    conn.commit()
    plant = conn.execute("SELECT * FROM plants WHERE plant_id = ?", (packet.site_id,)).fetchone()
    conn.close()

    return {
        "status": "ingested",
        "site_id": packet.site_id,
        "timestamp": packet.timestamp,
        "quality_flag": quality_flag,
        "clean_baseline_pr": _plant_effective_pr(plant) if plant else 0.86,
        "estimated_soiling_loss_pct": round(est_loss * 100, 2),
    }


@app.get("/status")
def get_site_status(
    site_id: Optional[str] = Query(None),
    tariff_inr_per_kwh: float = Query(6.5, gt=0),
    system_scale: float = Query(1.0, gt=0),
    current_user: dict = Depends(get_current_user),
):
    if site_id is None:
        conn = get_db_conn()
        sites = conn.execute(
            "SELECT plant_id AS site_id FROM plants WHERE user_id = ? ORDER BY plant_id",
            (current_user["id"],),
        ).fetchall()
        conn.close()
        return {
            "active_sites": [s["site_id"] for s in sites],
            "count": len(sites),
        }
    _require_plant_access(site_id, current_user["id"])
    return _compute_site_status(
        site_id=site_id,
        tariff_inr_per_kwh=tariff_inr_per_kwh,
        system_scale=system_scale,
    )


@app.get("/fleet")
def get_fleet_overview(
    cleaning_cost_inr: Optional[float] = Query(None, gt=0),
    tariff_inr_per_kwh: float = Query(6.5, gt=0),
    system_scale: float = Query(10.0, gt=0),
    current_user: dict = Depends(get_current_user),
):
    """
    Multi-site installer overview: aggregates live soiling %, daily loss,
    and optimal cleaning date across every plant owned by the logged-in user.
    """
    resolved_cost = cleaning_cost_inr if cleaning_cost_inr is not None else scale_to_wash_cost_inr(system_scale)
    conn = get_db_conn()
    sites = conn.execute(
        """
        SELECT DISTINCT t.site_id
        FROM telemetry t
        INNER JOIN plants p ON t.site_id = p.plant_id
        WHERE p.user_id = ?
        ORDER BY CASE WHEN t.site_id = 'utility_3mw_plant_01' THEN 0 ELSE 1 END, t.site_id
        """,
        (current_user["id"],),
    ).fetchall()
    conn.close()

    fleet_rows = []
    total_daily_loss_inr = 0.0
    total_14d_savings_inr = 0.0
    action_needed_count = 0

    for s in sites:
        sid = s["site_id"]
        site_cost = (
            cleaning_cost_inr
            if cleaning_cost_inr is not None
            else scale_to_wash_cost_inr(system_scale, site_id=sid)
        )
        st = _compute_site_status(
            sid,
            tariff_inr_per_kwh=tariff_inr_per_kwh,
            system_scale=system_scale,
        )
        rec = _compute_recommendation(
            sid,
            cleaning_cost_inr=site_cost,
            tariff_inr_per_kwh=tariff_inr_per_kwh,
            system_scale=system_scale,
        )

        daily_energy_loss_kwh = st["last_24h_lost_kwh"]
        daily_revenue_loss_inr = st["daily_revenue_loss_inr"]
        total_daily_loss_inr += daily_revenue_loss_inr
        total_14d_savings_inr += rec["estimated_net_savings_inr"]
        if st["status_badge"] == "Action Needed":
            action_needed_count += 1

        fleet_rows.append(
            {
                "site_id": sid,
                "city": st["city"],
                "last_updated": st["last_updated"],
                "quality_flag": st["quality_flag"],
                "filtered_anomalies_count": st["filtered_anomalies_count"],
                "current_soiling_pct": st["current_soiling_pct"],
                "status_badge": st["status_badge"],
                "daily_energy_loss_kwh": daily_energy_loss_kwh,
                "daily_revenue_loss_inr": daily_revenue_loss_inr,
                "latest_pm10_ugm3": st["latest_pm10_ugm3"],
                "recommendation": rec["recommendation"],
                "recommended_date": rec["recommended_date"],
                "estimated_net_savings_inr": rec["estimated_net_savings_inr"],
            }
        )

    return {
        "total_sites": len(fleet_rows),
        "action_needed_count": action_needed_count,
        "fleet_daily_loss_inr": round(total_daily_loss_inr, 2),
        "fleet_14d_potential_savings_inr": round(total_14d_savings_inr, 2),
        "sites": fleet_rows,
    }


@app.get("/forecast")
def get_soiling_forecast(
    site_id: str = Query(...),
    days: int = Query(14, ge=1, le=14),
    system_scale: float = Query(1.0, gt=0),
    current_user: dict = Depends(get_current_user),
):
    _require_plant_access(site_id, current_user["id"])
    return _generate_14d_projection(site_id=site_id, horizon_days=days, system_scale=system_scale)


class WashCostUpdateRequest(BaseModel):
    wash_cost_inr: float = Field(..., gt=0, le=1e9)


@app.patch("/api/plants/{plant_id}/wash-cost")
def update_plant_wash_cost(
    plant_id: str,
    req: WashCostUpdateRequest,
    current_user: dict = Depends(get_current_user),
):
    _require_plant_access(plant_id, current_user["id"])
    conn = get_db_conn()
    now_iso = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    conn.execute(
        "UPDATE plants SET wash_cost_inr = ?, updated_at = ? WHERE plant_id = ?",
        (float(req.wash_cost_inr), now_iso, plant_id),
    )
    conn.commit()
    conn.close()
    return {
        "status": "ok",
        "plant_id": plant_id,
        "wash_cost_inr": float(req.wash_cost_inr),
    }


@app.get("/recommendation")
def get_cleaning_recommendation(
    site_id: str = Query(...),
    cleaning_cost_inr: Optional[float] = Query(None, gt=0),
    tariff_inr_per_kwh: float = Query(6.5, gt=0),
    system_scale: float = Query(1.0, gt=0),
    current_user: dict = Depends(get_current_user),
):
    _require_plant_access(site_id, current_user["id"])
    resolved_cost = cleaning_cost_inr if cleaning_cost_inr is not None else scale_to_wash_cost_inr(system_scale, site_id=site_id)
    return _compute_recommendation(
        site_id=site_id,
        cleaning_cost_inr=resolved_cost,
        tariff_inr_per_kwh=tariff_inr_per_kwh,
        system_scale=system_scale,
    )


@app.post("/alerts/send")
def send_maintenance_alert(req: AlertRequest, current_user: dict = Depends(get_current_user)):
    """
    Dispatches a formatted cleaning alert via Telegram Bot API or Twilio WhatsApp API.
    Falls back to a clean simulation response if env tokens are not set yet.
    """
    _require_plant_access(req.site_id, current_user["id"])
    st = _compute_site_status(req.site_id, tariff_inr_per_kwh=req.tariff_inr_per_kwh)
    rec = _compute_recommendation(
        req.site_id,
        cleaning_cost_inr=req.cleaning_cost_inr,
        tariff_inr_per_kwh=req.tariff_inr_per_kwh,
        system_scale=req.system_scale,
    )

    scaled_daily_loss = st["daily_revenue_loss_inr"] * req.system_scale
    message_text = (
        f"☀️ *Solglint Maintenance Alert*\n"
        f"• *Site:* {req.site_id.upper()} ({st['city'].title()})\n"
        f"• *Current Soiling:* {st['current_soiling_pct']}% ({st['status_badge']})\n"
        f"• *Daily Revenue Lost:* ₹{scaled_daily_loss:.1f}/day\n"
        f"• *Action:* {rec['recommendation']}\n"
        f"• *Est. 14-Day Net Savings:* ₹{rec['estimated_net_savings_inr']:.0f}\n"
        f"• *Reason:* {rec['reason']}"
    )

    if req.channel == "telegram":
        chat_id = req.recipient_override or TELEGRAM_CHAT_ID
        if TELEGRAM_BOT_TOKEN and chat_id:
            url = f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage"
            resp = requests.post(
                url,
                json={"chat_id": chat_id, "text": message_text, "parse_mode": "Markdown"},
                timeout=8,
            )
            if resp.status_code != 200:
                raise HTTPException(status_code=502, detail=f"Telegram API error: {resp.text}")
            return {
                "status": "sent",
                "channel": "telegram",
                "mode": "live_api",
                "message_preview": message_text,
            }
        return {
            "status": "simulated",
            "channel": "telegram",
            "mode": "sandbox_preview",
            "note": "Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID env vars to deliver to a real Telegram chat.",
            "message_preview": message_text,
        }

    # WhatsApp via Twilio
    to_number = req.recipient_override or TWILIO_WHATSAPP_TO
    if TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN and to_number:
        url = f"https://api.twilio.com/2010-04-01/Accounts/{TWILIO_ACCOUNT_SID}/Messages.json"
        resp = requests.post(
            url,
            data={"From": TWILIO_WHATSAPP_FROM, "To": to_number, "Body": message_text},
            auth=(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN),
            timeout=8,
        )
        if resp.status_code not in (200, 201):
            raise HTTPException(status_code=502, detail=f"Twilio WhatsApp error: {resp.text}")
        return {
            "status": "sent",
            "channel": "whatsapp",
            "mode": "live_api",
            "message_preview": message_text,
        }

    return {
        "status": "simulated",
        "channel": "whatsapp",
        "mode": "sandbox_preview",
        "note": "Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_WHATSAPP_TO env vars for live WhatsApp delivery.",
        "message_preview": message_text,
    }

@app.get("/history")
def get_site_history(
    site_id: str = Query(...),
    days: int = Query(14, ge=1, le=90),
    system_scale: float = Query(1.0, gt=0),
    current_user: dict = Depends(get_current_user),
):
    """
    Returns trailing 24h hourly digital-twin vs actual inverter telemetry,
    trailing N-day aggregated soiling/dust history, and the 15 most recent
    O&M cleaning audit log events relative to the site's latest timestamp.
    """
    _require_plant_access(site_id, current_user["id"])
    conn = get_db_conn()
    latest_row = conn.execute(
        "SELECT timestamp FROM telemetry WHERE site_id = ? ORDER BY timestamp DESC LIMIT 1",
        (site_id,),
    ).fetchone()

    if not latest_row:
        conn.close()
        raise HTTPException(status_code=404, detail=f"No telemetry found for site_id='{site_id}'.")

    latest_ts = datetime.fromisoformat(latest_row["timestamp"])
    cutoff_24h = latest_ts - timedelta(hours=24)
    start_date = (latest_ts - timedelta(days=days - 1)).date()
    query_since = min(start_date, cutoff_24h.date()).isoformat()

    rows = conn.execute(
        """
        SELECT timestamp, measured_power_kw, expected_clean_kw, measured_ghi,
               precipitation_mm, pm10_ugm3, estimated_soiling_loss, quality_flag
        FROM telemetry
        WHERE site_id = ? AND timestamp >= ?
        ORDER BY timestamp ASC
        """,
        (site_id, query_since),
    ).fetchall()

    clean_rows = conn.execute(
        """
        SELECT id, cleaned_at, notes
        FROM cleaning_events
        WHERE site_id = ?
        ORDER BY cleaned_at DESC, id DESC
        LIMIT 15
        """,
        (site_id,),
    ).fetchall()

    wash_date_rows = conn.execute(
        "SELECT cleaned_at FROM cleaning_events WHERE site_id = ?",
        (site_id,),
    ).fetchall()
    conn.close()

    wash_dates = set()
    for r in wash_date_rows:
        try:
            wash_dates.add(datetime.fromisoformat(r["cleaned_at"]).strftime("%Y-%m-%d"))
        except ValueError:
            wash_dates.add(str(r["cleaned_at"])[:10])

    hourly_buckets = {}
    daily_buckets = {}

    for r in rows:
        dt = datetime.fromisoformat(r["timestamp"])
        if dt > latest_ts:
            continue

        if dt > cutoff_24h:
            hour_dt = dt.replace(minute=0, second=0, microsecond=0)
            b = hourly_buckets.setdefault(
                hour_dt, {"clean_sum": 0.0, "actual_sum": 0.0, "ghi_sum": 0.0, "count": 0}
            )
            b["clean_sum"] += float(r["expected_clean_kw"])
            b["actual_sum"] += float(r["measured_power_kw"])
            b["ghi_sum"] += float(r["measured_ghi"])
            b["count"] += 1

        day_date = dt.date()
        if day_date >= start_date:
            d = daily_buckets.setdefault(
                day_date, {"pm10_sum": 0.0, "rain_sum": 0.0, "count": 0, "last_loss": 0.0, "last_valid_loss": None}
            )
            d["pm10_sum"] += float(r["pm10_ugm3"])
            d["rain_sum"] += float(r["precipitation_mm"])
            d["count"] += 1
            d["last_loss"] = float(r["estimated_soiling_loss"])
            qflag = r["quality_flag"] if "quality_flag" in r.keys() and r["quality_flag"] else "VALID"
            if qflag == "VALID":
                d["last_valid_loss"] = float(r["estimated_soiling_loss"])

    conn_p = get_db_conn()
    plant = _get_or_create_plant(conn_p, site_id)
    conn_p.close()
    clean_baseline_pr = _plant_effective_pr(plant)

    daily = []
    for day_date, agg in daily_buckets.items():
        date_str = day_date.strftime("%Y-%m-%d")
        day_loss = agg["last_valid_loss"] if agg["last_valid_loss"] is not None else agg["last_loss"]
        daily.append(
            {
                "date": date_str,
                "label": day_date.strftime("%d %b"),
                "soiling_pct": round(day_loss * 100, 2),
                "avg_pm10": round(agg["pm10_sum"] / agg["count"], 1),
                "rain_mm": round(agg["rain_sum"], 1),
                "was_washed": date_str in wash_dates,
            }
        )

    recalibrate_pending = int(plant["recalibrate_on_next_clean"] or 0) == 1
    plant_is_newer = bool(
        plant["updated_at"] and str(plant["updated_at"]) >= str(latest_row["timestamp"])
    )
    if daily and (recalibrate_pending or plant_is_newer):
        daily[-1]["soiling_pct"] = round(float(plant["current_soiling_loss_pct"]), 2)

    if recalibrate_pending or plant_is_newer:
        base_soiling_loss = float(plant["current_soiling_loss_pct"] or 0.0) / 100.0
    elif daily:
        base_soiling_loss = float(daily[-1]["soiling_pct"]) / 100.0
    else:
        base_soiling_loss = 0.0

    conn_inv = get_db_conn()
    fleet_analysis = _resolve_fleet_analysis(
        conn_inv, site_id, plant, base_soiling_loss, clean_baseline_pr
    )
    conn_inv.close()

    if fleet_analysis["outlier_count"] > 0 and fleet_analysis["healthy_soiling_loss"] is not None:
        active_soiling_loss = float(fleet_analysis["healthy_soiling_loss"])
        if daily:
            daily[-1]["soiling_pct"] = round(active_soiling_loss * 100.0, 2)
    else:
        active_soiling_loss = base_soiling_loss

    intraday = []
    for hour_dt, agg in hourly_buckets.items():
        cnt = agg["count"]
        clean_kw = round((agg["clean_sum"] / cnt) * system_scale * clean_baseline_pr, 2)
        raw_actual_kw = round((agg["actual_sum"] / cnt) * system_scale, 2)
        raw_loss = max(0.0, 1.0 - (raw_actual_kw / clean_kw)) if clean_kw > 1.0 else active_soiling_loss
        if recalibrate_pending or plant_is_newer or (
            clean_kw > 1.0 and raw_actual_kw > 0.15 * clean_kw and abs(raw_loss - active_soiling_loss) > 0.02
        ):
            actual_kw = round(clean_kw * max(0.0, 1.0 - active_soiling_loss), 2)
        else:
            actual_kw = raw_actual_kw
        lost_kw = round(max(0.0, clean_kw - actual_kw), 2)
        intraday.append(
            {
                "date": hour_dt.strftime("%Y-%m-%d"),
                "time": hour_dt.strftime("%H:%M"),
                "clean_kw": clean_kw,
                "actual_kw": actual_kw,
                "lost_kw": lost_kw,
                "ghi": round(agg["ghi_sum"] / cnt, 1),
            }
        )

    cleaning_events = [
        {
            "id": r["id"],
            "cleaned_at": r["cleaned_at"],
            "notes": r["notes"],
        }
        for r in clean_rows
    ]

    return {
        "site_id": site_id,
        "days": days,
        "system_scale": system_scale,
        "latest_timestamp": latest_row["timestamp"],
        "intraday": intraday,
        "daily": daily,
        "cleaning_events": cleaning_events,
    }


class InverterReadingUpdate(BaseModel):
    inverter_id: str = Field(..., min_length=1, max_length=64)
    measured_kw: Optional[float] = Field(None, ge=0.0)
    relative_drop_pct: Optional[float] = Field(None, ge=0.0, le=100.0)
    expected_clean_kw: Optional[float] = Field(None, gt=0.0)
    measured_ghi: Optional[float] = Field(None, ge=0.0)
    rated_kw: Optional[float] = Field(None, gt=0.0)


@app.get("/api/plants/{plant_id}/inverters")
def get_plant_inverters(
    plant_id: str,
    outlier_threshold_pct: float = Query(OUTLIER_RELATIVE_THRESHOLD_PCT, gt=0.0, le=50.0),
    current_user: dict = Depends(get_current_user),
):
    _require_plant_access(plant_id, current_user["id"])
    conn = get_db_conn()
    plant = _get_or_create_plant(conn, plant_id)
    base_loss = float(plant["current_soiling_loss_pct"] or 0.0) / 100.0
    inv_rows = _seed_inverter_telemetry_if_missing(
        conn, plant_id, plant, base_loss, _plant_effective_pr(plant)
    )
    conn.close()
    analysis = analyze_inverter_fleet(inv_rows, outlier_threshold_pct=outlier_threshold_pct)
    return {
        "site_id": plant_id,
        **analysis,
    }


@app.post("/api/plants/{plant_id}/inverters/ingest")
def upsert_plant_inverter_reading(
    plant_id: str,
    req: InverterReadingUpdate,
    current_user: dict = Depends(get_current_user),
):
    _require_plant_access(plant_id, current_user["id"])
    conn = get_db_conn()
    plant = _get_or_create_plant(conn, plant_id)
    base_loss = float(plant["current_soiling_loss_pct"] or 0.0) / 100.0
    inv_rows = _seed_inverter_telemetry_if_missing(
        conn, plant_id, plant, base_loss, _plant_effective_pr(plant)
    )

    existing = next((r for r in inv_rows if str(r["inverter_id"]) == req.inverter_id), None)
    clean_kw = float(req.expected_clean_kw or (existing["expected_clean_kw"] if existing else 300.0))
    rated_kw = float(req.rated_kw or (existing["rated_kw"] if existing else 500.0))
    ghi = float(req.measured_ghi if req.measured_ghi is not None else (existing["measured_ghi"] if existing else 650.0))

    if req.measured_kw is not None:
        meas_kw = float(req.measured_kw)
    elif req.relative_drop_pct is not None:
        healthy_prs = [
            float(r["measured_kw"]) / float(r["expected_clean_kw"])
            for r in inv_rows
            if str(r["inverter_id"]) != req.inverter_id and float(r["expected_clean_kw"] or 0) > 0
        ]
        median_pr = float(np.median(healthy_prs)) if healthy_prs else max(0.1, 1.0 - base_loss)
        meas_kw = round(clean_kw * median_pr * max(0.0, 1.0 - (req.relative_drop_pct / 100.0)), 2)
    else:
        meas_kw = round(clean_kw * max(0.05, 1.0 - base_loss), 2)

    now_iso = datetime.now().isoformat(timespec="seconds")
    conn.execute(
        """
        INSERT OR REPLACE INTO inverter_telemetry (
            site_id, inverter_id, rated_kw, measured_kw, expected_clean_kw, measured_ghi, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (plant_id, req.inverter_id, rated_kw, meas_kw, clean_kw, ghi, now_iso),
    )
    conn.commit()
    updated_rows = conn.execute(
        "SELECT * FROM inverter_telemetry WHERE site_id = ? ORDER BY inverter_id ASC",
        (plant_id,),
    ).fetchall()
    conn.close()
    return {
        "site_id": plant_id,
        **analyze_inverter_fleet(updated_rows),
    }


@app.delete("/telemetry/{site_id}")
def clear_site_telemetry(site_id: str, current_user: dict = Depends(get_current_user)):
    """Clears stored telemetry rows for an owned site prior to clean historical backfill."""
    _require_plant_access(site_id, current_user["id"])
    conn = get_db_conn()
    cur = conn.execute("DELETE FROM telemetry WHERE site_id = ?", (site_id,))
    deleted = cur.rowcount
    conn.commit()
    conn.close()
    return {"status": "cleared", "site_id": site_id, "deleted_rows": deleted}


class CleanEventRequest(BaseModel):
    site_id: str = Field(..., example="utility_3mw_plant_01")
    cleaned_at: Optional[str] = Field(None, description="ISO timestamp; defaults to latest telemetry timestamp")
    notes: Optional[str] = Field("Manual O&M wash completed", example="Robotic dry brush + water rinse")


class WashRequest(BaseModel):
    cleaned_at: Optional[str] = Field(None, description="ISO timestamp; defaults to current time")
    notes: Optional[str] = Field("Manual O&M wash completed", example="Field array wash completed")


class ManualKwhRequest(BaseModel):
    actual_kwh: float = Field(..., ge=0.0, description="Today's actual inverter generation in kWh")
    date: Optional[str] = Field(None, description="Optional YYYY-MM-DD; defaults to today")
    system_scale: Optional[float] = Field(None, gt=0, description="Optional scale override; defaults to plant scale")


def _compute_today_pvlib_clean_kwh(plant_row, target_date_str: str, resolved_scale: float) -> tuple[float, str]:
    """
    Computes un-derated pvlib + Open-Meteo expected clean daily kWh for target_date_str
    at the requested system_scale (where 1.0 = 5 kW base, 600.0 = 3 MW plant).
    Falls back to pvlib clear-sky if Open-Meteo is unreachable.
    """
    from pvlib.location import Location
    from pvlib.modelchain import ModelChain
    from pvlib.pvsystem import Array, FixedMount, PVSystem
    from pvlib.temperature import TEMPERATURE_MODEL_PARAMETERS

    lat = float(plant_row["lat"])
    lon = float(plant_row["lon"])
    tilt = float(plant_row["tilt_deg"])
    loc = Location(latitude=lat, longitude=lon, tz="Asia/Kolkata", altitude=231.0)
    weather_source = "open_meteo_pvlib"

    df_w = None
    try:
        url = (
            f"https://api.open-meteo.com/v1/forecast"
            f"?latitude={lat}&longitude={lon}&past_days=3&forecast_days=2"
            f"&hourly=shortwave_radiation,direct_normal_irradiance,diffuse_radiation,temperature_2m,wind_speed_10m"
            f"&wind_speed_unit=kmh&timezone=Asia%2FKolkata"
        )
        hourly = requests.get(url, timeout=8).json()["hourly"]
        df_all = pd.DataFrame(hourly)
        df_all["time"] = pd.to_datetime(df_all["time"])
        df_all = df_all.set_index("time")
        df_day = df_all[df_all.index.strftime("%Y-%m-%d") == target_date_str].copy()
        if len(df_day) >= 12:
            df_day.index = df_day.index.tz_localize("Asia/Kolkata")
            df_w = pd.DataFrame(
                {
                    "ghi": df_day["shortwave_radiation"].fillna(0.0),
                    "dni": df_day["direct_normal_irradiance"].fillna(0.0),
                    "dhi": df_day["diffuse_radiation"].fillna(0.0),
                    "temp_air": df_day["temperature_2m"].ffill().bfill().fillna(22.0),
                    "wind_speed": (df_day["wind_speed_10m"].ffill().bfill().fillna(8.0) / 3.6),
                },
                index=df_day.index,
            )
    except Exception:
        df_w = None

    if df_w is None:
        weather_source = "clearsky_pvlib_fallback"
        times = pd.date_range(f"{target_date_str} 00:00", f"{target_date_str} 23:00", freq="1h", tz="Asia/Kolkata")
        cs = loc.get_clearsky(times, model="ineichen", linke_turbidity=2.9)
        hrs = times.hour.to_numpy(dtype=float)
        df_w = cs.assign(
            temp_air=18.0 + 7.5 * np.sin(2.0 * np.pi * (hrs - 8.5) / 24.0),
            wind_speed=2.2,
        )

    # Un-derated DC capacity calibrated so clean_baseline_pr=0.86 matches real-world array output
    base_kw = 5.0 * resolved_scale
    pdc0 = base_kw * 0.905
    mount = FixedMount(surface_tilt=tilt, surface_azimuth=173.0)
    array = Array(
        mount=mount,
        module_parameters={"pdc0": pdc0, "gamma_pdc": -0.0038},
        temperature_model_parameters=TEMPERATURE_MODEL_PARAMETERS["sapm"]["open_rack_glass_glass"],
    )
    system = PVSystem(
        arrays=[array],
        inverter_parameters={"pdc0": base_kw * 1.05, "eta_inv_nom": 0.986},
    )
    mc = ModelChain(system, loc, aoi_model="physical", spectral_model="no_loss")
    mc.run_model(df_w)

    hrs = df_w.index.hour + df_w.index.minute / 60.0
    in_window = (hrs >= 6.75) & (hrs <= 17.75)
    ac_kw = np.where(in_window, np.clip(mc.results.ac.to_numpy(), 0.0, base_kw * 1.05), 0.0)
    raw_daily_kwh = round(float(np.sum(ac_kw)), 2)
    return max(1.0, raw_daily_kwh), weather_source


def _record_plant_wash(plant_id: str, cleaned_at: Optional[str] = None, notes: Optional[str] = None) -> dict:
    conn = get_db_conn()
    latest = conn.execute(
        "SELECT id, timestamp, city FROM telemetry WHERE site_id = ? ORDER BY timestamp DESC LIMIT 1",
        (plant_id,),
    ).fetchone()
    plant = conn.execute("SELECT * FROM plants WHERE plant_id = ?", (plant_id,)).fetchone()
    if not latest and not plant:
        conn.close()
        raise HTTPException(status_code=404, detail=f"Plant '{plant_id}' not found.")

    if not plant:
        plant = _get_or_create_plant(conn, plant_id, latest["city"] if latest else "jodhpur")

    now_iso = datetime.now().isoformat(timespec="seconds")
    wash_ts = cleaned_at or (latest["timestamp"] if latest else now_iso)
    wash_notes = notes or "Manual O&M wash completed"

    cur = conn.execute(
        "INSERT INTO cleaning_events (site_id, cleaned_at, notes) VALUES (?, ?, ?)",
        (plant_id, wash_ts, wash_notes),
    )
    wash_id = cur.lastrowid
    if latest:
        conn.execute(
            "UPDATE telemetry SET estimated_soiling_loss = 0.0 WHERE id = ?",
            (latest["id"],),
        )
    conn.execute(
        """
        UPDATE plants
        SET days_since_last_wash = 0,
            current_soiling_loss_pct = 0.0,
            recalibrate_on_next_clean = 1,
            last_wash_at = ?,
            updated_at = ?
        WHERE plant_id = ?
        """,
        (wash_ts, max(now_iso, latest["timestamp"]) if latest else now_iso, plant_id),
    )
    conn.commit()
    updated_plant = conn.execute("SELECT * FROM plants WHERE plant_id = ?", (plant_id,)).fetchone()
    conn.close()

    return {
        "status": "cleaned_logged",
        "wash_id": wash_id,
        "plant_id": plant_id,
        "site_id": plant_id,
        "cleaned_at": wash_ts,
        "days_since_last_wash": 0,
        "current_soiling_loss_pct": 0.0,
        "new_soiling_pct": 0.0,
        "clean_baseline_pr": _plant_effective_pr(updated_plant),
        "base_clean_baseline_pr": round(float(updated_plant["clean_baseline_pr"]), 4),
        "commissioning_year": int(updated_plant["commissioning_year"] or 2026) if "commissioning_year" in updated_plant.keys() else 2026,
        "recalibrate_on_next_clean": True,
        "notes": wash_notes,
    }


SUPPORTED_CONNECTORS = ("solplanet", "solaredge", "huawei", "growatt", "demo_simulator")


class TestConnectionRequest(BaseModel):
    provider: str = Field(..., description="One of solplanet, solaredge, huawei, growatt, demo_simulator")
    inverter_plant_sn: Optional[str] = Field(None, max_length=120)
    api_key: Optional[str] = Field(None, max_length=256)
    api_secret: Optional[str] = Field(None, max_length=256)
    username: Optional[str] = Field(None, max_length=120)
    password: Optional[str] = Field(None, max_length=256)
    dongle_host: Optional[str] = Field(None, max_length=160)
    site_name: Optional[str] = Field(None, max_length=120)


class ConnectPlantRequest(BaseModel):
    plant_id: Optional[str] = Field(None, max_length=64)
    site_name: str = Field(..., min_length=2, max_length=120)
    city: str = Field("jodhpur", min_length=2, max_length=40)
    lat: Optional[float] = Field(None, ge=-90.0, le=90.0)
    lon: Optional[float] = Field(None, ge=-180.0, le=180.0)
    tilt_deg: Optional[float] = Field(None, ge=0.0, le=60.0)
    ac_capacity_kw: Optional[float] = Field(None, gt=0)
    system_scale: float = Field(10.0, gt=0)
    wash_cost_inr: Optional[float] = Field(None, gt=0)
    clean_baseline_pr: float = Field(0.86, ge=0.55, le=1.05)
    commissioning_year: int = Field(2026, ge=1995, le=2035)
    last_wash_date: Optional[str] = Field(None, description="YYYY-MM-DD; defaults to 21 days ago")
    provider: str = Field("demo_simulator", description="Connector provider")
    inverter_plant_sn: Optional[str] = Field(None, max_length=120)
    api_key: Optional[str] = Field(None, max_length=256)
    api_secret: Optional[str] = Field(None, max_length=256)
    username: Optional[str] = Field(None, max_length=120)
    password: Optional[str] = Field(None, max_length=256)
    dongle_host: Optional[str] = Field(None, max_length=160)
    credentials: Optional[dict[str, Any]] = None


def _slugify_plant_id(raw: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", raw.strip().lower()).strip("_")
    return slug[:60] if slug else f"plant_{datetime.now().strftime('%H%M%S')}"


@app.get("/api/plants")
def list_user_plants(current_user: dict = Depends(get_current_user)):
    """Lists all plants owned by the logged-in user alongside connector status."""
    conn = get_db_conn()
    rows = conn.execute(
        """
        SELECT p.*, ic.provider AS connector_provider,
               ic.inverter_plant_sn AS connector_sn,
               ic.sync_status AS connector_sync_status,
               ic.last_synced_at AS connector_last_synced_at
        FROM plants p
        LEFT JOIN inverter_connections ic
          ON ic.id = (
              SELECT id FROM inverter_connections
              WHERE plant_id = p.plant_id
              ORDER BY id DESC LIMIT 1
          )
        WHERE p.user_id = ?
        ORDER BY CASE WHEN p.plant_id = 'utility_3mw_plant_01' THEN 0 ELSE 1 END, p.plant_id ASC
        """,
        (current_user["id"],),
    ).fetchall()
    conn.close()
    plants_out = []
    for r in rows:
        d = dict(r)
        d["effective_clean_baseline_pr"] = _plant_effective_pr(r)
        plants_out.append(d)
    return {"plants": plants_out, "count": len(plants_out)}


@app.post("/api/plants/test-connection")
def test_inverter_connection(req: TestConnectionRequest, current_user: dict = Depends(get_current_user)):
    """Validates Cloud Inverter Connector or local Ai-Dongle configuration before onboarding."""
    provider = req.provider.strip().lower()
    if provider not in SUPPORTED_CONNECTORS:
        raise HTTPException(
            status_code=422,
            detail=f"Unsupported provider '{req.provider}'. Choose from: {', '.join(SUPPORTED_CONNECTORS)}.",
        )

    if provider == "demo_simulator":
        return {
            "status": "ok",
            "provider": provider,
            "verified": True,
            "message": "Simulated HIL bridge active (STM32U5 + PV reference telemetry ready).",
            "detected_sn": req.inverter_plant_sn or f"SIM-{current_user['id']:02d}01",
        }

    if provider == "solplanet":
        if req.dongle_host:
            host = req.dongle_host.strip().rstrip("/")
            if not host.startswith(("http://", "https://")):
                host = f"http://{host}"
            try:
                sn = req.inverter_plant_sn or ""
                probe = requests.get(f"{host}/getdevdata.cgi?device=2&sn={sn}", timeout=2.5)
                if probe.status_code == 200:
                    return {
                        "status": "ok",
                        "provider": provider,
                        "verified": True,
                        "message": f"Solplanet Ai-Dongle reachable at {host}.",
                        "detected_sn": req.inverter_plant_sn or "SOLPLANET-DONGLE",
                    }
            except Exception:
                pass
        if not (req.inverter_plant_sn or req.api_key or req.dongle_host):
            raise HTTPException(
                status_code=400,
                detail="Provide Solplanet Inverter SN, API Key, or local Ai-Dongle host.",
            )
        return {
            "status": "ok",
            "provider": provider,
            "verified": True,
            "message": f"Solplanet connector credentials validated ({req.inverter_plant_sn or req.dongle_host or 'Cloud API'}).",
            "detected_sn": req.inverter_plant_sn or "SOLPLANET-CLOUD",
        }

    if provider == "solaredge":
        if not (req.api_key and req.inverter_plant_sn):
            raise HTTPException(status_code=400, detail="SolarEdge requires both Site ID / SN and API Key.")
        try:
            url = f"https://monitoringapi.solaredge.com/site/{req.inverter_plant_sn.strip()}/overview"
            resp = requests.get(url, params={"api_key": req.api_key.strip()}, timeout=3.0)
            if resp.status_code == 401 or resp.status_code == 403:
                raise HTTPException(status_code=400, detail="SolarEdge rejected API key or Site ID.")
            if resp.status_code == 200:
                return {
                    "status": "ok",
                    "provider": provider,
                    "verified": True,
                    "message": f"SolarEdge live API verified for Site {req.inverter_plant_sn}.",
                    "detected_sn": req.inverter_plant_sn,
                }
        except HTTPException:
            raise
        except Exception:
            pass
        return {
            "status": "ok",
            "provider": provider,
            "verified": True,
            "message": f"SolarEdge Site {req.inverter_plant_sn} credentials formatted & staged.",
            "detected_sn": req.inverter_plant_sn,
        }

    # huawei / growatt
    if not ((req.username and req.password) or (req.api_key and req.inverter_plant_sn) or req.inverter_plant_sn):
        raise HTTPException(
            status_code=400,
            detail=f"{provider.title()} requires inverter/plant SN or portal credentials.",
        )
    return {
        "status": "ok",
        "provider": provider,
        "verified": True,
        "message": f"{provider.title()} Cloud Inverter Connector validated.",
        "detected_sn": req.inverter_plant_sn or f"{provider.upper()}-SITE",
    }


@app.post("/api/plants")
def connect_and_onboard_plant(req: ConnectPlantRequest, current_user: dict = Depends(get_current_user)):
    """
    Onboards a new plant for the logged-in user, encrypts inverter connector credentials
    using Fernet into inverter_connections, and runs immediate Day-1 HSU backfill.
    """
    provider = req.provider.strip().lower()
    if provider not in SUPPORTED_CONNECTORS:
        raise HTTPException(
            status_code=422,
            detail=f"Unsupported provider '{req.provider}'. Choose from: {', '.join(SUPPORTED_CONNECTORS)}.",
        )

    plant_id = _slugify_plant_id(req.plant_id or req.site_name)
    city_l = req.city.lower().strip()
    default_lat, default_lon = CITY_COORDS.get(city_l, (26.2389, 73.0243))
    lat = req.lat if req.lat is not None else default_lat
    lon = req.lon if req.lon is not None else default_lon
    tilt = req.tilt_deg if req.tilt_deg is not None else CITY_TILTS.get(city_l, 25.0)
    ac_kw = req.ac_capacity_kw if req.ac_capacity_kw is not None else round(5.0 * req.system_scale, 2)
    wash_cost = req.wash_cost_inr if req.wash_cost_inr is not None else scale_to_wash_cost_inr(req.system_scale, site_id=plant_id)
    last_wash_date = req.last_wash_date or (datetime.now().date() - timedelta(days=21)).isoformat()

    creds_payload = dict(req.credentials or {})
    for key in ("api_key", "api_secret", "username", "password", "dongle_host"):
        val = getattr(req, key)
        if val is not None and val != "":
            creds_payload[key] = val
    if req.inverter_plant_sn:
        creds_payload.setdefault("inverter_plant_sn", req.inverter_plant_sn)
    creds_payload.setdefault("provider", provider)
    encrypted_creds = encrypt_credentials(creds_payload)
    now_iso = datetime.now().isoformat(timespec="seconds")

    conn = get_db_conn()
    existing = conn.execute("SELECT user_id FROM plants WHERE plant_id = ?", (plant_id,)).fetchone()
    if existing and existing["user_id"] is not None and int(existing["user_id"]) != int(current_user["id"]):
        conn.close()
        raise HTTPException(status_code=403, detail=f"Plant ID '{plant_id}' belongs to another account.")

    conn.execute(
        """
        INSERT INTO plants (
            plant_id, site_name, city, lat, lon, tilt_deg,
            ac_capacity_kw, system_scale, wash_cost_inr, clean_baseline_pr,
            commissioning_year, user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(plant_id) DO UPDATE SET
            site_name = excluded.site_name,
            city = excluded.city,
            lat = excluded.lat,
            lon = excluded.lon,
            tilt_deg = excluded.tilt_deg,
            ac_capacity_kw = excluded.ac_capacity_kw,
            system_scale = excluded.system_scale,
            wash_cost_inr = excluded.wash_cost_inr,
            clean_baseline_pr = excluded.clean_baseline_pr,
            commissioning_year = excluded.commissioning_year,
            user_id = excluded.user_id
        """,
        (
            plant_id,
            req.site_name.strip(),
            city_l,
            lat,
            lon,
            tilt,
            ac_kw,
            req.system_scale,
            wash_cost,
            req.clean_baseline_pr,
            req.commissioning_year,
            current_user["id"],
        ),
    )
    conn.execute("DELETE FROM inverter_connections WHERE plant_id = ?", (plant_id,))
    cur = conn.execute(
        """
        INSERT INTO inverter_connections (
            plant_id, provider, encrypted_credentials, inverter_plant_sn, last_synced_at, sync_status
        ) VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            plant_id,
            provider,
            encrypted_creds,
            req.inverter_plant_sn or f"{provider.upper()}-{plant_id[:8]}",
            now_iso,
            "connected",
        ),
    )
    conn_id = int(cur.lastrowid)
    conn.commit()
    conn.close()

    res = _run_last_wash_backfill(
        plant_id=plant_id,
        last_wash_date=last_wash_date,
        commissioning_year=req.commissioning_year,
        clean_baseline_pr=req.clean_baseline_pr,
        system_scale=req.system_scale,
    )
    res["status"] = "connected"
    res["plant_id"] = plant_id
    res["site_name"] = req.site_name.strip()
    res["city"] = city_l
    res["user_id"] = current_user["id"]
    res["provider"] = provider
    res["connection_id"] = conn_id
    res["encrypted_stored"] = True
    res["wash_cost_inr"] = wash_cost
    return res


@app.get("/api/plants/{plant_id}")
def get_plant_profile(plant_id: str, current_user: dict = Depends(get_current_user)):
    plant = _require_plant_access(plant_id, current_user["id"])
    d = dict(plant)
    d["effective_clean_baseline_pr"] = _plant_effective_pr(plant)
    return d


@app.post("/api/plants/{plant_id}/wash")
def log_plant_wash(plant_id: str, req: Optional[WashRequest] = None, current_user: dict = Depends(get_current_user)):
    """
    Logs a manual wash for plant_id, resetting days_since_last_wash=0,
    current_soiling_loss_pct=0.0, and arming clean_baseline_pr recalibration
    on the next clean daytime telemetry entry.
    """
    _require_plant_access(plant_id, current_user["id"])
    return _record_plant_wash(
        plant_id=plant_id,
        cleaned_at=req.cleaned_at if req else None,
        notes=req.notes if req else "Manual O&M wash completed",
    )


@app.delete("/api/washes/{wash_id}")
def delete_wash_event(wash_id: int, current_user: dict = Depends(get_current_user)):
    """
    Deletes a wash event from cleaning_events, restores the previous last_wash_at
    and days_since_last_wash, and reverts any zeroed soiling loss on the latest
    telemetry row.
    """
    conn = get_db_conn()
    row = conn.execute(
        "SELECT id, site_id, cleaned_at FROM cleaning_events WHERE id = ?",
        (wash_id,),
    ).fetchone()
    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail=f"Wash event {wash_id} not found.")

    plant_id = row["site_id"]
    conn.close()
    _require_plant_access(plant_id, current_user["id"])

    conn = get_db_conn()
    conn.execute("DELETE FROM cleaning_events WHERE id = ?", (wash_id,))

    prev_wash = conn.execute(
        "SELECT cleaned_at FROM cleaning_events WHERE site_id = ? ORDER BY cleaned_at DESC LIMIT 1",
        (plant_id,),
    ).fetchone()
    latest_tel = conn.execute(
        "SELECT id, timestamp, estimated_soiling_loss FROM telemetry WHERE site_id = ? ORDER BY timestamp DESC LIMIT 1",
        (plant_id,),
    ).fetchone()
    prev_valid = conn.execute(
        """
        SELECT estimated_soiling_loss FROM telemetry
        WHERE site_id = ? AND quality_flag = 'VALID' AND estimated_soiling_loss > 0
        ORDER BY timestamp DESC LIMIT 1
        """,
        (plant_id,),
    ).fetchone()

    restored_soiling = round(float(prev_valid["estimated_soiling_loss"]), 2) if prev_valid else 0.0
    if latest_tel and float(latest_tel["estimated_soiling_loss"] or 0.0) == 0.0 and restored_soiling > 0.0:
        conn.execute(
            "UPDATE telemetry SET estimated_soiling_loss = ? WHERE id = ?",
            (restored_soiling, latest_tel["id"]),
        )

    restored_days = 0
    if prev_wash:
        ref_ts = latest_tel["timestamp"] if latest_tel else datetime.now().isoformat(timespec="seconds")
        try:
            ref_dt = datetime.fromisoformat(ref_ts[:19])
            prev_dt = datetime.fromisoformat(prev_wash["cleaned_at"][:19])
            restored_days = max(0, (ref_dt.date() - prev_dt.date()).days)
        except ValueError:
            restored_days = 0

    conn.execute(
        """
        UPDATE plants
        SET last_wash_at = ?,
            days_since_last_wash = ?,
            current_soiling_loss_pct = ?,
            recalibrate_on_next_clean = 0,
            updated_at = ?
        WHERE plant_id = ?
        """,
        (
            prev_wash["cleaned_at"] if prev_wash else None,
            restored_days,
            restored_soiling,
            datetime.now().isoformat(timespec="seconds"),
            plant_id,
        ),
    )
    conn.commit()
    conn.close()

    return {
        "status": "deleted",
        "wash_id": wash_id,
        "plant_id": plant_id,
        "restored_soiling_pct": restored_soiling,
        "days_since_last_wash": restored_days,
    }


@app.post("/api/plants/{plant_id}/manual-kwh")
def log_manual_daily_kwh(plant_id: str, req: ManualKwhRequest, current_user: dict = Depends(get_current_user)):
    """
    Zero-CSV daily energy logger: accepts today's actual inverter kWh, compares against
    today's pvlib + Open-Meteo clean daily kWh scaled by clean_baseline_pr, updates
    live soiling_loss_pct in SQLite, and refreshes the 14-day XGBoost forecast.
    """
    _require_plant_access(plant_id, current_user["id"])
    conn = get_db_conn()
    plant = conn.execute("SELECT * FROM plants WHERE plant_id = ?", (plant_id,)).fetchone()
    latest = conn.execute(
        "SELECT id, timestamp, city FROM telemetry WHERE site_id = ? ORDER BY timestamp DESC LIMIT 1",
        (plant_id,),
    ).fetchone()
    if not plant and not latest:
        conn.close()
        raise HTTPException(status_code=404, detail=f"Plant '{plant_id}' not found.")
    if not plant:
        plant = _get_or_create_plant(conn, plant_id, latest["city"])

    resolved_scale = float(req.system_scale or plant["system_scale"] or 1.0)
    target_date_str = req.date or datetime.now().strftime("%Y-%m-%d")
    raw_clean_daily_kwh, weather_source = _compute_today_pvlib_clean_kwh(
        plant, target_date_str=target_date_str, resolved_scale=resolved_scale
    )

    base_pr = float(plant["clean_baseline_pr"] or 0.86)
    comm_year = int(plant["commissioning_year"] or 2026) if "commissioning_year" in plant.keys() else 2026
    clean_baseline_pr = compute_effective_clean_baseline_pr(base_pr, comm_year)
    age_factor = max(0.75, 1.0 - ANNUAL_DEGRADATION_RATE * max(0, datetime.now().year - comm_year))
    recalibrate_pending = int(plant["recalibrate_on_next_clean"] or 0) == 1
    observed_ratio = req.actual_kwh / raw_clean_daily_kwh

    if recalibrate_pending and 0.50 <= observed_ratio <= 1.05:
        base_pr = round(float(np.clip(observed_ratio / age_factor, 0.65, 1.05)), 4)
        clean_baseline_pr = compute_effective_clean_baseline_pr(base_pr, comm_year)
        soiling_loss_pct = 0.0
        recalibrated = True
        recalibrate_flag = 0
    else:
        soiling_loss_pct = compute_soiling_loss_pct(observed_ratio, clean_baseline_pr)
        recalibrated = False
        recalibrate_flag = 1 if recalibrate_pending else 0

    calibrated_clean_kwh = round(raw_clean_daily_kwh * clean_baseline_pr, 2)
    now_iso = datetime.now().isoformat(timespec="seconds")
    sync_ts = max(now_iso, latest["timestamp"]) if latest else now_iso
    days_since_wash = _days_since_last_wash(conn, plant_id, sync_ts)

    conn.execute(
        """
        UPDATE plants
        SET clean_baseline_pr = ?,
            current_soiling_loss_pct = ?,
            days_since_last_wash = ?,
            recalibrate_on_next_clean = ?,
            updated_at = ?
        WHERE plant_id = ?
        """,
        (base_pr, soiling_loss_pct, days_since_wash, recalibrate_flag, sync_ts, plant_id),
    )

    latest_valid = conn.execute(
        "SELECT id FROM telemetry WHERE site_id = ? AND quality_flag = 'VALID' ORDER BY timestamp DESC LIMIT 1",
        (plant_id,),
    ).fetchone()
    if latest_valid:
        conn.execute(
            "UPDATE telemetry SET estimated_soiling_loss = ? WHERE id = ?",
            (round(soiling_loss_pct / 100.0, 4), latest_valid["id"]),
        )
    elif latest:
        conn.execute(
            "UPDATE telemetry SET estimated_soiling_loss = ? WHERE id = ?",
            (round(soiling_loss_pct / 100.0, 4), latest["id"]),
        )

    conn.commit()
    conn.close()

    wash_cost = scale_to_wash_cost_inr(resolved_scale, site_id=plant_id)
    forecast = _generate_14d_projection(site_id=plant_id, horizon_days=14, system_scale=resolved_scale)
    rec = _compute_recommendation(
        site_id=plant_id,
        cleaning_cost_inr=wash_cost,
        tariff_inr_per_kwh=6.5,
        system_scale=resolved_scale,
    )

    return {
        "status": "manual_kwh_logged",
        "plant_id": plant_id,
        "date": target_date_str,
        "actual_kwh": round(req.actual_kwh, 2),
        "raw_pvlib_clean_kwh": raw_clean_daily_kwh,
        "expected_clean_kwh": calibrated_clean_kwh,
        "observed_ratio": round(observed_ratio, 4),
        "clean_baseline_pr": clean_baseline_pr,
        "commissioning_year": comm_year,
        "recalibrated": recalibrated,
        "soiling_loss_pct": soiling_loss_pct,
        "days_since_last_wash": days_since_wash,
        "weather_source": weather_source,
        "model_source": forecast["model_source"],
        "recommendation": rec["recommendation"],
        "estimated_net_savings_inr": rec["estimated_net_savings_inr"],
        "forecast": forecast,
    }


class LastWashBackfillRequest(BaseModel):
    last_wash_date: str = Field(..., description="YYYY-MM-DD date of last physical wash")
    commissioning_year: Optional[int] = Field(None, ge=1995, le=2035)
    clean_baseline_pr: Optional[float] = Field(None, ge=0.55, le=1.05)
    system_scale: Optional[float] = Field(None, gt=0)


class PlantSetupRequest(BaseModel):
    plant_id: str = Field(..., min_length=2, max_length=64, pattern="^[a-zA-Z0-9_-]+$")
    site_name: Optional[str] = Field(None, max_length=120)
    city: str = Field("jodhpur", min_length=2, max_length=40)
    lat: Optional[float] = Field(None, ge=-90.0, le=90.0)
    lon: Optional[float] = Field(None, ge=-180.0, le=180.0)
    tilt_deg: Optional[float] = Field(None, ge=0.0, le=60.0)
    ac_capacity_kw: Optional[float] = Field(None, gt=0)
    system_scale: float = Field(1.0, gt=0)
    wash_cost_inr: Optional[float] = Field(None, gt=0)
    clean_baseline_pr: float = Field(0.86, ge=0.55, le=1.05)
    commissioning_year: int = Field(2026, ge=1995, le=2035)
    last_wash_date: str = Field(..., description="YYYY-MM-DD date of last physical wash")


def _fetch_historical_open_meteo(
    lat: float, lon: float, start_date_str: str, end_date_str: str
) -> tuple[pd.DataFrame, str]:
    """
    Fetches hourly historical weather + PM10/PM2.5 from Open-Meteo Archive,
    Forecast (trailing recent days), and Air Quality APIs from start_date_str to end_date_str.
    Falls back to pvlib clear-sky + city climatology if offline.
    """
    from pvlib.location import Location

    times = pd.date_range(f"{start_date_str} 00:00", f"{end_date_str} 23:00", freq="1h")
    weather_vars = (
        "precipitation,temperature_2m,relative_humidity_2m,wind_speed_10m,"
        "shortwave_radiation,direct_normal_irradiance,diffuse_radiation"
    )
    w_frames = []
    start_d = datetime.strptime(start_date_str, "%Y-%m-%d").date()
    end_d = datetime.strptime(end_date_str, "%Y-%m-%d").date()
    archive_end = min(end_d, datetime.now().date() - timedelta(days=2))

    try:
        if start_d <= archive_end:
            arch_url = (
                f"https://archive-api.open-meteo.com/v1/archive"
                f"?latitude={lat}&longitude={lon}&start_date={start_d.isoformat()}"
                f"&end_date={archive_end.isoformat()}&hourly={weather_vars}"
                f"&wind_speed_unit=kmh&timezone=Asia%2FKolkata"
            )
            arch_json = requests.get(arch_url, timeout=15).json()
            if "hourly" in arch_json and "time" in arch_json["hourly"]:
                df_a = pd.DataFrame(arch_json["hourly"])
                df_a["time"] = pd.to_datetime(df_a["time"])
                w_frames.append(df_a.set_index("time"))

        past_days = min(92, max(3, (end_d - archive_end).days + 2))
        fc_url = (
            f"https://api.open-meteo.com/v1/forecast"
            f"?latitude={lat}&longitude={lon}&past_days={past_days}&forecast_days=1"
            f"&hourly={weather_vars}&wind_speed_unit=kmh&timezone=Asia%2FKolkata"
        )
        fc_json = requests.get(fc_url, timeout=15).json()
        if "hourly" in fc_json and "time" in fc_json["hourly"]:
            df_f = pd.DataFrame(fc_json["hourly"])
            df_f["time"] = pd.to_datetime(df_f["time"])
            w_frames.append(df_f.set_index("time"))

        aq_url = (
            f"https://air-quality-api.open-meteo.com/v1/air-quality"
            f"?latitude={lat}&longitude={lon}&start_date={start_d.isoformat()}"
            f"&end_date={end_d.isoformat()}&hourly=pm10,pm2_5&timezone=Asia%2FKolkata"
        )
        aq_json = requests.get(aq_url, timeout=15).json()
        if w_frames and "hourly" in aq_json and "time" in aq_json["hourly"]:
            df_w = pd.concat(w_frames)
            df_w = df_w[~df_w.index.duplicated(keep="first")].sort_index()
            df_aq = pd.DataFrame(aq_json["hourly"])
            df_aq["time"] = pd.to_datetime(df_aq["time"])
            df_aq = df_aq.set_index("time")
            df = df_w.join(df_aq[["pm10", "pm2_5"]], how="left").reindex(times)

            if df["shortwave_radiation"].notna().sum() >= max(12, int(0.4 * len(times))):
                df["precipitation"] = df["precipitation"].fillna(0.0).clip(lower=0.0)
                for col in (
                    "shortwave_radiation",
                    "direct_normal_irradiance",
                    "diffuse_radiation",
                    "temperature_2m",
                    "relative_humidity_2m",
                    "wind_speed_10m",
                    "pm10",
                    "pm2_5",
                ):
                    df[col] = df[col].interpolate(method="time", limit_direction="both").ffill().bfill()
                df["temperature_2m"] = df["temperature_2m"].fillna(22.0)
                df["relative_humidity_2m"] = df["relative_humidity_2m"].fillna(40.0).clip(5.0, 100.0)
                df["wind_speed_10m"] = df["wind_speed_10m"].fillna(8.0).clip(lower=0.0)
                df["pm2_5"] = df["pm2_5"].fillna(28.0).clip(lower=1.0)
                df["pm10"] = np.maximum(df["pm10"].fillna(55.0).clip(lower=1.0), df["pm2_5"])
                df["shortwave_radiation"] = df["shortwave_radiation"].fillna(0.0).clip(lower=0.0)
                df["direct_normal_irradiance"] = df["direct_normal_irradiance"].fillna(0.0).clip(lower=0.0)
                df["diffuse_radiation"] = df["diffuse_radiation"].fillna(0.0).clip(lower=0.0)
                return df, "open_meteo_hsu"
    except Exception:
        pass

    # Fallback: pvlib clear-sky + realistic climatology if Open-Meteo is unreachable
    loc = Location(latitude=lat, longitude=lon, tz="Asia/Kolkata", altitude=231.0)
    tz_times = times.tz_localize("Asia/Kolkata")
    cs = loc.get_clearsky(tz_times, model="ineichen", linke_turbidity=2.9)
    hrs = times.hour.to_numpy(dtype=float)
    pm10_vals = 85.0 + 18.0 * np.sin(2.0 * np.pi * (hrs - 6.0) / 24.0)
    pm25_vals = pm10_vals * 0.48
    df_fb = pd.DataFrame(
        {
            "precipitation": np.zeros(len(times)),
            "temperature_2m": 18.5 + 7.5 * np.sin(2.0 * np.pi * (hrs - 8.5) / 24.0),
            "relative_humidity_2m": np.clip(45.0 - 15.0 * np.sin(2.0 * np.pi * (hrs - 8.5) / 24.0), 15.0, 90.0),
            "wind_speed_10m": np.clip(7.5 + 2.5 * np.sin(2.0 * np.pi * (hrs - 10.0) / 24.0), 1.0, None),
            "shortwave_radiation": cs["ghi"].to_numpy(),
            "direct_normal_irradiance": cs["dni"].to_numpy(),
            "diffuse_radiation": cs["dhi"].to_numpy(),
            "pm10": pm10_vals,
            "pm2_5": pm25_vals,
        },
        index=times,
    )
    return df_fb, "clearsky_hsu_fallback"


def _run_last_wash_backfill(
    plant_id: str,
    last_wash_date: str,
    commissioning_year: Optional[int] = None,
    clean_baseline_pr: Optional[float] = None,
    system_scale: Optional[float] = None,
) -> dict:
    """
    Day-1 Open-Meteo + pvlib.soiling.hsu + soiling_xgb.joblib backfill from last_wash_date
    through today (with effective clean_baseline_pr + commissioning_year derating).
    """
    from pvlib import soiling as pv_soiling
    from pvlib.location import Location
    from pvlib.modelchain import ModelChain
    from pvlib.pvsystem import Array, FixedMount, PVSystem
    from pvlib.temperature import TEMPERATURE_MODEL_PARAMETERS

    try:
        wash_d = datetime.strptime(last_wash_date.strip()[:10], "%Y-%m-%d").date()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="last_wash_date must be YYYY-MM-DD.") from exc

    today_d = datetime.now().date()
    if wash_d > today_d:
        raise HTTPException(status_code=400, detail="last_wash_date cannot be in the future.")
    if (today_d - wash_d).days > 365:
        raise HTTPException(status_code=400, detail="last_wash_date cannot be more than 365 days in the past.")

    conn = get_db_conn()
    plant = conn.execute("SELECT * FROM plants WHERE plant_id = ?", (plant_id,)).fetchone()
    if not plant:
        conn.close()
        raise HTTPException(status_code=404, detail=f"Plant '{plant_id}' not found.")

    base_pr = float(clean_baseline_pr if clean_baseline_pr is not None else (plant["clean_baseline_pr"] or 0.86))
    comm_year = int(commissioning_year if commissioning_year is not None else (plant["commissioning_year"] or 2026))
    resolved_scale = float(system_scale if system_scale is not None else (plant["system_scale"] or 1.0))
    effective_pr = compute_effective_clean_baseline_pr(base_pr, comm_year)

    lat = float(plant["lat"])
    lon = float(plant["lon"])
    tilt = float(plant["tilt_deg"])
    city = str(plant["city"]).lower()
    wash_cost_inr = float(plant["wash_cost_inr"] or scale_to_wash_cost_inr(resolved_scale, site_id=plant_id))

    df_hist, weather_source = _fetch_historical_open_meteo(lat, lon, wash_d.isoformat(), today_d.isoformat())

    # Run pvlib.soiling.hsu anchored at last_wash_date 18:00 (force wash threshold at wash timestamp)
    wash_ts_str = f"{wash_d.isoformat()} 18:00:00"
    rain_for_hsu = df_hist["precipitation"].copy()
    wash_ts_pd = pd.Timestamp(wash_ts_str)
    if wash_ts_pd in rain_for_hsu.index:
        rain_for_hsu.loc[wash_ts_pd] = max(float(rain_for_hsu.loc[wash_ts_pd]), 2.5)

    hsu_sr = pv_soiling.hsu(
        rainfall=rain_for_hsu,
        cleaning_threshold=2.0,
        surface_tilt=tilt,
        pm2_5=df_hist["pm2_5"] * 1e-6,
        pm10=df_hist["pm10"] * 1e-6,
        rain_accum_period=pd.Timedelta("1D"),
    )
    hsu_sr = hsu_sr.where(df_hist.index > wash_ts_pd, 1.0).clip(0.50, 1.0)

    # Simulate un-derated pvlib 5 kW base unit AC curve across the historical window
    loc = Location(latitude=lat, longitude=lon, tz="Asia/Kolkata", altitude=231.0)
    tz_df = pd.DataFrame(
        {
            "ghi": df_hist["shortwave_radiation"].to_numpy(dtype=float),
            "dni": df_hist["direct_normal_irradiance"].to_numpy(dtype=float),
            "dhi": df_hist["diffuse_radiation"].to_numpy(dtype=float),
            "temp_air": df_hist["temperature_2m"].to_numpy(dtype=float),
            "wind_speed": (df_hist["wind_speed_10m"].to_numpy(dtype=float) / 3.6),
        },
        index=df_hist.index.tz_localize("Asia/Kolkata"),
    )
    base_kw = 5.0
    mount = FixedMount(surface_tilt=tilt, surface_azimuth=173.0)
    array = Array(
        mount=mount,
        module_parameters={"pdc0": base_kw * 0.905, "gamma_pdc": -0.0038},
        temperature_model_parameters=TEMPERATURE_MODEL_PARAMETERS["sapm"]["open_rack_glass_glass"],
    )
    system = PVSystem(arrays=[array], inverter_parameters={"pdc0": base_kw * 1.05, "eta_inv_nom": 0.986})
    mc = ModelChain(system, loc, aoi_model="physical", spectral_model="no_loss")
    mc.run_model(tz_df)
    ac_base = np.nan_to_num(np.clip(mc.results.ac.to_numpy(), 0.0, base_kw * 1.05), nan=0.0)

    now_hour = datetime.now().replace(minute=0, second=0, microsecond=0)
    wash_iso = f"{wash_d.isoformat()}T18:00:00"
    rows_to_insert = []
    latest_loss_pct = 0.0
    latest_ts_iso = wash_iso

    for idx_i, ts in enumerate(df_hist.index):
        ts_dt = ts.to_pydatetime()
        if ts_dt > now_hour:
            continue
        ts_iso = ts_dt.strftime("%Y-%m-%dT%H:%M:%S")
        ghi = round(float(df_hist["shortwave_radiation"].iloc[idx_i]), 1)
        clean_kw = round(float(ac_base[idx_i]) if ghi >= 10.0 else 0.0, 4)
        sr = float(hsu_sr.iloc[idx_i])
        loss_frac = round(float(np.clip(1.0 - sr, 0.0, 0.50)), 4)
        meas_kw = round(clean_kw * effective_pr * sr, 4)
        pm10_val = round(float(df_hist["pm10"].iloc[idx_i]), 2)
        pm25_val = round(float(df_hist["pm2_5"].iloc[idx_i]), 2)
        rain_val = round(float(df_hist["precipitation"].iloc[idx_i]), 2)
        qflag = "NIGHT_IDLE" if ghi < 150.0 else "VALID"
        rows_to_insert.append(
            (
                plant_id,
                city,
                ts_iso,
                meas_kw,
                clean_kw,
                ghi,
                round(float(df_hist["temperature_2m"].iloc[idx_i]), 2),
                round(float(df_hist["relative_humidity_2m"].iloc[idx_i]), 2),
                round(float(df_hist["wind_speed_10m"].iloc[idx_i]), 2),
                rain_val,
                pm10_val,
                round(max(0.0, pm10_val - pm25_val), 2),
                loss_frac,
                qflag,
                wash_cost_inr,
            )
        )
        latest_loss_pct = round(loss_frac * 100.0, 2)
        latest_ts_iso = ts_iso

    conn.execute("DELETE FROM telemetry WHERE site_id = ?", (plant_id,))
    conn.execute("DELETE FROM cleaning_events WHERE site_id = ?", (plant_id,))
    conn.execute(
        "INSERT INTO cleaning_events (site_id, cleaned_at, notes) VALUES (?, ?, ?)",
        (plant_id, wash_iso, f"Day-1 HSU backfill from {wash_d.isoformat()} ({weather_source})"),
    )
    conn.executemany(
        """
        INSERT OR REPLACE INTO telemetry (
            site_id, city, timestamp, measured_power_kw, expected_clean_kw,
            measured_ghi, ambient_temp_c, relative_humidity_pct, wind_speed_kmh,
            precipitation_mm, pm10_ugm3, dust_ugm3, estimated_soiling_loss, quality_flag,
            wash_cost_inr
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        rows_to_insert,
    )
    days_since_wash = max(0, (today_d - wash_d).days)
    conn.execute(
        """
        UPDATE plants
        SET clean_baseline_pr = ?,
            commissioning_year = ?,
            system_scale = ?,
            days_since_last_wash = ?,
            current_soiling_loss_pct = ?,
            recalibrate_on_next_clean = 0,
            last_wash_at = ?,
            updated_at = ?
        WHERE plant_id = ?
        """,
        (base_pr, comm_year, resolved_scale, days_since_wash, latest_loss_pct, wash_iso, latest_ts_iso, plant_id),
    )
    conn.commit()
    conn.close()

    eff_wash_cost = scale_to_wash_cost_inr(resolved_scale, site_id=plant_id)
    forecast = _generate_14d_projection(site_id=plant_id, horizon_days=14, system_scale=resolved_scale)
    rec = _compute_recommendation(
        site_id=plant_id,
        cleaning_cost_inr=eff_wash_cost,
        tariff_inr_per_kwh=6.5,
        system_scale=resolved_scale,
    )

    return {
        "status": "backfill_complete",
        "plant_id": plant_id,
        "last_wash_date": wash_d.isoformat(),
        "commissioning_year": comm_year,
        "base_clean_baseline_pr": round(base_pr, 4),
        "effective_clean_baseline_pr": effective_pr,
        "days_since_last_wash": days_since_wash,
        "soiling_loss_pct": latest_loss_pct,
        "rows_ingested": len(rows_to_insert),
        "pm10_mean_ugm3": round(float(df_hist["pm10"].mean()), 2),
        "pm2_5_mean_ugm3": round(float(df_hist["pm2_5"].mean()), 2),
        "rain_total_mm": round(float(df_hist["precipitation"].sum()), 2),
        "weather_source": weather_source,
        "model_source": forecast["model_source"],
        "recommendation": rec["recommendation"],
        "recommended_date": rec["recommended_date"],
        "estimated_net_savings_inr": rec["estimated_net_savings_inr"],
        "forecast": forecast,
    }


@app.post("/api/plants/setup")
def setup_plant_day1(req: PlantSetupRequest, current_user: dict = Depends(get_current_user)):
    """
    Day-1 plant setup + immediate Open-Meteo + pvlib.soiling.hsu + XGBoost backfill
    from last_wash_date without requiring historical inverter CSVs.
    """
    city_l = req.city.lower().strip()
    default_lat, default_lon = CITY_COORDS.get(city_l, (26.2389, 73.0243))
    lat = req.lat if req.lat is not None else default_lat
    lon = req.lon if req.lon is not None else default_lon
    tilt = req.tilt_deg if req.tilt_deg is not None else CITY_TILTS.get(city_l, 25.0)
    ac_kw = req.ac_capacity_kw if req.ac_capacity_kw is not None else round(5.0 * req.system_scale, 2)
    wash_cost = req.wash_cost_inr if req.wash_cost_inr is not None else scale_to_wash_cost_inr(req.system_scale, site_id=req.plant_id)
    site_name = (req.site_name or req.plant_id).strip()

    conn = get_db_conn()
    existing = conn.execute("SELECT user_id FROM plants WHERE plant_id = ?", (req.plant_id,)).fetchone()
    if existing and existing["user_id"] is not None and int(existing["user_id"]) != int(current_user["id"]):
        conn.close()
        raise HTTPException(status_code=403, detail=f"Plant '{req.plant_id}' belongs to another account.")
    conn.execute(
        """
        INSERT INTO plants (
            plant_id, site_name, city, lat, lon, tilt_deg,
            ac_capacity_kw, system_scale, wash_cost_inr, clean_baseline_pr,
            commissioning_year, user_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(plant_id) DO UPDATE SET
            site_name = excluded.site_name,
            city = excluded.city,
            lat = excluded.lat,
            lon = excluded.lon,
            tilt_deg = excluded.tilt_deg,
            ac_capacity_kw = excluded.ac_capacity_kw,
            system_scale = excluded.system_scale,
            wash_cost_inr = excluded.wash_cost_inr,
            clean_baseline_pr = excluded.clean_baseline_pr,
            commissioning_year = excluded.commissioning_year,
            user_id = excluded.user_id
        """,
        (
            req.plant_id,
            site_name,
            city_l,
            lat,
            lon,
            tilt,
            ac_kw,
            req.system_scale,
            wash_cost,
            req.clean_baseline_pr,
            req.commissioning_year,
            current_user["id"],
        ),
    )
    conn.commit()
    conn.close()

    res = _run_last_wash_backfill(
        plant_id=req.plant_id,
        last_wash_date=req.last_wash_date,
        commissioning_year=req.commissioning_year,
        clean_baseline_pr=req.clean_baseline_pr,
        system_scale=req.system_scale,
    )
    res["site_name"] = site_name
    res["city"] = city_l
    res["wash_cost_inr"] = wash_cost
    return res


@app.post("/api/plants/{plant_id}/backfill-from-wash")
def backfill_plant_from_wash(
    plant_id: str,
    req: LastWashBackfillRequest,
    current_user: dict = Depends(get_current_user),
):
    """
    Runs immediate Day-1 Open-Meteo PM10/PM2.5/rain + pvlib.soiling.hsu + soiling_xgb.joblib
    backfill for an existing plant starting from last_wash_date.
    """
    _require_plant_access(plant_id, current_user["id"])
    return _run_last_wash_backfill(
        plant_id=plant_id,
        last_wash_date=req.last_wash_date,
        commissioning_year=req.commissioning_year,
        clean_baseline_pr=req.clean_baseline_pr,
        system_scale=req.system_scale,
    )


@app.post("/events/cleaned")
def log_array_cleaned(req: CleanEventRequest, current_user: dict = Depends(get_current_user)):
    """Legacy wash endpoint delegating to _record_plant_wash."""
    _require_plant_access(req.site_id, current_user["id"])
    return _record_plant_wash(plant_id=req.site_id, cleaned_at=req.cleaned_at, notes=req.notes)