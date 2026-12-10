/**
 * Numerical Methods Service:
 * - Moving averages (without replacing missing observations with 0)
 * - Pearson correlation with sample-size & zero-variance guards
 * - Temperature anomaly with documented reference baseline
 * - Guarded percentage change (only for ratio-scale metrics with baseline > 0)
 * - Daily, Monthly, and Yearly temperature statistics
 * - Official IMD terrain-aware heatwave-day identification (plains, coastal, hilly)
 */

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function mean(arr) {
  const valid = (arr || []).filter(isNum);
  if (!valid.length) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function stdDev(arr) {
  const valid = (arr || []).filter(isNum);
  if (valid.length < 2) return null;
  const m = valid.reduce((a, b) => a + b, 0) / valid.length;
  const variance = valid.reduce((acc, x) => acc + (x - m) ** 2, 0) / (valid.length - 1);
  return Math.sqrt(variance);
}

/**
 * Simple trailing moving average over `windowSize` observations.
 * Skips missing/null points inside the window; returns null if zero valid points exist in window.
 */
function movingAverage(values, windowSize = 7) {
  const w = Math.max(1, Math.floor(windowSize));
  return (values || []).map((_, idx) => {
    const start = Math.max(0, idx - w + 1);
    const slice = values.slice(start, idx + 1).filter(isNum);
    if (!slice.length) return null;
    return Number((slice.reduce((a, b) => a + b, 0) / slice.length).toFixed(3));
  });
}

/**
 * Regularized incomplete beta / student-t two-sided p-value approximation.
 * Uses numerical integration (Simpson's rule) of Student-t PDF for exact small-N p-values.
 */
function tDistributionTwoTailedP(tAbs, df) {
  if (!Number.isFinite(tAbs) || !Number.isFinite(df) || df <= 0) return null;
  if (tAbs === 0) return 1;
  // Normal approximation for large df >= 120
  if (df >= 120) {
    const z = tAbs;
    const t = 1 / (1 + 0.2316419 * z);
    const d = 0.3989423 * Math.exp((-z * z) / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return Math.max(0, Math.min(1, Number((2 * p).toFixed(6))));
  }
  // Log-gamma via Lanczos approximation
  function logGamma(z) {
    const g = 7;
    const c = [
      0.99999999999980993, 676.5203681218851, -1259.1392167224028,
      771.32342877765313, -176.61502916214059, 12.507343278686905,
      -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
    ];
    if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
    z -= 1;
    let x = c[0];
    for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
    const t = z + g + 0.5;
    return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
  }
  const coef = Math.exp(logGamma((df + 1) / 2) - logGamma(df / 2)) / Math.sqrt(df * Math.PI);
  const pdf = (u) => coef * Math.pow(1 + (u * u) / df, -(df + 1) / 2);
  // Integrate from 0 to tAbs using composite Simpson's rule, then 1 - 2*integral
  const steps = 200;
  const h = tAbs / steps;
  let sum = pdf(0) + pdf(tAbs);
  for (let i = 1; i < steps; i++) {
    sum += (i % 2 === 0 ? 2 : 4) * pdf(i * h);
  }
  const cdfHalf = (h / 3) * sum;
  return Math.max(0, Math.min(1, Number((1 - 2 * cdfHalf).toFixed(6))));
}

/**
 * Pearson correlation coefficient with strict pairwise alignment and sample-size checks.
 */
function pearsonCorrelation(xArr, yArr, minSamples = 3) {
  if (!Array.isArray(xArr) || !Array.isArray(yArr) || xArr.length !== yArr.length) {
    return { available: false, reason: 'Input series lengths do not match.', n: 0, missingPairs: 0 };
  }

  const pairs = [];
  let missingPairs = 0;
  for (let i = 0; i < xArr.length; i++) {
    if (isNum(xArr[i]) && isNum(yArr[i])) {
      pairs.push([xArr[i], yArr[i]]);
    } else {
      missingPairs++;
    }
  }

  const n = pairs.length;
  if (n < minSamples) {
    return {
      available: false,
      reason: `Insufficient aligned observations (n=${n}, minimum required=${minSamples}).`,
      n,
      missingPairs
    };
  }

  const meanX = pairs.reduce((s, p) => s + p[0], 0) / n;
  const meanY = pairs.reduce((s, p) => s + p[1], 0) / n;

  let num = 0;
  let denX = 0;
  let denY = 0;
  for (const [x, y] of pairs) {
    const dx = x - meanX;
    const dy = y - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }

  if (denX === 0 || denY === 0) {
    return {
      available: false,
      reason: 'Zero variance in one or both variables; Pearson correlation is undefined.',
      n,
      missingPairs
    };
  }

  const r = Math.max(-1, Math.min(1, num / Math.sqrt(denX * denY)));
  const r2 = r * r;
  const df = n - 2;
  const tStat = Math.abs(r) >= 1 ? Infinity : r * Math.sqrt(df / (1 - r2));
  const pValue = Number.isFinite(tStat) ? tDistributionTwoTailedP(Math.abs(tStat), df) : 0;

  const absR = Math.abs(r);
  const strengthLabel = absR >= 0.7 ? 'Strong' : absR >= 0.4 ? 'Moderate' : absR >= 0.2 ? 'Weak' : 'Very weak / negligible';

  return {
    available: true,
    n,
    missingPairs,
    r: Number(r.toFixed(4)),
    rSquared: Number(r2.toFixed(4)),
    tStatistic: Number.isFinite(tStat) ? Number(tStat.toFixed(4)) : null,
    pValue,
    strengthLabel,
    direction: r > 0 ? 'positive' : r < 0 ? 'negative' : 'none',
    note: 'Correlation measures linear association only and does not imply causation.'
  };
}

/**
 * Temperature anomaly = observed temperature minus documented reference baseline mean.
 */
function calculateTemperatureAnomaly(observedTempC, baselineTemps, referencePeriodLabel) {
  if (!isNum(observedTempC)) {
    return { available: false, reason: 'Observed temperature unavailable.' };
  }
  const valid = (baselineTemps || []).filter(isNum);
  if (!valid.length) {
    return { available: false, reason: 'No valid historical baseline temperatures available.' };
  }
  const baselineMeanC = valid.reduce((a, b) => a + b, 0) / valid.length;
  const anomalyC = observedTempC - baselineMeanC;
  return {
    available: true,
    observedTempC: Number(observedTempC.toFixed(2)),
    baselineMeanC: Number(baselineMeanC.toFixed(2)),
    anomalyC: Number(anomalyC.toFixed(2)),
    sampleSize: valid.length,
    referencePeriod: referencePeriodLabel
  };
}

/**
 * Guarded percentage change: returns null if missing, non-positive baseline, or interval scale.
 */
function percentChange(currentVal, baselineVal, { allowNonPositiveBaseline = false, scale = 'ratio' } = {}) {
  if (!isNum(currentVal) || !isNum(baselineVal)) return null;
  if (scale === 'celsius_interval') {
    // Percentage change on Celsius is avoided because 0 °C is an arbitrary interval zero.
    return null;
  }
  if (baselineVal === 0 || (!allowNonPositiveBaseline && baselineVal < 0)) {
    return null;
  }
  return Number((((currentVal - baselineVal) / baselineVal) * 100).toFixed(2));
}

/**
 * Compute daily (range), monthly, and yearly temperature summaries from daily weather records.
 * Each record: { date: 'YYYY-MM-DD', maxTempC, minTempC, meanTempC, humidityPct, precipitationMm }
 */
function computeTemperatureStatistics(dailyRecords) {
  const validDays = (dailyRecords || []).filter(d => d && d.date);
  const daily = validDays.map(d => {
    const rangeC = isNum(d.maxTempC) && isNum(d.minTempC) ? Number((d.maxTempC - d.minTempC).toFixed(2)) : null;
    return {
      date: d.date,
      maxTempC: isNum(d.maxTempC) ? Number(d.maxTempC.toFixed(2)) : null,
      minTempC: isNum(d.minTempC) ? Number(d.minTempC.toFixed(2)) : null,
      meanTempC: isNum(d.meanTempC) ? Number(d.meanTempC.toFixed(2)) : null,
      rangeC
    };
  });

  const groupStats = (items, keyFn) => {
    const map = new Map();
    for (const item of items) {
      const k = keyFn(item);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(item);
    }
    const out = [];
    for (const [period, rows] of map.entries()) {
      const maxs = rows.map(r => r.maxTempC).filter(isNum);
      const mins = rows.map(r => r.minTempC).filter(isNum);
      const means = rows.map(r => r.meanTempC).filter(isNum);
      out.push({
        period,
        observedDays: rows.length,
        avgMaxTempC: maxs.length ? Number((maxs.reduce((a, b) => a + b, 0) / maxs.length).toFixed(2)) : null,
        avgMinTempC: mins.length ? Number((mins.reduce((a, b) => a + b, 0) / mins.length).toFixed(2)) : null,
        avgMeanTempC: means.length ? Number((means.reduce((a, b) => a + b, 0) / means.length).toFixed(2)) : null,
        highestMaxTempC: maxs.length ? Number(Math.max(...maxs).toFixed(2)) : null,
        lowestMinTempC: mins.length ? Number(Math.min(...mins).toFixed(2)) : null
      });
    }
    return out.sort((a, b) => a.period.localeCompare(b.period));
  };

  return {
    daily,
    monthly: groupStats(daily, d => d.date.slice(0, 7)),
    yearly: groupStats(daily, d => d.date.slice(0, 4))
  };
}

/**
 * Identify heatwave days using official IMD terrain-specific thresholds and climatological normal.
 * - Plains: Tmax >= 40°C AND departure >= 4.5°C (HW), >= 6.5°C (Severe HW); or Tmax >= 45°C (HW) / >= 47°C (Severe).
 * - Coastal: Tmax >= 37°C AND departure >= 4.5°C (HW), >= 6.5°C (Severe HW).
 * - Hilly: Tmax >= 30°C AND departure >= 4.5°C (HW), >= 6.5°C (Severe HW).
 *
 * Clearly marks results as independently derived from ERA5 reanalysis + IMD criteria,
 * separate from supplied official IMD annual heatwave-day counts.
 */
function identifyImdHeatwaveDays(dailyRecords, normalMaxByMonthDay, terrainInfo) {
  const terrain = terrainInfo?.terrain || 'unknown';
  const thresholds = {
    plains: { baseMinTemp: 40, absoluteHw: 45, absoluteSevere: 47 },
    coastal: { baseMinTemp: 37, absoluteHw: null, absoluteSevere: null },
    hilly: { baseMinTemp: 30, absoluteHw: null, absoluteSevere: null }
  };

  if (!thresholds[terrain] || !normalMaxByMonthDay || normalMaxByMonthDay.size === 0) {
    return {
      available: false,
      reason: 'Terrain classification or climatological normal baseline is unavailable; cannot compute official IMD heatwave criteria.',
      terrain
    };
  }

  const rule = thresholds[terrain];
  const classifiedDays = [];
  for (const d of (dailyRecords || [])) {
    if (!d?.date || !isNum(d.maxTempC)) continue;
    const md = d.date.slice(5, 10);
    const normalMax = normalMaxByMonthDay.get(md) ?? null;
    const departure = isNum(normalMax) ? Number((d.maxTempC - normalMax).toFixed(2)) : null;

    let category = 'Normal';
    let isHeatwave = false;

    if (rule.absoluteSevere !== null && d.maxTempC >= rule.absoluteSevere) {
      category = 'Severe Heat Wave (Absolute >=47°C)';
      isHeatwave = true;
    } else if (rule.absoluteHw !== null && d.maxTempC >= rule.absoluteHw) {
      category = 'Heat Wave (Absolute >=45°C)';
      isHeatwave = true;
    } else if (d.maxTempC >= rule.baseMinTemp && departure !== null) {
      if (departure >= 6.5) {
        category = 'Severe Heat Wave (Departure >=6.5°C)';
        isHeatwave = true;
      } else if (departure >= 4.5) {
        category = 'Heat Wave (Departure >=4.5°C)';
        isHeatwave = true;
      }
    }

    classifiedDays.push({
      date: d.date,
      maxTempC: Number(d.maxTempC.toFixed(2)),
      normalMaxC: isNum(normalMax) ? Number(normalMax.toFixed(2)) : null,
      departureC: departure,
      isHeatwave,
      category
    });
  }

  // Consecutive heatwave spells
  const spells = [];
  let currentSpell = null;
  for (const day of classifiedDays) {
    if (day.isHeatwave) {
      if (!currentSpell) {
        currentSpell = { startDate: day.date, endDate: day.date, durationDays: 1, peakMaxTempC: day.maxTempC };
      } else {
        const prev = new Date(`${currentSpell.endDate}T00:00:00Z`);
        const curr = new Date(`${day.date}T00:00:00Z`);
        if ((curr - prev) === 86400000) {
          currentSpell.endDate = day.date;
          currentSpell.durationDays += 1;
          currentSpell.peakMaxTempC = Math.max(currentSpell.peakMaxTempC, day.maxTempC);
        } else {
          spells.push(currentSpell);
          currentSpell = { startDate: day.date, endDate: day.date, durationDays: 1, peakMaxTempC: day.maxTempC };
        }
      }
    } else if (currentSpell) {
      spells.push(currentSpell);
      currentSpell = null;
    }
  }
  if (currentSpell) spells.push(currentSpell);

  const byYear = {};
  const byMonth = {};
  for (const day of classifiedDays) {
    const yr = day.date.slice(0, 4);
    const ym = day.date.slice(0, 7);
    byYear[yr] = (byYear[yr] || 0) + (day.isHeatwave ? 1 : 0);
    byMonth[ym] = (byMonth[ym] || 0) + (day.isHeatwave ? 1 : 0);
  }

  const totalHeatwaveDays = classifiedDays.filter(d => d.isHeatwave).length;
  const avgSpellDurationDays = spells.length
    ? Number((spells.reduce((s, sp) => s + sp.durationDays, 0) / spells.length).toFixed(2))
    : 0;

  return {
    available: true,
    classificationType: 'Independently derived (ERA5 reanalysis daily Tmax + IMD threshold criteria) — distinct from supplied official IMD annual counts',
    terrain,
    terrainNote: terrainInfo?.note || null,
    criteriaUsed: terrain === 'plains'
      ? 'Plains: Tmax >= 40°C & departure >= +4.5°C (Severe >= +6.5°C), or absolute Tmax >= 45°C (Severe >= 47°C)'
      : terrain === 'coastal'
        ? 'Coastal: Tmax >= 37°C & departure >= +4.5°C (Severe >= +6.5°C)'
        : 'Hilly: Tmax >= 30°C & departure >= +4.5°C (Severe >= +6.5°C)',
    totalObservedDays: classifiedDays.length,
    totalHeatwaveDays,
    annualFrequency: Object.entries(byYear).map(([year, days]) => ({ year: Number(year), heatwaveDays: days })),
    monthlyFrequency: Object.entries(byMonth).map(([month, days]) => ({ month, heatwaveDays: days })),
    consecutiveSpells: spells,
    spellCount: spells.length,
    averageSpellDurationDays: avgSpellDurationDays
  };
}

module.exports = {
  isNum,
  mean,
  stdDev,
  movingAverage,
  pearsonCorrelation,
  calculateTemperatureAnomaly,
  percentChange,
  computeTemperatureStatistics,
  identifyImdHeatwaveDays
};
