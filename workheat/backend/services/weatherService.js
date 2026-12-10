/**
 * Live Weather Service:
 * - Primary provider: Open-Meteo Forecast API + Open-Meteo Air Quality API (no API key required).
 * - Optional fallback: WeatherAPI.com if WEATHER_API_KEY / WEATHERAPI_KEY is configured and Open-Meteo is unreachable.
 * - Never fabricates readings and never sends personal screening data to external APIs.
 */
const cache = require('./cacheService');
const { fetchLiveAirQualityOpenMeteo, parseWeatherApiAirQuality } = require('./airQualityService');
const { computeHeatIndexC, calculateEnvironmentalRiskScore } = require('./healthScreeningService');

function getWeatherApiKey() {
  const raw = process.env.WEATHER_API_KEY || process.env.WEATHERAPI_KEY || '';
  if (!raw || raw === 'paste_your_rotated_key_here' || raw === 'YOUR_WEATHER_API_KEY') return '';
  return raw;
}

const WMO_WEATHER_CODES = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  56: 'Light freezing drizzle',
  57: 'Dense freezing drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  66: 'Light freezing rain',
  67: 'Heavy freezing rain',
  71: 'Slight snowfall',
  73: 'Moderate snowfall',
  75: 'Heavy snowfall',
  77: 'Snow grains',
  80: 'Slight rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  85: 'Slight snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with slight hail',
  99: 'Thunderstorm with heavy hail'
};

function describeWmoCode(code) {
  if (!Number.isFinite(Number(code))) return 'Unavailable';
  return WMO_WEATHER_CODES[Number(code)] || `Weather code ${code}`;
}

function computeMorningNightFromHourly(hourlyList) {
  const pickHours = (hours) => (hourlyList || [])
    .filter(h => {
      const hr = Number(String(h.time || '').slice(11, 13));
      return hours.includes(hr) && Number.isFinite(h.temperatureC);
    })
    .map(h => h.temperatureC);

  const avg = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null);
  const morningMeanC = avg(pickHours([6, 7, 8, 9]));
  const nightMeanC = avg(pickHours([20, 21, 22, 23]));
  const diffC = morningMeanC !== null && nightMeanC !== null
    ? Number((morningMeanC - nightMeanC).toFixed(2))
    : null;

  return {
    morningWindow: '06:00–09:00 IST',
    nightWindow: '20:00–23:00 IST',
    morningMeanC,
    nightMeanC,
    morningMinusNightC: diffC
  };
}

/**
 * Primary live weather via Open-Meteo Forecast + Air Quality (no API key required).
 */
async function fetchOpenMeteoLiveWeather(lat, lon, locationLabel = 'Selected location') {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lon));
  url.searchParams.set('current', 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,surface_pressure,precipitation');
  url.searchParams.set('hourly', 'temperature_2m,relative_humidity_2m,uv_index');
  url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,uv_index_max,precipitation_sum');
  url.searchParams.set('timezone', 'Asia/Kolkata');
  url.searchParams.set('forecast_days', '1');

  const [wxResp, airQuality] = await Promise.all([
    fetch(url, { signal: AbortSignal.timeout(15000) }),
    fetchLiveAirQualityOpenMeteo(lat, lon)
  ]);

  const data = await wxResp.json();
  if (!wxResp.ok || !data?.current) {
    throw new Error(data?.reason || `Open-Meteo forecast returned HTTP ${wxResp.status}`);
  }

  const c = data.current;
  const h = data.hourly || {};
  const d = data.daily || {};

  const hourly = (h.time || []).map((t, idx) => ({
    time: t,
    temperatureC: typeof h.temperature_2m?.[idx] === 'number' ? h.temperature_2m[idx] : null,
    humidityPercent: typeof h.relative_humidity_2m?.[idx] === 'number' ? h.relative_humidity_2m[idx] : null,
    uvIndex: typeof h.uv_index?.[idx] === 'number' ? h.uv_index[idx] : null
  }));

  // Match UV index to current local hour (fallback to daily max if hour mismatch)
  const currentHourPrefix = String(c.time || '').slice(0, 13);
  const currentHourEntry = hourly.find(item => String(item.time || '').startsWith(currentHourPrefix));
  const uvIndex = typeof currentHourEntry?.uvIndex === 'number'
    ? Number(currentHourEntry.uvIndex.toFixed(1))
    : (typeof d.uv_index_max?.[0] === 'number' ? Number(d.uv_index_max[0].toFixed(1)) : null);

  const morningNight = computeMorningNightFromHourly(hourly);
  const heatIndexC = computeHeatIndexC(c.temperature_2m, c.relative_humidity_2m);
  const condition = describeWmoCode(c.weather_code);
  const minTempC = typeof d.temperature_2m_min?.[0] === 'number' ? Number(d.temperature_2m_min[0].toFixed(1)) : null;
  const maxTempC = typeof d.temperature_2m_max?.[0] === 'number' ? Number(d.temperature_2m_max[0].toFixed(1)) : null;
  const meanTempC = (minTempC !== null && maxTempC !== null) ? Number(((minTempC + maxTempC) / 2).toFixed(1)) : null;

  const envForRisk = {
    temperatureC: c.temperature_2m,
    humidityPercent: c.relative_humidity_2m,
    heatIndexC,
    uvIndex,
    windKph: c.wind_speed_10m,
    condition,
    nightMeanC: morningNight.nightMeanC,
    observationTime: c.time,
    localTime: c.time
  };
  const environmentalRisk = calculateEnvironmentalRiskScore(envForRisk);

  return {
    location: locationLabel,
    tzId: data.timezone || 'Asia/Kolkata',
    localTime: c.time || null,
    observationTime: c.time || null,
    lastUpdated: c.time || null,
    retrievedAt: new Date().toISOString(),
    temperatureC: Number(c.temperature_2m.toFixed(1)),
    feelsLikeC: typeof c.apparent_temperature === 'number' ? Number(c.apparent_temperature.toFixed(1)) : null,
    heatIndexC,
    humidityPercent: Math.round(c.relative_humidity_2m),
    condition,
    weatherCode: c.weather_code ?? null,
    precipitationMm: typeof c.precipitation === 'number' ? Number(c.precipitation.toFixed(2)) : 0,
    pressureHpa: typeof c.surface_pressure === 'number' ? Number(c.surface_pressure.toFixed(1)) : null,
    windKph: typeof c.wind_speed_10m === 'number' ? Number(c.wind_speed_10m.toFixed(1)) : null,
    uvIndex,
    minTemperatureC: minTempC,
    maxTemperatureC: maxTempC,
    meanTemperatureC: meanTempC,
    hourly,
    morningNight,
    airQuality,
    environmentalRisk,
    source: 'Open-Meteo Forecast API',
    dataType: 'nwp_forecast_model',
    attributionNote: 'Live weather from Open-Meteo (numerical weather prediction model, no API key required) and air quality from Open-Meteo CAMS — not a direct physical weather-station sensor.',
    cached: false
  };
}

