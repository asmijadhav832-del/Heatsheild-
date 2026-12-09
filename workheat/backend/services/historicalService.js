/**
 * Historical Weather Comparison Service (2021–2025 + Current Year via WeatherAPI):
 * - Uses WeatherAPI History API (`history.json`) for historical calendar dates (2021–2025)
 *   and WeatherAPI live/forecast (`getLiveWeather`) when comparing today's weather.
 * - Verifies WeatherAPI subscription access for every requested year.
 * - NEVER fabricates or randomizes historical data when WeatherAPI cannot supply a date;
 *   explicitly lists unavailable years and provider reasons.
 * - Computes statistics strictly across actually available years:
 *   hottest year, coldest year, highest recorded temp, historical average temp/humidity,
 *   current temp, and temperature deviation from historical average.
 */
const cache = require('./cacheService');
const { getLiveWeather, getWeatherApiKey, computeMorningNightFromHourly } = require('./weatherService');
const { isNum, mean } = require('./numericalMethodsService');

function buildDateForYear(year, monthDay) {
  const [mStr, dStr] = monthDay.split('-');
  const m = Number(mStr);
  const d = Number(dStr);
  if (m === 2 && d === 29) {
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
    return { date: `${year}-02-${isLeap ? '29' : '28'}`, leapAdjusted: !isLeap };
  }
  return { date: `${year}-${mStr}-${dStr}`, leapAdjusted: false };
}

/**
 * Call WeatherAPI history.json for a specific coordinate and YYYY-MM-DD date.
 */
async function fetchWeatherApiHistoryDate(lat, lon, dateStr) {
  const key = getWeatherApiKey();
  if (!key || key === 'paste_your_rotated_key_here' || key === 'YOUR_WEATHER_API_KEY') {
    return {
      available: false,
      date: dateStr,
      planLimited: false,
      providerCode: null,
      unavailableReason: 'WeatherAPI key is not configured in backend/.env.'
    };
  }

  const cacheKey = `wapi_hist_v2:${Number(lat).toFixed(3)},${Number(lon).toFixed(3)}:${dateStr}`;
  const cached = cache.get(cacheKey, true);
  if (cached) return cached;

  const url = new URL('https://api.weatherapi.com/v1/history.json');
  url.searchParams.set('key', key);
  url.searchParams.set('q', `${lat},${lon}`);
  url.searchParams.set('dt', dateStr);
  url.searchParams.set('aqi', 'yes');

  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(12000) });
    const data = await resp.json();
    if (!resp.ok) {
      const code = data?.error?.code || null;
      const msg = data?.error?.message || `WeatherAPI returned HTTP ${resp.status}`;
      const result = {
        available: false,
        date: dateStr,
        planLimited: code === 1008 || /limited|upgrade|plan/i.test(msg),
        providerCode: code,
        providerStatus: resp.status,
        unavailableReason: msg,
        source: 'WeatherAPI History API'
      };
      // Cache plan-limited responses briefly so switching dates stays fast
      cache.set(cacheKey, result, 30 * 60 * 1000, false);
      return result;
    }

    const dayObj = data?.forecast?.forecastday?.[0];
    if (!dayObj || !dayObj.day) {
      return {
        available: false,
        date: dateStr,
        planLimited: false,
        unavailableReason: 'WeatherAPI returned an empty forecastday record.',
        source: 'WeatherAPI History API'
      };
    }

    const hours = (dayObj.hour || []).map(h => ({
      time: h.time,
      temperatureC: h.temp_c
    }));
    const morningNight = computeMorningNightFromHourly(hours);

    const out = {
      available: true,
      date: dateStr,
      maxTempC: isNum(dayObj.day.maxtemp_c) ? Number(dayObj.day.maxtemp_c.toFixed(1)) : null,
      minTempC: isNum(dayObj.day.mintemp_c) ? Number(dayObj.day.mintemp_c.toFixed(1)) : null,
      avgTempC: isNum(dayObj.day.avgtemp_c) ? Number(dayObj.day.avgtemp_c.toFixed(1)) : null,
      humidityPct: isNum(dayObj.day.avghumidity) ? Number(dayObj.day.avghumidity.toFixed(1)) : null,
      windMaxKph: isNum(dayObj.day.maxwind_kph) ? Number(dayObj.day.maxwind_kph.toFixed(1)) : null,
      rainfallMm: isNum(dayObj.day.totalprecip_mm) ? Number(dayObj.day.totalprecip_mm.toFixed(2)) : null,
      condition: dayObj.day.condition?.text || null,
      morningTempC: morningNight.morningMeanC,
      nightTempC: morningNight.nightMeanC,
      source: 'WeatherAPI History API'
    };
    cache.set(cacheKey, out, 24 * 60 * 60 * 1000, true);
    return out;
  } catch (err) {
    return {
      available: false,
      date: dateStr,
      planLimited: false,
      unavailableReason: `WeatherAPI history request failed: ${err.message}`,
      source: 'WeatherAPI History API'
    };
  }
}

