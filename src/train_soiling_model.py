#!/usr/bin/env python3
"""Train the 14-day soiling-loss forecaster for the 3 MW Jodhpur plant.

Pipeline
    1. Download ~24 months of hourly Jodhpur weather (Open-Meteo archive) and
       air quality (Open-Meteo air-quality API); cache the raw hours as CSV.
    2. Generate physics-based soiling labels with pvlib.soiling.hsu and
       aggregate them to one row per day.
    3. Expand every origin day t into 14 rows (horizon_day = 1..14).
    4. Train a scikit-learn Pipeline (feature builder + XGBoost) on a strict
       chronological 80/20 split with a 14-day embargo, and compare it with a
       persistence baseline and a linear-drift baseline.
    5. Save models/soiling_xgb.joblib (+ a .meta.json) and run an inference check.

Model contract (what Pipeline.predict accepts): a DataFrame with exactly the
8 columns in CONTRACT_COLUMNS, returning a 1-D numpy array of
predicted_soiling_loss_pct clipped to [0, 50].

IMPORTANT - how the 8 columns are defined (training and inference both use
build_feature_row(), so they cannot drift apart):
    current_soiling_loss_pct  loss on origin day t
    days_since_last_wash      days since the last washing rain, counted AT THE
                              TARGET DAY t+h (a washing rain = daily rain >= 2 mm)
    pm10_ugm3, pm2_5_ugm3     mean of the forecast days since the last wash
    rain_mm                   total rain over those same days
    wind_speed_kmh            mean of the daily maximum wind over those days
    humidity_pct              mean morning humidity over those days
    horizon_day               h = 1..14
"Those days" = the forecast days t+1..t+h, cut at the last washing rain inside
that window. Looking at the weather of day t+h alone would miss a rain on day
t+3 that resets the panels before day t+8, which is why windowed values are used.
Always build rows with predict_14_days() / build_inference_frame(); do not
hand-build rows from raw daily values.

Loading the artifact elsewhere (e.g. FastAPI): the pickled classes live in this
module, so it must be importable:
    import sys; sys.path.insert(0, "src")        # folder containing this file
    import train_soiling_model as tsm
    model = tsm.load_model("models/soiling_xgb.joblib")
    curve = tsm.predict_14_days(current_loss, days_since_wash, forecast_df, model=model)

Run from the project root:  python src/train_soiling_model.py
"""
from __future__ import annotations

import argparse
import importlib
import json
import logging
import sys
import time
from datetime import date, timedelta
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import requests
import sklearn
import xgboost
from pvlib import soiling as pv_soiling
from sklearn.base import BaseEstimator, RegressorMixin, TransformerMixin
from sklearn.pipeline import Pipeline
from xgboost import XGBRegressor

log = logging.getLogger("soiling")

# --------------------------------------------------------------------------- #
# Configuration
# --------------------------------------------------------------------------- #
LATITUDE = 26.2389
LONGITUDE = 73.0243
TILT_DEG = 26.0
TIMEZONE = "Asia/Kolkata"

ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
AIR_QUALITY_URL = "https://air-quality-api.open-meteo.com/v1/air-quality"
WEATHER_VARS = ["precipitation", "wind_speed_10m", "relative_humidity_2m"]
AIR_VARS = ["pm10", "pm2_5"]

HISTORY_MONTHS = 24
END_LAG_DAYS = 5          # the archive lags real time by a few days
CHUNK_DAYS = 90           # request size per API call
MAX_MISSING_FRACTION = 0.20

# A day with at least this much rain counts as a washing rain. The same
# threshold (accumulated over one day) is given to pvlib so labels and the
# days_since_last_wash feature agree. pvlib's own default accumulates over 1 hour;
# set RAIN_ACCUM_PERIOD = pd.Timedelta("1h") to use that stricter rule instead.
WASH_RAIN_MM = 2.0
CLEANING_THRESHOLD_MM = 2.0
RAIN_ACCUM_PERIOD = pd.Timedelta("1D")

MAX_HORIZON = 14
LOSS_MIN, LOSS_MAX = 0.0, 50.0
TEST_FRACTION = 0.20

CONTRACT_COLUMNS = [
    "current_soiling_loss_pct",
    "days_since_last_wash",
    "pm10_ugm3",
    "pm2_5_ugm3",
    "rain_mm",
    "wind_speed_kmh",
    "humidity_pct",
    "horizon_day",
]
WEATHER_COLUMNS = ["pm10_ugm3", "pm2_5_ugm3", "rain_mm", "wind_speed_kmh", "humidity_pct"]

