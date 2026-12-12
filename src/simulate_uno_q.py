"""
Arduino Uno Q (4GB) Hardware-in-the-Loop Edge Simulator
======================================================
Models the dual-brain Arduino Uno Q architecture for the 3 MW Jodhpur solar plant
(Mehriya Green Energy Pvt Ltd, site_id='utility_3mw_plant_01', washed 2026-10-25):

  1. STM32U5 Real-Time MCU Brain:
     - Polls local field sensors (Solplanet Ai-Dongle /getdevdata.cgi?device=2&sn=...,
       Plantower PMS5003 PM10/dust, Bosch BME280 temp/RH, Dual INA219 Clean vs Soiled
       reference PV cells).
     - Packs sensor telemetry into MessagePack RPC frames ([0, msgid, method, [payload]]).
     - Transmits binary frames over the Linux Bridge (/var/run/arduino-router.sock).

  2. Debian Linux Python Service (Qualcomm QRB2210):
     - Unpacks MessagePack RPC frames from arduino-router.
     - Evaluates calibrated pvlib Digital Twin (Jodhpur lat=26.2389, lon=73.0243, tilt=25°)
       with ~2,120 kW winter clear-sky midday peak (normalized to 5 kW base unit via 5/3000).
     - Streams TelemetryPacket JSON payloads to POST http://127.0.0.1:8000/ingest.

CLI Usage:
  python src/simulate_uno_q.py --backfill-since-wash
  python src/simulate_uno_q.py --live
"""

from __future__ import annotations

import argparse
import math
import os
import socket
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
# 1. PLANT & UNO Q HARDWARE CONSTANTS
# ==============================================================================
SITE_ID = "utility_3mw_plant_01"
PLANT_NAME = "Mehriya Green Energy Pvt Ltd"
CITY = "jodhpur"
LAT = 26.2389
LON = 73.0243
ALTITUDE_M = 231.0
TILT_DEG = 25.0
AZIMUTH_DEG = 180.0
AC_CAPACITY_KW = 3000.0
BASE_UNIT_KW = 5.0
NORM_FACTOR = BASE_UNIT_KW / AC_CAPACITY_KW  # 5 / 3000 = 1 / 600

WASH_TIMESTAMP = datetime(2026, 10, 25, 18, 0, 0)
BACKFILL_END_DEFAULT = datetime(2026, 12, 12, 12, 0, 0)
DAILY_SOILING_RATE = 0.00291  # ~0.29%/day -> ~5.1% on Nov 11 (17d), ~14.1% on Dec 12 (48d)
INITIAL_WASH_LOSS = 0.002

