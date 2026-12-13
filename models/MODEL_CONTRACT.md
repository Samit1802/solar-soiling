# ML Forecaster Contract (`models/soiling_xgb.joblib`)

## Overview
Replaces the fallback `Physics State Forecaster` in FastAPI once trained. Predicts daily soiling loss (%) for **Days 1–14** for **3MW real site** (Jodhpur, `26.2389° N, 73.0243° E`).

## Cold-Start Training Pipeline (No Historical Inverter Logs Required)
1. Fetch 1–2 years of historical Jodhpur hourly/daily weather (`pm10`, `pm2_5`, `precipitation`, `wind_speed_10m`, `relative_humidity_2m`) from the Open-Meteo Historical Archive API.
2. Generate ground-truth daily `soiling_ratio` labels via `pvlib.soiling.hsu(rainfall, cleaning_threshold=2.0, tilt=26.0, pm2_5=pm2_5*1e-6, pm10=pm10*1e-6)`.
3. Train a tabular `XGBRegressor` (wrapped in a `scikit-learn` `Pipeline`) using a chronological train/test split and export to `models/soiling_xgb.joblib`.

## Required Input Features (`X`)
- `current_soiling_loss_pct` (float): Live loss computed by `pvlib` twin (`1 - P_actual / P_clean`).
- `days_since_last_wash` (int): Days elapsed since last manual cleaning or `>= 2.0 mm` rain event.
- `pm10_ugm3` (float): Daily mean ambient PM10 concentration.
- `pm2_5_ugm3` (float): Daily mean ambient PM2.5 concentration.
- `rain_mm` (float): Forecasted daily precipitation.
- `wind_speed_kmh` (float): Forecasted daily max wind speed.
- `humidity_pct` (float): Forecasted morning relative humidity.
- `horizon_day` (int): Forecast step (`1` through `14`).

## Expected Output (`y`)
- `predicted_soiling_loss_pct` (float): Forecasted soiling loss percentage for each `horizon_day`.