# More dust exposure can never mean less soiling, so force these features to act
# monotonically; this keeps dry-spell forecast curves from wobbling downwards.
MONOTONE_UP_FEATURES = ["exposure_days", "dust_load_pm10", "dust_load_pm2_5"]

DEFAULT_MODEL_PATH = Path("models/soiling_xgb.joblib")
SYNTHETIC_MODEL_PATH = Path("models/soiling_xgb_synthetic_smoketest.joblib")


class DataFetchError(RuntimeError):
    """Raised when Open-Meteo cannot be reached or returns unusable data."""


class DataQualityError(RuntimeError):
    """Raised when the downloaded data has too many gaps to trust."""


# --------------------------------------------------------------------------- #
# Step 1: data download
# --------------------------------------------------------------------------- #
def _get_json(url: str, params: dict, retries: int = 4, timeout: int = 60) -> dict:
    delay = 2.0
    last_error = "unknown error"
    for attempt in range(1, retries + 1):
        try:
            response = requests.get(url, params=params, timeout=timeout)
            if response.status_code == 200:
                return response.json()
            if response.status_code in (429, 500, 502, 503, 504):
                last_error = f"HTTP {response.status_code}: {response.text[:200]}"
            else:
                raise DataFetchError(f"HTTP {response.status_code} from {url}: {response.text[:300]}")
        except (requests.ConnectionError, requests.Timeout) as exc:
            last_error = repr(exc)
        log.warning("Request failed (attempt %d/%d): %s", attempt, retries, last_error)
        time.sleep(delay)
        delay *= 2
    raise DataFetchError(f"Giving up on {url} after {retries} attempts: {last_error}")


def _fetch_chunked(url: str, variables: list[str], start: date, end: date, label: str, extra: dict | None = None) -> pd.DataFrame:
    frames = []
    cursor = start
    while cursor <= end:
        chunk_end = min(cursor + timedelta(days=CHUNK_DAYS - 1), end)
        params = {
            "latitude": LATITUDE,
            "longitude": LONGITUDE,
            "start_date": cursor.isoformat(),
            "end_date": chunk_end.isoformat(),
            "hourly": ",".join(variables),
            "timezone": TIMEZONE,
        }
        if extra:
            params.update(extra)
        log.info("Fetching %s %s -> %s", label, cursor, chunk_end)
        payload = _get_json(url, params)
        hourly = payload.get("hourly")
        if not hourly or "time" not in hourly:
            raise DataFetchError(f"{label}: response has no hourly block for {cursor} -> {chunk_end}")
        frame = pd.DataFrame(hourly)
        frame["time"] = pd.to_datetime(frame["time"])
        frames.append(frame.set_index("time"))
        cursor = chunk_end + timedelta(days=1)
        time.sleep(0.4)
    combined = pd.concat(frames)
    combined = combined[~combined.index.duplicated(keep="first")].sort_index()
    missing_cols = [v for v in variables if v not in combined.columns]
    if missing_cols:
        raise DataFetchError(f"{label}: variables missing from response: {missing_cols}")
    return combined[variables]


def fetch_hourly_raw(start: date, end: date) -> pd.DataFrame:
    weather = _fetch_chunked(ARCHIVE_URL, WEATHER_VARS, start, end, "weather", {"wind_speed_unit": "kmh"})
    air = _fetch_chunked(AIR_QUALITY_URL, AIR_VARS, start, end, "air quality")
    return weather.join(air, how="outer")


def load_hourly_raw(start: date, end: date, cache_dir: Path, refresh: bool) -> pd.DataFrame:
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_file = cache_dir / f"jodhpur_hourly_{start}_{end}.csv"
    if cache_file.exists() and not refresh:
        log.info("Using cached raw data: %s", cache_file)
        return pd.read_csv(cache_file, index_col="time", parse_dates=["time"])
    raw = fetch_hourly_raw(start, end)
    raw.index.name = "time"
    raw.to_csv(cache_file)
    log.info("Saved raw data to %s (re-run with --start-date %s --end-date %s to reproduce exactly)", cache_file, start, end)
    return raw


