/**
 * Location resolution service for Indian States/UTs and 6-digit Indian Pincodes.
 * Also provides documented IMD terrain classifications (plains / coastal / hilly)
 * for representative state coordinates when evaluating IMD heatwave thresholds.
 */
const fs = require('fs');
const path = require('path');
const cache = require('./cacheService');
const { validatePincode } = require('./validationService');

const STATES_PATH = path.join(__dirname, '..', '..', 'states.json');

// Documented IMD terrain classification at state/UT level for threshold selection.
// Mixed states with both coastal/plains or hills/plains note representative-coordinate scope.
const STATE_TERRAIN = {
  'Andhra Pradesh': { terrain: 'coastal', note: 'Representative coordinate (Vijayawada/coastal-plains transition); coastal districts follow 37°C IMD criterion, interior plains 40°C.' },
  'Arunachal Pradesh': { terrain: 'hilly', note: 'Hilly region (30°C IMD heatwave criterion).' },
  'Assam': { terrain: 'plains', note: 'Brahmaputra plains (40°C IMD heatwave criterion).' },
  'Bihar': { terrain: 'plains', note: 'Gangetic plains (40°C IMD heatwave criterion).' },
  'Chhattisgarh': { terrain: 'plains', note: 'Central plains (40°C IMD heatwave criterion).' },
  'Goa': { terrain: 'coastal', note: 'Coastal region (37°C IMD heatwave criterion).' },
  'Gujarat': { terrain: 'plains', note: 'Interior Gujarat plains (40°C IMD criterion); coastal Saurashtra/Kutch uses 37°C.' },
  'Haryana': { terrain: 'plains', note: 'Northwest plains (40°C IMD heatwave criterion).' },
  'Himachal Pradesh': { terrain: 'hilly', note: 'Hilly region (30°C IMD heatwave criterion).' },
  'Jharkhand': { terrain: 'plains', note: 'Plateau/plains (40°C IMD heatwave criterion).' },
  'Karnataka': { terrain: 'plains', note: 'Interior Karnataka (40°C IMD criterion); coastal Karnataka uses 37°C.' },
  'Kerala': { terrain: 'coastal', note: 'Coastal region (37°C IMD heatwave criterion).' },
  'Madhya Pradesh': { terrain: 'plains', note: 'Central plains (40°C IMD heatwave criterion).' },
  'Maharashtra': { terrain: 'plains', note: 'Interior Maharashtra (40°C IMD criterion); Konkan coast uses 37°C.' },
  'Manipur': { terrain: 'hilly', note: 'Hilly region (30°C IMD heatwave criterion).' },
  'Meghalaya': { terrain: 'hilly', note: 'Hilly region (30°C IMD heatwave criterion).' },
  'Mizoram': { terrain: 'hilly', note: 'Hilly region (30°C IMD heatwave criterion).' },
  'Nagaland': { terrain: 'hilly', note: 'Hilly region (30°C IMD heatwave criterion).' },
  'Odisha': { terrain: 'plains', note: 'Interior Odisha (40°C IMD criterion); coastal Odisha uses 37°C.' },
  'Punjab': { terrain: 'plains', note: 'Northwest plains (40°C IMD heatwave criterion).' },
  'Rajasthan': { terrain: 'plains', note: 'Arid/semi-arid plains (40°C IMD heatwave criterion).' },
  'Sikkim': { terrain: 'hilly', note: 'Hilly region (30°C IMD heatwave criterion).' },
  'Tamil Nadu': { terrain: 'plains', note: 'Interior Tamil Nadu (40°C IMD criterion); coastal Tamil Nadu uses 37°C.' },
  'Telangana': { terrain: 'plains', note: 'Deccan plateau/plains (40°C IMD heatwave criterion).' },
  'Tripura': { terrain: 'plains', note: 'Plains/low hills (40°C IMD heatwave criterion).' },
  'Uttar Pradesh': { terrain: 'plains', note: 'Gangetic plains (40°C IMD heatwave criterion).' },
  'Uttarakhand': { terrain: 'hilly', note: 'Hilly region (30°C IMD heatwave criterion).' },
  'West Bengal': { terrain: 'plains', note: 'Gangetic plains (40°C IMD criterion); coastal/sub-Himalayan areas differ.' },
  'Andaman and Nicobar Islands': { terrain: 'coastal', note: 'Island/coastal region (37°C IMD heatwave criterion).' },
  'Chandigarh': { terrain: 'plains', note: 'Northwest plains (40°C IMD heatwave criterion).' },
  'Dadra and Nagar Haveli and Daman and Diu': { terrain: 'coastal', note: 'Coastal region (37°C IMD heatwave criterion).' },
  'Delhi': { terrain: 'plains', note: 'Northwest plains (40°C IMD heatwave criterion).' },
  'Jammu and Kashmir': { terrain: 'hilly', note: 'Hilly region (30°C IMD heatwave criterion).' },
  'Ladakh': { terrain: 'hilly', note: 'High-altitude hilly region (30°C IMD heatwave criterion).' },
  'Lakshadweep': { terrain: 'coastal', note: 'Island/coastal region (37°C IMD heatwave criterion).' },
  'Puducherry': { terrain: 'coastal', note: 'Coastal region (37°C IMD heatwave criterion).' }
};