/**
 * Optional fallback via WeatherAPI if configured and Open-Meteo fails.
 */
async function fetchWeatherApiFallback(lat, lon) {
  const key = getWeatherApiKey();
  if (!key) throw new Error('WeatherAPI fallback key not configured.');

  const url = new URL('https://api.weatherapi.com/v1/forecast.json');
  url.searchParams.set('key', key);
  url.searchParams.set('q', `${lat},${lon}`);
  url.searchParams.set('days', '1');
  url.searchParams.set('aqi', 'yes');
  url.searchParams.set('alerts', 'no');

  const upstream = await fetch(url, { signal: AbortSignal.timeout(12000) });
  const data = await upstream.json();
  if (!upstream.ok || !data.current || !data.forecast?.forecastday?.[0]) {
    throw new Error(data?.error?.message || `WeatherAPI returned HTTP ${upstream.status}`);
  }

  const current = data.current;
  const today = data.forecast.forecastday[0];
  const hourly = (today.hour || []).map(h => ({ time: h.time, temperatureC: h.temp_c, humidityPercent: h.humidity }));
  const morningNight = computeMorningNightFromHourly(hourly);
  const heatIndexC = computeHeatIndexC(current.temp_c, current.humidity);
  const airQuality = parseWeatherApiAirQuality(current.air_quality, current.last_updated || null);
  const environmentalRisk = calculateEnvironmentalRiskScore({
    temperatureC: current.temp_c,
    humidityPercent: current.humidity,
    heatIndexC,
    uvIndex: current.uv,
    windKph: current.wind_kph,
    condition: current.condition?.text || 'Unavailable',
    nightMeanC: morningNight.nightMeanC,
    observationTime: current.last_updated || data.location?.localtime || null
  });

  return {
    location: data.location?.name || 'Selected location',
    tzId: data.location?.tz_id || 'Asia/Kolkata',
    localTime: data.location?.localtime || null,
    observationTime: current.last_updated || data.location?.localtime || null,
    lastUpdated: current.last_updated || data.location?.localtime || null,
    retrievedAt: new Date().toISOString(),
    temperatureC: current.temp_c,
    feelsLikeC: current.feelslike_c,
    heatIndexC,
    humidityPercent: current.humidity,
    condition: current.condition?.text || 'Unavailable',
    precipitationMm: current.precip_mm,
    pressureHpa: current.pressure_mb,
    windKph: current.wind_kph,
    uvIndex: current.uv,
    minTemperatureC: today.day?.mintemp_c,
    maxTemperatureC: today.day?.maxtemp_c,
    meanTemperatureC: today.day?.avgtemp_c,
    hourly,
    morningNight,
    airQuality,
    environmentalRisk,
    source: 'WeatherAPI (optional fallback)',
    dataType: 'observed_and_forecast',
    attributionNote: 'Retrieved via optional WeatherAPI fallback.',
    cached: false
  };
}

/**
 * Retrieve live weather: Open-Meteo primary (zero keys), optional WeatherAPI fallback.
 */
async function getLiveWeather(lat, lon, locationLabel = 'Selected location') {
  const cacheKey = `live_wx_v2:${Number(lat).toFixed(3)},${Number(lon).toFixed(3)}`;
  const cached = cache.get(cacheKey, false);
  if (cached) {
    return { ...cached, location: locationLabel || cached.location, cached: true };
  }

  try {
    const om = await fetchOpenMeteoLiveWeather(lat, lon, locationLabel);
    cache.set(cacheKey, om, 10 * 60 * 1000, false);
    return om;
  } catch (omErr) {
    if (getWeatherApiKey()) {
      try {
        const fb = await fetchWeatherApiFallback(lat, lon);
        cache.set(cacheKey, fb, 10 * 60 * 1000, false);
        return fb;
      } catch (fbErr) {
        const err = new Error(`Open-Meteo failed (${omErr.message}); fallback failed (${fbErr.message})`);
        err.statusCode = 502;
        throw err;
      }
    }
    const err = new Error(`Could not retrieve live weather from Open-Meteo: ${omErr.message}`);
    err.statusCode = 502;
    throw err;
  }
}

module.exports = {
  getLiveWeather,
  getWeatherApiKey,
  describeWmoCode,
  computeMorningNightFromHourly
};