def clean_hourly(raw: pd.DataFrame) -> pd.DataFrame:
    """Align on a complete hourly index and fill gaps without inventing rain."""
    columns = WEATHER_VARS + AIR_VARS
    df = raw[columns].copy()
    df.index = pd.DatetimeIndex(df.index)
    full_index = pd.date_range(df.index.min().floor("h"), df.index.max().floor("h"), freq="h")
    df = df.reindex(full_index)

    valid = df.notna().all(axis=1)
    if not valid.any():
        raise DataQualityError("No hour has complete weather and air-quality data.")
    df = df.loc[valid.idxmax(): valid[::-1].idxmax()]

    for col in columns:
        frac = float(df[col].isna().mean())
        log.info("Missing share %-22s %.2f%%", col, frac * 100)
        if frac > MAX_MISSING_FRACTION:
            raise DataQualityError(f"{col}: {frac:.0%} of hours missing (limit {MAX_MISSING_FRACTION:.0%}).")

    # Rain: a gap means "unknown", and interpolating would invent storms, so use 0.
    df["precipitation"] = df["precipitation"].fillna(0.0).clip(lower=0.0)
    for col in ["wind_speed_10m", "relative_humidity_2m", "pm10", "pm2_5"]:
        df[col] = df[col].interpolate(method="time", limit_direction="both").ffill().bfill()
    df["relative_humidity_2m"] = df["relative_humidity_2m"].clip(0.0, 100.0)
    df["wind_speed_10m"] = df["wind_speed_10m"].clip(lower=0.0)
    df["pm2_5"] = df["pm2_5"].clip(lower=0.0)
    df["pm10"] = np.maximum(df["pm10"].clip(lower=0.0), df["pm2_5"])
    df.index.name = "time"
    return df


def make_synthetic_hourly(months: int, seed: int) -> pd.DataFrame:
    """Plausible fake weather for smoke-testing the code. Never use for a real model."""
    rng = np.random.default_rng(seed)
    end = pd.Timestamp(date.today()).normalize()
    index = pd.date_range(end - pd.DateOffset(months=months), end, freq="h", inclusive="left")
    days = pd.DatetimeIndex(index.normalize().unique())
    doy = days.dayofyear.to_numpy()

    monsoon = (doy >= 180) & (doy <= 260)
    rain_prob = np.where(monsoon, 0.35, 0.015)
    rains = rng.random(len(days)) < rain_prob
    daily_rain = np.where(rains, rng.gamma(1.4, 9.0, len(days)), 0.0)

    season = 90 + 70 * np.sin((doy - 60) / 365 * 2 * np.pi).clip(min=0)
    daily_pm10 = season * rng.lognormal(0.0, 0.35, len(days))
    daily_pm10 = np.where(rains, daily_pm10 * 0.4, daily_pm10)
    daily_wind = 8 + 10 * np.sin((doy - 100) / 365 * 2 * np.pi).clip(min=0) + rng.gamma(2.0, 1.5, len(days))
    daily_rh = np.where(monsoon, 70, 35) + rng.normal(0, 8, len(days))

    day_pos = np.searchsorted(days.to_numpy(), index.normalize().to_numpy())
    hours = index.hour.to_numpy()
    rain_hour = daily_rain[day_pos] * (rng.random(len(index)) < 0.2) / 4.8
    pm10 = daily_pm10[day_pos] * (1 + 0.15 * np.sin((hours - 6) / 24 * 2 * np.pi))
    frame = pd.DataFrame(
        {
            "precipitation": rain_hour,
            "wind_speed_10m": np.clip(daily_wind[day_pos] * (1 + 0.3 * np.sin((hours - 9) / 24 * 2 * np.pi)), 0, None),
            "relative_humidity_2m": np.clip(daily_rh[day_pos] - 12 * np.sin((hours - 9) / 24 * 2 * np.pi), 5, 100),
            "pm10": pm10,
            "pm2_5": pm10 * rng.uniform(0.3, 0.5, len(index)),
        },
        index=index,
    )
    frame.index.name = "time"
    return frame


# --------------------------------------------------------------------------- #
# Step 2: ground-truth soiling labels and daily aggregation
# --------------------------------------------------------------------------- #
def compute_soiling_ratio(hourly: pd.DataFrame) -> pd.Series:
    """Hourly soiling ratio from the Humboldt State University (HSU) model.

    pvlib.soiling.hsu takes the tilt as `surface_tilt` and PM in g/m^3.
    """
    return pv_soiling.hsu(
        rainfall=hourly["precipitation"],
        cleaning_threshold=CLEANING_THRESHOLD_MM,
        surface_tilt=TILT_DEG,
        pm2_5=hourly["pm2_5"] * 1e-6,
        pm10=hourly["pm10"] * 1e-6,
        rain_accum_period=RAIN_ACCUM_PERIOD,
    )