/**
 * Retrieve 2021–2025 (+ current year when applicable) same-month-day comparison strictly via WeatherAPI.
 */
async function getHistoricalComparison2021To2025(lat, lon, selectedDateStr, locationMeta = {}) {
  const retrievedAt = new Date().toISOString();
  const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const currentYear = Number(todayIso.slice(0, 4));
  const monthDay = selectedDateStr.slice(5, 10);

  const years = [2021, 2022, 2023, 2024, 2025];
  if (currentYear > 2025) {
    const candidate = buildDateForYear(currentYear, monthDay);
    if (candidate.date <= todayIso) {
      years.push(currentYear);
    }
  }

  // Always fetch current weather for the selected location so current temperature & deviation can be shown
  let currentWeather = null;
  let currentWeatherError = null;
  try {
    currentWeather = await getLiveWeather(lat, lon);
  } catch (err) {
    currentWeatherError = err.message;
  }

  const yearRecords = await Promise.all(years.map(async (yr) => {
    const { date, leapAdjusted } = buildDateForYear(yr, monthDay);

    if (date === todayIso && currentWeather) {
      return {
        year: yr,
        date,
        isCurrentDay: true,
        leapAdjusted,
        available: true,
        maxTempC: currentWeather.maxTemperatureC ?? currentWeather.temperatureC,
        minTempC: currentWeather.minTemperatureC ?? currentWeather.temperatureC,
        avgTempC: currentWeather.meanTemperatureC ?? currentWeather.temperatureC,
        currentTempC: currentWeather.temperatureC,
        humidityPct: currentWeather.humidityPercent,
        condition: currentWeather.condition,
        source: 'WeatherAPI Current/Forecast API',
        unavailableReason: null
      };
    }

    if (date > todayIso) {
      return {
        year: yr,
        date,
        isCurrentDay: false,
        leapAdjusted,
        available: false,
        maxTempC: null,
        minTempC: null,
        avgTempC: null,
        humidityPct: null,
        condition: null,
        source: 'WeatherAPI History API',
        unavailableReason: 'Future calendar date has not occurred yet.'
      };
    }

    const hist = await fetchWeatherApiHistoryDate(lat, lon, date);
    return {
      year: yr,
      date,
      isCurrentDay: false,
      leapAdjusted,
      available: Boolean(hist.available),
      maxTempC: hist.available ? hist.maxTempC : null,
      minTempC: hist.available ? hist.minTempC : null,
      avgTempC: hist.available ? hist.avgTempC : null,
      humidityPct: hist.available ? hist.humidityPct : null,
      condition: hist.available ? hist.condition : null,
      source: hist.source || 'WeatherAPI History API',
      planLimited: Boolean(hist.planLimited),
      providerCode: hist.providerCode || null,
      unavailableReason: hist.available ? null : hist.unavailableReason
    };
  }));

  const historicalOnly = yearRecords.filter(r => r.year >= 2021 && r.year <= 2025);
  const availableHistorical = historicalOnly.filter(r => r.available && isNum(r.avgTempC));
  const unavailableHistorical = historicalOnly.filter(r => !r.available);

  const histAvgTempC = availableHistorical.length
    ? Number(mean(availableHistorical.map(r => r.avgTempC)).toFixed(1))
    : null;
  const histAvgMaxTempC = availableHistorical.length && availableHistorical.some(r => isNum(r.maxTempC))
    ? Number(mean(availableHistorical.map(r => r.maxTempC)).toFixed(1))
    : null;
  const histAvgMinTempC = availableHistorical.length && availableHistorical.some(r => isNum(r.minTempC))
    ? Number(mean(availableHistorical.map(r => r.minTempC)).toFixed(1))
    : null;
  const histAvgHumidityPct = availableHistorical.length && availableHistorical.some(r => isNum(r.humidityPct))
    ? Number(mean(availableHistorical.map(r => r.humidityPct)).toFixed(1))
    : null;

  const allAvailableWithTemps = yearRecords.filter(r => r.available && isNum(r.maxTempC) && isNum(r.minTempC));
  const hottestRecord = allAvailableWithTemps.length
    ? [...allAvailableWithTemps].sort((a, b) => b.maxTempC - a.maxTempC)[0]
    : null;
  const coldestRecord = allAvailableWithTemps.length
    ? [...allAvailableWithTemps].sort((a, b) => a.minTempC - b.minTempC)[0]
    : null;

  const currentTempC = currentWeather?.temperatureC ?? null;
  const deviationFromHistAvgC = (isNum(currentTempC) && isNum(histAvgTempC))
    ? Number((currentTempC - histAvgTempC).toFixed(1))
    : null;

  const selectedRecord = yearRecords.find(r => r.date === selectedDateStr) || null;
  const selectedTempDiffFromHistAvgC = (selectedRecord?.available && isNum(selectedRecord.avgTempC) && isNum(histAvgTempC))
    ? Number((selectedRecord.avgTempC - histAvgTempC).toFixed(1))
    : null;

  const planLimitedYears = unavailableHistorical.filter(r => r.planLimited).map(r => r.year);
  const subscriptionStatus = {
    checkedAt: retrievedAt,
    allHistoricalYearsAvailable: unavailableHistorical.length === 0,
    availableYears: yearRecords.filter(r => r.available).map(r => r.year),
    unavailableYears: unavailableHistorical.map(r => ({
      year: r.year,
      date: r.date,
      reason: r.unavailableReason,
      planLimited: Boolean(r.planLimited),
      providerCode: r.providerCode
    })),
    summaryMessage: unavailableHistorical.length === 0
      ? 'All requested historical years (2021–2025) were retrieved from WeatherAPI.'
      : planLimitedYears.length > 0
        ? `WeatherAPI subscription does not permit historical retrieval for year(s): ${unavailableHistorical.map(r => r.year).join(', ')} (${unavailableHistorical[0].unavailableReason}). No fake historical data was generated.`
        : `Historical data unavailable from WeatherAPI for year(s): ${unavailableHistorical.map(r => r.year).join(', ')}.`
  };

  return {
    location: locationMeta,
    selectedDate: selectedDateStr,
    monthDay,
    retrievedAt,
    provider: 'WeatherAPI',
    subscriptionStatus,
    years: yearRecords,
    summary: {
      historicalAverageTempC: histAvgTempC,
      historicalAverageMaxTempC: histAvgMaxTempC,
      historicalAverageMinTempC: histAvgMinTempC,
      historicalAverageHumidityPct: histAvgHumidityPct,
      hottestYear: hottestRecord ? { year: hottestRecord.year, maxTempC: hottestRecord.maxTempC, date: hottestRecord.date } : null,
      coldestYear: coldestRecord ? { year: coldestRecord.year, minTempC: coldestRecord.minTempC, date: coldestRecord.date } : null,
      highestRecordedTempC: hottestRecord ? hottestRecord.maxTempC : null,
      currentTempC,
      currentTempTimestamp: currentWeather?.observationTime || null,
      currentWeatherError,
      tempDeviationFromHistoricalAvgC: deviationFromHistAvgC,
      selectedDateTempDiffFromHistAvgC: selectedTempDiffFromHistAvgC
    }
  };
}

module.exports = {
  buildDateForYear,
  fetchWeatherApiHistoryDate,
  getHistoricalComparison2021To2025
};
