# HeatShield — WeatherAPI Heat Risk & Safety Monitor

HeatShield combines real-time WeatherAPI weather observations, a transparent 0–100 Heat Risk Score, an interactive Heat Risk Screening workflow, 2021–2025 historical weather comparisons, and Personalized Heat-Safety Recommendations.

## Single Unified Link (Frontend + Backend)

When HeatShield is running, **both the frontend UI and backend APIs work together on one single link**:

- **Dashboard (Frontend + Backend together):** `http://127.0.0.1:3000` (or `http://127.0.0.1:3000/results.html`)
- **Standalone Static Frontend (optional):** `http://127.0.0.1:5500`

---

## One-Click Launch (Windows 10 / 11)

1. Configure your WeatherAPI key in `backend\.env`:
   - Copy `backend\.env.example` to `backend\.env`
   - Set `WEATHER_API_KEY=YOUR_WEATHER_API_KEY` (never commit `.env` to Git)
2. Double-click **`START_HEATSHIELD.bat`**:
   - Verifies Node.js is installed
   - Installs backend dependencies via `npm.cmd` if `backend\node_modules` is missing
   - Starts the Express backend (`127.0.0.1:3000`) and frontend server (`127.0.0.1:5500`)
   - Waits until both servers respond and opens HeatShield in your default browser
3. Double-click **`STOP_HEATSHIELD.bat`** to stop only the HeatShield processes started by the launcher (without affecting unrelated Node.js apps).

---

## Prototype Risk Score Thresholds

- `0–24`: **Low Risk**
- `25–49`: **Moderate Risk**
- `50–74`: **High Risk**
- `75–100`: **Severe Risk**

*Note: These are prototype screening thresholds for educational heat-safety awareness, not official medical risk classifications. HeatShield does not diagnose medical conditions and never recommends changing prescribed medication.*

---

## API Endpoints

- `GET /api/health` — Service and WeatherAPI configuration check
- `GET /api/location/states` — Supported Indian States/UTs
- `GET /api/location/resolve?state=...&pincode=...` — Resolves Indian 6-digit pincode / state coordinates
- `GET /api/weather?lat=...&lon=...` — Live WeatherAPI summary (temperature, feels-like, humidity, wind, condition, UV, heat index, last updated, environmental risk score)
- `GET /api/risk-score` / `POST /api/risk-score` — Calculates 0–100 Heat Risk Score from weather (and optional profile)
- `POST /api/screening/validate` & `POST /api/screening` — Validates Age, Blood Pressure Status, and optional Pregnancy Status and returns combined risk score + Personalized Heat-Safety Recommendations
- `GET /api/historical/compare?lat=...&lon=...&date=YYYY-MM-DD` — Compares 2021–2025 (+ current year) weather on the same month & day via WeatherAPI, explicitly identifying any years unavailable under the current subscription without fabricating data

---

## Running Automated Tests

```powershell
cd backend
npm.cmd test
```
