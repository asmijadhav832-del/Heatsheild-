/**
 * Heat Risk Score & Personalized Heat-Safety Screening Service:
 * - Calculates a 0–100 Heat Risk Score from live weather inputs (temperature, humidity, heat index, UV, wind, condition).
 * - Uses prototype screening thresholds:
 *     0–24: Low Risk
 *    25–49: Moderate Risk
 *    50–74: High Risk
 *    75–100: Severe Risk
 * - Generates personalized screening results & tailored recommendations from Age, Blood Pressure Status,
 *   Pregnancy Status, and actual weather conditions.
 * - Never fabricates missing weather data, never diagnoses, and never recommends changing prescribed medication.
 */
const { isNum } = require('./numericalMethodsService');

const THRESHOLDS_NOTE = 'Prototype screening thresholds (0–24 Low Risk, 25–49 Moderate Risk, 50–74 High Risk, 75–100 Severe Risk) — not official medical risk classifications.';

function classifyRiskCategory(score) {
  if (score >= 75) return { category: 'Severe Risk', levelKey: 'severe', color: '#ff6f72' };
  if (score >= 50) return { category: 'High Risk', levelKey: 'high', color: '#ff8a5e' };
  if (score >= 25) return { category: 'Moderate Risk', levelKey: 'moderate', color: '#ffb45e' };
  return { category: 'Low Risk', levelKey: 'low', color: '#62e6ba' };
}

/**
 * NOAA / Steadman-Rothfusz Heat Index (°C).
 */
function computeHeatIndexC(tempC, rhPct) {
  if (!isNum(tempC) || !isNum(rhPct)) return null;
  if (tempC < 27 || rhPct < 40) return Number(tempC.toFixed(1));
  const tF = (tempC * 9) / 5 + 32;
  const r = rhPct;
  let hiF =
    -42.379 +
    2.04901523 * tF +
    10.14333127 * r -
    0.22475541 * tF * r -
    0.00683783 * tF * tF -
    0.05481717 * r * r +
    0.00122874 * tF * tF * r +
    0.00085282 * tF * r * r -
    0.00000199 * tF * tF * r * r;
  if (r < 13 && tF >= 80 && tF <= 112) {
    hiF -= ((13 - r) / 4) * Math.sqrt((17 - Math.abs(tF - 95)) / 17);
  } else if (r > 85 && tF >= 80 && tF <= 87) {
    hiF += ((r - 85) / 10) * ((87 - tF) / 5);
  }
  return Number((((hiF - 32) * 5) / 9).toFixed(1));
}

/**
 * Calculate 0–100 Environmental Heat Risk Score from WeatherAPI environmental inputs.
 * Returns available:false if required weather inputs are missing.
 */