function getStates() {
  const raw = fs.readFileSync(STATES_PATH, 'utf8');
  return JSON.parse(raw);
}

function normalizeStateName(name) {
  if (!name) return '';
  const trimmed = String(name).trim().toLowerCase();
  const aliases = {
    'andman and nicobar islands': 'andaman and nicobar islands',
    'dadra & nagar haveli': 'dadra and nagar haveli and daman and diu',
    'daman & diu': 'dadra and nagar haveli and daman and diu',
    'nct of delhi': 'delhi',
    'jammu & kashmir': 'jammu and kashmir',
    'pondicherry': 'puducherry',
    'orissa': 'odisha',
    'uttaranchal': 'uttarakhand'
  };
  return aliases[trimmed] || trimmed;
}

function findStateByName(name) {
  const norm = normalizeStateName(name);
  return getStates().find(s => normalizeStateName(s.name) === norm) || null;
}

function getTerrainInfo(stateName) {
  return STATE_TERRAIN[stateName] || {
    terrain: 'unknown',
    note: 'Terrain classification unavailable; official IMD heatwave threshold cannot be assumed.'
  };
}

/**
 * Resolve an Indian 6-digit pincode + optional state name to coordinates and metadata.
 * Sends NO personal health information to external APIs.
 */
async function resolveLocation({ stateName = null, pincode = null }) {
  const states = getStates();
  const matchedState = stateName ? findStateByName(stateName) : null;

  let pinCheck = { valid: false, provided: false };
  if (pincode !== null && pincode !== undefined && String(pincode).trim() !== '') {
    pinCheck = validatePincode(pincode);
    if (!pinCheck.valid) {
      return { valid: false, error: pinCheck.error };
    }
  }

  if (!matchedState && !pinCheck.valid) {
    return { valid: false, error: 'Either a valid State/UT or a valid 6-digit Indian pincode is required.' };
  }

  if (!pinCheck.valid) {
    const terrain = getTerrainInfo(matchedState.name);
    return {
      valid: true,
      state: matchedState.name,
      lat: matchedState.lat,
      lon: matchedState.lon,
      pincode: null,
      district: null,
      postOffice: null,
      coordinatePrecision: 'state_representative',
      pincodeMismatchWarning: null,
      terrainInfo: terrain,
      source: 'HeatShield states.json representative coordinates'
    };
  }

  const cacheKey = `loc:pin:${pinCheck.pincode}`;
  const cachedPin = cache.get(cacheKey, true);
  let pinData = cachedPin;

  if (!pinData) {
    try {
      const resp = await fetch(`https://api.postalpincode.in/pincode/${encodeURIComponent(pinCheck.pincode)}`, {
        signal: AbortSignal.timeout(8000)
      });
      if (resp.ok) {
        const json = await resp.json();
        const entry = Array.isArray(json) ? json[0] : null;
        if (entry && entry.Status === 'Success' && Array.isArray(entry.PostOffice) && entry.PostOffice.length > 0) {
          const po = entry.PostOffice[0];
          pinData = {
            resolved: true,
            state: po.State,
            district: po.District,
            block: po.Block && po.Block !== 'NA' ? po.Block : null,
            postOffice: po.Name,
            country: po.Country
          };
          cache.set(cacheKey, pinData, 7 * 24 * 60 * 60 * 1000, true);
        } else {
          pinData = { resolved: false, reason: entry?.Message || 'Pincode not found in India Post directory.' };
        }
      }
    } catch (err) {
      pinData = { resolved: false, reason: `Postal lookup unavailable: ${err.message}` };
    }
  }

  const effectiveStateObj = (pinData?.resolved && findStateByName(pinData.state)) || matchedState;
  if (!effectiveStateObj) {
    return {
      valid: false,
      error: pinData?.reason || 'Could not resolve pincode to a valid Indian State/UT.'
    };
  }

  let lat = effectiveStateObj.lat;
  let lon = effectiveStateObj.lon;
  let coordinatePrecision = 'state_representative_fallback';
  let geoSource = 'India Post Pincode + state representative fallback';

  if (pinData?.resolved) {
    const queries = [pinData.block, pinData.district, pinData.postOffice]
      .filter(Boolean)
      .map(q => `${q}, ${pinData.state}`);

    for (const q of queries) {
      const geoCacheKey = `geo:${q.toLowerCase()}`;
      let geo = cache.get(geoCacheKey, true);
      if (!geo) {
        try {
          const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
          url.searchParams.set('name', q.split(',')[0].trim());
          url.searchParams.set('count', '5');
          url.searchParams.set('countryCode', 'IN');
          const gr = await fetch(url, { signal: AbortSignal.timeout(6000) });
          if (gr.ok) {
            const gj = await gr.json();
            const results = gj.results || [];
            const match = results.find(r =>
              normalizeStateName(r.admin1 || '') === normalizeStateName(effectiveStateObj.name)
            ) || results[0];
            if (match && Number.isFinite(match.latitude) && Number.isFinite(match.longitude)) {
              geo = { lat: match.latitude, lon: match.longitude, matchedName: match.name };
              cache.set(geoCacheKey, geo, 30 * 24 * 60 * 60 * 1000, true);
            }
          }
        } catch (_err) {
          // Fallback cleanly to next query or state coordinate
        }
      }
      if (geo) {
        lat = geo.lat;
        lon = geo.lon;
        coordinatePrecision = 'district_or_town_geocoded';
        geoSource = `India Post Pincode (${pinCheck.pincode}) + Open-Meteo Geocoding (${geo.matchedName})`;
        break;
      }
    }
  }

  let pincodeMismatchWarning = null;
  if (matchedState && pinData?.resolved) {
    const resolvedState = findStateByName(pinData.state);
    if (resolvedState && resolvedState.name !== matchedState.name) {
      pincodeMismatchWarning = `Pincode ${pinCheck.pincode} belongs to ${resolvedState.name} (${pinData.district}), which differs from selected state ${matchedState.name}. Using pincode location.`;
    }
  }

  return {
    valid: true,
    state: effectiveStateObj.name,
    selectedState: matchedState ? matchedState.name : effectiveStateObj.name,
    lat: Number(lat.toFixed(4)),
    lon: Number(lon.toFixed(4)),
    pincode: pinCheck.pincode,
    pincodeResolved: Boolean(pinData?.resolved),
    pincodeLookupNote: pinData?.resolved ? null : (pinData?.reason || 'Could not resolve pincode; used selected state coordinates.'),
    district: pinData?.district || null,
    postOffice: pinData?.postOffice || null,
    coordinatePrecision,
    pincodeMismatchWarning,
    terrainInfo: getTerrainInfo(effectiveStateObj.name),
    source: geoSource
  };
}

module.exports = {
  getStates,
  findStateByName,
  normalizeStateName,
  getTerrainInfo,
  resolveLocation
};