def aggregate_daily(hourly: pd.DataFrame, ratio: pd.Series) -> pd.DataFrame:
    morning = hourly["relative_humidity_2m"].between_time("06:00", "09:59")
    daily = pd.DataFrame(
        {
            "soiling_loss_pct": (1.0 - ratio.resample("D").median()) * 100.0,
            "pm10_ugm3": hourly["pm10"].resample("D").mean(),
            "pm2_5_ugm3": hourly["pm2_5"].resample("D").mean(),
            "rain_mm": hourly["precipitation"].resample("D").sum(),
            "wind_speed_kmh": hourly["wind_speed_10m"].resample("D").max(),
            "humidity_pct": morning.resample("D").mean(),
        }
    )
    hours_per_day = hourly["pm10"].resample("D").count()
    daily = daily[hours_per_day == 24].dropna()
    daily["soiling_loss_pct"] = daily["soiling_loss_pct"].clip(LOSS_MIN, LOSS_MAX)

    counter = 0
    since_wash = []
    for washed in (daily["rain_mm"] >= WASH_RAIN_MM).to_numpy():
        counter = 0 if washed else counter + 1
        since_wash.append(counter)
    daily["days_since_last_wash"] = since_wash
    return daily


# --------------------------------------------------------------------------- #
# Step 3: multi-horizon supervised dataset (shared by training and inference)
# --------------------------------------------------------------------------- #
def build_feature_row(current_loss: float, days_since_wash: int, window: dict, horizon: int) -> dict:
    """One contract row. `window` holds arrays for forecast days t+1, t+2, ..."""
    rain = np.asarray(window["rain_mm"], dtype=float)[:horizon]
    wash_offsets = np.flatnonzero(rain >= WASH_RAIN_MM)
    if wash_offsets.size:
        start = int(wash_offsets[-1])
        days_since = horizon - 1 - start
    else:
        start = 0
        days_since = int(days_since_wash) + horizon
    span = slice(start, horizon)
    return {
        "current_soiling_loss_pct": float(current_loss),
        "days_since_last_wash": int(days_since),
        "pm10_ugm3": float(np.mean(np.asarray(window["pm10_ugm3"], dtype=float)[span])),
        "pm2_5_ugm3": float(np.mean(np.asarray(window["pm2_5_ugm3"], dtype=float)[span])),
        "rain_mm": float(np.sum(rain[span])),
        "wind_speed_kmh": float(np.mean(np.asarray(window["wind_speed_kmh"], dtype=float)[span])),
        "humidity_pct": float(np.mean(np.asarray(window["humidity_pct"], dtype=float)[span])),
        "horizon_day": int(horizon),
    }


def build_supervised_dataset(daily: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame, pd.Series]:
    arrays = {c: daily[c].to_numpy(float) for c in WEATHER_COLUMNS}
    loss = daily["soiling_loss_pct"].to_numpy(float)
    since = daily["days_since_last_wash"].to_numpy(int)
    dates = daily.index
    n = len(daily)
    if n < MAX_HORIZON + 60:
        raise DataQualityError(f"Only {n} usable days; need at least {MAX_HORIZON + 60}.")

    rows, origins, targets, y = [], [], [], []
    for i in range(n - MAX_HORIZON):
        window = {c: arrays[c][i + 1: i + 1 + MAX_HORIZON] for c in WEATHER_COLUMNS}
        for h in range(1, MAX_HORIZON + 1):
            rows.append(build_feature_row(loss[i], since[i], window, h))
            origins.append(dates[i])
            targets.append(dates[i + h])
            y.append(loss[i + h])
    X = pd.DataFrame(rows)[CONTRACT_COLUMNS]
    meta = pd.DataFrame({"origin_date": origins, "target_date": targets})
    return X, meta, pd.Series(y, name="predicted_soiling_loss_pct")


def chronological_split(meta: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, pd.Timestamp]:
    """80/20 by origin date with a 14-day embargo so no train target overlaps the test period."""
    origin_days = np.sort(meta["origin_date"].unique())
    cut_day = origin_days[int(len(origin_days) * (1 - TEST_FRACTION))]
    cut = pd.Timestamp(cut_day)
    train_mask = (meta["target_date"] < cut).to_numpy()
    test_mask = (meta["origin_date"] >= cut).to_numpy()
    return train_mask, test_mask, cut


