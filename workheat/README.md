# HeatShield — Automatic Open-Meteo Heat Risk & Safety Monitor

HeatShield combines automatic Open-Meteo live weather & air-quality data (with zero manual API keys required), a transparent 0–100 Heat Risk Score, an interactive Heat Risk Screening workflow, 2021–2025 historical comparisons across three dedicated charts (Temperature, Humidity, and AQI), and Personalized Heat-Safety Recommendations.

## Single Unified Link (Frontend + Backend)

When HeatShield is running, **both the frontend UI and backend APIs work together on one single link**:

- **Dashboard (Frontend + Backend together):** `http://127.0.0.1:3000/results.html` (or `http://127.0.0.1:3000/`)
- **Standalone Static Frontend (optional):** `http://127.0.0.1:5500`

---

## One-Click Launch (Windows 10 / 11)

No manual PowerShell commands or API keys are required for normal use:

1. Double-click **`START_HEATSHIELD.bat`**:
   - Verifies Node.js is installed
   - Checks `backend\node_modules` and installs dependencies via `npm.cmd` only if missing
   - Starts the Express backend (`127.0.0.1:3000`) and frontend server (`127.0.0.1:5500`)
   - Avoids starting duplicate instances if HeatShield ports are already running
   - Waits until both servers respond and opens HeatShield automatically in your default browser
2. Double-click **`STOP_HEATSHIELD.bat`** to stop only the HeatShield processes started by the launcher (validates process ownership so unrelated Node.js apps are never terminated).

*(Optional: If you want WeatherAPI as an offline/fallback provider, copy `backend\.env.example` to `backend\.env` and add `WEATHER_API_KEY`; never commit `.env` to Git.)*

---

## Weather & Air-Quality Data Attribution

- **Live Weather:** Open-Meteo Forecast API (numerical weather prediction model, no API key required).
- **Historical Weather (2021–2025):** Open-Meteo Historical Archive (ERA5 gridded reanalysis estimates, distinct from direct local weather-station measurements).
- **Air Quality (Live & Historical):** Open-Meteo CAMS Air Quality API (modelled estimates; historical CAMS coverage begins around August 2022, so earlier dates such as 2021 are honestly displayed as unavailable).
- **Leap-Year Dates:** Selecting 29 February marks non-leap years (`2021`, `2022`, `2023`, `2025`) as unavailable calendar dates rather than inventing values.

---

## Prototype Risk Score Thresholds

- `0–24`: **Low Risk**
- `25–49`: **Moderate Risk**
- `50–74`: **High Risk**
- `75–100`: **Severe Risk**

*Note: These are prototype screening thresholds for educational heat-safety awareness, not official medical risk classifications. HeatShield does not diagnose medical conditions and never recommends changing prescribed medication.*

---

## API Endpoints

- `GET /api/health` — Service and primary Open-Meteo provider status
- `GET /api/location/states` — Supported Indian States/UTs
- `GET /api/location/resolve?state=...&pincode=...` — Resolves Indian 6-digit pincode / state coordinates
- `GET /api/weather?lat=...&lon=...` — Live Open-Meteo summary (temperature, apparent/feels-like temperature, heat index, humidity, wind, UV index, condition, last updated, environmental risk score)
- `GET /api/risk-score` / `POST /api/risk-score` — Calculates 0–100 Heat Risk Score from weather (and optional profile)
- `POST /api/screening/validate` & `POST /api/screening` — Validates Age, Blood Pressure Status, and optional Pregnancy Status and returns combined risk score + Personalized Heat-Safety Recommendations
- `GET /api/historical/compare?lat=...&lon=...&date=YYYY-MM-DD` — Compares 2021–2025 temperature, humidity, and AQI for the selected month & day via Open-Meteo

---

## Running Automated Tests

```powershell
cd backend
npm.cmd test
```
