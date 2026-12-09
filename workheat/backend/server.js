/**
 * HeatShield Node.js / Express Backend Server
 * Services:
 *  - validationService (age, blood pressure status, pregnancy status, coordinates, pincode, dates)
 *  - locationService (Indian States/UTs & 6-digit Pincode resolution)
 *  - weatherService (WeatherAPI live current/forecast + heat index + WeatherAPI/CAMS AQI)
 *  - historicalService (WeatherAPI 2021–2025 + current year comparison with subscription checking)
 *  - healthScreeningService (0–100 Heat Risk Score & Personalized Heat-Safety Recommendations)
 */
require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');

const { validateScreeningProfile, validateCoordinates, validateIsoDate } = require('./services/validationService');
const { getStates, findStateByName, getTerrainInfo, resolveLocation } = require('./services/locationService');
const { getLiveWeather, getWeatherApiKey } = require('./services/weatherService');
const { getHistoricalComparison2021To2025 } = require('./services/historicalService');
const { calculateEnvironmentalRiskScore, runPersonalizedScreening } = require('./services/healthScreeningService');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const FRONTEND_ROOT = path.join(__dirname, '..');

const defaultOrigins = [
  'http://127.0.0.1:5500',
  'http://localhost:5500',
  `http://127.0.0.1:${PORT}`,
  `http://localhost:${PORT}`
];
const envOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(x => x.trim())
  .filter(Boolean);
const allowedOrigins = [...new Set([...defaultOrigins, ...envOrigins])];

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin not allowed by HeatShield backend'));
  }
}));
app.use(express.json({ limit: '256kb' }));

// Protect backend secrets, source, logs, and PID files if accessed via HTTP
app.use((req, res, next) => {
  if (
    req.path.startsWith('/backend') ||
    req.path.startsWith('/.git') ||
    req.path.startsWith('/logs') ||
    req.path.includes('.env') ||
    req.path.includes('.heatshield.pids')
  ) {
    return res.status(403).json({ error: 'Access denied' });
  }
  return next();
});

app.use(express.static(FRONTEND_ROOT, {
  index: 'index.html',
  dotfiles: 'deny'
}));

async function resolveQueryCoords(query) {
  if (query.lat !== undefined && query.lon !== undefined && query.lat !== '' && query.lon !== '') {
    const check = validateCoordinates(query.lat, query.lon);
    if (!check.valid) return { valid: false, status: 400, error: check.error };
    const stateObj = query.state ? findStateByName(query.state) : null;
    return {
      valid: true,
      lat: check.lat,
      lon: check.lon,
      locationMeta: {
        state: stateObj?.name || query.state || 'Selected coordinates',
        pincode: query.pincode || null,
        lat: check.lat,
        lon: check.lon,
        terrainInfo: stateObj ? getTerrainInfo(stateObj.name) : getTerrainInfo(query.state)
      }
    };
  }
  const loc = await resolveLocation({ stateName: query.state, pincode: query.pincode });
  if (!loc.valid) return { valid: false, status: 400, error: loc.error };
  return {
    valid: true,
    lat: loc.lat,
    lon: loc.lon,
    locationMeta: loc
  };
}

// Health check
app.get('/api/health', (_req, res) => {
  const key = getWeatherApiKey();
  res.json({
    ok: true,
    service: 'HeatShield weather & screening backend',
    weatherApiConfigured: Boolean(key && key !== 'paste_your_rotated_key_here' && key !== 'YOUR_WEATHER_API_KEY'),
    modules: [
      'location',
      'live-weather-summary',
      'heat-risk-score',
      'heat-risk-screening',
      'personalized-recommendations',
      'historical-comparison-2021-2025'
    ]
  });
});