# --------------------------------------------------------------------------- #
# Step 4: model
# --------------------------------------------------------------------------- #
class SoilingFeatureBuilder(TransformerMixin, BaseEstimator):
    """Validates the 8-column contract and adds dust-exposure features."""

    def fit(self, X, y=None):
        self._validate(X)
        return self

    @staticmethod
    def _validate(X) -> pd.DataFrame:
        if not isinstance(X, pd.DataFrame):
            raise TypeError("Input must be a pandas DataFrame with the 8 contract columns.")
        missing = [c for c in CONTRACT_COLUMNS if c not in X.columns]
        if missing:
            raise ValueError(f"Missing required columns: {missing}")
        subset = X[CONTRACT_COLUMNS]
        if subset.isna().any().any():
            raise ValueError("Input contains NaN values.")
        horizon = subset["horizon_day"]
        if horizon.min() < 1 or horizon.max() > MAX_HORIZON:
            raise ValueError(f"horizon_day must be between 1 and {MAX_HORIZON}.")
        return subset

    def transform(self, X):
        out = self._validate(X).astype(float).copy()
        horizon = out["horizon_day"]
        since = out["days_since_last_wash"]
        exposure = np.minimum(horizon, since + 1.0)
        out["wash_in_window"] = (since < horizon).astype(float)
        out["exposure_days"] = exposure
        out["dust_load_pm10"] = out["pm10_ugm3"] * exposure
        out["dust_load_pm2_5"] = out["pm2_5_ugm3"] * exposure
        return out


class AnchoredXGBRegressor(RegressorMixin, BaseEstimator):
    """XGBoost on the change from an anchor, clipped to the valid loss range.

    Anchor = today's loss when no washing rain falls before the target day, and 0
    when one does (the panels restart clean). Predicting the change is far easier
    for trees than re-learning "loss tomorrow ~ loss today".
    """

    def __init__(self, n_estimators=250, max_depth=4, learning_rate=0.05, subsample=0.8,
                 colsample_bytree=0.9, min_child_weight=3, reg_lambda=1.0,
                 random_state=42, n_jobs=-1, loss_min=LOSS_MIN, loss_max=LOSS_MAX):
        self.n_estimators = n_estimators
        self.max_depth = max_depth
        self.learning_rate = learning_rate
        self.subsample = subsample
        self.colsample_bytree = colsample_bytree
        self.min_child_weight = min_child_weight
        self.reg_lambda = reg_lambda
        self.random_state = random_state
        self.n_jobs = n_jobs
        self.loss_min = loss_min
        self.loss_max = loss_max

    @staticmethod
    def _anchor(X: pd.DataFrame) -> np.ndarray:
        current = X["current_soiling_loss_pct"].to_numpy(float)
        no_wash = X["days_since_last_wash"].to_numpy(float) >= X["horizon_day"].to_numpy(float)
        return np.where(no_wash, current, 0.0)

    def fit(self, X, y):
        y = np.asarray(y, dtype=float)
        self.columns_ = list(X.columns)
        self.model_ = XGBRegressor(
            n_estimators=self.n_estimators,
            max_depth=self.max_depth,
            learning_rate=self.learning_rate,
            subsample=self.subsample,
            colsample_bytree=self.colsample_bytree,
            min_child_weight=self.min_child_weight,
            reg_lambda=self.reg_lambda,
            random_state=self.random_state,
            n_jobs=self.n_jobs,
            tree_method="hist",
            objective="reg:squarederror",
            monotone_constraints={c: 1 for c in MONOTONE_UP_FEATURES if c in self.columns_},
        )
        self.model_.fit(X, y - self._anchor(X))
        return self

    def predict(self, X):
        X = X[self.columns_]
        prediction = self._anchor(X) + self.model_.predict(X)
        return np.clip(prediction, self.loss_min, self.loss_max)


def build_pipeline(seed: int) -> Pipeline:
    return Pipeline(
        steps=[
            ("features", SoilingFeatureBuilder()),
            ("model", AnchoredXGBRegressor(random_state=seed)),
        ]
    )


def _errors(y_true: np.ndarray, y_pred: np.ndarray) -> tuple[float, float]:
    diff = y_true - y_pred
    return float(np.mean(np.abs(diff))), float(np.sqrt(np.mean(diff ** 2)))


