"""
Arduino Uno Q (4GB) Hardware-in-the-Loop Edge Simulator
======================================================
Models the dual-brain Arduino Uno Q architecture for the 3 MW Jodhpur solar plant
("3MW real site", site_id='utility_3mw_plant_01'):

  Plant & Inverter Fleet Hardware:
    - Location: Jodhpur (lat=26.2389, lon=73.0243, tilt=25°)
    - Fleet: 9 x Solplanet ASW350K-HT (350 kW) utility string inverters (3,150 kW AC nameplate)
    - Representative inverter: DR035015U2610272 (10 active MPPT strings, 1,500 V DC bus,
      ~980-1,000 V MPP operating voltage, 1,158.1 V morning open-circuit voltage)
    - Observed Jodhpur winter MPPT window: 06:45 to 17:45 IST (0 kW outside window)

  Dual-Brain Architecture:
    1. STM32U5 Real-Time MCU Brain:
       - Polls Solplanet Ai-Dongle (/getdevdata.cgi?device=2&sn=DR035015U2610272),
         Plantower PMS5003 (PM10/dust), Bosch BME280 (temp/RH), and Dual INA219
         Clean vs. Soiled reference PV cells.
       - Encodes telemetry as MessagePack RPC ([0, msgid, method, [frame]]) and
         sends over the Linux Bridge (/var/run/arduino-router.sock).
    2. Debian Linux Python Service (Qualcomm QRB2210):
       - Unpacks MessagePack RPC frames, computes calibrated pvlib Digital Twin
         baseline, normalizes to the backend 5 kW base unit (scale 600x -> 3 MW),
         and posts TelemetryPacket JSON to POST http://127.0.0.1:8000/ingest.

CLI Usage:
  python src/simulate_uno_q.py --backfill-since-wash
  python src/simulate_uno_q.py --live
"""

from __future__ import annotations

import argparse
import os
import socket
import sqlite3
import struct
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

import numpy as np
import pandas as pd
import requests
from pvlib.location import Location
from pvlib.modelchain import ModelChain
from pvlib.pvsystem import Array, FixedMount, PVSystem
from pvlib.temperature import TEMPERATURE_MODEL_PARAMETERS

# ==============================================================================
# 1. PLANT, INVERTER FLEET & UNO Q HARDWARE CONSTANTS
# ==============================================================================
SITE_ID = "utility_3mw_plant_01"
PLANT_NAME = "3MW real site"
CITY = "jodhpur"
LAT = 26.2389
LON = 73.0243
ALTITUDE_M = 231.0
TILT_DEG = 25.0
AZIMUTH_DEG = 173.0  # Slight ESE bias matching Jodhpur morning/noon peak alignment

INVERTER_MODEL = "Solplanet ASW350K-HT"
INVERTER_COUNT = 9
INVERTER_RATED_KW = 350.0
AC_NAMEPLATE_KW = INVERTER_COUNT * INVERTER_RATED_KW  # 3,150 kW AC nameplate
REPRESENTATIVE_INVERTER_SN = "DR035015U2610272"
MPPT_STRINGS = 10
DC_BUS_MAX_V = 1500.0
DC_BUS_MPP_NOM_V = 995.0
DC_BUS_MPP_RANGE_V = (980.0, 1000.0)
MORNING_VOC_V = 1158.1
MPPT_START_HOUR = 6.75   # 06:45 IST
MPPT_END_HOUR = 17.75    # 17:45 IST

# Backend normalization base (matches frontend 3 MW Utility profile system_scale=600.0)
BASE_UNIT_KW = 5.0
SYSTEM_SCALE = 600.0
NORM_FACTOR = 1.0 / SYSTEM_SCALE
WASH_COST_INR = 15000.0  # 600 x ₹25 per 5 kW unit for 3 MW utility array wash

WASH_DATE = datetime(2026, 10, 25, 0, 0, 0)
WASH_COMPLETED_TS = datetime(2026, 10, 25, 18, 0, 0)
BACKFILL_END_DEFAULT = datetime(2026, 12, 12, 15, 0, 0)
DAILY_SOILING_RATE = 0.00290  # ~0.29%/day dry-season Jodhpur dust buildup
INITIAL_WASH_LOSS = 0.002

ARDUINO_ROUTER_SOCK = "/var/run/arduino-router.sock"
SOLPLANET_DONGLE_URL = f"http://192.168.1.42/getdevdata.cgi?device=2&sn={REPRESENTATIVE_INVERTER_SN}"
DEFAULT_INGEST_URL = "http://127.0.0.1:8000/ingest"
LOCAL_DB_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "soiling_telemetry.db")


