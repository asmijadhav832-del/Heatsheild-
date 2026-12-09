/**
 * Air Quality Service:
 * - Parses WeatherAPI/CAMS current air-quality measurements (PM2.5, PM10, CO, O3, NO2, SO2, US EPA, UK DEFRA).
 * - Explicitly distinguishes WeatherAPI/CAMS modelled estimates from CPCB ground-monitoring stations.
 * - Checks WeatherAPI History API subscription availability for historical AQI (aqi=yes).
 * - Queries Open-Meteo CAMS Air Quality API as a documented historical modelled fallback where WeatherAPI history is plan-limited.
 * - Preserves missing observations as null (never replaces missing data with 0).
 */
const cache = require('./cacheService');

const US_EPA_LABELS = {
  1: { label: 'Good', color: '#62e6ba' },
  2: { label: 'Moderate', color: '#b7ef72' },
  3: { label: 'Unhealthy for Sensitive Groups', color: '#ffb45e' },
  4: { label: 'Unhealthy', color: '#ff8a5e' },
  5: { label: 'Very Unhealthy', color: '#ff6f72' },
  6: { label: 'Hazardous', color: '#d94862' }
};

function getUkDefraBand(index) {
  if (!Number.isFinite(index)) return null;
  if (index <= 3) return { label: `Low (${index}/10)`, band: 'Low' };
  if (index <= 6) return { label: `Moderate (${index}/10)`, band: 'Moderate' };
  if (index <= 9) return { label: `High (${index}/10)`, band: 'High' };
  return { label: `Very High (${index}/10)`, band: 'Very High' };
}

function numOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(2)) : null;
}

/**
 * Normalize WeatherAPI `air_quality` block into an explicit, clearly attributed object.
 */
function parseWeatherApiAirQuality(aq, observationTime = null) {
  if (!aq || typeof aq !== 'object') {
    return {
      available: false,
      source: 'WeatherAPI/CAMS',
      dataType: 'modelled_estimate',
      note: 'Air-quality payload was not returned by WeatherAPI for this request.'
    };
  }

  const usEpaIndex = numOrNull(aq['us-epa-index']);
  const gbDefraIndex = numOrNull(aq['gb-defra-index']);
  const usInfo = usEpaIndex ? US_EPA_LABELS[Math.round(usEpaIndex)] || { label: `Index ${usEpaIndex}` } : null;
  const ukInfo = gbDefraIndex ? getUkDefraBand(Math.round(gbDefraIndex)) : null;

  return {
    available: true,
    pm2_5: numOrNull(aq.pm2_5),
    pm10: numOrNull(aq.pm10),
    co: numOrNull(aq.co),
    o3: numOrNull(aq.o3),
    no2: numOrNull(aq.no2),
    so2: numOrNull(aq.so2),
    units: {
      pollutants: 'µg/m³',
      usEpaIndex: '1–6 US EPA scale (not Indian CPCB AQI)',
      ukDefraIndex: '1–10 UK DEFRA Daily Air Quality Index (not Indian CPCB AQI)'
    },
    usEpaIndex: usEpaIndex !== null ? Math.round(usEpaIndex) : null,
    usEpaCategory: usInfo ? usInfo.label : null,
    ukDefraIndex: gbDefraIndex !== null ? Math.round(gbDefraIndex) : null,
    ukDefraCategory: ukInfo ? ukInfo.label : null,
    indianCpcbAqiAvailable: false,
    source: 'WeatherAPI/CAMS',
    dataType: 'modelled_estimate',
    observationTime,
    distinctionNote: 'Modelled global Copernicus Atmosphere Monitoring Service (CAMS) estimate via WeatherAPI — not a local CPCB ground-monitoring station reading. Indices shown are US EPA (1–6) and UK DEFRA (1–10), not Indian CPCB National AQI.'
  };
}

/**
 * Retrieve historical air quality for a single date from Open-Meteo CAMS Air Quality API
 * when WeatherAPI History API is unavailable or does not return historical AQI.
 * Coverage starts around August 2022; earlier dates return null without substituting zeros.
 */
async function fetchHistoricalAirQualityCams(lat, lon, dateStr) {
  const cacheKey = `om_aqi:${lat}:${lon}:${dateStr}`;
  const cached = cache.get(cacheKey, true);
  if (cached) return cached;

  const url = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lon));
  url.searchParams.set('start_date', dateStr);
  url.searchParams.set('end_date', dateStr);
  url.searchParams.set('hourly', 'pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone,us_aqi,european_aqi');
  url.searchParams.set('timezone', 'Asia/Kolkata');

  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(12000) });
    const data = await resp.json();
    if (!resp.ok || !data?.hourly) {
      return {
        available: false,
        date: dateStr,
        source: 'Open-Meteo CAMS Air Quality',
        dataType: 'modelled_estimate',
        reason: data?.reason || `HTTP ${resp.status}`
      };
    }

    const h = data.hourly;
    const meanValid = (arr) => {
      const vals = (arr || []).filter(v => typeof v === 'number' && Number.isFinite(v));
      if (!vals.length) return null;
      return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
    };

    const pm2_5 = meanValid(h.pm2_5);
    const pm10 = meanValid(h.pm10);
    const co = meanValid(h.carbon_monoxide);
    const no2 = meanValid(h.nitrogen_dioxide);
    const so2 = meanValid(h.sulphur_dioxide);
    const o3 = meanValid(h.ozone);
    const usAqiNumeric = meanValid(h.us_aqi);
    const europeanAqi = meanValid(h.european_aqi);

    const anyAvailable = [pm2_5, pm10, co, no2, so2, o3, usAqiNumeric].some(v => v !== null);
    const result = {
      available: anyAvailable,
      date: dateStr,
      pm2_5,
      pm10,
      co,
      no2,
      so2,
      o3,
      usAqiNumeric,
      europeanAqi,
      usEpaIndex: null,
      ukDefraIndex: null,
      indianCpcbAqiAvailable: false,
      source: 'Open-Meteo CAMS (reanalysis/modelled)',
      dataType: 'modelled_estimate',
      note: anyAvailable
        ? 'Daily mean of hourly CAMS modelled concentrations (µg/m³) & US AQI (0–500 scale), not CPCB ground-monitoring data.'
        : 'Historical CAMS air-quality observations unavailable for this date (typically pre-August 2022); missing values kept as null.'
    };
    cache.set(cacheKey, result, 24 * 60 * 60 * 1000, true);
    return result;
  } catch (err) {
    return {
      available: false,
      date: dateStr,
      source: 'Open-Meteo CAMS Air Quality',
      dataType: 'modelled_estimate',
      reason: err.message
    };
  }
}

module.exports = {
  parseWeatherApiAirQuality,
  fetchHistoricalAirQualityCams,
  US_EPA_LABELS,
  getUkDefraBand
};