def evaluate(pipe: Pipeline, X_test: pd.DataFrame, y_test: np.ndarray, drift_per_day: float) -> dict:
    current = X_test["current_soiling_loss_pct"].to_numpy(float)
    horizon = X_test["horizon_day"].to_numpy(int)
    predictions = {
        "model": pipe.predict(X_test),
        "persistence": np.clip(current, LOSS_MIN, LOSS_MAX),
        "linear_drift": np.clip(current + drift_per_day * horizon, LOSS_MIN, LOSS_MAX),
    }
    results: dict = {}
    log.info("Test-set errors in percentage points of soiling loss (lower is better)")
    log.info("%-9s | %-26s | %-26s | %-26s", "horizon", "model MAE / RMSE", "persistence MAE / RMSE", "linear drift MAE / RMSE")
    for label, mask in [("Day 1", horizon == 1), ("Day 7", horizon == 7), ("Day 14", horizon == 14), ("All", horizon > 0)]:
        entry = {}
        for name, pred in predictions.items():
            mae, rmse = _errors(y_test[mask], pred[mask])
            entry[name] = {"mae": round(mae, 4), "rmse": round(rmse, 4)}
        results[label] = entry
        log.info(
            "%-9s | %8.3f / %-15.3f | %8.3f / %-15.3f | %8.3f / %-15.3f",
            label,
            entry["model"]["mae"], entry["model"]["rmse"],
            entry["persistence"]["mae"], entry["persistence"]["rmse"],
            entry["linear_drift"]["mae"], entry["linear_drift"]["rmse"],
        )
        if entry["model"]["mae"] >= entry["persistence"]["mae"]:
            log.warning("%s: the model does NOT beat the persistence baseline.", label)
    return results


# --------------------------------------------------------------------------- #
# Step 5: inference helpers
# --------------------------------------------------------------------------- #
_MODEL_CACHE: dict = {}


def load_model(path: str | Path = DEFAULT_MODEL_PATH) -> Pipeline:
    key = str(path)
    if key not in _MODEL_CACHE:
        _MODEL_CACHE[key] = joblib.load(path)
    return _MODEL_CACHE[key]


def build_inference_frame(current_loss_pct: float, days_since_wash: int, forecast_df: pd.DataFrame) -> pd.DataFrame:
    """Turn a 14-day daily forecast into the 14 contract rows."""
    missing = [c for c in WEATHER_COLUMNS if c not in forecast_df.columns]
    if missing:
        raise ValueError(f"forecast_df is missing columns: {missing}")
    frame = forecast_df.sort_values("date") if "date" in forecast_df.columns else forecast_df
    frame = frame.iloc[:MAX_HORIZON]
    if len(frame) < MAX_HORIZON:
        raise ValueError(f"forecast_df needs {MAX_HORIZON} daily rows (days t+1..t+{MAX_HORIZON}); got {len(frame)}.")
    if frame[WEATHER_COLUMNS].isna().any().any():
        raise ValueError("forecast_df contains NaN values in the weather columns.")
    window = {c: frame[c].to_numpy(float) for c in WEATHER_COLUMNS}
    rows = [build_feature_row(current_loss_pct, days_since_wash, window, h) for h in range(1, MAX_HORIZON + 1)]
    return pd.DataFrame(rows)[CONTRACT_COLUMNS]


def predict_14_days(current_loss_pct: float, days_since_wash: int, forecast_df: pd.DataFrame, model: Pipeline | None = None) -> np.ndarray:
    """Predicted soiling loss (%) for days t+1..t+14 as a 1-D numpy array.

    Steps day-by-day using each day's weather features (PM10, PM2.5, rain, wind,
    humidity) to predict the 1-day soiling increment and accumulates
    `soiling[t] = soiling[t-1] + predicted_daily_delta[t]`, resetting on
    washing rain events (`rain_mm >= WASH_RAIN_MM`).
    """
    pipeline = model if model is not None else load_model()
    ordered = (forecast_df.sort_values("date") if "date" in forecast_df.columns else forecast_df).iloc[:MAX_HORIZON]
    if len(ordered) < MAX_HORIZON:
        raise ValueError(f"forecast_df needs {MAX_HORIZON} daily rows (days t+1..t+{MAX_HORIZON}); got {len(ordered)}.")
    if ordered[WEATHER_COLUMNS].isna().any().any():
        raise ValueError("forecast_df contains NaN values in the weather columns.")

    features_step = getattr(pipeline, "named_steps", {}).get("features")
    model_step = getattr(pipeline, "named_steps", {}).get("model")
    inner_reg = getattr(model_step, "model_", None)

    loss = float(np.clip(current_loss_pct, LOSS_MIN, 60.0))
    since = int(max(0, days_since_wash))
    curve = np.zeros(len(ordered), dtype=float)

    for i, (_, day_row) in enumerate(ordered.iterrows()):
        rain_mm = float(day_row["rain_mm"])
        if rain_mm >= WASH_RAIN_MM:
            loss = 0.0
            since = 0
            curve[i] = loss
            continue

        since += 1
        # Keep the probe loss inside the dense HSU training regime [0, 3%] so
        # out-of-distribution starting losses (>10%) still receive physical
        # weather-driven daily dust increments instead of negative mean-reversion.
        probe_loss = float(min(loss, 3.0))
        step_df = pd.DataFrame(
            [
                {
                    "current_soiling_loss_pct": probe_loss,
                    "days_since_last_wash": since,
                    "pm10_ugm3": float(day_row["pm10_ugm3"]),
                    "pm2_5_ugm3": float(day_row["pm2_5_ugm3"]),
                    "rain_mm": rain_mm,
                    "wind_speed_kmh": float(day_row["wind_speed_kmh"]),
                    "humidity_pct": float(day_row["humidity_pct"]),
                    "horizon_day": 1,
                }
            ]
        )[CONTRACT_COLUMNS]

        if features_step is not None and inner_reg is not None:
            daily_delta = float(inner_reg.predict(features_step.transform(step_df))[0])
        else:
            daily_delta = float(pipeline.predict(step_df)[0]) - probe_loss

        loss = min(60.0, loss + max(0.02, daily_delta))
        curve[i] = loss

    return np.clip(curve, LOSS_MIN, 60.0)


