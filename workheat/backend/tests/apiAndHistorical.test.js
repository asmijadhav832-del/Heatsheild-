const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('../server');
const { resolveCalendarDateForYear, isLeapYear } = require('../services/historicalService');

test('isLeapYear and resolveCalendarDateForYear handle Feb 29 honestly', () => {
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(2021), false);
  assert.equal(isLeapYear(2025), false);

  assert.equal(resolveCalendarDateForYear(2024, '02-29').exists, true);
  assert.equal(resolveCalendarDateForYear(2024, '02-29').date, '2024-02-29');
  assert.equal(resolveCalendarDateForYear(2021, '02-29').exists, false);
  assert.equal(resolveCalendarDateForYear(2025, '02-29').exists, false);
});

test('Express API endpoints support Open-Meteo health, risk-score, screening, and no mortality endpoints', async () => {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const h = await fetch(`${base}/api/health`);
    assert.equal(h.status, 200);
    const hj = await h.json();
    assert.equal(hj.ok, true);
    assert.match(hj.primaryWeatherProvider, /Open-Meteo/i);
    assert.ok(!hj.modules.includes('excel-heat-health-datasets'));

    // Removed mortality endpoints must not exist
    const removedDs = await fetch(`${base}/api/datasets/summary`);
    assert.equal(removedDs.status, 404);
    const removedMlr = await fetch(`${base}/api/analytics/aggregate-regression`);
    assert.equal(removedMlr.status, 404);

    // Risk score with missing weather returns 422 unavailable state
    const badRisk = await fetch(`${base}/api/risk-score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ environment: {} })
    });
    assert.equal(badRisk.status, 422);

    // Risk score with valid weather calculates 0-100 score & category
    const goodRisk = await fetch(`${base}/api/risk-score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        environment: { temperatureC: 37, humidityPercent: 58, uvIndex: 8, windKph: 9, condition: 'Sunny' }
      })
    });
    assert.equal(goodRisk.status, 200);
    const grj = await goodRisk.json();
    assert.ok(grj.riskScore.score >= 25 && grj.riskScore.score <= 100);
    assert.ok(['Low Risk', 'Moderate Risk', 'High Risk', 'Severe Risk'].includes(grj.riskScore.category));

    // Screening validation error on missing BP
    const badScreen = await fetch(`${base}/api/screening`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: { age: 50 }, environment: { temperatureC: 35, humidityPercent: 50 } })
    });
    assert.equal(badScreen.status, 400);

    // Valid screening returns immediate score + personalized recommendations
    const goodScreen = await fetch(`${base}/api/screening`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profile: { age: 65, bloodPressureStatus: 'high', pregnancyStatus: 'prefer_not_to_disclose' },
        environment: { temperatureC: 39, humidityPercent: 60, uvIndex: 8, windKph: 6, condition: 'Clear' }
      })
    });
    assert.equal(goodScreen.status, 200);
    const gsj = await goodScreen.json();
    assert.ok(gsj.screening.recommendations.length >= 3);
    assert.ok(gsj.screening.warningSigns.length >= 2);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
