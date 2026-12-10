/* HeatShield Frontend Controller */

const API_BASE = (window.location.port === '3000') ? '' : 'http://127.0.0.1:3000';
const $ = (s) => document.querySelector(s);

const saveSession = (k, v) => sessionStorage.setItem('heatshield_' + k, JSON.stringify(v));
const loadSession = (k) => {
  try {
    const raw = sessionStorage.getItem('heatshield_' + k);
    return raw ? JSON.parse(raw) : null;
  } catch (_e) {
    return null;
  }
};
const clearScreeningSession = () => {
  sessionStorage.removeItem('heatshield_screening_profile');
  sessionStorage.removeItem('heatshield_screening_result');
};

const fmt = (v, suffix = '', digits = 1) =>
  (typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(digits)}${suffix}` : 'Unavailable');

const charts = {};
function mountChart(canvasId, config) {
  const el = document.getElementById(canvasId);
  if (!el || typeof Chart === 'undefined') return null;
  if (charts[canvasId]) charts[canvasId].destroy();
  charts[canvasId] = new Chart(el.getContext('2d'), config);
  return charts[canvasId];
}

const CHART_COLORS = {
  grid: 'rgba(147, 170, 164, 0.14)',
  ticks: '#93aaa4',
  legend: '#cfe2dc'
};

let stateCatalog = [];
async function fetchStatesCatalog() {
  if (stateCatalog.length) return stateCatalog;
  try {
    const res = await fetch(`${API_BASE}/api/location/states`);
    if (res.ok) {
      const data = await res.json();
      stateCatalog = data.states || [];
      return stateCatalog;
    }
  } catch (_e) {
    // Fallback to static states.json
  }
  const res = await fetch('states.json');
  stateCatalog = await res.json();
  return stateCatalog;
}

function populateStateSelect(selectEl, selectedName = null) {
  if (!selectEl) return;
  selectEl.innerHTML = '<option value="">Choose a State / UT</option>' +
    stateCatalog.map(s => `<option value="${s.name}">${s.name}</option>`).join('');
  if (selectedName) selectEl.value = selectedName;
}

function riskBadgeClass(category) {
  const c = String(category || '').toLowerCase();
  if (c.includes('severe')) return 'badge-miss';
  if (c.includes('high')) return 'badge-warn';
  if (c.includes('moderate')) return 'badge-info';
  return 'badge-ok';
}

/* ---------------- STEP 01: PERSONAL SCREENING PAGE ---------------- */
function initPersonalPage() {
  const form = $('#personalForm');
  if (!form) return;

  const errBox = $('#personalError');
  const prev = loadSession('screening_profile');
  if (prev) {
    if (prev.age != null) $('#age').value = prev.age;
    if (prev.bloodPressureStatus) $('#bloodPressureStatus').value = prev.bloodPressureStatus;
    if (prev.pregnancyStatus) $('#pregnancyStatus').value = prev.pregnancyStatus;
  }

  $('#clearHealthBtn')?.addEventListener('click', () => {
    clearScreeningSession();
    form.reset();
    errBox.hidden = true;
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.hidden = true;
    const payload = {
      age: $('#age').value,
      bloodPressureStatus: $('#bloodPressureStatus').value,
      pregnancyStatus: $('#pregnancyStatus').value || 'prefer_not_to_disclose'
    };

    try {
      const resp = await fetch(`${API_BASE}/api/screening/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await resp.json();
      if (!resp.ok || !data.valid) {
        errBox.hidden = false;
        errBox.innerHTML = `<strong>Please correct the following:</strong><ul style="margin:6px 0 0 18px">${(data.errors || [data.error || 'Validation failed']).map(x => `<li>${x}</li>`).join('')}</ul>`;
        return;
      }
      saveSession('screening_profile', data.normalized);
      window.location.href = 'location.html';
    } catch (err) {
      errBox.hidden = false;
      errBox.textContent = `Could not reach HeatShield backend (${err.message}).`;
    }
  });
}