function calculateEnvironmentalRiskScore(env = {}) {
  const tempC = Number(env.temperatureC);
  const rh = Number(env.humidityPercent);

  if (!Number.isFinite(tempC) || !Number.isFinite(rh)) {
    return {
      available: false,
      score: null,
      category: 'Unavailable',
      reason: 'Required live weather data (temperature and relative humidity) is missing; cannot calculate Heat Risk Score.',
      thresholdsNote: THRESHOLDS_NOTE
    };
  }

  const heatIndexC = isNum(env.heatIndexC) ? Number(env.heatIndexC) : computeHeatIndexC(tempC, rh);
  const effectiveTemp = isNum(heatIndexC) ? Math.max(tempC, heatIndexC) : tempC;
  const uv = isNum(env.uvIndex) ? Number(env.uvIndex) : null;
  const windKph = isNum(env.windKph) ? Number(env.windKph) : null;
  const nightMeanC = isNum(env.nightMeanC) ? Number(env.nightMeanC) : null;
  const condition = String(env.condition || '').trim();

  const factors = [];

  // 1. Thermal Load (Temperature & Apparent Heat Index): 0–48 pts
  let thermalPts = 0;
  if (effectiveTemp >= 46) thermalPts = 48;
  else if (effectiveTemp >= 42) thermalPts = 42;
  else if (effectiveTemp >= 38) thermalPts = 34;
  else if (effectiveTemp >= 34) thermalPts = 25;
  else if (effectiveTemp >= 30) thermalPts = 16;
  else if (effectiveTemp >= 26) thermalPts = 8;
  else if (effectiveTemp >= 22) thermalPts = 4;
  else thermalPts = 1;

  factors.push({
    factor: 'Temperature & Heat Index',
    points: thermalPts,
    maxPoints: 48,
    value: `${tempC} °C (Heat Index ${heatIndexC} °C)`,
    explanation: effectiveTemp >= 38
      ? 'High ambient/apparent temperature creates substantial heat load on thermoregulation.'
      : effectiveTemp >= 30
        ? 'Warm thermal conditions increase strain during prolonged outdoor exposure.'
        : 'Current ambient temperature imposes mild thermal load.'
  });

  // 2. Relative Humidity (Evaporative Cooling Impairment): 0–22 pts
  let humPts = 0;
  if (rh >= 80 && tempC >= 27) humPts = 22;
  else if (rh >= 70 && tempC >= 25) humPts = 16;
  else if (rh >= 60) humPts = 11;
  else if (rh >= 45) humPts = 6;
  else humPts = 3;

  factors.push({
    factor: 'Relative Humidity',
    points: humPts,
    maxPoints: 22,
    value: `${rh}%`,
    explanation: rh >= 70
      ? 'High humidity slows sweat evaporation, reducing the body’s primary cooling mechanism.'
      : 'Moderate/lower humidity allows more effective evaporative cooling.'
  });

  // 3. UV Radiation Exposure: 0–15 pts
  let uvPts = 0;
  if (uv !== null) {
    if (uv >= 10) uvPts = 15;
    else if (uv >= 8) uvPts = 12;
    else if (uv >= 6) uvPts = 8;
    else if (uv >= 3) uvPts = 4;
    else uvPts = 1;
    factors.push({
      factor: 'UV Index',
      points: uvPts,
      maxPoints: 15,
      value: `UV ${uv}`,
      explanation: uv >= 6
        ? 'High solar UV intensity adds direct radiant heat load outdoors.'
        : 'Low to moderate UV radiation at this observation time.'
    });
  }

  // 4. Weather Condition, Wind Stagnation & Nocturnal Heat: 0–15 pts
  let condPts = 0;
  const condLower = condition.toLowerCase();
  if (/clear|sunny|hot/.test(condLower) && tempC >= 32) condPts += 6;
  else if (/partly cloudy|mist|haze/.test(condLower) && tempC >= 30) condPts += 3;
  if (windKph !== null && windKph < 8 && tempC >= 30) condPts += 5;
  if (nightMeanC !== null && nightMeanC >= 28) condPts += 4;
  condPts = Math.min(15, condPts);

  factors.push({
    factor: 'Wind, Sky Condition & Night Recovery',
    points: condPts,
    maxPoints: 15,
    value: `${condition || 'Observed'}${windKph !== null ? ` · ${windKph} km/h` : ''}`,
    explanation: condPts >= 8
      ? 'Clear skies, low wind stagnation, or warm evening temperatures limit natural cooling.'
      : 'Current wind/sky conditions provide relatively stable environmental dispersion.'
  });

  const rawScore = thermalPts + humPts + uvPts + condPts;
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));
  const band = classifyRiskCategory(score);

  const precautions = [];
  if (score >= 75) {
    precautions.push('Severe heat-stress conditions: avoid outdoor exertion, stay in air-conditioned or shaded cooled spaces, and hydrate regularly.');
  } else if (score >= 50) {
    precautions.push('High heat-stress conditions: reschedule strenuous outdoor tasks to cooler hours (before 10:00 or after 17:00) and take frequent shade breaks.');
  } else if (score >= 25) {
    precautions.push('Moderate heat-stress conditions: wear breathable clothing, carry water outdoors, and monitor for fatigue or thirst.');
  } else {
    precautions.push('Low environmental heat risk right now; maintain normal hydration and check forecasts if temperatures rise later in the day.');
  }
  if (uv !== null && uv >= 6) {
    precautions.push('Use sun protection (wide-brim hat, sunglasses, sunscreen) and seek shade during midday UV peaks.');
  }

  return {
    available: true,
    score,
    maxScore: 100,
    category: band.category,
    levelKey: band.levelKey,
    color: band.color,
    heatIndexC,
    thresholdsNote: THRESHOLDS_NOTE,
    explanation: `Assigned ${score}/100 (${band.category}) from live temperature (${tempC} °C), apparent Heat Index (${heatIndexC} °C), humidity (${rh}%)${uv !== null ? `, UV index (${uv})` : ''}, and ${condition || 'current'} wind/sky conditions.`,
    contributingFactors: factors,
    precautions,
    weatherTimestamp: env.observationTime || env.localTime || null
  };
}