ARDUINO_ROUTER_SOCK = "/var/run/arduino-router.sock"
SOLPLANET_SN = "SP3000K-JDH-MGEPL01"
SOLPLANET_DONGLE_URL = f"http://192.168.1.42/getdevdata.cgi?device=2&sn={SOLPLANET_SN}"
DEFAULT_INGEST_URL = "http://127.0.0.1:8000/ingest"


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
# 3. CALIBRATED PVLIB DIGITAL TWIN & FIELD SENSOR MODELS (JODHPUR 3 MW)
# ==============================================================================
class JodhpurDigitalTwin:
    """
    Calibrated pvlib Digital Twin for Mehriya Green Energy Pvt Ltd (3 MW Jodhpur):
      - Coordinates: lat=26.2389, lon=73.0243, alt=231m, tilt=25°, azimuth=180°
      - Winter clear-sky midday peak: ~2,120 kW AC (at 3000 kW inverter rating)
    """

    def __init__(self):
        self.loc = Location(LAT, LON, tz="Asia/Kolkata", altitude=ALTITUDE_M, name=PLANT_NAME)
        mount = FixedMount(surface_tilt=TILT_DEG, surface_azimuth=AZIMUTH_DEG)
        # Effective array DC capacity calibrated for Jodhpur winter irradiance/thermal/haze profile
        array = Array(
            mount=mount,
            module_parameters={"pdc0": 2592.0, "gamma_pdc": -0.0038},
            temperature_model_parameters=TEMPERATURE_MODEL_PARAMETERS["sapm"]["open_rack_glass_glass"],
        )
        system = PVSystem(
            arrays=[array],
            inverter_parameters={"pdc0": AC_CAPACITY_KW, "eta_inv_nom": 0.985},
        )
        self.mc = ModelChain(system, self.loc, aoi_model="physical", spectral_model="no_loss")

    @staticmethod
    def _ambient_profile(ts_index: pd.DatetimeIndex) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Jodhpur late-Oct to Dec diurnal temperature (10-26°C in Dec) and morning dew RH (65-85%)."""
        hours = ts_index.hour.to_numpy(dtype=float) + ts_index.minute.to_numpy(dtype=float) / 60.0
        days_from_wash = np.array([(t.tz_localize(None) - WASH_TIMESTAMP).total_seconds() / 86400.0 for t in ts_index])
        days_clamped = np.clip(days_from_wash, 0.0, 60.0)

        # Seasonal cooling from late Oct (~16-30°C) to Dec (10°C-26°C)
        seasonal_shift = 4.5 * np.maximum(0.0, 1.0 - days_clamped / 36.0)
        diurnal_t = 18.0 + 7.5 * np.sin(2.0 * np.pi * (hours - 8.5) / 24.0) + seasonal_shift
        day_jitter = 0.5 * np.sin(days_clamped * 0.65)
        ambient_temp_c = np.clip(diurnal_t + day_jitter, 10.0, 31.5)

        # Morning dew spike (65-85% around 05:30-07:30 IST), dry desert afternoon (26-40%)
        dew_phase = np.exp(-0.5 * ((hours - 6.0) / 2.2) ** 2)
        rh_base = 34.0 + 11.0 * np.cos(2.0 * np.pi * (hours - 5.0) / 24.0) + 33.0 * dew_phase
        rh_day_mod = 4.5 * np.sin(days_clamped * 0.43)
        relative_humidity_pct = np.clip(rh_base + rh_day_mod, 24.0, 85.0)

        # Light winter wind (3-14 km/h)
        wind_speed_kmh = np.clip(6.8 + 3.6 * np.sin(2.0 * np.pi * (hours - 10.0) / 24.0), 2.5, 16.0)
        return ambient_temp_c, relative_humidity_pct, wind_speed_kmh

    @staticmethod
    def _dust_profile(ts_index: pd.DatetimeIndex) -> tuple[np.ndarray, np.ndarray]:
        """Plantower PMS5003 diurnal Jodhpur dust curve strictly in 45-155 ug/m3."""
        hours = ts_index.hour.to_numpy(dtype=float) + ts_index.minute.to_numpy(dtype=float) / 60.0
        days_from_wash = np.array([(t.tz_localize(None) - WASH_TIMESTAMP).total_seconds() / 86400.0 for t in ts_index])
        days_clamped = np.clip(days_from_wash, 0.0, 120.0)

        # Morning inversion & traffic peak (~08:30) + evening boundary collapse (~20:30), midday trough (~14:30)
        morning_peak = 45.0 * np.exp(-0.5 * ((hours - 8.5) / 2.6) ** 2)
        evening_peak = 30.0 * np.exp(-0.5 * ((hours - 20.5) / 2.8) ** 2)
        diurnal_dip = -16.0 * np.exp(-0.5 * ((hours - 14.5) / 2.2) ** 2)
        synoptic_wave = 18.0 * np.sin(days_clamped * 0.42 + 0.5) + 9.0 * np.cos(days_clamped * 1.1)
        pm10 = np.clip(82.0 + morning_peak + evening_peak + diurnal_dip + synoptic_wave, 45.0, 155.0)
        dust = np.clip(pm10 * 0.46 + 4.0 * np.sin(days_clamped * 0.3), 18.0, 82.0)
        return pm10, dust

    def simulate_series(self, timestamps: list[datetime]) -> pd.DataFrame:
        """Vectorized generation of calibrated clean baseline & sensor telemetry."""
        idx = pd.DatetimeIndex([pd.Timestamp(ts).tz_localize("Asia/Kolkata") for ts in timestamps])
        days_from_wash = np.array([(ts - WASH_TIMESTAMP).total_seconds() / 86400.0 for ts in timestamps])

        # Seasonal Linke turbidity: ~4.10 in late Oct -> ~2.88 in crisp Dec winter air
        turbidity = np.clip(4.10 - 1.22 * np.clip(days_from_wash / 48.0, 0.0, 1.0), 2.85, 4.15)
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

        clean_kw = np.where(weather_df["ghi"] > 5.0, np.clip(self.mc.results.ac.to_numpy(), 0.0, AC_CAPACITY_KW), 0.0)

        # Ground-truth INA219 soiling progression: ~0.29%/day since 2026-10-25T18:00:00
        days_elapsed = np.maximum(0.0, days_from_wash)
        soiling_loss = np.clip(INITIAL_WASH_LOSS + DAILY_SOILING_RATE * days_elapsed, INITIAL_WASH_LOSS, 0.35)
        soiling_ratio = 1.0 - soiling_loss
        measured_kw = clean_kw * soiling_ratio

        return pd.DataFrame(
            {
                "timestamp": [ts.isoformat(timespec="seconds") for ts in timestamps],
                "ghi": np.round(weather_df["ghi"].to_numpy(), 2),
                "expected_clean_kw_3mw": np.round(clean_kw, 2),
                "measured_power_kw_3mw": np.round(measured_kw, 2),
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
    def build_solplanet_aidongle_response(ts_iso: str, pac_kw: float, ghi: float) -> dict[str, Any]:
        """Matches Solplanet local Ai-Dongle /getdevdata.cgi?device=2&sn=... JSON output."""
        dt = datetime.fromisoformat(ts_iso)
        pac_watts = int(round(pac_kw * 1000.0))
        etd_01kwh = int(round(max(0.0, (dt.hour - 6.5) / 10.5) * 134000)) if dt.hour >= 7 else 0
        return {
            "endpoint": f"/getdevdata.cgi?device=2&sn={SOLPLANET_SN}",
            "flg": 1,
            "tim": dt.strftime("%Y%m%d%H%M%S"),
            "sn": SOLPLANET_SN,
            "pac": pac_watts,
            "etd": etd_01kwh,
            "eto": 4812940 + etd_01kwh,
            "vac": [4152, 4158, 4149] if pac_watts > 0 else [0, 0, 0],
            "iac": [round(pac_watts / 1245.0, 1)] * 3 if pac_watts > 0 else [0.0, 0.0, 0.0],
            "vpv": [6820, 6815, 6824, 6819] if ghi > 15.0 else [0, 0, 0, 0],
            "tmp": int(round(285 + (pac_kw / AC_CAPACITY_KW) * 195)),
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
        ghi = float(row["ghi"])
        sr = float(row["soiling_ratio"])

        return {
            "board": "arduino-uno-q-4gb",
            "mcu": "stm32u585",
            "site_id": SITE_ID,
            "plant": PLANT_NAME,
            "timestamp": ts_iso,
            "solplanet": self.build_solplanet_aidongle_response(ts_iso, pac_kw, ghi),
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
    }


def print_rpc_frame_console(pkt: RpcWirePacket, ingest_resp: dict[str, Any] | None = None) -> None:
    f = pkt.payload
    sol = f["solplanet"]
    pms = f["pms5003"]
    bme = f["bme280"]
    ina = f["ina219"]
    pac_kw = sol["pac"] / 1000.0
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
        f"  ├─ Solplanet CGI  : {sol['endpoint']} -> pac={sol['pac']} W ({pac_kw:.1f} kW) | Twin Clean={clean_kw:.1f} kW"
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
            f"est_soiling_loss={ingest_resp.get('estimated_soiling_loss_pct')}%"
        )


def run_backfill_since_wash(ingest_url: str) -> None:
    now_hour = datetime.now().replace(minute=0, second=0, microsecond=0)
    end_ts = max(now_hour, BACKFILL_END_DEFAULT)

    timestamps: list[datetime] = []
    cur = WASH_TIMESTAMP
    while cur <= end_ts:
        timestamps.append(cur)
        cur += timedelta(hours=1)

    print(f"=== Arduino Uno Q 48-Day Backfill ({WASH_TIMESTAMP.isoformat()} -> {end_ts.isoformat()}) ===")
    print(f"Plant: {PLANT_NAME} ({SITE_ID}) | Target: {ingest_url}")
    print(f"Generating {len(timestamps):,} hourly packets via pvlib + HIL sensor models...")

    twin = JodhpurDigitalTwin()
    df = twin.simulate_series(timestamps)
    node = STM32U5SensorNode(twin)
    bridge = ArduinoRouterBridge()

    session = requests.Session()
    if "127.0.0.1" in ingest_url or "localhost" in ingest_url:
        session.trust_env = False
    milestones = {"2026-10-25T18:00:00", "2026-11-11T12:00:00", "2026-12-12T12:00:00"}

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
                f"Solplanet: {row['measured_power_kw_3mw']:>6.1f} kW | "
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
        help="Replay hourly packets from 2026-10-25 through 2026-12-12 (48 days) into POST /ingest",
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
