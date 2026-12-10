/**
 * Simple in-memory + optional file-backed TTL cache for HeatShield API requests.
 * Reduces redundant calls to WeatherAPI, Open-Meteo, NOAA CPC, and India Post APIs.
 */
const fs = require('fs');
const path = require('path');

const CACHE_DIR = path.join(__dirname, '..', 'cache');
const memoryCache = new Map();

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function safeKey(key) {
  return String(key).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140);
}

/**
 * Retrieve cached value if unexpired.
 * @param {string} key
 * @param {boolean} persistToDisk
 */
function get(key, persistToDisk = false) {
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && mem.expiresAt > now) {
    return mem.value;
  }
  if (mem) memoryCache.delete(key);

  if (persistToDisk) {
    const file = path.join(CACHE_DIR, `${safeKey(key)}.json`);
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (parsed && parsed.expiresAt > now) {
          memoryCache.set(key, parsed);
          return parsed.value;
        }
        fs.unlinkSync(file);
      } catch (_err) {
        // Ignore corrupted cache files
      }
    }
  }
  return null;
}

/**
 * Store a value in cache for ttlMs milliseconds.
 * @param {string} key
 * @param {*} value
 * @param {number} ttlMs
 * @param {boolean} persistToDisk
 */
function set(key, value, ttlMs = 15 * 60 * 1000, persistToDisk = false) {
  const entry = { expiresAt: Date.now() + ttlMs, value };
  memoryCache.set(key, entry);
  if (persistToDisk) {
    try {
      ensureCacheDir();
      const file = path.join(CACHE_DIR, `${safeKey(key)}.json`);
      fs.writeFileSync(file, JSON.stringify(entry), 'utf8');
    } catch (_err) {
      // Disk caching is best-effort
    }
  }
  return value;
}

function clearMemory() {
  memoryCache.clear();
}

module.exports = { get, set, clearMemory };
