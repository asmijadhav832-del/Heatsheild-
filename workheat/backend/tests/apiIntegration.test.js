const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('../server');

test('Express API serves frontend, validates screening/risk endpoints, and removes mortality routes', async () => {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const h = await fetch(`${base}/api/health`);
    assert.equal(h.status, 200);
    const hj = await h.json();
    assert.equal(hj.ok, true);

    // Mortality dataset routes must be gone
    const mort1 = await fetch(`${base}/api/datasets/summary`);
    assert.equal(mort1.status, 404);
    const mort2 = await fetch(`${base}/api/analytics/aggregate-regression`);
    assert.equal(mort2.status, 404);

    // Frontend pages served from unified backend link
    for (const p of ['/index.html', '/personal.html', '/location.html', '/environment.html', '/results.html', '/vendor/chart.umd.min.js']) {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.status, 200, `${p} should return 200`);
    }

    // Secrets blocked
    const envBlocked = await fetch(`${base}/backend/.env`);
    assert.equal(envBlocked.status, 403);

    // Screening validation error
    const badScreen = await fetch(`${base}/api/screening`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile: { age: 200 }, environment: { temperatureC: 35, humidityPercent: 50 } })
    });
    assert.equal(badScreen.status, 400);

    // Valid screening + risk calculation
    const okScreen = await fetch(`${base}/api/screening`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profile: { age: 66, bloodPressureStatus: 'high', pregnancyStatus: 'prefer_not_to_disclose' },
        environment: { temperatureC: 41, humidityPercent: 62, uvIndex: 8, windKph: 6, condition: 'Sunny' }
      })
    });
    assert.equal(okScreen.status, 200);
    const sj = await okScreen.json();
    assert.ok(sj.screening.score >= 50);
    assert.ok(['High Risk', 'Severe Risk'].includes(sj.screening.category));
    assert.ok(sj.screening.recommendations.length >= 3);

    // Missing weather guard on /api/risk-score
    const missingWxRisk = await fetch(`${base}/api/risk-score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ environment: {} })
    });
    assert.equal(missingWxRisk.status, 422);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
