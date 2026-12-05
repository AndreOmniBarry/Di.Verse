// Server-side phase timings: durations in milliseconds by phase name, kept in
// memory only (the last 200 per phase). No wording, references, audio,
// payloads or keys: a phase label and a number.
'use strict';
const { performance } = require('node:perf_hooks');

const KEEP = 200;
const samples = new Map();
const failures = new Map();   // phase → { kind: count }

// A failure or timeout in a phase, by kind ("timeout", "error"…)
function fail(phase, kind) {
  let f = failures.get(phase);
  if (!f) failures.set(phase, (f = {}));
  f[kind] = (f[kind] || 0) + 1;
}

function record(phase, ms) {
  if (!Number.isFinite(ms)) return;
  let list = samples.get(phase);
  if (!list) samples.set(phase, (list = []));
  list.push(Math.round(Math.max(0, ms) * 1000) / 1000);
  if (list.length > KEEP) list.shift();
}

// Times fn() under phase and returns its result
function time(phase, fn) {
  const t = performance.now();
  try { return fn(); } finally { record(phase, performance.now() - t); }
}

function report() {
  const out = {};
  for (const [phase, list] of samples) {
    if (!list.length) continue;
    const s = list.slice().sort((a, b) => a - b);
    const median = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
    out[phase] = { count: s.length, medianMs: +median.toFixed(3), p95Ms: s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)], maxMs: s[s.length - 1] };
  }
  for (const [phase, f] of failures) (out[phase] || (out[phase] = { count: 0 })).failures = { ...f };
  return out;
}

function reset() { samples.clear(); failures.clear(); }

module.exports = { record, fail, time, report, reset, now: () => performance.now() };
