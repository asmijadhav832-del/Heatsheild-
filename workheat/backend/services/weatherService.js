/**
 * Live Weather Service:
 * Fetches current weather, 3-day forecast, hourly temperatures, UV index, feels-like temp,
 * WeatherAPI/CAMS air quality, Heat Index, and live Environmental Heat Risk Score.
 * Strictly never receives or transmits personal health parameters.
 */
const cache = require('./cacheService');
const { parseWeatherApiAirQuality } = require('./airQualityService');
const { computeHeatIndexC, calculateEnvironmentalRiskScore } = require('./healthScreeningService');

function getWeatherApiKey() {
  return process.env.WEATHER_API_KEY || process.env.WEATHERAPI_KEY || '';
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
 * Fetch live weather + AQI from WeatherAPI forecast.json (`aqi=yes`).
 */
async function getLiveWeather(lat, lon) {
  const key = getWeatherApiKey();
  if (!key || key === 'paste_your_rotated_key_here' || key === 'YOUR_WEATHER_API_KEY') {
    const err = new Error('WeatherAPI key is not configured. Set WEATHER_API_KEY in backend/.env and restart the backend.');
    err.statusCode = 500;
    throw err;
  }

  const cacheKey = `live_weather:${Number(lat).toFixed(3)},${Number(lon).toFixed(3)}`;
  const cached = cache.get(cacheKey, false);
  if (cached) {
    return { ...cached, cached: true };
  }

  const url = new URL('https://api.weatherapi.com/v1/forecast.json');
  url.searchParams.set('key', key);
  url.searchParams.set('q', `${lat},${lon}`);
  url.searchParams.set('days', '3');
  url.searchParams.set('aqi', 'yes');
  url.searchParams.set('alerts', 'no');

  const upstream = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const data = await upstream.json();
  if (!upstream.ok) {
    const err = new Error(data?.error?.message || 'Weather provider request failed.');
    err.statusCode = upstream.status === 400 ? 400 : 502;
    err.providerStatus = upstream.status;
    err.providerCode = data?.error?.code || null;
    throw err;
  }

  const current = data.current;
  const today = data.forecast?.forecastday?.[0];
  if (!current || !today) {
    const err = new Error('Weather provider returned incomplete data.');
    err.statusCode = 502;
    throw err;
  }

  const hourly = (today.hour || []).map(h => ({
    time: h.time,
    temperatureC: h.temp_c,
    humidityPercent: h.humidity,
    windKph: h.wind_kph,
    precipMm: h.precip_mm
  }));

  const airQuality = parseWeatherApiAirQuality(current.air_quality, current.last_updated || data.location?.localtime || null);
  const morningNight = computeMorningNightFromHourly(hourly);
  const heatIndexC = computeHeatIndexC(current.temp_c, current.humidity);
  const retrievedAt = new Date().toISOString();

  const envForRisk = {
    temperatureC: current.temp_c,
    humidityPercent: current.humidity,
    heatIndexC,
    uvIndex: current.uv,
    windKph: current.wind_kph,
    condition: current.condition?.text || 'Unavailable',
    nightMeanC: morningNight.nightMeanC,
    observationTime: current.last_updated || data.location?.localtime || null,
    localTime: data.location?.localtime || null
  };
  const environmentalRisk = calculateEnvironmentalRiskScore(envForRisk);

  const payload = {
    location: data.location?.name || 'Selected location',
    region: data.location?.region || null,
    country: data.location?.country || null,
    tzId: data.location?.tz_id || 'Asia/Kolkata',
    localTime: data.location?.localtime || null,
    observationTime: current.last_updated || data.location?.localtime || null,
    lastUpdated: current.last_updated || data.location?.localtime || null,
    retrievedAt,
    temperatureC: current.temp_c,
    feelsLikeC: current.feelslike_c,
    heatIndexC,
    humidityPercent: current.humidity,
    condition: current.condition?.text || 'Unavailable',
    conditionIcon: current.condition?.icon || null,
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
    source: 'WeatherAPI',
    dataType: 'observed_and_forecast',
    cached: false
  };

  cache.set(cacheKey, payload, 10 * 60 * 1000, false);
  return payload;
}

module.exports = {
  getLiveWeather,
  getWeatherApiKey,
  computeMorningNightFromHourly
};