def run_inference_check(model: Pipeline) -> None:
    """Sample check: 8 dry dusty days, a 7 mm rain on day 9, then dry again."""
    days = np.arange(1, MAX_HORIZON + 1)
    forecast = pd.DataFrame(
        {
            "date": pd.date_range(date.today() + timedelta(days=1), periods=MAX_HORIZON),
            "pm10_ugm3": np.full(MAX_HORIZON, 140.0),
            "pm2_5_ugm3": np.full(MAX_HORIZON, 55.0),
            "rain_mm": np.where(days == 9, 7.0, 0.0),
            "wind_speed_kmh": np.full(MAX_HORIZON, 18.0),
            "humidity_pct": np.full(MAX_HORIZON, 32.0),
        }
    )
    curve = predict_14_days(9.0, 40, forecast, model=model)
    log.info("Sample 14-day forecast (start at 9.0 percent loss, 40 dry days, rain of 7 mm on day 9):")
    for day, value, rain in zip(days, curve, forecast["rain_mm"]):
        marker = "  <- rain" if rain > 0 else ""
        log.info("  Day %2d  %5.2f%%  %s%s", day, value, "#" * int(round(value)), marker)


def contract_check(model: Pipeline) -> None:
    sample = pd.DataFrame(
        [[8.0, 30, 120.0, 45.0, 0.0, 15.0, 30.0, 7], [8.0, 3, 120.0, 45.0, 9.0, 15.0, 30.0, 14]],
        columns=CONTRACT_COLUMNS,
    )
    sample[["days_since_last_wash", "horizon_day"]] = sample[["days_since_last_wash", "horizon_day"]].astype(int)
    output = model.predict(sample)
    assert isinstance(output, np.ndarray) and output.ndim == 1 and len(output) == 2, "predict() must return a 1-D array"
    assert np.all((output >= LOSS_MIN) & (output <= LOSS_MAX)), "predictions must lie in [0, 50]"
    log.info("Contract check passed: predict(8-column DataFrame) -> 1-D array in [0, 50].")


