const test = require('node:test');
const assert = require('node:assert/strict');
const { validateScreeningProfile, validatePincode } = require('../services/validationService');
const {
  calculateEnvironmentalRiskScore,
  runPersonalizedScreening,
  classifyRiskCategory,
  computeHeatIndexC
} = require('../services/healthScreeningService');

test('validateScreeningProfile validates age, BP status, and non-forced pregnancy status', () => {
  const missing = validateScreeningProfile({ age: '', bloodPressureStatus: '' });
  assert.equal(missing.valid, false);
  assert.ok(missing.missingFields.includes('age'));
  assert.ok(missing.missingFields.includes('bloodPressureStatus'));

  // Pregnancy is optional and defaults cleanly to prefer_not_to_disclose
  const noDisclosure = validateScreeningProfile({
    age: 35,
    bloodPressureStatus: 'normal'
  });
  assert.equal(noDisclosure.valid, true);
  assert.equal(noDisclosure.normalized.pregnancyStatus, 'prefer_not_to_disclose');

  const highBpPregnant = validateScreeningProfile({
    age: 31,
    bloodPressureStatus: 'High blood pressure',
    pregnancyStatus: 'Pregnant'
  });
  assert.equal(highBpPregnant.valid, true);
  assert.equal(highBpPregnant.normalized.bloodPressureStatus, 'high');
  assert.equal(highBpPregnant.normalized.pregnancyStatus, 'pregnant');
});

test('validatePincode validates 6-digit Indian pincodes', () => {
  assert.equal(validatePincode('110001').valid, true);
  assert.equal(validatePincode('011001').valid, false);
  assert.equal(validatePincode('11001').valid, false);
});

test('classifyRiskCategory uses 0-24 Low, 25-49 Moderate, 50-74 High, 75-100 Severe', () => {
  assert.equal(classifyRiskCategory(10).category, 'Low Risk');
  assert.equal(classifyRiskCategory(25).category, 'Moderate Risk');
  assert.equal(classifyRiskCategory(50).category, 'High Risk');
  assert.equal(classifyRiskCategory(75).category, 'Severe Risk');
});

test('calculateEnvironmentalRiskScore returns unavailable if weather missing and scales with heat', () => {
  const missing = calculateEnvironmentalRiskScore({});
  assert.equal(missing.available, false);
  assert.equal(missing.score, null);

  const cool = calculateEnvironmentalRiskScore({ temperatureC: 20, humidityPercent: 45, uvIndex: 2, windKph: 15, condition: 'Clear' });
  const hot = calculateEnvironmentalRiskScore({ temperatureC: 44, humidityPercent: 70, uvIndex: 10, windKph: 4, condition: 'Sunny' });
  assert.equal(cool.available, true);
  assert.equal(hot.available, true);
  assert.ok(hot.score > cool.score);
  assert.ok(computeHeatIndexC(44, 70) > 44);
});

test('runPersonalizedScreening tailors recommendations to age, BP status, pregnancy, and weather', () => {
  const hotEnv = { temperatureC: 40, humidityPercent: 60, uvIndex: 8, windKph: 6, condition: 'Sunny' };

  const olderHighBp = runPersonalizedScreening(
    { age: 72, bloodPressureStatus: 'high', bloodPressureLabel: 'High blood pressure', pregnancyStatus: 'not_pregnant', pregnancyLabel: 'Not pregnant' },
    hotEnv
  );
  const youngLowBpPreg = runPersonalizedScreening(
    { age: 27, bloodPressureStatus: 'low', bloodPressureLabel: 'Low blood pressure', pregnancyStatus: 'pregnant', pregnancyLabel: 'Pregnant' },
    hotEnv
  );

  assert.equal(olderHighBp.available, true);
  assert.equal(youngLowBpPreg.available, true);
  assert.notDeepEqual(olderHighBp.recommendations, youngLowBpPreg.recommendations);
  assert.ok(olderHighBp.recommendations.some(r => /never change or stop prescribed blood-pressure medications/i.test(r)));
  assert.ok(youngLowBpPreg.recommendations.some(r => /Pregnancy heat precaution/i.test(r)));
  assert.ok(youngLowBpPreg.recommendations.some(r => /Low blood pressure precaution/i.test(r)));
  assert.ok(/does NOT diagnose/i.test(olderHighBp.medicalDisclaimer));
});