/* ---------------- STEP 02: LOCATION & DATE PAGE ---------------- */
async function initLocationPage() {
  const form = $('#locationForm');
  if (!form) return;

  await fetchStatesCatalog();
  const prevState = loadSession('state');
  populateStateSelect($('#stateSelect'), prevState?.selectedState || prevState?.state || prevState?.name || '');

  const todayIso = new Date().toISOString().slice(0, 10);
  const dateInput = $('#analysisDate');
  dateInput.max = todayIso;
  dateInput.value = prevState?.analysisDate || todayIso;
  if (prevState?.pincode) $('#pincode').value = prevState.pincode;

  const errBox = $('#locationError');
  const previewBox = $('#pinLookupPreview');

  async function resolveAndPreview() {
    errBox.hidden = true;
    previewBox.hidden = true;
    const stateName = $('#stateSelect').value;
    const pincode = $('#pincode').value.trim();
    if (!/^[1-9][0-9]{5}$/.test(pincode)) {
      errBox.hidden = false;
      errBox.textContent = 'Enter a valid 6-digit Indian pincode (cannot start with 0).';
      return null;
    }
    try {
      const url = `${API_BASE}/api/location/resolve?state=${encodeURIComponent(stateName)}&pincode=${encodeURIComponent(pincode)}`;
      const resp = await fetch(url);
      const data = await resp.json();
      if (!resp.ok || !data.valid) {
        errBox.hidden = false;
        errBox.textContent = data.error || 'Location resolution failed.';
        return null;
      }
      previewBox.hidden = false;
      previewBox.innerHTML = `
        <strong>Resolved Location:</strong> ${data.state}${data.district ? ` · ${data.district}` : ''}${data.postOffice ? ` (${data.postOffice})` : ''} · Coordinates: ${data.lat}, ${data.lon}
        <br><small>Precision: ${data.coordinatePrecision} · Source: ${data.source}</small>
        ${data.pincodeMismatchWarning ? `<br><span style="color:var(--orange)">Note: ${data.pincodeMismatchWarning}</span>` : ''}
      `;
      if (data.state && $('#stateSelect').value !== data.state) {
        $('#stateSelect').value = data.state;
      }
      return data;
    } catch (err) {
      errBox.hidden = false;
      errBox.textContent = `Could not reach backend location resolver: ${err.message}`;
      return null;
    }
  }

  $('#verifyPinBtn')?.addEventListener('click', resolveAndPreview);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const resolved = await resolveAndPreview();
    if (!resolved) return;
    resolved.analysisDate = dateInput.value || todayIso;
    saveSession('state', resolved);
    window.location.href = 'environment.html';
  });
}