// Location: States & Pincode resolution
app.get('/api/location/states', (_req, res) => {
  try {
    const states = getStates().map(s => ({ ...s, terrainInfo: getTerrainInfo(s.name) }));
    res.json({ states });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/location/resolve', async (req, res) => {
  try {
    const result = await resolveLocation({
      stateName: req.query.state || null,
      pincode: req.query.pincode || null
    });
    if (!result.valid) return res.status(400).json({ error: result.error });
    return res.json(result);
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
});

// Live Weather Summary (WeatherAPI + Heat Index + Live Environmental Heat Risk Score)
app.get('/api/weather', async (req, res) => {
  try {
    const resolved = await resolveQueryCoords(req.query);
    if (!resolved.valid) return res.status(resolved.status).json({ error: resolved.error });
    const weather = await getLiveWeather(resolved.lat, resolved.lon);
    return res.json({
      ...weather,
      resolvedLocation: resolved.locationMeta
    });
  } catch (err) {
    const status = err.statusCode || 502;
    return res.status(status).json({
      error: err.name === 'TimeoutError' ? 'Weather provider request timed out.' : err.message,
      providerStatus: err.providerStatus || null
    });
  }
});

// Heat Risk Score endpoint (GET by location or POST with weather payload + optional screening inputs)
app.get('/api/risk-score', async (req, res) => {
  try {
    const resolved = await resolveQueryCoords(req.query);
    if (!resolved.valid) return res.status(resolved.status).json({ error: resolved.error });
    const weather = await getLiveWeather(resolved.lat, resolved.lon);
    const risk = calculateEnvironmentalRiskScore(weather);
    return res.json({
      location: resolved.locationMeta,
      weatherSummary: {
        temperatureC: weather.temperatureC,
        feelsLikeC: weather.feelsLikeC,
        humidityPercent: weather.humidityPercent,
        heatIndexC: weather.heatIndexC,
        uvIndex: weather.uvIndex,
        windKph: weather.windKph,
        condition: weather.condition,
        lastUpdated: weather.lastUpdated
      },
      riskScore: risk
    });
  } catch (err) {
    return res.status(err.statusCode || 502).json({ error: err.message });
  }
});

app.post('/api/risk-score', (req, res) => {
  const { environment, profile } = req.body || {};
  if (!environment || typeof environment !== 'object') {
    return res.status(400).json({ error: 'Weather environment payload is required to calculate risk score.' });
  }
  if (profile) {
    const check = validateScreeningProfile(profile);
    if (!check.valid) {
      return res.status(400).json({ error: check.errors[0], errors: check.errors, missingFields: check.missingFields });
    }
    const screening = runPersonalizedScreening(check.normalized, environment);
    if (!screening.available) return res.status(422).json(screening);
    return res.json({ riskScore: screening, profileSummary: check.normalized });
  }
  const risk = calculateEnvironmentalRiskScore(environment);
  if (!risk.available) return res.status(422).json(risk);
  return res.json({ riskScore: risk });
});

// Screening validation & complete screening workflow (validates profile, fetches live weather if needed, runs risk + recommendations)
app.post('/api/screening/validate', (req, res) => {
  const result = validateScreeningProfile(req.body || {});
  if (!result.valid) {
    return res.status(400).json({ valid: false, errors: result.errors, missingFields: result.missingFields });
  }
  return res.json(result);
});

app.post('/api/screening', async (req, res) => {
  try {
    const body = req.body || {};
    const profileInput = body.profile || body;
    const validation = validateScreeningProfile(profileInput);
    if (!validation.valid) {
      return res.status(400).json({
        error: validation.errors[0] || 'Invalid screening inputs.',
        errors: validation.errors,
        missingFields: validation.missingFields
      });
    }

    let env = body.environment || null;
    let resolvedLoc = null;
    if (!env || !Number.isFinite(Number(env.temperatureC)) || !Number.isFinite(Number(env.humidityPercent))) {
      const locationInput = body.location || {};
      const resolved = await resolveQueryCoords({
        lat: locationInput.lat ?? body.lat,
        lon: locationInput.lon ?? body.lon,
        state: locationInput.state ?? body.state,
        pincode: locationInput.pincode ?? body.pincode
      });
      if (!resolved.valid) {
        return res.status(400).json({ error: 'Valid weather data or location (state/pincode/coordinates) is required for screening.' });
      }
      resolvedLoc = resolved.locationMeta;
      env = await getLiveWeather(resolved.lat, resolved.lon);
    }

    const screening = runPersonalizedScreening(validation.normalized, env);
    if (!screening.available) {
      return res.status(422).json(screening);
    }

    return res.json({
      profileSummary: validation.normalized,
      location: resolvedLoc,
      weatherUsed: {
        location: env.location || resolvedLoc?.state || 'Selected location',
        temperatureC: env.temperatureC,
        feelsLikeC: env.feelsLikeC ?? null,
        humidityPercent: env.humidityPercent,
        heatIndexC: screening.environmentalFactors?.[0]?.value || null,
        windKph: env.windKph ?? null,
        uvIndex: env.uvIndex ?? null,
        condition: env.condition || null,
        lastUpdated: env.lastUpdated || env.observationTime || null
      },
      screening
    });
  } catch (err) {
    return res.status(err.statusCode || 502).json({ error: err.message });
  }
});

// Historical Weather Comparison (2021–2025 + current year via WeatherAPI)
app.get('/api/historical/compare', async (req, res) => {
  try {
    const resolved = await resolveQueryCoords(req.query);
    if (!resolved.valid) return res.status(resolved.status).json({ error: resolved.error });

    const defaultDate = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const dateCheck = validateIsoDate(req.query.date || defaultDate);
    if (!dateCheck.valid) return res.status(400).json({ error: dateCheck.error });

    const comparison = await getHistoricalComparison2021To2025(
      resolved.lat,
      resolved.lon,
      dateCheck.date,
      resolved.locationMeta
    );
    return res.json(comparison);
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }
});

if (require.main === module) {
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`HeatShield backend running at http://127.0.0.1:${PORT}`);
  });
}

module.exports = app;