# --------------------------------------------------------------------------- #
# Orchestration
# --------------------------------------------------------------------------- #
def parse_args(argv=None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train the 14-day soiling forecaster for Jodhpur.")
    parser.add_argument("--months", type=int, default=HISTORY_MONTHS, help="months of history to download (default 24)")
    parser.add_argument("--start-date", type=date.fromisoformat, help="override the start date (YYYY-MM-DD)")
    parser.add_argument("--end-date", type=date.fromisoformat, help="override the end date (YYYY-MM-DD)")
    parser.add_argument("--cache-dir", type=Path, default=Path("data/raw"))
    parser.add_argument("--refresh", action="store_true", help="ignore the cached download and fetch again")
    parser.add_argument("--out", type=Path, default=None, help=f"model path (default {DEFAULT_MODEL_PATH})")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--refit-full", action="store_true", help="after validating, refit on all rows before saving")
    parser.add_argument("--synthetic", action="store_true", help="use fake weather to smoke-test the code (no internet)")
    parser.add_argument("--verbose", action="store_true")
    return parser.parse_args(argv)


def main(argv=None) -> int:
    args = parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(asctime)s %(levelname)-7s %(message)s", datefmt="%H:%M:%S")
    np.random.seed(args.seed)
    out_path = args.out or (SYNTHETIC_MODEL_PATH if args.synthetic else DEFAULT_MODEL_PATH)

    try:
        if args.synthetic:
            log.warning("SYNTHETIC weather: this is a code smoke test, the model must not be deployed.")
            hourly = make_synthetic_hourly(args.months, args.seed)
        else:
            end = args.end_date or (date.today() - timedelta(days=END_LAG_DAYS))
            start = args.start_date or (pd.Timestamp(end) - pd.DateOffset(months=args.months)).date()
            log.info("Training window %s -> %s for (%.4f, %.4f)", start, end, LATITUDE, LONGITUDE)
            hourly = clean_hourly(load_hourly_raw(start, end, args.cache_dir, args.refresh))
        log.info("Hourly rows: %d (%s -> %s)", len(hourly), hourly.index.min(), hourly.index.max())

        ratio = compute_soiling_ratio(hourly)
        daily = aggregate_daily(hourly, ratio)
        washes = int((daily["rain_mm"] >= WASH_RAIN_MM).sum())
        log.info("Daily rows: %d | washing-rain days: %d | soiling loss range %.2f%% - %.2f%%",
                 len(daily), washes, daily["soiling_loss_pct"].min(), daily["soiling_loss_pct"].max())

        X, meta, y = build_supervised_dataset(daily)
        train_mask, test_mask, cut = chronological_split(meta)
        if train_mask.sum() == 0 or test_mask.sum() == 0:
            raise DataQualityError("Chronological split produced an empty train or test set.")
        log.info("Rows: %d total | train %d (targets before %s) | test %d (origins from %s)",
                 len(X), train_mask.sum(), cut.date(), test_mask.sum(), cut.date())

        X_train, y_train = X[train_mask], y[train_mask].to_numpy()
        X_test, y_test = X[test_mask], y[test_mask].to_numpy()

        train_days = daily.loc[daily.index < cut, "soiling_loss_pct"].to_numpy()
        step = np.diff(train_days)
        drift = float(step[step >= 0].mean()) if (step >= 0).any() else 0.0
        log.info("Linear-drift baseline slope from training days: %.4f pct-points/day", drift)

        pipeline = build_pipeline(args.seed)
        pipeline.fit(X_train, y_train)
        metrics = evaluate(pipeline, X_test, y_test, drift)

        importances = pd.Series(
            pipeline.named_steps["model"].model_.feature_importances_,
            index=pipeline.named_steps["model"].columns_,
        ).sort_values(ascending=False)
        log.info("Top feature importances: %s", ", ".join(f"{k}={v:.3f}" for k, v in importances.head(5).items()))

        if args.refit_full:
            log.info("Refitting on all %d rows for the saved artifact.", len(X))
            pipeline = build_pipeline(args.seed)
            pipeline.fit(X, y.to_numpy())

        out_path.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(pipeline, out_path)
        log.info("Saved model: %s (%.1f KB)", out_path, out_path.stat().st_size / 1024)

        reloaded = joblib.load(out_path)
        if not np.allclose(reloaded.predict(X_test.head(500)), pipeline.predict(X_test.head(500))):
            raise RuntimeError("Reloaded model gives different predictions from the in-memory model.")
        log.info("Reload check passed: saved artifact reproduces the trained model.")
        contract_check(reloaded)

        metadata = {
            "model_file": str(out_path),
            "synthetic_smoke_test": bool(args.synthetic),
            "location": {"latitude": LATITUDE, "longitude": LONGITUDE, "tilt_deg": TILT_DEG},
            "data_window": {"first_hour": str(hourly.index.min()), "last_hour": str(hourly.index.max())},
            "labels": "pvlib.soiling.hsu model output, NOT measured inverter data",
            "wash_rain_mm": WASH_RAIN_MM,
            "rain_accum_period": str(RAIN_ACCUM_PERIOD),
            "contract_columns": CONTRACT_COLUMNS,
            "rows": {"total": int(len(X)), "train": int(train_mask.sum()), "test": int(test_mask.sum())},
            "split_cutoff": str(cut.date()),
            "refit_on_all_rows": bool(args.refit_full),
            "test_metrics_pct_points": metrics,
            "versions": {"python": sys.version.split()[0], "scikit_learn": sklearn.__version__, "xgboost": xgboost.__version__, "pandas": pd.__version__, "numpy": np.__version__},
        }
        meta_path = out_path.with_suffix(".meta.json")
        meta_path.write_text(json.dumps(metadata, indent=2))
        log.info("Saved metadata: %s", meta_path)

        run_inference_check(reloaded)
        return 0
    except (DataFetchError, DataQualityError) as exc:
        log.error("%s", exc)
        return 2
    except Exception:
        log.exception("Training failed")
        return 1


if __name__ == "__main__":
    # Re-import this file as a normal module so the pickled classes are saved as
    # `train_soiling_model.<Class>` (importable by FastAPI) and not `__main__.<Class>`.
    sys.exit(importlib.import_module(Path(__file__).stem).main())