/* ---------------- SHARED RENDERER: 2021-2025 THREE SEPARATE CHARTS ---------------- */
function renderHistoricalComparison2021To2025(h, els) {
  if (els.badgeEl) {
    const wxCount = h.availability?.weatherAvailableYears?.length || 0;
    const aqiCount = h.availability?.aqiAvailableYears?.length || 0;
    els.badgeEl.textContent = `Open-Meteo ERA5 (${wxCount}/5 yrs) · CAMS AQI (${aqiCount}/5 yrs)`;
  }

  if (els.distinctionEl) {
    els.distinctionEl.textContent = h.reanalysisDistinctionNote;
  }

  if (els.unavailableEl) {
    const wxMiss = h.availability?.weatherUnavailableYears || [];
    const aqiMiss = h.availability?.aqiUnavailableYears || [];
    if (wxMiss.length > 0 || aqiMiss.length > 0) {
      els.unavailableEl.hidden = false;
      const lines = [];
      if (wxMiss.length > 0) {
        lines.push(`<strong>Unavailable Historical Weather Years (${h.monthDay}):</strong> ${wxMiss.map(u => `${u.year} (${u.reason})`).join('; ')}`);
      }
      if (aqiMiss.length > 0) {
        lines.push(`<strong>Unavailable Historical AQI Years (${h.monthDay}):</strong> ${aqiMiss.map(u => `${u.year}`).join(', ')} — Open-Meteo CAMS historical air quality begins ~August 2022 (or calendar date unavailable). Missing values are shown honestly without invented data.`);
      }
      els.unavailableEl.innerHTML = lines.join('<br>');
    } else {
      els.unavailableEl.hidden = true;
    }
  }

  const s = h.summary || {};
  const aqiCmp = s.availableAqiComparison || {};
  if (els.summaryEl) {
    els.summaryEl.innerHTML = [
      ['Hottest Year', s.hottestYear ? `${s.hottestYear.year} (${s.hottestYear.maxTempC} °C)` : 'Unavailable', s.hottestYear ? `Date: ${s.hottestYear.date}` : 'No ERA5 data'],
      ['Coldest Year', s.coldestYear ? `${s.coldestYear.year} (${s.coldestYear.minTempC} °C)` : 'Unavailable', s.coldestYear ? `Date: ${s.coldestYear.date}` : 'No ERA5 data'],
      ['Highest Max Temp', fmt(s.highestMaxTempC, ' °C'), s.hottestYear ? `Recorded in ${s.hottestYear.year}` : '—'],
      ['Highest Min Temp', s.highestMinTemp ? fmt(s.highestMinTemp.minTempC, ' °C') : 'Unavailable', s.highestMinTemp ? `Warmest night/min in ${s.highestMinTemp.year}` : '—'],
      ['Highest Humidity', s.highestHumidity ? fmt(s.highestHumidity.humidityPct, ' %') : 'Unavailable', s.highestHumidity ? `Recorded in ${s.highestHumidity.year}` : '—'],
      ['Available AQI Comparison', aqiCmp.peakUsAqi ? `Peak US AQI ${aqiCmp.peakUsAqi.usAqi} (${aqiCmp.peakUsAqi.year})` : 'Unavailable', aqiCmp.availableYearsCount ? `Mean ${aqiCmp.meanUsAqi} across ${aqiCmp.availableYears.join(', ')}` : 'CAMS starts ~Aug 2022']
    ].map(([k, v, sub]) => `
      <div class="metric">
        <small>${k}</small>
        <strong>${v}</strong>
        <span class="sub">${sub}</span>
      </div>`).join('');
  }

  const labels = h.years.map(r => (r.date ? `${r.year}\n(${r.date.slice(5)})` : `${r.year}\n(N/A)`));

  // Graph 1 — Temperature Comparison (Max & Min °C)
  if (els.tempChartId) {
    mountChart(els.tempChartId, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Maximum Temperature (°C)',
            data: h.years.map(r => r.maxTempC),
            borderColor: '#ff6f72',
            backgroundColor: '#ff6f7233',
            borderWidth: 3,
            pointRadius: 6,
            pointHoverRadius: 8,
            pointBackgroundColor: '#ff6f72',
            tension: 0.2,
            spanGaps: false
          },
          {
            label: 'Minimum Temperature (°C)',
            data: h.years.map(r => r.minTempC),
            borderColor: '#69b4ff',
            backgroundColor: '#69b4ff33',
            borderWidth: 3,
            pointRadius: 6,
            pointHoverRadius: 8,
            pointBackgroundColor: '#69b4ff',
            tension: 0.2,
            spanGaps: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: CHART_COLORS.legend, font: { size: 13 } } },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y !== null ? ctx.parsed.y + ' °C' : 'Unavailable'}`
            }
          }
        },
        scales: {
          x: { ticks: { color: CHART_COLORS.ticks, font: { size: 12 } }, grid: { color: CHART_COLORS.grid } },
          y: {
            title: { display: true, text: 'Temperature (°C)', color: CHART_COLORS.ticks, font: { size: 12 } },
            ticks: { color: CHART_COLORS.ticks, font: { size: 12 } },
            grid: { color: CHART_COLORS.grid }
          }
        }
      }
    });
  }

  // Graph 2 — Humidity Comparison (%)
  if (els.humidityChartId) {
    mountChart(els.humidityChartId, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Relative Humidity (%)',
            data: h.years.map(r => r.humidityPct),
            borderColor: '#62e6ba',
            backgroundColor: '#62e6ba28',
            fill: true,
            borderWidth: 3,
            pointRadius: 6,
            pointHoverRadius: 8,
            pointBackgroundColor: '#62e6ba',
            tension: 0.25,
            spanGaps: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { color: CHART_COLORS.legend, font: { size: 13 } } },
          tooltip: {
            callbacks: {
              label: (ctx) => `Relative Humidity: ${ctx.parsed.y !== null ? ctx.parsed.y + '%' : 'Unavailable'}`
            }
          }
        },
        scales: {
          x: { ticks: { color: CHART_COLORS.ticks, font: { size: 12 } }, grid: { color: CHART_COLORS.grid } },
          y: {
            min: 0,
            max: 100,
            title: { display: true, text: 'Relative Humidity (%)', color: CHART_COLORS.ticks, font: { size: 12 } },
            ticks: { color: CHART_COLORS.ticks, font: { size: 12 } },
            grid: { color: CHART_COLORS.grid }
          }
        }
      }
    });
  }

  // Graph 3 — AQI Comparison (US AQI, honest gaps when unavailable)
  if (els.aqiChartId) {
    mountChart(els.aqiChartId, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'US AQI (CAMS Modelled)',
            data: h.years.map(r => r.usAqi),
            backgroundColor: h.years.map(r => {
              if (r.usAqi === null) return 'rgba(147, 170, 164, 0.15)';
              if (r.usAqi > 200) return '#ff6f72cc';
              if (r.usAqi > 150) return '#ff8a5ecc';
              if (r.usAqi > 100) return '#ffb45ecc';
              if (r.usAqi > 50) return '#b7ef72cc';
              return '#62e6bacc';
            }),
            borderColor: '#ffb45e',
            borderWidth: 1.5,
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: CHART_COLORS.legend, font: { size: 13 } } },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const row = h.years[ctx.dataIndex];
                if (!row || row.usAqi === null) return `US AQI: Unavailable (${row?.aqiNote || 'pre-Aug 2022'})`;
                return [
                  `US AQI: ${row.usAqi} (${row.usAqiCategory || 'Modelled'})`,
                  `PM2.5: ${row.pm2_5 ?? '--'} µg/m³ · PM10: ${row.pm10 ?? '--'} µg/m³`
                ];
              }
            }
          }
        },
        scales: {
          x: { ticks: { color: CHART_COLORS.ticks, font: { size: 12 } }, grid: { color: CHART_COLORS.grid } },
          y: {
            beginAtZero: true,
            title: { display: true, text: 'US AQI (0–500 scale)', color: CHART_COLORS.ticks, font: { size: 12 } },
            ticks: { color: CHART_COLORS.ticks, font: { size: 12 } },
            grid: { color: CHART_COLORS.grid }
          }
        }
      }
    });
  }

  if (els.tableEl) {
    const tbody = els.tableEl.querySelector('tbody');
    tbody.innerHTML = h.years.map(r => `
      <tr>
        <td><strong>${r.year}</strong></td>
        <td>${r.date || '<span class="badge badge-warn">No Feb 29</span>'}</td>
        <td>${fmt(r.maxTempC, ' °C')}</td>
        <td>${fmt(r.minTempC, ' °C')}</td>
        <td>${fmt(r.avgTempC, ' °C')}</td>
        <td>${fmt(r.humidityPct, ' %')}</td>
        <td>${r.usAqi !== null ? `${r.usAqi} (${r.usAqiCategory || ''})` : '<span class="badge badge-miss">Unavailable</span>'}</td>
        <td>${r.pm2_5 !== null ? fmt(r.pm2_5, ' µg/m³') : '<span class="badge badge-miss">Unavailable</span>'}</td>
        <td>${r.available
          ? `<span class="badge badge-ok">ERA5 Reanalysis</span> ${r.aqiAvailable ? '<span class="badge badge-info">CAMS AQI</span>' : '<span class="badge badge-warn">AQI Unavailable</span>'}`
          : `<span class="badge badge-warn">Unavailable</span> <small class="muted">${r.unavailableReason || ''}</small>`}</td>
      </tr>`).join('');
  }
}

/* ---------------- STEP 03: ENVIRONMENT PAGE ---------------- */
async function initEnvironmentPage() {
  if (!$('#metrics')) return;

  await fetchStatesCatalog();
  let loc = loadSession('state');
  if (!loc) {
    const def = stateCatalog.find(s => s.name === 'Delhi') || stateCatalog[0];
    loc = { state: def.name, lat: def.lat, lon: def.lon, pincode: '', analysisDate: new Date().toISOString().slice(0, 10) };
  }

  const stateSelect = $('#envStateSelect');
  const pinInput = $('#envPincode');
  const dateInput = $('#envDate');
  populateStateSelect(stateSelect, loc.state || loc.name);
  pinInput.value = loc.pincode || '';
  dateInput.max = new Date().toISOString().slice(0, 10);
  dateInput.value = loc.analysisDate || new Date().toISOString().slice(0, 10);

  async function loadLiveAndHist(activeLoc, targetDate) {
    const stateLabel = activeLoc.state || activeLoc.name;
    $('#locationLabel').textContent = `${stateLabel}${activeLoc.pincode ? ` (${activeLoc.pincode})` : ''} · ${activeLoc.lat}, ${activeLoc.lon}`;
    $('#weatherLoading').hidden = false;
    $('#weatherError').hidden = true;
    $('#histLoading').hidden = false;

    try {
      const wRes = await fetch(`${API_BASE}/api/weather?lat=${encodeURIComponent(activeLoc.lat)}&lon=${encodeURIComponent(activeLoc.lon)}&state=${encodeURIComponent(stateLabel)}`);
      const d = await wRes.json();
      if (!wRes.ok) throw new Error(d.error || `HTTP ${wRes.status}`);

      saveSession('env', d);
      const risk = d.environmentalRisk || {};
      const aq = d.airQuality || {};
      const items = [
        ['📍', 'Current Location', `${stateLabel}`, d.source],
        ['☀', 'Current Temp', fmt(d.temperatureC, ' °C'), `Feels like ${fmt(d.feelsLikeC, ' °C')}`],
        ['🌡', 'Heat Index', fmt(d.heatIndexC, ' °C'), `UV Index ${d.uvIndex ?? '--'}`],
        ['💧', 'Humidity', fmt(d.humidityPercent, ' %', 0), d.condition],
        ['≋', 'Wind & AQI', fmt(d.windKph, ' km/h'), aq.available ? `US AQI ${aq.usAqi} (CAMS)` : 'AQI unavailable']
      ];
      $('#metrics').innerHTML = items.map(x => `
        <div class="metric">
          <div class="icon">${x[0]}</div>
          <small>${x[1]}</small>
          <strong>${x[2]}</strong>
          <span class="sub">${x[3]}</span>
        </div>`).join('');

      $('#conditionTitle').textContent = `${d.condition} · ${d.temperatureC} °C`;
      $('#conditionText').textContent = `${d.attributionNote || d.source} Last updated: ${d.lastUpdated || d.observationTime} (${d.tzId}).`;
      $('#liveRiskPill').textContent = risk.available ? `${risk.category} (${risk.score}/100)` : 'Risk Unavailable';
      $('#weatherSub').textContent = `Live observations loaded for ${stateLabel}.`;
    } catch (err) {
      $('#weatherError').hidden = false;
      $('#weatherError').textContent = `Failed to load live weather: ${err.message}`;
      $('#metrics').innerHTML = '';
    } finally {
      $('#weatherLoading').hidden = true;
    }

    try {
      const hRes = await fetch(`${API_BASE}/api/historical/compare?lat=${encodeURIComponent(activeLoc.lat)}&lon=${encodeURIComponent(activeLoc.lon)}&date=${encodeURIComponent(targetDate)}&state=${encodeURIComponent(stateLabel)}`);
      const h = await hRes.json();
      if (!hRes.ok) throw new Error(h.error || `HTTP ${hRes.status}`);
      $('#envTempChartSub').textContent = `${stateLabel} · ${h.monthDay} across 2021–2025 (Open-Meteo ERA5 reanalysis)`;
      renderHistoricalComparison2021To2025(h, {
        badgeEl: $('#histSourceBadge'),
        distinctionEl: $('#histReanalysisNote'),
        unavailableEl: $('#histSubStatus'),
        summaryEl: $('#histSummaryMetrics'),
        tempChartId: 'envHistTempChart',
        humidityChartId: 'envHistHumidityChart',
        aqiChartId: 'envHistAqiChart',
        tableEl: $('#envHistTable')
      });
    } catch (err) {
      $('#histSubStatus').hidden = false;
      $('#histSubStatus').textContent = `Historical comparison error: ${err.message}`;
    } finally {
      $('#histLoading').hidden = true;
    }
  }

  async function applyEnvControls() {
    const selState = stateSelect.value;
    const pin = pinInput.value.trim();
    const dt = dateInput.value || new Date().toISOString().slice(0, 10);
    let updatedLoc;
    if (pin) {
      const r = await fetch(`${API_BASE}/api/location/resolve?state=${encodeURIComponent(selState)}&pincode=${encodeURIComponent(pin)}`);
      const d = await r.json();
      if (!r.ok || !d.valid) {
        $('#weatherError').hidden = false;
        $('#weatherError').textContent = d.error || 'Invalid pincode';
        return;
      }
      updatedLoc = d;
    } else {
      const st = stateCatalog.find(s => s.name === selState);
      if (!st) return;
      updatedLoc = { state: st.name, lat: st.lat, lon: st.lon, pincode: '' };
    }
    updatedLoc.analysisDate = dt;
    saveSession('state', updatedLoc);
    await loadLiveAndHist(updatedLoc, dt);
  }

  $('#envReloadBtn')?.addEventListener('click', applyEnvControls);
  stateSelect?.addEventListener('change', applyEnvControls);
  dateInput?.addEventListener('change', applyEnvControls);
  $('#analyzeBtn')?.addEventListener('click', () => { window.location.href = 'results.html'; });

  await loadLiveAndHist(loc, dateInput.value);
}

/* ---------------- STEP 04: UNIFIED HEATSHIELD DASHBOARD ---------------- */
async function initDashboardPage() {
  if (!$('#liveSummarySection')) return;

  await fetchStatesCatalog();
  let loc = loadSession('state');
  if (!loc) {
    const def = stateCatalog.find(s => s.name === 'Delhi') || stateCatalog[0];
    loc = { state: def.name, lat: def.lat, lon: def.lon, pincode: '', analysisDate: new Date().toISOString().slice(0, 10) };
    saveSession('state', loc);
  }

  const stateSelect = $('#dashStateSelect');
  const pinInput = $('#dashPincode');
  const dateInput = $('#dashCompareDate');
  populateStateSelect(stateSelect, loc.state || loc.name);
  pinInput.value = loc.pincode || '';
  dateInput.max = new Date().toISOString().slice(0, 10);
  dateInput.value = loc.analysisDate || new Date().toISOString().slice(0, 10);

  let currentLiveWeather = null;

  function renderDriverList(containerEl, factors) {
    if (!containerEl) return;
    containerEl.innerHTML = (factors || []).map(f => `
      <div class="driver-row">
        <div>
          <strong>${f.factor}</strong> <span class="badge badge-info">${f.value}</span>
          <small>${f.explanation}</small>
          <div class="bar"><i style="width:${Math.min(100, (f.points / Math.max(1, f.maxPoints)) * 100)}%"></i></div>
        </div>
        <div class="driver-value">+${f.points}/${f.maxPoints}</div>
      </div>`).join('');
  }

  function renderRiskCard(riskObj, sourceLabel) {
    if (!riskObj || !riskObj.available) {
      $('#riskScore').textContent = '--';
      $('#riskLevel').textContent = 'UNAVAILABLE';
      $('#riskLevel').style.color = '#ff6f72';
      $('#riskRing').style.background = 'conic-gradient(#203a34 0deg,#203a34 360deg)';
      $('#riskMessage').textContent = riskObj?.reason || 'Required weather data is unavailable; cannot calculate Heat Risk Score.';
      $('#driverList').innerHTML = '';
      $('#riskPersonalFactorsWrap').hidden = true;
      $('#riskPrecautionsWrap').hidden = true;
      return;
    }

    const color = riskObj.color || '#62e6ba';
    $('#riskScore').textContent = riskObj.score;
    $('#riskLevel').textContent = riskObj.category.toUpperCase();
    $('#riskLevel').style.color = color;
    $('#riskRing').style.background = `conic-gradient(${color} ${riskObj.score * 3.6}deg,#203a34 ${riskObj.score * 3.6}deg)`;
    $('#riskMessage').textContent = riskObj.explanation;

    const envFactors = riskObj.environmentalFactors || riskObj.contributingFactors || [];
    renderDriverList($('#driverList'), envFactors);

    if (riskObj.personalFactors?.length) {
      $('#riskPersonalFactorsWrap').hidden = false;
      renderDriverList($('#riskPersonalFactors'), riskObj.personalFactors);
    } else {
      $('#riskPersonalFactorsWrap').hidden = true;
    }

    const precautions = riskObj.preventiveActions || riskObj.precautions || [];
    if (precautions.length) {
      $('#riskPrecautionsWrap').hidden = false;
      $('#riskPrecautionsList').innerHTML = precautions.map(p => `<li>${p}</li>`).join('');
    } else {
      $('#riskPrecautionsWrap').hidden = true;
    }

    if (sourceLabel === 'environmental') {
      $('#dashLiveRiskBadge').className = `badge ${riskBadgeClass(riskObj.category)}`;
      $('#dashLiveRiskBadge').textContent = `${riskObj.category} (${riskObj.score}/100)`;
    }
  }

  function renderScreeningAndRecommendations(screeningData) {
    const sc = screeningData.screening;
    const p = screeningData.profileSummary;
    renderRiskCard(sc, 'screening');

    $('#dashLiveRiskBadge').className = `badge ${riskBadgeClass(sc.category)}`;
    $('#dashLiveRiskBadge').textContent = `${sc.category} (${sc.score}/100 Screened)`;

    $('#screeningResultBox').hidden = false;
    $('#screeningStatusBanner').innerHTML = `<strong>Screening Status:</strong> ${sc.screeningStatus}`;
    $('#screeningSummaryGrid').innerHTML = [
      ['Calculated Heat Risk Score', `${sc.score} / 100`],
      ['Risk Category', sc.category],
      ['Age', `${p.age} years`],
      ['Blood Pressure Status', p.bloodPressureLabel],
      ['Pregnancy Status', p.pregnancyLabel],
      ['Env / Personal Breakdown', `${sc.scaledEnvironmentalContribution}/70 Env + ${sc.personalVulnerabilityContribution}/30 Personal`]
    ].map(([k, v]) => `<div class="summary-item"><small>${k}</small><strong>${v}</strong></div>`).join('');

    renderDriverList($('#personalFactorsList'), sc.personalFactors);

    // Section 5: Personalized Heat-Safety Recommendations
    $('#recommendationsEmpty').hidden = true;
    $('#recommendationsBody').hidden = false;
    $('#guidance').innerHTML = sc.recommendations.map(r => `<li>${r}</li>`).join('');
    $('#warningSignsList').innerHTML = sc.warningSigns.map(w => `<li>${w}</li>`).join('');
    $('#preventiveActionsList').innerHTML = sc.preventiveActions.map(a => `<li>${a}</li>`).join('');
    $('#medicalDisclaimerBox').textContent = sc.medicalDisclaimer;
  }

  async function loadDashboardWeather(activeLoc) {
    const stateLabel = activeLoc.state || activeLoc.name;
    $('#dashLiveLoading').hidden = false;
    $('#dashLiveError').hidden = true;
    $('#dashLiveRiskBadge').textContent = 'Loading…';

    try {
      const resp = await fetch(`${API_BASE}/api/weather?lat=${encodeURIComponent(activeLoc.lat)}&lon=${encodeURIComponent(activeLoc.lon)}&state=${encodeURIComponent(stateLabel)}`);
      const d = await resp.json();
      if (!resp.ok) throw new Error(d.error || `Weather service failed (HTTP ${resp.status})`);

      currentLiveWeather = d;
      saveSession('env', d);

      const envRisk = d.environmentalRisk || {};
      const aq = d.airQuality || {};
      const locationDisplay = `${stateLabel}${activeLoc.district ? ` (${activeLoc.district})` : ''}${activeLoc.pincode ? ` · ${activeLoc.pincode}` : ''}`;

      const cards = [
        ['📍', 'Selected Location', locationDisplay, `${d.source}`],
        ['☀', 'Temperature', fmt(d.temperatureC, ' °C'), `Min ${fmt(d.minTemperatureC, ' °C')} / Max ${fmt(d.maxTemperatureC, ' °C')}`],
        ['🌡', 'Feels-Like / Apparent', fmt(d.feelsLikeC, ' °C'), `Heat Index ${fmt(d.heatIndexC, ' °C')}`],
        ['💧', 'Humidity', fmt(d.humidityPercent, ' %', 0), `Precip ${fmt(d.precipitationMm, ' mm', 1)}`],
        ['≋', 'Wind Speed', fmt(d.windKph, ' km/h'), `Pressure ${fmt(d.pressureHpa, ' hPa', 0)}`],
        ['⛅', 'Weather Condition', d.condition || 'Unavailable', `UV Index: ${d.uvIndex ?? 'Unavailable'}`],
        ['🕒', 'Last Updated', d.lastUpdated || d.observationTime || 'Unavailable', aq.available ? `Live US AQI: ${aq.usAqi} (${aq.usAqiCategory})` : (d.tzId || 'IST')],
        ['🛡', 'Current Heat-Risk Category', envRisk.available ? envRisk.category : 'Unavailable', envRisk.available ? `Env Score ${envRisk.score}/100` : 'Weather required']
      ];
      $('#dashLiveGrid').innerHTML = cards.map(([ico, label, val, sub]) => `
        <div class="metric">
          <div class="icon">${ico}</div>
          <small>${label}</small>
          <strong>${val}</strong>
          <span class="sub">${sub}</span>
        </div>`).join('');

      $('#dashLiveMeta').textContent = `${d.attributionNote || d.source} · Retrieved at ${new Date(d.retrievedAt).toLocaleString()} · Coordinates: ${activeLoc.lat}, ${activeLoc.lon}`;
      $('#resultSub').textContent = `${locationDisplay} · ${d.temperatureC} °C · ${d.humidityPercent}% humidity · ${d.condition}`;

      renderRiskCard(envRisk, 'environmental');

      const savedProfile = loadSession('screening_profile');
      if (savedProfile && savedProfile.age && savedProfile.bloodPressureStatus) {
        await submitDashboardScreening(savedProfile, d);
      }
    } catch (err) {
      currentLiveWeather = null;
      $('#dashLiveError').hidden = false;
      $('#dashLiveError').textContent = `Live weather unavailable: ${err.message}. No fabricated readings are displayed.`;
      $('#dashLiveGrid').innerHTML = '';
      $('#dashLiveRiskBadge').className = 'badge badge-miss';
      $('#dashLiveRiskBadge').textContent = 'Unavailable';
      renderRiskCard({ available: false, reason: 'Live weather data is unavailable; Heat Risk Score cannot be calculated.' });
    } finally {
      $('#dashLiveLoading').hidden = true;
    }
  }

  async function loadDashboardHistorical(activeLoc, targetDate) {
    const stateLabel = activeLoc.state || activeLoc.name;
    $('#dashHistLoading').hidden = false;
    $('#dashHistError').hidden = true;
    $('#dashHistUnavailableAlert').hidden = true;

    try {
      const url = `${API_BASE}/api/historical/compare?lat=${encodeURIComponent(activeLoc.lat)}&lon=${encodeURIComponent(activeLoc.lon)}&date=${encodeURIComponent(targetDate)}&state=${encodeURIComponent(stateLabel)}`;
      const resp = await fetch(url);
      const h = await resp.json();
      if (!resp.ok) throw new Error(h.error || `HTTP ${resp.status}`);

      $('#dashHistTempSub').textContent = `${stateLabel} · ${h.monthDay} across 2021–2025 (Open-Meteo ERA5 reanalysis estimate, not direct station observations)`;
      renderHistoricalComparison2021To2025(h, {
        badgeEl: $('#dashHistBadge'),
        distinctionEl: $('#dashHistDistinctionNote'),
        unavailableEl: $('#dashHistUnavailableAlert'),
        summaryEl: $('#dashHistSummaryCards'),
        tempChartId: 'dashHistTempChart',
        humidityChartId: 'dashHistHumidityChart',
        aqiChartId: 'dashHistAqiChart',
        tableEl: $('#dashHistTable')
      });
    } catch (err) {
      $('#dashHistError').hidden = false;
      $('#dashHistError').textContent = `Could not load historical comparison: ${err.message}`;
    } finally {
      $('#dashHistLoading').hidden = true;
    }
  }

  async function submitDashboardScreening(profileObj, weatherOverride = null) {
    const errBox = $('#dashScreenError');
    const loadBox = $('#dashScreenLoading');
    errBox.hidden = true;
    loadBox.hidden = false;

    try {
      const resp = await fetch(`${API_BASE}/api/screening`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: profileObj,
          environment: weatherOverride || currentLiveWeather,
          location: loc
        })
      });
      const data = await resp.json();
      if (!resp.ok) {
        const msg = data.errors ? data.errors.join(' ') : (data.error || data.reason || 'Screening failed.');
        throw new Error(msg);
      }
      saveSession('screening_profile', data.profileSummary);
      saveSession('screening_result', data);
      renderScreeningAndRecommendations(data);
    } catch (err) {
      errBox.hidden = false;
      errBox.textContent = err.message;
    } finally {
      loadBox.hidden = true;
    }
  }

  const existingProfile = loadSession('screening_profile');
  if (existingProfile) {
    if (existingProfile.age != null) $('#dashAge').value = existingProfile.age;
    if (existingProfile.bloodPressureStatus) $('#dashBpStatus').value = existingProfile.bloodPressureStatus;
    if (existingProfile.pregnancyStatus) $('#dashPregnancyStatus').value = existingProfile.pregnancyStatus;
  }

  $('#dashScreeningForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await submitDashboardScreening({
      age: $('#dashAge').value,
      bloodPressureStatus: $('#dashBpStatus').value,
      pregnancyStatus: $('#dashPregnancyStatus').value || 'prefer_not_to_disclose'
    });
  });

  $('#dashClearHealthBtn')?.addEventListener('click', () => {
    clearScreeningSession();
    $('#dashScreeningForm')?.reset();
    $('#screeningResultBox').hidden = true;
    $('#recommendationsEmpty').hidden = false;
    $('#recommendationsBody').hidden = true;
    if (currentLiveWeather?.environmentalRisk) {
      renderRiskCard(currentLiveWeather.environmentalRisk, 'environmental');
    }
  });

  async function resolveDashboardLocation() {
    const selState = stateSelect.value;
    const pin = pinInput.value.trim();
    let updatedLoc;
    if (pin) {
      const r = await fetch(`${API_BASE}/api/location/resolve?state=${encodeURIComponent(selState)}&pincode=${encodeURIComponent(pin)}`);
      const d = await r.json();
      if (!r.ok || !d.valid) {
        $('#dashLiveError').hidden = false;
        $('#dashLiveError').textContent = d.error || 'Invalid pincode';
        return null;
      }
      updatedLoc = d;
    } else {
      const st = stateCatalog.find(s => s.name === selState);
      if (!st) return null;
      updatedLoc = { state: st.name, lat: st.lat, lon: st.lon, pincode: '' };
    }
    updatedLoc.analysisDate = dateInput.value || new Date().toISOString().slice(0, 10);
    loc = updatedLoc;
    saveSession('state', loc);
    return loc;
  }

  async function updateDashboardForLocation() {
    const updated = await resolveDashboardLocation();
    if (!updated) return;
    await Promise.all([
      loadDashboardWeather(updated),
      loadDashboardHistorical(updated, dateInput.value)
    ]);
  }

  $('#dashLocationReloadBtn')?.addEventListener('click', updateDashboardForLocation);
  stateSelect?.addEventListener('change', () => {
    pinInput.value = '';
    updateDashboardForLocation();
  });

  $('#dashHistRefreshBtn')?.addEventListener('click', () => {
    loc.analysisDate = dateInput.value;
    saveSession('state', loc);
    loadDashboardHistorical(loc, dateInput.value);
  });

  dateInput?.addEventListener('change', () => {
    if (!dateInput.value) return;
    loc.analysisDate = dateInput.value;
    saveSession('state', loc);
    loadDashboardHistorical(loc, dateInput.value);
  });

  await Promise.all([
    loadDashboardWeather(loc),
    loadDashboardHistorical(loc, dateInput.value)
  ]);
}

initPersonalPage();
initLocationPage();
initEnvironmentPage();
initDashboardPage();
