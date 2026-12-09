const test = require('node:test');
const assert = require('node:assert/strict');
const {
  movingAverage,
  pearsonCorrelation,
  calculateTemperatureAnomaly,
  percentChange,
  computeTemperatureStatistics,
  identifyImdHeatwaveDays
} = require('../services/numericalMethodsService');
const { simpleLinearRegression, multipleLinearRegression } = require('../services/regressionService');

test('movingAverage skips missing values without replacing with zero', () => {
  const ma = movingAverage([10, null, 20, 30], 3);
  assert.deepEqual(ma, [10, 10, 15, 25]);
  const allNull = movingAverage([null, null], 2);
  assert.deepEqual(allNull, [null, null]);
});

test('pearsonCorrelation computes exact r and guards small samples or zero variance', () => {
  const perfect = pearsonCorrelation([1, 2, 3, 4, 5], [2, 4, 6, 8, 10]);
  assert.equal(perfect.available, true);
  assert.equal(perfect.r, 1);

  const tooSmall = pearsonCorrelation([1, 2], [2, 4]);
  assert.equal(tooSmall.available, false);

  const zeroVar = pearsonCorrelation([5, 5, 5, 5], [1, 2, 3, 4]);
  assert.equal(zeroVar.available, false);
});

test('percentChange omits Celsius interval percentage and zero baseline', () => {
  assert.equal(percentChange(35, 30, { scale: 'celsius_interval' }), null);
  assert.equal(percentChange(10, 0), null);
  assert.equal(percentChange(75, 50), 50);
});

test('calculateTemperatureAnomaly documents reference period', () => {
  const anom = calculateTemperatureAnomaly(36.5, [32, 34, 33, 35, 31], '2021–2025 same date');
  assert.equal(anom.available, true);
  assert.equal(anom.baselineMeanC, 33);
  assert.equal(anom.anomalyC, 3.5);
});

test('simpleLinearRegression and multipleLinearRegression recover exact linear relationships', () => {
  const slr = simpleLinearRegression([1, 2, 3, 4, 5], [5, 7, 9, 11, 13]);
  assert.equal(slr.available, true);
  assert.equal(slr.slope, 2);
  assert.equal(slr.intercept, 3);
  assert.equal(slr.rSquared, 1);

  const rows = [
    { x1: 1, x2: 0, y: 7 },
    { x1: 2, x2: 1, y: 6 },
    { x1: 3, x2: 0, y: 11 },
    { x1: 4, x2: 2, y: 7 },
    { x1: 5, x2: 1, y: 12 },
    { x1: 6, x2: 3, y: 8 }
  ];
  const mlr = multipleLinearRegression(rows, ['x1', 'x2'], 'y');
  assert.equal(mlr.available, true);
  assert.ok(Math.abs(mlr.intercept - 5) < 1e-4);
  assert.ok(Math.abs(mlr.coefficients[0].coefficient - 2) < 1e-4);
  assert.ok(Math.abs(mlr.coefficients[1].coefficient - (-3)) < 1e-4);
  assert.equal(mlr.rSquared, 1);

  // Collinear guard
  const collinear = multipleLinearRegression(
    rows.map(r => ({ x1: r.x1, x2: r.x1 * 2, y: r.y })),
    ['x1', 'x2'],
    'y'
  );
  assert.equal(collinear.available, false);
});

test('computeTemperatureStatistics and identifyImdHeatwaveDays use terrain-specific criteria', () => {
  const daily = [
    { date: '2024-05-20', maxTempC: 45.2, minTempC: 29.0, meanTempC: 37.1 },
    { date: '2024-05-21', maxTempC: 45.8, minTempC: 30.0, meanTempC: 37.9 },
    { date: '2024-05-22', maxTempC: 38.0, minTempC: 27.0, meanTempC: 32.5 }
  ];
  const stats = computeTemperatureStatistics(daily);
  assert.equal(stats.monthly[0].highestMaxTempC, 45.8);
  assert.equal(stats.daily[0].rangeC, 16.2);

  const normals = new Map([['05-20', 39.5], ['05-21', 39.6], ['05-22', 39.7]]);
  const hwPlains = identifyImdHeatwaveDays(daily, normals, { terrain: 'plains' });
  assert.equal(hwPlains.available, true);
  assert.equal(hwPlains.totalHeatwaveDays, 2);
  assert.equal(hwPlains.spellCount, 1);
  assert.equal(hwPlains.averageSpellDurationDays, 2);

  // Coastal threshold 37°C with +4.5 departure
  const hwCoastal = identifyImdHeatwaveDays(
    [{ date: '2024-05-22', maxTempC: 38.0 }],
    new Map([['05-22', 33.0]]),
    { terrain: 'coastal' }
  );
  assert.equal(hwCoastal.totalHeatwaveDays, 1);
});
