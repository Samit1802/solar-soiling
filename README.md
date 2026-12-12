# ☀️ SolarClean AI — Solar Soiling Intelligence & O&M Command Center

**SolarClean AI** is a full-stack industrial SCADA dashboard, physics-informed digital twin, and predictive maintenance platform built to monitor dust accumulation (soiling loss) on solar PV arrays and optimize cleaning schedules based on real-time weather, air quality, and wash economics.

Originally engineered and validated against a **3 MW utility solar power plant in Jodhpur, Rajasthan**, the platform scales seamlessly across **5 kW Residential Rooftop**, **50 kW Commercial**, and **3 MW Utility-Scale** deployments, and is architected for standalone edge execution on an **Arduino Uno Q (4GB RAM)**[cite: 6, 8].

---

##  Key Features

* **Real-Time Clean-Sky Digital Twin (`pvlib`):** Compares actual inverter AC output (`kW`) against theoretical clear-sky generation (`expected_clean_kw`) across the 24-hour solar curve to isolate efficiency losses caused specifically by surface dust[cite: 7, 8].
* **14-Day Predictive Soiling & Wash Optimizer:** Forecasts daily soiling buildup using ambient PM10/PM2.5 dust concentration, relative humidity (dew cementation), wind speed, and forecasted rainfall (`≥ 5 mm` natural wash-off)[cite: 6]. Weighs projected 14-day revenue loss (`₹`) against site wash mobilization costs to recommend **Clean Now**, **Schedule Wash**, or **Hold (Do Not Clean)**[cite: 6].
* **Multi-Site Fleet Command:** Monitors multiple solar installations simultaneously with instant switching across sites (`jodhpur_site_01`, `mumbai_site_01`, `calicut_site_01`, `utility_3mw_plant_01`) and dynamic capacity scaling (`5 kW`, `50 kW`, `3 MW`)[cite: 6, 8].
* **Historical Telemetry & Dust Correlation:** Interactive dual-axis charts correlating trailing 14-day PM10 dust spikes against measured soiling degradation alongside 24-hour Digital Twin vs. Actual Inverter power curves[cite: 7, 8].
* **Closed-Loop O&M Wash Workflow & Audit Log:** One-click **Mark Array Washed** workflow resets array soiling loss to a clean `0.2%` baseline, recalculates fleet revenue bleed in real time, and logs every maintenance event in SQLite[cite: 6, 7, 8].
* **Automated WhatsApp Maintenance Alerts:** Dispatches actionable O&M dispatch alerts with net savings estimates and optimal wash dates via Twilio WhatsApp API (with built-in sandbox preview mode)[cite: 6].

---

##  System Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                  FIELD TELEMETRY & WEATHER INGESTION                    │
│  • 3 MW Plant Inverter SCADA (CSV / RS485 Modbus RTU via MAX485)        │
│  • Local Micro-Climate & Dust Sensors (PMS5003 PM10, BME280, Ref Cells) │
│  • Open-Meteo & NASA POWER Irradiance / Air-Quality Pipelines           │
└────────────────────────────────────┬────────────────────────────────────┘
                                     │ POST /ingest
                                     ▼
┌─────────────────────────────────────────────────────────────────────────┐
│             BACKEND & AI ENGINE (FastAPI + Python + SQLite)             │
│  • pvlib Clear-Sky Irradiance & Thermal Modeling                        │
│  • ML Forecaster (models/soiling_xgb.joblib + Physics Fallback)         │
│  • Wash Economics Engine & SQLite Telemetry Store (soiling_telemetry.db)│
└────────────────────────────────────┬────────────────────────────────────┘
                                     │ REST JSON API
                                     ▼
┌─────────────────────────────────────────────────────────────────────────┐
│              REACT BENTO SCADA COMMAND CENTER (Vite + Recharts)         │
│  • Live Grid Delivery Bar & Radial Soiling Gauge                        │
│  • 24h Digital Twin vs. Actual kW Curve & 14-Day PM10 History           │
│  • Multi-Site Fleet Table, WhatsApp Dispatch & O&M Wash Audit Log       │
└─────────────────────────────────────────────────────────────────────────┘
