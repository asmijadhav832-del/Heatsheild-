/**
 * Historical Weather & AQI Comparison Service (2021–2025 via Open-Meteo):
 * - Compares the selected month & day across 2021, 2022, 2023, 2024, and 2025.
 * - Uses Open-Meteo Historical Archive (ERA5 reanalysis) for temperature & humidity (no API key required).
 * - Uses Open-Meteo Air Quality API (CAMS modelled estimates) for historical AQI where available
 *   (coverage begins ~August 2022; earlier dates are honestly shown as unavailable/null).
 * - Handles leap-year dates (e.g., 29 February) accurately: non-leap years do not have Feb 29 and are marked unavailable.
 * - Clearly distinguishes reanalysis/modelled estimates from direct physical weather-station observations.
 */
const cache = require('./cacheService');
const { getLiveWeather, describeWmoCode } = require('./weatherService');
const { fetchHistoricalAirQualityCams } = require('./airQualityService');
const { isNum, mean } = require('./numericalMethodsService');

function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
}

/**
 * Resolve exact calendar date for `year` and `monthDay` (MM-DD).
 * For 02-29 in non-leap years, returns exists:false rather than substituting Feb 28.
 */
function resolveCalendarDateForYear(year, monthDay) {
  const [mStr, dStr] = monthDay.split('-');
  const m = Number(mStr);
  const d = Number(dStr);
  if (m === 2 && d === 29 && !isLeapYear(year)) {
    return {
      exists: false,
      date: null,
      reason: `29 February does not exist in non-leap year ${year}.`
    };
  }
  return {
    exists: true,
    date: `${year}-${mStr}-${dStr}`,
    reason: null
  };
}

/**
 * Retrieve single-day historical weather from Open-Meteo Archive (ERA5 reanalysis).
 */
async function fetchOpenMeteoArchiveDay(lat, lon, dateStr) {
  const cacheKey = `om_day_v3:${Number(lat).toFixed(3)},${Number(lon).toFixed(3)}:${dateStr}`;
  const cached = cache.get(cacheKey, true);
  if (cached) return cached;

  const url = new URL('https://archive-api.open-meteo.com/v1/archive');
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lon));
  url.searchParams.set('start_date', dateStr);
  url.searchParams.set('end_date', dateStr);
  url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min,temperature_2m_mean,relative_humidity_2m_mean,precipitation_sum,wind_speed_10m_max,weather_code');
  url.searchParams.set('timezone', 'Asia/Kolkata');

  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(15000) });
    const data = await resp.json();
    if (!resp.ok || !data?.daily?.time?.length) {
      return {
        available: false,
        date: dateStr,
        unavailableReason: data?.reason || `Open-Meteo archive returned HTTP ${resp.status}`,
        source: 'Open-Meteo Historical Archive (ERA5 reanalysis)'
      };
    }

    const d = data.daily;
    const maxTempC = isNum(d.temperature_2m_max?.[0]) ? Number(d.temperature_2m_max[0].toFixed(1)) : null;
    const minTempC = isNum(d.temperature_2m_min?.[0]) ? Number(d.temperature_2m_min[0].toFixed(1)) : null;
    const avgTempC = isNum(d.temperature_2m_mean?.[0]) ? Number(d.temperature_2m_mean[0].toFixed(1)) : null;
    const humidityPct = isNum(d.relative_humidity_2m_mean?.[0]) ? Number(d.relative_humidity_2m_mean[0].toFixed(1)) : null;
    const rainfallMm = isNum(d.precipitation_sum?.[0]) ? Number(d.precipitation_sum[0].toFixed(2)) : null;
    const windMaxKph = isNum(d.wind_speed_10m_max?.[0]) ? Number(d.wind_speed_10m_max[0].toFixed(1)) : null;
    const condition = d.weather_code?.[0] !== undefined ? describeWmoCode(d.weather_code[0]) : null;

    const available = isNum(maxTempC) || isNum(minTempC) || isNum(avgTempC);
    const out = {
      available,
      date: dateStr,
      maxTempC,
      minTempC,
      avgTempC,
      humidityPct,
      rainfallMm,
      windMaxKph,
      condition,
      source: 'Open-Meteo Historical Archive (ERA5 reanalysis)',
      dataType: 'reanalysis_estimate',
      unavailableReason: available ? null : 'ERA5 reanalysis values not yet published for this date.'
    };
    if (available) {
      cache.set(cacheKey, out, 30 * 24 * 60 * 60 * 1000, true);
    }
    return out;
  } catch (err) {
    return {
      available: false,
      date: dateStr,
      unavailableReason: `Open-Meteo archive request failed: ${err.message}`,
      source: 'Open-Meteo Historical Archive (ERA5 reanalysis)'
    };
  }
}