# ==============================================================================
# 2. PURE-PYTHON MESSAGEPACK CODEC & ARDUINO-ROUTER RPC BRIDGE
# ==============================================================================
def msgpack_pack(obj: Any) -> bytes:
    """Minimal RFC-compliant MessagePack encoder for Uno Q STM32U5 RPC frames."""
    if obj is None:
        return b"\xc0"
    if isinstance(obj, bool):
        return b"\xc3" if obj else b"\xc2"
    if isinstance(obj, int):
        if 0 <= obj <= 0x7F:
            return struct.pack("B", obj)
        if -32 <= obj < 0:
            return struct.pack("b", obj)
        if 0 <= obj <= 0xFF:
            return b"\xcc" + struct.pack(">B", obj)
        if 0 <= obj <= 0xFFFF:
            return b"\xcd" + struct.pack(">H", obj)
        if 0 <= obj <= 0xFFFFFFFF:
            return b"\xce" + struct.pack(">I", obj)
        if -0x80000000 <= obj <= 0x7FFFFFFF:
            return b"\xd2" + struct.pack(">i", obj)
        return b"\xd3" + struct.pack(">q", obj)
    if isinstance(obj, float):
        return b"\xcb" + struct.pack(">d", obj)
    if isinstance(obj, str):
        raw = obj.encode("utf-8")
        n = len(raw)
        if n <= 31:
            return struct.pack("B", 0xA0 | n) + raw
        if n <= 0xFF:
            return b"\xd9" + struct.pack(">B", n) + raw
        return b"\xda" + struct.pack(">H", n) + raw
    if isinstance(obj, (list, tuple)):
        n = len(obj)
        header = struct.pack("B", 0x90 | n) if n <= 15 else b"\xdc" + struct.pack(">H", n)
        return header + b"".join(msgpack_pack(item) for item in obj)
    if isinstance(obj, dict):
        n = len(obj)
        header = struct.pack("B", 0x80 | n) if n <= 15 else b"\xde" + struct.pack(">H", n)
        return header + b"".join(msgpack_pack(str(k)) + msgpack_pack(v) for k, v in obj.items())
    raise TypeError(f"Unsupported MessagePack type: {type(obj).__name__}")


def _unpack_at(buf: bytes, pos: int) -> tuple[Any, int]:
    b = buf[pos]
    pos += 1
    if b <= 0x7F:
        return b, pos
    if b >= 0xE0:
        return b - 256, pos
    if 0xA0 <= b <= 0xBF:
        n = b & 0x1F
        return buf[pos : pos + n].decode("utf-8"), pos + n
    if 0x90 <= b <= 0x9F:
        n = b & 0x0F
        out = []
        for _ in range(n):
            val, pos = _unpack_at(buf, pos)
            out.append(val)
        return out, pos
    if 0x80 <= b <= 0x8F:
        n = b & 0x0F
        out = {}
        for _ in range(n):
            k, pos = _unpack_at(buf, pos)
            v, pos = _unpack_at(buf, pos)
            out[k] = v
        return out, pos
    if b == 0xC0:
        return None, pos
    if b == 0xC2:
        return False, pos
    if b == 0xC3:
        return True, pos
    if b == 0xCC:
        return buf[pos], pos + 1
    if b == 0xCD:
        return struct.unpack_from(">H", buf, pos)[0], pos + 2
    if b == 0xCE:
        return struct.unpack_from(">I", buf, pos)[0], pos + 4
    if b == 0xD2:
        return struct.unpack_from(">i", buf, pos)[0], pos + 4
    if b == 0xD3:
        return struct.unpack_from(">q", buf, pos)[0], pos + 8
    if b == 0xCB:
        return struct.unpack_from(">d", buf, pos)[0], pos + 8
    if b == 0xD9:
        n = buf[pos]
        pos += 1
        return buf[pos : pos + n].decode("utf-8"), pos + n
    if b == 0xDA:
        n = struct.unpack_from(">H", buf, pos)[0]
        pos += 2
        return buf[pos : pos + n].decode("utf-8"), pos + n
    if b == 0xDC:
        n = struct.unpack_from(">H", buf, pos)[0]
        pos += 2
        out = []
        for _ in range(n):
            val, pos = _unpack_at(buf, pos)
            out.append(val)
        return out, pos
    if b == 0xDE:
        n = struct.unpack_from(">H", buf, pos)[0]
        pos += 2
        out = {}
        for _ in range(n):
            k, pos = _unpack_at(buf, pos)
            v, pos = _unpack_at(buf, pos)
            out[k] = v
        return out, pos
    raise ValueError(f"Unsupported MessagePack byte: 0x{b:02x}")


def msgpack_unpack(buf: bytes) -> Any:
    val, _ = _unpack_at(buf, 0)
    return val


@dataclass
class RpcWirePacket:
    msgid: int
    method: str
    sock_path: str
    transport_mode: str
    raw_bytes: bytes
    decoded_frame: list[Any]

    @property
    def payload(self) -> dict[str, Any]:
        return self.decoded_frame[3][0]


class ArduinoRouterBridge:
    """
    Simulates the Arduino Uno Q Linux Bridge (arduino-router) transporting
    MessagePack RPC frames between the STM32U5 MCU and Debian Linux Python service
    via /var/run/arduino-router.sock.
    """

    def __init__(self, sock_path: str = ARDUINO_ROUTER_SOCK):
        self.sock_path = sock_path
        self._msgid = 0
        self.has_real_socket = hasattr(socket, "AF_UNIX") and os.path.exists(sock_path)

    def transmit(self, method: str, sensor_frame: dict[str, Any]) -> RpcWirePacket:
        self._msgid += 1
        rpc_envelope = [0, self._msgid, method, [sensor_frame]]
        wire_bytes = msgpack_pack(rpc_envelope)

        if self.has_real_socket:
            transport_mode = "AF_UNIX_REAL"
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as cli:
                cli.settimeout(1.0)
                cli.connect(self.sock_path)
                cli.sendall(wire_bytes)
        else:
            transport_mode = "HIL_SIM_BRIDGE"

        decoded = msgpack_unpack(wire_bytes)
        return RpcWirePacket(
            msgid=self._msgid,
            method=method,
            sock_path=self.sock_path,
            transport_mode=transport_mode,
            raw_bytes=wire_bytes,
            decoded_frame=decoded,
        )


