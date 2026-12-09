/**
 * Validation utilities for HeatShield user screening inputs,
 * location inputs, coordinates, and calendar dates.
 * Never fabricates default values for missing required inputs.
 */

function toFiniteNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function normalizeBloodPressureStatus(raw) {
  if (typeof raw !== 'string') return '';
  const s = raw.trim().toLowerCase();
  if (['normal'].includes(s)) return 'normal';
  if (['high', 'high_bp', 'high blood pressure', 'hypertension'].includes(s)) return 'high';
  if (['low', 'low_bp', 'low blood pressure', 'hypotension'].includes(s)) return 'low';
  if (['not_sure', 'not sure', 'unsure', 'unknown'].includes(s)) return 'not_sure';
  return '';
}

function normalizePregnancyStatus(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return 'prefer_not_to_disclose';
  }
  const s = String(raw).trim().toLowerCase();
  if (['pregnant', 'yes', '1', 'true'].includes(s)) return 'pregnant';
  if (['not_pregnant', 'not pregnant', 'no', '0', 'false'].includes(s)) return 'not_pregnant';
  if (['prefer_not_to_disclose', 'prefer not to disclose', 'prefer_not_to_say', 'unknown', 'unsure'].includes(s)) {
    return 'prefer_not_to_disclose';
  }
  return null;
}

const BP_LABELS = {
  normal: 'Normal',
  high: 'High blood pressure',
  low: 'Low blood pressure',
  not_sure: 'Not sure'
};

const PREGNANCY_LABELS = {
  pregnant: 'Pregnant',
  not_pregnant: 'Not pregnant',
  prefer_not_to_disclose: 'Prefer not to disclose'
};

/**
 * Validate the Heat Risk Screening form inputs:
 * 1. Age (required, 1–120)
 * 2. Blood pressure status (required: Normal / High blood pressure / Low blood pressure / Not sure)
 * 3. Pregnancy status (optional/non-forced: Pregnant / Not pregnant / Prefer not to disclose)
 */
function validateScreeningProfile(input = {}) {
  const errors = [];
  const missingFields = [];

  const age = toFiniteNumber(input.age);
  if (age === null) {
    missingFields.push('age');
    errors.push('Age is required.');
  } else if (age < 1 || age > 120) {
    errors.push('Age must be between 1 and 120 years.');
  }

  const bpStatus = normalizeBloodPressureStatus(input.bloodPressureStatus || input.bloodPressure || '');
  if (!bpStatus) {
    missingFields.push('bloodPressureStatus');
    errors.push('Please select a blood pressure status (Normal, High blood pressure, Low blood pressure, or Not sure).');
  }

  const pregnancyStatus = normalizePregnancyStatus(input.pregnancyStatus ?? input.pregnancy);
  if (pregnancyStatus === null) {
    errors.push('Invalid pregnancy status selection.');
  }

  return {
    valid: errors.length === 0,
    errors,
    missingFields,
    normalized: {
      age: age !== null ? Math.round(age) : null,
      bloodPressureStatus: bpStatus || null,
      bloodPressureLabel: bpStatus ? BP_LABELS[bpStatus] : null,
      pregnancyStatus: pregnancyStatus || 'prefer_not_to_disclose',
      pregnancyLabel: PREGNANCY_LABELS[pregnancyStatus || 'prefer_not_to_disclose']
    }
  };
}

function validateCoordinates(latRaw, lonRaw) {
  const lat = Number(latRaw);
  const lon = Number(lonRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return { valid: false, error: 'Valid latitude (-90..90) and longitude (-180..180) are required.' };
  }
  return { valid: true, lat, lon };
}

function validatePincode(pincodeRaw) {
  if (pincodeRaw === undefined || pincodeRaw === null || String(pincodeRaw).trim() === '') {
    return { valid: false, provided: false, error: '6-digit Indian pincode is required.' };
  }
  const pincode = String(pincodeRaw).trim();
  if (!/^[1-9][0-9]{5}$/.test(pincode)) {
    return { valid: false, provided: true, error: 'Pincode must be a valid 6-digit Indian postal code (cannot start with 0).' };
  }
  return { valid: true, provided: true, pincode };
}

function validateIsoDate(dateRaw) {
  if (!dateRaw || typeof dateRaw !== 'string') {
    return { valid: false, error: 'Date in YYYY-MM-DD format is required.' };
  }
  const trimmed = dateRaw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { valid: false, error: 'Date must match YYYY-MM-DD format.' };
  }
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
    return { valid: false, error: 'Invalid calendar date.' };
  }
  return { valid: true, date: trimmed };
}

module.exports = {
  toFiniteNumber,
  normalizeBloodPressureStatus,
  normalizePregnancyStatus,
  validateScreeningProfile,
  validateCoordinates,
  validatePincode,
  validateIsoDate
};