/**
 * Personalized Heat-Safety Recommendation Engine + Combined Screening Score.
 * Inputs:
 *   profile: { age, bloodPressureStatus ('normal'|'high'|'low'|'not_sure'), pregnancyStatus ('pregnant'|'not_pregnant'|'prefer_not_to_disclose') }
 *   env: live weather payload
 */
function runPersonalizedScreening(profile, env) {
  const envRisk = calculateEnvironmentalRiskScore(env);
  if (!envRisk.available) {
    return {
      available: false,
      screeningStatus: 'Unavailable — missing weather data',
      reason: envRisk.reason,
      thresholdsNote: THRESHOLDS_NOTE
    };
  }

  const age = Number(profile.age);
  const bp = profile.bloodPressureStatus;
  const preg = profile.pregnancyStatus || 'prefer_not_to_disclose';

  const personalFactors = [];

  // Age contribution (0–14 pts)
  let agePts = 2;
  let ageReason = 'Standard adult thermal regulation baseline.';
  if (age >= 75) {
    agePts = 14;
    ageReason = 'Adults aged 75+ have reduced sweat response, thirst sensation, and cardiovascular reserve in heat.';
  } else if (age >= 60) {
    agePts = 11;
    ageReason = 'Older adults (60+) experience slower thermal adaptation and higher strain in warm/humid weather.';
  } else if (age <= 12) {
    agePts = 10;
    ageReason = 'Children have higher surface-area-to-mass heat absorption and depend on caregivers for cooling and fluids.';
  } else if (age >= 45) {
    agePts = 5;
    ageReason = 'Middle-aged baseline with moderate heat-strain consideration during heavy exertion.';
  }
  personalFactors.push({
    factor: 'Age',
    points: agePts,
    maxPoints: 14,
    value: `${age} years`,
    explanation: ageReason
  });

  // Blood Pressure Status contribution (0–10 pts)
  let bpPts = 0;
  let bpReason = 'Normal reported blood pressure.';
  if (bp === 'high') {
    bpPts = 10;
    bpReason = 'High blood pressure (and potential prescribed blood-pressure or diuretic medications) can alter skin blood-flow cooling and fluid balance during heat.';
  } else if (bp === 'low') {
    bpPts = 9;
    bpReason = 'Low blood pressure increases susceptibility to heat-induced vasodilation, dehydration, and orthostatic dizziness.';
  } else if (bp === 'not_sure') {
    bpPts = 4;
    bpReason = 'Blood pressure status is uncertain; conservative heat precautions are applied without assuming a diagnosis.';
  }
  personalFactors.push({
    factor: 'Blood Pressure Status',
    points: bpPts,
    maxPoints: 10,
    value: profile.bloodPressureLabel || bp,
    explanation: bpReason
  });

  // Pregnancy Status contribution (0–6 pts)
  let pregPts = 0;
  let pregReason = 'Not reported as pregnant.';
  if (preg === 'pregnant') {
    pregPts = 6;
    pregReason = 'Pregnancy increases metabolic heat generation and cardiovascular workload, raising sensitivity to heat stress and dehydration.';
  } else if (preg === 'prefer_not_to_disclose') {
    pregReason = 'Preference not to disclose respected; no pregnancy risk points added.';
  }
  personalFactors.push({
    factor: 'Pregnancy Status',
    points: pregPts,
    maxPoints: 6,
    value: profile.pregnancyLabel || preg,
    explanation: pregReason
  });

  // Combine Environmental (70% weight => up to 70 pts) + Personal Vulnerability (up to 30 pts)
  const scaledEnvScore = Math.round(envRisk.score * 0.70);
  const personalTotal = agePts + bpPts + pregPts;
  const combinedScore = Math.max(0, Math.min(100, scaledEnvScore + personalTotal));
  const band = classifyRiskCategory(combinedScore);

  // Personalized Heat-Safety Recommendations Engine
  const recommendations = [];
  const warningSigns = [];
  const preventiveActions = [];

  const tempC = Number(env.temperatureC);
  const rh = Number(env.humidityPercent);
  const hi = envRisk.heatIndexC;
  const uv = isNum(env.uvIndex) ? Number(env.uvIndex) : null;
  const isHotOrHighRisk = combinedScore >= 50 || tempC >= 35 || hi >= 36;
  const isModerateOrAbove = combinedScore >= 25 || tempC >= 30 || hi >= 31;

  // Weather + Risk Level tailored recommendations
  if (combinedScore >= 75) {
    recommendations.push(`Severe Risk (${combinedScore}/100) at ${tempC} °C (Heat Index ${hi} °C): stay indoors in cooled or shaded spaces and postpone non-essential outdoor activity.`);
    preventiveActions.push('Use fans, cool damp cloths, or air conditioning; close sunlit blinds during peak afternoon heat.');
  } else if (combinedScore >= 50) {
    recommendations.push(`High Risk (${combinedScore}/100) at ${tempC} °C (Heat Index ${hi} °C): limit outdoor time between 11:00 and 16:00 and schedule cooling breaks every 20–30 minutes.`);
    preventiveActions.push('Plan outdoor errands for early morning or late evening when solar heat load drops.');
  } else if (combinedScore >= 25) {
    recommendations.push(`Moderate Risk (${combinedScore}/100) in current ${env.condition || 'weather'} (${tempC} °C, ${rh}% humidity): pace physical exertion and carry drinking water.`);
    preventiveActions.push('Wear loose, light-colored breathable cotton clothing and take shade breaks when warm.');
  } else {
    recommendations.push(`Low Risk (${combinedScore}/100) under current conditions (${tempC} °C, ${rh}% humidity): maintain routine hydration and check updates if afternoon heat increases.`);
    preventiveActions.push('Keep a reusable water bottle handy during outdoor commutes or exercise.');
  }

  if (rh >= 65 && tempC >= 28) {
    recommendations.push(`High relative humidity (${rh}%) slows sweat evaporation; rely on air movement, shade, or cooled spaces rather than sweating alone.`);
  }
  if (uv !== null && uv >= 6) {
    recommendations.push(`UV index is ${uv}: wear UV-protective sunglasses, a wide-brimmed hat, and broad-spectrum sunscreen if stepping outside.`);
  }

  // Age-personalized recommendations
  if (age >= 60) {
    recommendations.push(`Age ${age} precaution: take proactive cooling breaks before feeling thirsty, avoid outdoor peak heat, and set timed hydration reminders (unless a clinician restricts fluids).`);
    preventiveActions.push('Arrange daily check-ins with family or neighbours during warm days and keep living spaces ventilated or cooled.');
    warningSigns.push('Watch closely for subtle heat exhaustion signs in older adults: sudden fatigue, confusion, dizziness, nausea, or reduced sweating.');
  } else if (age <= 12) {
    recommendations.push(`Age ${age} child precaution: ensure active caregiver supervision outdoors, frequent cool-water breaks, and shaded play only.`);
    preventiveActions.push('Never leave children unattended in parked vehicles, even briefly.');
    warningSigns.push('Seek prompt help if a child becomes unusually irritable, lethargic, flushed, or refuses fluids.');
  } else {
    recommendations.push(`Adult activity guidance (age ${age}): ${isHotOrHighRisk ? 'reduce intense outdoor workouts and alternate work with shaded rest.' : 'hydrate before and after outdoor activity.'}`);
  }

  // Blood-pressure-personalized recommendations
  if (bp === 'high') {
    recommendations.push(`High blood pressure precaution: ${isModerateOrAbove ? 'heat adds extra strain on blood-pressure regulation—avoid sudden strenuous heat exposure and rest in a cool space.' : 'maintain steady hydration and avoid overheating during exercise.'} Follow your clinician’s hydration and medication guidance; never change or stop prescribed blood-pressure medications on your own.`);
    warningSigns.push('Contact a clinician promptly for severe headache, chest discomfort, shortness of breath, swelling, or dizziness during heat exposure.');
  } else if (bp === 'low') {
    recommendations.push(`Low blood pressure precaution: warm weather dilates blood vessels and can worsen lightheadedness; stay well hydrated, rise slowly from sitting or lying positions, and rest in cool shade immediately if dizzy. Seek medical guidance if faintness or dizziness persists.`);
    warningSigns.push('Watch for lightheadedness on standing, blurred vision, cold clammy skin, weakness, or near-fainting.');
  } else if (bp === 'not_sure') {
    recommendations.push('Blood pressure status unsure: pay attention to headaches, lightheadedness, or unusual fatigue in warm weather and consider checking your blood pressure at a clinic or pharmacy.');
  } else {
    recommendations.push('Normal blood pressure reported: support healthy circulation in warm conditions by sipping water consistently rather than waiting for intense thirst.');
  }

  // Pregnancy-personalized recommendations
  if (preg === 'pregnant') {
    recommendations.push(`Pregnancy heat precaution: pregnancy raises core metabolic heat and fluid needs. Prioritize cool indoor rest during peak warmth, sip water steadily (and oral rehydration if sweating), and avoid overheating in humid weather.`);
    warningSigns.push('Seek urgent obstetric or medical care if you notice dizziness, fainting, persistent nausea/vomiting, uterine contractions, fever, or reduced fetal movement.');
  } else if (preg === 'prefer_not_to_disclose') {
    recommendations.push('Privacy note: pregnancy disclosure was skipped. Anyone who may be pregnant or managing health conditions should apply extra cooling breaks and consult a maternity or healthcare clinician in hot weather.');
  }

  // Universal emergency heat-stroke warning signs
  warningSigns.push('Emergency signs (seek immediate medical care): confusion, slurred speech, fainting/collapse, seizures, or very high body temperature.');

  return {
    available: true,
    screeningStatus: `Completed — ${band.category} (${combinedScore}/100)`,
    score: combinedScore,
    maxScore: 100,
    category: band.category,
    levelKey: band.levelKey,
    color: band.color,
    thresholdsNote: THRESHOLDS_NOTE,
    environmentalScore: envRisk.score,
    scaledEnvironmentalContribution: scaledEnvScore,
    personalVulnerabilityContribution: personalTotal,
    explanation: `Combined screening score ${combinedScore}/100 (${band.category}) integrates ${scaledEnvScore}/70 pts from live environmental heat stress (${envRisk.score}/100 ${envRisk.category} at ${tempC} °C, ${rh}% RH, Heat Index ${hi} °C) plus ${personalTotal}/30 pts from personal screening inputs (Age ${age}, BP: ${profile.bloodPressureLabel}, Pregnancy: ${profile.pregnancyLabel}).`,
    environmentalFactors: envRisk.contributingFactors,
    personalFactors,
    recommendations,
    warningSigns,
    preventiveActions,
    medicalDisclaimer: 'Medical Disclaimer: HeatShield provides educational heat-safety screening only. It does NOT diagnose medical conditions, does NOT predict individual mortality or illness probability, and never recommends changing prescribed medication. Always consult a qualified healthcare professional for medical advice.'
  };
}

module.exports = {
  THRESHOLDS_NOTE,
  classifyRiskCategory,
  computeHeatIndexC,
  calculateEnvironmentalRiskScore,
  runPersonalizedScreening
};
