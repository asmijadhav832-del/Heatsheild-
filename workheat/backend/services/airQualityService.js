/**
 * Air Quality Service:
 * - Primary: Open-Meteo Air Quality API (CAMS global modelled estimates, no API key required).
 * - Optional fallback/supplementary parser: WeatherAPI/CAMS `air_quality` block.
 * - Explicitly distinguishes CAMS modelled estimates from direct CPCB ground-monitoring readings.
 * - Preserves missing observations as null (never replaces missing historical data with 0).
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

function classifyUsAqi(usAqi) {
  if (!Number.isFinite(usAqi)) return null;
  if (usAqi <= 50) return 'Good';
  if (usAqi <= 100) return 'Moderate';
  if (usAqi <= 150) return 'Unhealthy for Sensitive Groups';
  if (usAqi <= 200) return 'Unhealthy';
  if (usAqi <= 300) return 'Very Unhealthy';
  return 'Hazardous';
}

function numOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(2)) : null;
}

/**
 * Fetch current/live air quality from Open-Meteo Air Quality API (no key required).
 */
async function fetchLiveAirQualityOpenMeteo(lat, lon) {
  const cacheKey = `om_live_aqi:${Number(lat).toFixed(3)},${Number(lon).toFixed(3)}`;
  const cached = cache.get(cacheKey, false);
  if (cached) return cached;

  const url = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lon));
  url.searchParams.set('current', 'us_aqi,european_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,sulphur_dioxide,carbon_monoxide');
  url.searchParams.set('timezone', 'Asia/Kolkata');

  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(10000) });
    const data = await resp.json();
    if (!resp.ok || !data?.current) {
      return {
        available: false,
        source: 'Open-Meteo CAMS Air Quality',
        dataType: 'modelled_estimate',
        note: data?.reason || `Air quality service returned HTTP ${resp.status}.`
      };
    }

    const c = data.current;
    const usAqi = numOrNull(c.us_aqi);
    const out = {
      available: [usAqi, c.pm2_5, c.pm10].some(v => typeof v === 'number' && Number.isFinite(v)),
      usAqi: usAqi !== null ? Math.round(usAqi) : null,
      usAqiCategory: classifyUsAqi(usAqi),
      europeanAqi: numOrNull(c.european_aqi) !== null ? Math.round(c.european_aqi) : null,
      pm2_5: numOrNull(c.pm2_5),
      pm10: numOrNull(c.pm10),
      o3: numOrNull(c.ozone),
      no2: numOrNull(c.nitrogen_dioxide),
      so2: numOrNull(c.sulphur_dioxide),
      co: numOrNull(c.carbon_monoxide),
      observationTime: c.time || null,
      source: 'Open-Meteo CAMS Air Quality',
      dataType: 'modelled_estimate',
      distinctionNote: 'Modelled Copernicus Atmosphere Monitoring Service (CAMS) estimate via Open-Meteo — not a direct CPCB ground-monitoring station reading.'
    };
    cache.set(cacheKey, out, 15 * 60 * 1000, false);
    return out;
  } catch (err) {
    return {
      available: false,
      source: 'Open-Meteo CAMS Air Quality',
      dataType: 'modelled_estimate',
      note: `Air quality request failed: ${err.message}`
    };
  }
}

/**
 * Retrieve historical air quality for a single date from Open-Meteo CAMS Air Quality API.
 * Coverage starts around August 2022; earlier dates return null without substituting zeros.
 */
async function fetchHistoricalAirQualityCams(lat, lon, dateStr) {
  const cacheKey = `om_aqi_v3:${Number(lat).toFixed(3)},${Number(lon).toFixed(3)}:${dateStr}`;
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
        usAqi: null,
        europeanAqi: null,
        pm2_5: null,
        pm10: null,
        source: 'Open-Meteo CAMS Air Quality',
        dataType: 'modelled_estimate',
        reason: data?.reason || `HTTP ${resp.status}`
      };
    }

    const h = data.hourly;
    const meanValid = (arr) => {
      const vals = (arr || []).filter(v => typeof v === 'number' && Number.isFinite(v));
      if (!vals.length) return null;
      return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1));
    };

    const pm2_5 = meanValid(h.pm2_5);
    const pm10 = meanValid(h.pm10);
    const usAqiRaw = meanValid(h.us_aqi);
    const usAqi = usAqiRaw !== null ? Math.round(usAqiRaw) : null;
    const europeanAqiRaw = meanValid(h.european_aqi);
    const europeanAqi = europeanAqiRaw !== null ? Math.round(europeanAqiRaw) : null;
    const co = meanValid(h.carbon_monoxide);
    const no2 = meanValid(h.nitrogen_dioxide);
    const so2 = meanValid(h.sulphur_dioxide);
    const o3 = meanValid(h.ozone);

    const anyAvailable = [usAqi, europeanAqi, pm2_5, pm10].some(v => v !== null);
    const result = {
      available: anyAvailable,
      date: dateStr,
      usAqi,
      usAqiCategory: classifyUsAqi(usAqi),
      europeanAqi,
      pm2_5,
      pm10,
      co,
      no2,
      so2,
      o3,
      source: 'Open-Meteo CAMS Air Quality',
      dataType: 'modelled_estimate',
      note: anyAvailable
        ? 'Daily mean of hourly CAMS modelled US AQI & pollutants (not CPCB ground-station monitoring).'
        : 'Historical CAMS air-quality data unavailable for this date (Open-Meteo CAMS archive begins ~August 2022); kept as unavailable.'
    };
    cache.set(cacheKey, result, 7 * 24 * 60 * 60 * 1000, true);
    return result;
  } catch (err) {
    return {
      available: false,
      date: dateStr,
      usAqi: null,
      europeanAqi: null,
      pm2_5: null,
      pm10: null,
      source: 'Open-Meteo CAMS Air Quality',
      dataType: 'modelled_estimate',
      reason: err.message
    };
  }
}

function parseWeatherApiAirQuality(aq, observationTime = null) {
  if (!aq || typeof aq !== 'object') {
    return { available: false, source: 'WeatherAPI/CAMS', dataType: 'modelled_estimate' };
  }
  const usEpaIndex = numOrNull(aq['us-epa-index']);
  const gbDefraIndex = numOrNull(aq['gb-defra-index']);
  const usInfo = usEpaIndex ? US_EPA_LABELS[Math.round(usEpaIndex)] || null : null;
  const ukInfo = gbDefraIndex ? getUkDefraBand(Math.round(gbDefraIndex)) : null;
  return {
    available: true,
    pm2_5: numOrNull(aq.pm2_5),
    pm10: numOrNull(aq.pm10),
    co: numOrNull(aq.co),
    o3: numOrNull(aq.o3),
    no2: numOrNull(aq.no2),
    so2: numOrNull(aq.so2),
    usEpaIndex: usEpaIndex !== null ? Math.round(usEpaIndex) : null,
    usEpaCategory: usInfo ? usInfo.label : null,
    ukDefraIndex: gbDefraIndex !== null ? Math.round(gbDefraIndex) : null,
    ukDefraCategory: ukInfo ? ukInfo.label : null,
    observationTime,
    source: 'WeatherAPI/CAMS (optional fallback)',
    dataType: 'modelled_estimate',
    distinctionNote: 'Modelled CAMS estimate via WeatherAPI — not a direct CPCB ground-station reading.'
  };
}

module.exports = {
  fetchLiveAirQualityOpenMeteo,
  fetchHistoricalAirQualityCams,
  parseWeatherApiAirQuality,
  classifyUsAqi,
  US_EPA_LABELS,
  getUkDefraBand
};
