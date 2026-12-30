// Backup API keys. Any key setting in .env can hold several keys separated
// by commas, e.g. GROQ_API_KEY=gsk_main,gsk_backup
// A call goes out on the first key that isn't resting; if it hits its limit
// (429) or is rejected (401/403), that key rests and the same call is
// retried straight away on the next usable key.
const RATE_LIMIT_REST_MS = 10 * 60000;     // fallback when the provider gives no reset time
const REJECTED_REST_MS = 24 * 60 * 60000;  // bad/revoked key: leave it for a day

const restingUntil = new Map(); // key -> timestamp

function list(envName) {
  return String(process.env[envName] || '').split(',').map(k => k.trim()).filter(Boolean);
}

function available(envName) {
  const now = Date.now();
  return list(envName).filter(k => !(restingUntil.get(k) > now));
}

function retryAfterMs(err, now = Date.now()) {
  const headers = err && err.headers;
  let value;
  if (headers && typeof headers.get === 'function') value = headers.get('retry-after');
  else if (headers) value = headers['retry-after'] || headers['Retry-After'];
  if (value != null && String(value).trim() !== '') {
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1000, seconds * 1000);
    const date = Date.parse(String(value));
    if (Number.isFinite(date)) return Math.max(1000, date - now);
  }
  return RATE_LIMIT_REST_MS;
}

function cooldownError(envName, waitMs) {
  const err = new Error(`${envName} keys are temporarily rate-limited; retry in about ${Math.ceil(waitMs / 1000)} seconds`);
  err.code = 'KEYS_COOLDOWN';
  err.status = 429; // callers can use their normal provider failover path
  err.retryAfterMs = waitMs;
  return err;
}

// Runs fn(key) with each usable key in turn until one succeeds.
async function withKey(envName, fn) {
  const all = list(envName);
  if (!all.length) {
    const err = new Error(`${envName} is not set`);
    err.code = 'NO_KEY';
    throw err;
  }

  const now = Date.now();
  const usable = all.filter(key => !(restingUntil.get(key) > now));
  // Never hammer keys whose provider cooldown has not expired. If every key
  // is resting, fail immediately and let the caller use its configured
  // secondary provider (Claude for detection, OpenAI for transcription).
  if (!usable.length) {
    const next = Math.min(...all.map(key => restingUntil.get(key) || now));
    throw cooldownError(envName, Math.max(1000, next - now));
  }

  let lastErr;
  for (const key of usable) {
    try {
      return await fn(key);
    } catch (err) {
      lastErr = err;
      const status = err.status;
      if (status !== 429 && status !== 401 && status !== 403) throw err;
      const wait = status === 429 ? retryAfterMs(err) : REJECTED_REST_MS;
      restingUntil.set(key, Date.now() + wait);
      if (usable.length > 1) console.log(`[Keys] ${envName} key …${key.slice(-4)} ${status === 429 ? 'hit its limit' : 'was rejected'} — trying the next usable key`);
    }
  }
  throw lastErr;
}

module.exports = { withKey, list, available, _reset: () => restingUntil.clear() };