# ==============================================================================
# 3. CALIBRATED PVLIB DIGITAL TWIN & EMPIRICAL JODHPUR FIELD PROFILE
# ==============================================================================
class JodhpurDigitalTwin:
    """
    Calibrated pvlib Digital Twin for 3MW real site (Jodhpur):
      - Coordinates: lat=26.2389, lon=73.0243, alt=231m, tilt=25°
      - Fleet: 9 x Solplanet ASW350K-HT (3,150 kW AC nameplate)
      - Observed winter MPPT window: 06:45 to 17:45 IST
      - Benchmarks:
          * Oct 25: ~5.5 MWh (array isolation during field wash), reset to 0.2% at 18:00
          * Oct 28: ~14.8 MWh/day post-wash clear-sky peak
          * Nov 11 (17d): ~2,010 kW peak (~223 kW/inv), ~13.5 MWh/day (~5.1% loss)
          * Dec 01-12 (37-48d): ~10.8-11.6 MWh/day (~1.20-1.30 MWh/inv),
            ~1,820-1,850 kW midday (~205 kW/inv), ~1,118 kW (~124 kW/inv) at 15:00 IST
    """

    def __init__(self):
        self.loc = Location(LAT, LON, tz="Asia/Kolkata", altitude=ALTITUDE_M, name=PLANT_NAME)
        mount = FixedMount(surface_tilt=TILT_DEG, surface_azimuth=AZIMUTH_DEG)
        array = Array(
            mount=mount,
            module_parameters={"pdc0": 2585.0, "gamma_pdc": -0.0038},
            temperature_model_parameters=TEMPERATURE_MODEL_PARAMETERS["sapm"]["open_rack_glass_glass"],
        )
        system = PVSystem(
            arrays=[array],
            inverter_parameters={"pdc0": AC_NAMEPLATE_KW, "eta_inv_nom": 0.986},
        )
        self.mc = ModelChain(system, self.loc, aoi_model="physical", spectral_model="no_loss")

    @staticmethod
    def _ambient_profile(ts_index: pd.DatetimeIndex) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Jodhpur late-Oct to Dec diurnal temperature (10-26°C in Dec) and morning dew RH (65-85%)."""
        hours = ts_index.hour.to_numpy(dtype=float) + ts_index.minute.to_numpy(dtype=float) / 60.0
        days_from_wash = np.array([(t.tz_localize(None) - WASH_COMPLETED_TS).total_seconds() / 86400.0 for t in ts_index])
        days_clamped = np.clip(days_from_wash, 0.0, 60.0)

        seasonal_shift = 4.5 * np.maximum(0.0, 1.0 - days_clamped / 36.0)
        diurnal_t = 18.0 + 7.5 * np.sin(2.0 * np.pi * (hours - 8.5) / 24.0) + seasonal_shift
        day_jitter = 0.5 * np.sin(days_clamped * 0.65)
        ambient_temp_c = np.clip(diurnal_t + day_jitter, 10.0, 31.5)

        dew_phase = np.exp(-0.5 * ((hours - 6.0) / 2.2) ** 2)
        rh_base = 34.0 + 11.0 * np.cos(2.0 * np.pi * (hours - 5.0) / 24.0) + 33.0 * dew_phase
        rh_day_mod = 4.5 * np.sin(days_clamped * 0.43)
        relative_humidity_pct = np.clip(rh_base + rh_day_mod, 24.0, 85.0)

        wind_speed_kmh = np.clip(6.8 + 3.6 * np.sin(2.0 * np.pi * (hours - 10.0) / 24.0), 2.5, 16.0)
        return ambient_temp_c, relative_humidity_pct, wind_speed_kmh

    @staticmethod
    def _dust_profile(ts_index: pd.DatetimeIndex) -> tuple[np.ndarray, np.ndarray]:
        """Plantower PMS5003 diurnal Jodhpur dust curve strictly in 45-155 ug/m3."""
        hours = ts_index.hour.to_numpy(dtype=float) + ts_index.minute.to_numpy(dtype=float) / 60.0
        days_from_wash = np.array([(t.tz_localize(None) - WASH_COMPLETED_TS).total_seconds() / 86400.0 for t in ts_index])
        days_clamped = np.clip(days_from_wash, 0.0, 120.0)

        morning_peak = 45.0 * np.exp(-0.5 * ((hours - 8.5) / 2.6) ** 2)
        evening_peak = 30.0 * np.exp(-0.5 * ((hours - 20.5) / 2.8) ** 2)
        diurnal_dip = -16.0 * np.exp(-0.5 * ((hours - 14.5) / 2.2) ** 2)
        synoptic_wave = 18.0 * np.sin(days_clamped * 0.42 + 0.5) + 9.0 * np.cos(days_clamped * 1.1)
        pm10 = np.clip(82.0 + morning_peak + evening_peak + diurnal_dip + synoptic_wave, 45.0, 155.0)
        dust = np.clip(pm10 * 0.46 + 4.0 * np.sin(days_clamped * 0.3), 18.0, 82.0)
        return pm10, dust

    @staticmethod
    def _dc_bus_voltage(hours: np.ndarray, ghi: np.ndarray) -> np.ndarray:
        """
        Models Solplanet ASW350K-HT 10-MPPT string voltage (1,500 V DC bus):
          - Outside 06:45-17:45 IST: 0.0 V
          - Morning Voc plateau (06:45-07:25 IST or low irradiance): 1,158.1 V
          - Active MPPT tracking (~07:25-17:45 IST): 980-1,000 V (~995.0 V at midday)
        """
        in_window = (hours >= MPPT_START_HOUR) & (hours <= MPPT_END_HOUR)
        morning_voc = in_window & ((hours < 7.42) | (ghi < 35.0))
        # Subtle thermal droop around solar noon within 980-1000 V, hitting 995.0 V nominal
        mpp_v = np.clip(DC_BUS_MPP_NOM_V - 5.0 * np.sin(np.pi * (hours - 12.0) / 10.0), *DC_BUS_MPP_RANGE_V)
        return np.where(morning_voc, MORNING_VOC_V, np.where(in_window, np.round(mpp_v, 1), 0.0))

    def simulate_series(self, timestamps: list[datetime], inject_anomalies: bool = False) -> pd.DataFrame:
        """Vectorized generation of calibrated clean baseline & Solplanet inverter telemetry."""
        idx = pd.DatetimeIndex([pd.Timestamp(ts).tz_localize("Asia/Kolkata") for ts in timestamps])
        hours = idx.hour.to_numpy(dtype=float) + idx.minute.to_numpy(dtype=float) / 60.0
        days_from_wash = np.array([(ts - WASH_COMPLETED_TS).total_seconds() / 86400.0 for ts in timestamps])
        days_clamped = np.maximum(0.0, days_from_wash)

        # Seasonal turbidity: clear post-wash late Oct -> crisp Dec winter
        turbidity = np.clip(3.85 - 0.90 * np.clip(days_clamped / 48.0, 0.0, 1.0), 2.90, 4.00)
        clearsky = self.loc.get_clearsky(idx, model="ineichen", linke_turbidity=turbidity)

        temp_c, rh_pct, wind_kmh = self._ambient_profile(idx)
        pm10, dust = self._dust_profile(idx)

        weather_df = pd.DataFrame(
            {
                "ghi": clearsky["ghi"].to_numpy(),
                "dni": clearsky["dni"].to_numpy(),
                "dhi": clearsky["dhi"].to_numpy(),
                "temp_air": temp_c,
                "wind_speed": wind_kmh / 3.6,
            },
            index=idx,
        )
        self.mc.run_model(weather_df)

        # Restrict active inverter generation strictly to 06:45 - 17:45 IST
        in_mppt_window = (hours >= MPPT_START_HOUR) & (hours <= MPPT_END_HOUR)
        raw_ac_kw = np.where(
            in_mppt_window & (weather_df["ghi"].to_numpy() > 1.0),
            np.clip(self.mc.results.ac.to_numpy(), 0.0, AC_NAMEPLATE_KW),
            0.0,
        )

        # Winter inter-row shading & afternoon haze attenuation ramping after mid-Nov into Dec
        nov_prog = np.clip((days_clamped - 4.0) / 34.0, 0.0, 1.0)
        dec_prog = np.clip((days_clamped - 15.0) / 23.0, 0.0, 1.0)
        dist_from_noon = np.abs(hours - 12.0)
        shoulder_taper = 1.0 - (0.04 * nov_prog + 0.24 * dec_prog) * np.clip((dist_from_noon - 0.7) / 3.4, 0.0, 1.0) ** 1.25

        # Mild realistic daily weather clarity: Oct 28 peak (~14.8 MWh), Nov 11 (~13.5 MWh), Dec 1-12 (~10.8-11.6 MWh)
        day_index = np.array([(ts.date() - WASH_DATE.date()).days for ts in timestamps], dtype=float)
        oct28_clear_lift = np.where(day_index == 3, 1.015, 1.0)
        nov_dec_clarity = 1.0 - 0.022 * dec_prog + 0.036 * np.sin(day_index * 1.35) * dec_prog
        # Keep Nov 11 & Dec 12 crisp clear-sky reference days matching the Solplanet logs
        nov_dec_clarity = np.where(day_index == 17, 0.988, nov_dec_clarity)
        nov_dec_clarity = np.where(day_index == 48, 1.010, nov_dec_clarity)

        clean_kw = raw_ac_kw * shoulder_taper * oct28_clear_lift * nov_dec_clarity

        # Pre-wash (Oct 25 before 18:00) vs Post-wash dust accumulation (~0.29%/day)
        soiling_loss = np.where(
            days_from_wash < 0.0,
            0.085,
            np.clip(INITIAL_WASH_LOSS + DAILY_SOILING_RATE * days_clamped, INITIAL_WASH_LOSS, 0.35),
        )
        soiling_ratio = 1.0 - soiling_loss

        # Oct 25 Wash Day: morning generation (~5.5 MWh) followed by afternoon wash-isolation shutdown (12:00-17:00 IST)
        oct25_mask = np.array([ts.date() == WASH_DATE.date() for ts in timestamps])
        wash_shutdown = oct25_mask & (hours >= 12.0) & (hours <= 17.0)
        wash_isolation = np.where(oct25_mask & (np.abs(hours - 12.0) < 0.1), 0.045, np.where(wash_shutdown, 0.0, 1.0))

        measured_kw = clean_kw * soiling_ratio * wash_isolation
        dc_bus_v = self._dc_bus_voltage(hours, weather_df["ghi"].to_numpy())
        dc_bus_v = np.where(wash_shutdown, 0.0, dc_bus_v)

        if inject_anomalies:
            ts_strs = np.array([ts.isoformat(timespec="seconds") for ts in timestamps])
            # 1. Nov 11, 2026 (13:05 IST): observed Solplanet midday temporary grid trip (0 kW, 0 V DC)
            nov11_trip = ts_strs == "2026-11-11T13:05:00"
            measured_kw = np.where(nov11_trip, 0.0, measured_kw)
            dc_bus_v = np.where(nov11_trip, 0.0, dc_bus_v)

            # 2. Dec 08, 2026 (13:15 IST): passing winter cloud transient (>25% PR drop, active DC bus)
            dec08_cloud = ts_strs == "2026-12-08T13:15:00"
            measured_kw = np.where(dec08_cloud, clean_kw * 0.42, measured_kw)

            # 3. Dec 10, 2026 (11:15 IST): brief inverter curtailment/trip (0 kW, 0 V DC)
            dec10_trip = ts_strs == "2026-12-10T11:15:00"
            measured_kw = np.where(dec10_trip, 0.0, measured_kw)
            dc_bus_v = np.where(dec10_trip, 0.0, dc_bus_v)

        # Raw un-derated pvlib potential (clean_baseline_pr=0.86 captures ~14% DC/wiring/aging derating)
        un_derated_clean_kw = clean_kw / 0.86

        return pd.DataFrame(
            {
                "timestamp": [ts.isoformat(timespec="seconds") for ts in timestamps],
                "ghi": np.round(np.where(in_mppt_window, weather_df["ghi"].to_numpy(), 0.0), 2),
                "expected_clean_kw_3mw": np.round(un_derated_clean_kw, 2),
                "measured_power_kw_3mw": np.round(measured_kw, 2),
                "per_inverter_kw": np.round(measured_kw / INVERTER_COUNT, 2),
                "dc_bus_v": dc_bus_v,
                "ambient_temp_c": np.round(temp_c, 2),
                "relative_humidity_pct": np.round(rh_pct, 2),
                "wind_speed_kmh": np.round(wind_kmh, 2),
                "precipitation_mm": np.zeros(len(timestamps), dtype=float),
                "pm10_ugm3": np.round(pm10, 2),
                "dust_ugm3": np.round(dust, 2),
                "soiling_ratio": np.round(soiling_ratio, 4),
                "soiling_loss_pct": np.round(soiling_loss * 100.0, 2),
            }
        )


# ==============================================================================
# 4. STM32U5 MCU SENSOR COLLECTOR (SOLPLANET AI-DONGLE + I2C/UART SENSORS)
# ==============================================================================
class STM32U5SensorNode:
    """Models the STM32U5 real-time microcontroller reading field hardware."""

    def __init__(self, twin: JodhpurDigitalTwin):
        self.twin = twin

    @staticmethod
    def build_solplanet_aidongle_response(
        ts_iso: str, pac_kw_plant: float, per_inv_kw: float, ghi: float, dc_bus_v: float
    ) -> dict[str, Any]:
        """Matches Solplanet Ai-Dongle /getdevdata.cgi?device=2&sn=DR035015U2610272 JSON output."""
        dt = datetime.fromisoformat(ts_iso)
        pac_watts_plant = int(round(pac_kw_plant * 1000.0))
        pac_watts_inv = int(round(per_inv_kw * 1000.0))
        etd_inv_01kwh = int(round(max(0.0, (dt.hour - 6.75) / 11.0) * 12400)) if dt.hour >= 7 and pac_watts_inv > 0 else 0
        vpv_strings = [round(dc_bus_v, 1)] * MPPT_STRINGS if dc_bus_v > 0 else [0.0] * MPPT_STRINGS
        return {
            "endpoint": f"/getdevdata.cgi?device=2&sn={REPRESENTATIVE_INVERTER_SN}",
            "flg": 1,
            "tim": dt.strftime("%Y%m%d%H%M%S"),
            "sn": REPRESENTATIVE_INVERTER_SN,
            "model": INVERTER_MODEL,
            "fleet_inverters": INVERTER_COUNT,
            "fleet_nameplate_kw": AC_NAMEPLATE_KW,
            "mppt_strings": MPPT_STRINGS,
            "dc_bus_v": round(dc_bus_v, 1),
            "pac": pac_watts_plant,
            "pac_per_inverter_w": pac_watts_inv,
            "etd": etd_inv_01kwh,
            "eto": 1842600 + etd_inv_01kwh,
            "vac": [4152, 4158, 4149] if pac_watts_inv > 0 else [0, 0, 0],
            "iac": [round(pac_watts_inv / 1245.0, 1)] * 3 if pac_watts_inv > 0 else [0.0, 0.0, 0.0],
            "vpv": vpv_strings,
            "tmp": int(round(285 + (pac_kw_plant / AC_NAMEPLATE_KW) * 195)),
            "fac": 5000,
        }

    @staticmethod
    def build_ina219_reference_cells(ghi: float, soiling_ratio: float) -> dict[str, Any]:
        """Simulates Clean (0x40) vs Soiled (0x41) INA219 PV reference cell monitors."""
        clean_ma = round(max(0.0, (ghi / 1000.0) * 620.0), 2)
        soiled_ma = round(clean_ma * soiling_ratio, 2)
        vbus_v = 5.42 if ghi > 20.0 else 0.12
        return {
            "i2c_clean_addr": "0x40",
            "i2c_soiled_addr": "0x41",
            "clean_cell_ma": clean_ma,
            "soiled_cell_ma": soiled_ma,
            "clean_cell_mw": round(clean_ma * vbus_v, 2),
            "soiled_cell_mw": round(soiled_ma * vbus_v, 2),
            "soiling_ratio": soiling_ratio,
        }

    def read_mcu_frame(self, row: pd.Series) -> dict[str, Any]:
        """Builds one complete STM32U5 sensor frame ready for MessagePack RPC."""
        ts_iso = str(row["timestamp"])
        pac_kw = float(row["measured_power_kw_3mw"])
        per_inv_kw = float(row["per_inverter_kw"])
        ghi = float(row["ghi"])
        dc_bus_v = float(row["dc_bus_v"])
        sr = float(row["soiling_ratio"])

        return {
            "board": "arduino-uno-q-4gb",
            "mcu": "stm32u585",
            "site_id": SITE_ID,
            "plant": PLANT_NAME,
            "timestamp": ts_iso,
            "inverter_sn": REPRESENTATIVE_INVERTER_SN,
            "mppt_strings": MPPT_STRINGS,
            "dc_bus_v": dc_bus_v,
            "solplanet": self.build_solplanet_aidongle_response(ts_iso, pac_kw, per_inv_kw, ghi, dc_bus_v),
            "pms5003": {
                "uart": "/dev/ttySTM1",
                "pm10_ugm3": float(row["pm10_ugm3"]),
                "dust_ugm3": float(row["dust_ugm3"]),
            },
            "bme280": {
                "i2c": "0x76",
                "ambient_temp_c": float(row["ambient_temp_c"]),
                "relative_humidity_pct": float(row["relative_humidity_pct"]),
                "pressure_hpa": 989.4,
            },
            "ina219": self.build_ina219_reference_cells(ghi, sr),
            "anemometer_wind_kmh": float(row["wind_speed_kmh"]),
            "rain_mm": float(row["precipitation_mm"]),
            "ghi_wm2": ghi,
            "expected_clean_kw_3mw": float(row["expected_clean_kw_3mw"]),
        }


# ==============================================================================
# 5. DEBIAN LINUX PYTHON SERVICE (BRIDGE RECEIVER -> FASTAPI /INGEST)
# ==============================================================================
def rpc_frame_to_ingest_payload(pkt: RpcWirePacket) -> dict[str, Any]:
    """Converts decoded STM32U5 MessagePack RPC frame into FastAPI TelemetryPacket JSON."""
    f = pkt.payload
    pac_kw_3mw = float(f["solplanet"]["pac"]) / 1000.0
    clean_kw_3mw = float(f["expected_clean_kw_3mw"])

    return {
        "site_id": SITE_ID,
        "city": CITY,
        "timestamp": f["timestamp"],
        "measured_power_kw": round(pac_kw_3mw * NORM_FACTOR, 4),
        "expected_clean_kw": round(clean_kw_3mw * NORM_FACTOR, 4),
        "measured_ghi": float(f["ghi_wm2"]),
        "ambient_temp_c": float(f["bme280"]["ambient_temp_c"]),
        "relative_humidity_pct": float(f["bme280"]["relative_humidity_pct"]),
        "wind_speed_kmh": float(f["anemometer_wind_kmh"]),
        "precipitation_mm": float(f["rain_mm"]),
        "pm10_ugm3": float(f["pms5003"]["pm10_ugm3"]),
        "dust_ugm3": float(f["pms5003"]["dust_ugm3"]),
        "dc_bus_v": float(f["dc_bus_v"]),
    }


def print_rpc_frame_console(pkt: RpcWirePacket, ingest_resp: dict[str, Any] | None = None) -> None:
    f = pkt.payload
    sol = f["solplanet"]
    pms = f["pms5003"]
    bme = f["bme280"]
    ina = f["ina219"]
    pac_kw = sol["pac"] / 1000.0
    per_inv_kw = sol["pac_per_inverter_w"] / 1000.0
    clean_kw = f["expected_clean_kw_3mw"]
    hex_preview = pkt.raw_bytes[:24].hex(" ")

    print(
        f"\n[STM32U5 -> {pkt.sock_path} | {pkt.transport_mode}] "
        f"MsgPack-RPC msgid={pkt.msgid} method='{pkt.method}' bytes={len(pkt.raw_bytes)} hex=[{hex_preview} ...]"
    )
    print(
        f"  ├─ Timestamp      : {f['timestamp']} ({SITE_ID} | Jodhpur 25° tilt)"
    )
    print(
        f"  ├─ Inverter Fleet : {INVERTER_COUNT}× {INVERTER_MODEL} ({AC_NAMEPLATE_KW:.0f} kW) | "
        f"inverter_sn=\"{f['inverter_sn']}\" mppt_strings={f['mppt_strings']} dc_bus_v={f['dc_bus_v']:.1f}"
    )
    print(
        f"  ├─ Solplanet CGI  : {sol['endpoint']} -> {pac_kw:.1f} kW plant ({per_inv_kw:.1f} kW/inv) | Twin Clean={clean_kw:.1f} kW"
    )
    print(
        f"  ├─ PMS5003 (UART) : PM10={pms['pm10_ugm3']:.1f} µg/m³ | Coarse Dust={pms['dust_ugm3']:.1f} µg/m³"
    )
    print(
        f"  ├─ BME280 (0x76)  : Temp={bme['ambient_temp_c']:.1f}°C | RH={bme['relative_humidity_pct']:.1f}% | Wind={f['anemometer_wind_kmh']:.1f} km/h"
    )
    print(
        f"  └─ INA219 RefCells: Clean={ina['clean_cell_ma']:.1f} mA vs Soiled={ina['soiled_cell_ma']:.1f} mA | "
        f"Ground-Truth Soiling Ratio={ina['soiling_ratio']:.4f} ({(1 - ina['soiling_ratio']) * 100:.2f}% loss)"
    )
    if ingest_resp is not None:
        print(
            f"  [Debian -> FastAPI] POST /ingest -> status={ingest_resp.get('status')} | "
            f"quality={ingest_resp.get('quality_flag', 'VALID')} | "
            f"est_soiling_loss={ingest_resp.get('estimated_soiling_loss_pct')}%"
        )


def authenticate_session(session: requests.Session, ingest_url: str) -> None:
    """Acquires a Bearer JWT for protected /ingest and DELETE /telemetry endpoints."""
    try:
        from dotenv import load_dotenv
        load_dotenv(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env"))
    except Exception:
        pass
    email = os.getenv("ADMIN_EMAIL", "admin@solarclean.ai")
    password = os.getenv("ADMIN_PASSWORD", "SolarClean@2026")
    base_url = ingest_url.rsplit("/ingest", 1)[0]
    try:
        resp = session.post(f"{base_url}/api/auth/login", json={"email": email, "password": password}, timeout=10)
        if resp.status_code == 200:
            token = resp.json().get("access_token")
            if token:
                session.headers["Authorization"] = f"Bearer {token}"
    except requests.RequestException:
        pass


def clear_existing_site_rows(session: requests.Session, ingest_url: str) -> None:
    """
    Clears all existing telemetry rows for utility_3mw_plant_01 prior to backfill
    so duplicate or stale timestamps never distort the 14-day history chart.
    """
    base_url = ingest_url.rsplit("/ingest", 1)[0]
    delete_url = f"{base_url}/telemetry/{SITE_ID}"
    try:
        resp = session.delete(delete_url, timeout=10)
        if resp.status_code == 200:
            info = resp.json()
            print(f"Cleared {info.get('deleted_rows', 0)} prior '{SITE_ID}' row(s) via DELETE {delete_url}.")
            return
    except requests.RequestException:
        pass

    if os.path.exists(LOCAL_DB_PATH):
        conn = sqlite3.connect(LOCAL_DB_PATH)
        cur = conn.execute("DELETE FROM telemetry WHERE site_id = ?", (SITE_ID,))
        deleted = cur.rowcount
        conn.commit()
        conn.close()
        print(f"Cleared {deleted} prior '{SITE_ID}' row(s) directly in {LOCAL_DB_PATH}.")


def run_backfill_since_wash(ingest_url: str) -> None:
    now_hour = datetime.now().replace(minute=0, second=0, microsecond=0)
    end_ts = max(now_hour, BACKFILL_END_DEFAULT)

    timestamps: list[datetime] = []
    cur = WASH_DATE
    while cur <= end_ts:
        timestamps.append(cur)
        cur += timedelta(hours=1)

    # Inject real field anomalies (Nov 11 13:05 grid trip + Dec 8 cloud transient + Dec 10 curtailment trip)
    anomaly_timestamps = [
        datetime(2026, 11, 11, 13, 5, 0),
        datetime(2026, 12, 8, 13, 15, 0),
        datetime(2026, 12, 10, 11, 15, 0),
    ]
    for ats in anomaly_timestamps:
        if WASH_DATE <= ats <= end_ts and ats not in timestamps:
            timestamps.append(ats)
    timestamps.sort()

    print(f"=== Arduino Uno Q 48-Day Backfill ({WASH_DATE.isoformat()} -> {end_ts.isoformat()}) ===")
    print(f"Plant: {PLANT_NAME} ({SITE_ID}) | Target: {ingest_url}")

    session = requests.Session()
    if "127.0.0.1" in ingest_url or "localhost" in ingest_url:
        session.trust_env = False
    authenticate_session(session, ingest_url)

    clear_existing_site_rows(session, ingest_url)
    print(f"Generating {len(timestamps):,} packets via pvlib + HIL sensor models (including field anomalies)...")

    twin = JodhpurDigitalTwin()
    df = twin.simulate_series(timestamps, inject_anomalies=True)
    node = STM32U5SensorNode(twin)
    bridge = ArduinoRouterBridge()

    milestones = {
        "2026-10-25T12:00:00",
        "2026-10-25T18:00:00",
        "2026-10-28T12:00:00",
        "2026-11-11T12:00:00",
        "2026-11-11T13:05:00",
        "2026-12-08T13:15:00",
        "2026-12-10T11:15:00",
        "2026-12-12T12:00:00",
        "2026-12-12T15:00:00",
    }

    ingested = 0
    for idx, row in df.iterrows():
        mcu_frame = node.read_mcu_frame(row)
        rpc_pkt = bridge.transmit("unoq.telemetry.push", mcu_frame)
        payload = rpc_frame_to_ingest_payload(rpc_pkt)

        resp = session.post(ingest_url, json=payload, timeout=10)
        resp.raise_for_status()
        res_json = resp.json()
        ingested += 1

        ts_str = str(row["timestamp"])
        if ts_str in milestones or idx == len(df) - 1:
            print_rpc_frame_console(rpc_pkt, res_json)
        elif ingested % 120 == 0:
            print(
                f"  [{ingested:>4}/{len(df)}] {ts_str} | "
                f"Clean: {row['expected_clean_kw_3mw']:>6.1f} kW | "
                f"Solplanet: {row['measured_power_kw_3mw']:>6.1f} kW ({row['per_inverter_kw']:>5.1f}/inv) | "
                f"PM10: {row['pm10_ugm3']:>5.1f} µg/m³ | "
                f"API Loss: {res_json['estimated_soiling_loss_pct']}%"
            )

    print(f"\nBackfill complete: {ingested:,} hourly Uno Q packets ingested for {SITE_ID}.")


def run_live_stream(ingest_url: str, interval_sec: float = 10.0, max_packets: int = 0) -> None:
    print(f"=== Arduino Uno Q Live HIL Telemetry Stream (every {interval_sec:.0f}s) ===")
    print(f"Plant: {PLANT_NAME} ({SITE_ID}) | Bridge: {ARDUINO_ROUTER_SOCK} -> {ingest_url}")
    print("Press Ctrl+C to stop.\n")

    twin = JodhpurDigitalTwin()
    node = STM32U5SensorNode(twin)
    bridge = ArduinoRouterBridge()
    session = requests.Session()
    if "127.0.0.1" in ingest_url or "localhost" in ingest_url:
        session.trust_env = False
    authenticate_session(session, ingest_url)

    count = 0
    try:
        while True:
            now_ts = datetime.now().replace(microsecond=0)
            df = twin.simulate_series([now_ts])
            row = df.iloc[0]

            mcu_frame = node.read_mcu_frame(row)
            rpc_pkt = bridge.transmit("unoq.telemetry.push", mcu_frame)
            payload = rpc_frame_to_ingest_payload(rpc_pkt)

            try:
                resp = session.post(ingest_url, json=payload, timeout=10)
                resp.raise_for_status()
                res_json = resp.json()
            except requests.RequestException as exc:
                res_json = {"status": f"error ({exc})", "estimated_soiling_loss_pct": "N/A"}

            print_rpc_frame_console(rpc_pkt, res_json)
            count += 1
            if max_packets > 0 and count >= max_packets:
                break
            time.sleep(interval_sec)
    except KeyboardInterrupt:
        print(f"\nStopped Uno Q live stream after {count} packet(s).")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Arduino Uno Q (4GB) Hardware-in-the-Loop Edge Simulator for 3 MW Jodhpur Plant"
    )
    parser.add_argument(
        "--backfill-since-wash",
        action="store_true",
        help="Clear old rows and replay hourly packets from 2026-10-25 through 2026-12-12 (48 days) into POST /ingest",
    )
    parser.add_argument(
        "--live",
        action="store_true",
        help="Stream simulated Uno Q telemetry packet every 10s to POST /ingest and print STM32U5 RPC frame",
    )
    parser.add_argument("--url", default=DEFAULT_INGEST_URL, help="FastAPI /ingest URL")
    parser.add_argument("--interval", type=float, default=10.0, help="Seconds between packets in --live mode")
    parser.add_argument("--max-packets", type=int, default=0, help="Optional packet cap for --live mode (0 = infinite)")

    args = parser.parse_args()
    if not args.backfill_since_wash and not args.live:
        parser.print_help()
        return

    if args.backfill_since_wash:
        run_backfill_since_wash(ingest_url=args.url)
    if args.live:
        run_live_stream(ingest_url=args.url, interval_sec=args.interval, max_packets=args.max_packets)


if __name__ == "__main__":
    main()