/**
 * Compare the selected month & day across 2021, 2022, 2023, 2024, and 2025
 * for Temperature (Max & Min), Humidity, and AQI via Open-Meteo.
 */
async function getHistoricalComparison2021To2025(lat, lon, selectedDateStr, locationMeta = {}) {
  const retrievedAt = new Date().toISOString();
  const todayIso = new Date().toISOString().slice(0, 10);
  const monthDay = selectedDateStr.slice(5, 10);
  const targetYears = [2021, 2022, 2023, 2024, 2025];

  const locationLabel = locationMeta.state || 'Selected location';

  // Fetch current live weather alongside the 5-year historical comparison
  let currentWeather = null;
  let currentWeatherError = null;
  try {
    currentWeather = await getLiveWeather(lat, lon, locationLabel);
  } catch (err) {
    currentWeatherError = err.message;
  }

  const yearRecords = await Promise.all(targetYears.map(async (yr) => {
    const cal = resolveCalendarDateForYear(yr, monthDay);
    if (!cal.exists) {
      return {
        year: yr,
        date: null,
        calendarDateExists: false,
        available: false,
        maxTempC: null,
        minTempC: null,
        avgTempC: null,
        humidityPct: null,
        rainfallMm: null,
        windMaxKph: null,
        condition: null,
        weatherSource: 'N/A (non-leap year)',
        aqiAvailable: false,
        usAqi: null,
        europeanAqi: null,
        pm2_5: null,
        pm10: null,
        aqiSource: 'N/A (non-leap year)',
        unavailableReason: cal.reason
      };
    }

    if (cal.date > todayIso) {
      return {
        year: yr,
        date: cal.date,
        calendarDateExists: true,
        available: false,
        maxTempC: null,
        minTempC: null,
        avgTempC: null,
        humidityPct: null,
        aqiAvailable: false,
        usAqi: null,
        pm2_5: null,
        pm10: null,
        weatherSource: 'Open-Meteo Historical Archive (ERA5 reanalysis)',
        aqiSource: 'Open-Meteo CAMS Air Quality',
        unavailableReason: 'Future calendar date has not occurred yet.'
      };
    }

    const [wx, aq] = await Promise.all([
      fetchOpenMeteoArchiveDay(lat, lon, cal.date),
      fetchHistoricalAirQualityCams(lat, lon, cal.date)
    ]);

    return {
      year: yr,
      date: cal.date,
      calendarDateExists: true,
      available: Boolean(wx.available),
      maxTempC: wx.available ? wx.maxTempC : null,
      minTempC: wx.available ? wx.minTempC : null,
      avgTempC: wx.available ? wx.avgTempC : null,
      humidityPct: wx.available ? wx.humidityPct : null,
      rainfallMm: wx.available ? wx.rainfallMm : null,
      windMaxKph: wx.available ? wx.windMaxKph : null,
      condition: wx.available ? wx.condition : null,
      weatherSource: wx.source,
      weatherDataType: wx.dataType || 'reanalysis_estimate',
      aqiAvailable: Boolean(aq.available),
      usAqi: aq.available ? aq.usAqi : null,
      usAqiCategory: aq.available ? aq.usAqiCategory : null,
      europeanAqi: aq.available ? aq.europeanAqi : null,
      pm2_5: aq.available ? aq.pm2_5 : null,
      pm10: aq.available ? aq.pm10 : null,
      aqiSource: aq.source,
      aqiNote: aq.note || aq.reason || null,
      unavailableReason: wx.available ? null : wx.unavailableReason
    };
  }));

  const validWeatherRows = yearRecords.filter(r => r.available);
  const validMaxRows = validWeatherRows.filter(r => isNum(r.maxTempC));
  const validMinRows = validWeatherRows.filter(r => isNum(r.minTempC));
  const validAvgRows = validWeatherRows.filter(r => isNum(r.avgTempC));
  const validHumRows = validWeatherRows.filter(r => isNum(r.humidityPct));
  const validAqiRows = yearRecords.filter(r => r.aqiAvailable && isNum(r.usAqi));

  const hottestRecord = validMaxRows.length ? [...validMaxRows].sort((a, b) => b.maxTempC - a.maxTempC)[0] : null;
  const coldestRecord = validMinRows.length ? [...validMinRows].sort((a, b) => a.minTempC - b.minTempC)[0] : null;
  const highestMinRecord = validMinRows.length ? [...validMinRows].sort((a, b) => b.minTempC - a.minTempC)[0] : null;
  const highestHumRecord = validHumRows.length ? [...validHumRows].sort((a, b) => b.humidityPct - a.humidityPct)[0] : null;
  const peakAqiRecord = validAqiRows.length ? [...validAqiRows].sort((a, b) => b.usAqi - a.usAqi)[0] : null;

  const histAvgTempC = validAvgRows.length ? Number(mean(validAvgRows.map(r => r.avgTempC)).toFixed(1)) : null;
  const histAvgHumPct = validHumRows.length ? Number(mean(validHumRows.map(r => r.humidityPct)).toFixed(1)) : null;
  const currentTempC = currentWeather?.temperatureC ?? null;
  const tempDeviationC = (isNum(currentTempC) && isNum(histAvgTempC))
    ? Number((currentTempC - histAvgTempC).toFixed(1))
    : null;

  const unavailableWeatherYears = yearRecords.filter(r => !r.available).map(r => ({
    year: r.year,
    date: r.date,
    reason: r.unavailableReason
  }));
  const unavailableAqiYears = yearRecords.filter(r => !r.aqiAvailable).map(r => ({
    year: r.year,
    date: r.date,
    reason: r.unavailableReason || r.aqiNote
  }));

  return {
    location: locationMeta,
    selectedDate: selectedDateStr,
    monthDay,
    retrievedAt,
    provider: 'Open-Meteo (ERA5 Reanalysis + CAMS Air Quality)',
    reanalysisDistinctionNote: 'Historical weather values are Open-Meteo ERA5 gridded reanalysis estimates (not direct physical weather-station observations). Historical AQI values are Open-Meteo CAMS modelled estimates (available from ~August 2022 onwards; earlier years are honestly marked unavailable).',
    years: yearRecords,
    availability: {
      weatherAvailableYears: validWeatherRows.map(r => r.year),
      weatherUnavailableYears: unavailableWeatherYears,
      aqiAvailableYears: validAqiRows.map(r => r.year),
      aqiUnavailableYears: unavailableAqiYears
    },
    summary: {
      hottestYear: hottestRecord ? { year: hottestRecord.year, maxTempC: hottestRecord.maxTempC, date: hottestRecord.date } : null,
      coldestYear: coldestRecord ? { year: coldestRecord.year, minTempC: coldestRecord.minTempC, date: coldestRecord.date } : null,
      highestMaxTempC: hottestRecord ? hottestRecord.maxTempC : null,
      highestMinTemp: highestMinRecord ? { year: highestMinRecord.year, minTempC: highestMinRecord.minTempC, date: highestMinRecord.date } : null,
      highestHumidity: highestHumRecord ? { year: highestHumRecord.year, humidityPct: highestHumRecord.humidityPct, date: highestHumRecord.date } : null,
      historicalAverageTempC: histAvgTempC,
      historicalAverageHumidityPct: histAvgHumPct,
      currentTempC,
      currentTempTimestamp: currentWeather?.lastUpdated || null,
      currentWeatherError,
      tempDeviationFromHistoricalAvgC: tempDeviationC,
      availableAqiComparison: {
        availableYearsCount: validAqiRows.length,
        availableYears: validAqiRows.map(r => r.year),
        peakUsAqi: peakAqiRecord ? { year: peakAqiRecord.year, usAqi: peakAqiRecord.usAqi, category: peakAqiRecord.usAqiCategory, pm2_5: peakAqiRecord.pm2_5 } : null,
        meanUsAqi: validAqiRows.length ? Math.round(mean(validAqiRows.map(r => r.usAqi))) : null
      }
    }
  };
}

module.exports = {
  isLeapYear,
  resolveCalendarDateForYear,
  fetchOpenMeteoArchiveDay,
  getHistoricalComparison2021To2025
};
