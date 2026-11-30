#!/usr/bin/env node
'use strict';

// Release gate: the browser suites in test/browser/, one after another.
//
//   npm run test:browser                 all seven suites
//   npm run test:browser -- listening    only the named suite(s)
//
// Sequential on purpose: listening.js and screen-guard.js use fixed ports,
// and every suite starts its own Di.Verse server on a throwaway copy of
// db/bible.db (the copy is made by each suite; db/bible.db is only read).
//
// Output and evidence go to qa-output/browser/ (git-ignored):
//   <suite>.log            full console output of the suite
//   <suite>/               screenshots / results JSON where the suite writes them
//   summary.json           per-suite outcome, exit code and duration
// CI uploads that folder, so a failure can be diagnosed from the run alone.
//
// Scope: CI seeds the four public-domain starter editions (npm run seed).
// That is not the owner's library: the full 57-edition check is
// scripts/qa-full-catalogue.js, run on the owner's Mac against a copy.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'qa-output', 'browser');
const SUITES = [
  { name: 'listening' },
  { name: 'mic-lifecycle', evidence: dir => [path.join(dir, 'results.json')] },
  { name: 'regression', evidence: dir => [dir] },
  { name: 'screen-guard' },
  { name: 'sermon-virtualset', evidence: dir => [dir] },
  { name: 'setup-database' },
  { name: 'translations' },
];
const TIMEOUT_MS = Number(process.env.BROWSER_SUITE_TIMEOUT_MS || 10 * 60000);

function runSuite(suite) {
  const dir = path.join(OUT, suite.name);
  fs.mkdirSync(dir, { recursive: true });
  const args = [path.join('test', 'browser', suite.name + '.js'), ...(suite.evidence ? suite.evidence(dir) : [])];
  const log = fs.createWriteStream(path.join(OUT, suite.name + '.log'));
  const started = Date.now();
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const relay = chunk => { process.stdout.write(chunk); log.write(chunk); };
    child.stdout.on('data', relay);
    child.stderr.on('data', relay);
    const timer = setTimeout(() => { relay(`\n[browser tests] ${suite.name} exceeded ${TIMEOUT_MS / 60000} min: stopped\n`); child.kill('SIGKILL'); }, TIMEOUT_MS);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      log.end();
      resolve({ suite: suite.name, ok: code === 0, exitCode: code, signal: signal || null, seconds: Math.round((Date.now() - started) / 100) / 10 });
    });
  });
}

(async () => {
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter(w => !SUITES.some(s => s.name === w));
  if (unknown.length) { console.error('[browser tests] unknown suite(s): ' + unknown.join(', ')); process.exit(2); }
  const run = wanted.length ? SUITES.filter(s => wanted.includes(s.name)) : SUITES;
  if (!fs.existsSync(path.join(ROOT, 'db', 'bible.db'))) {
    console.error('[browser tests] db/bible.db is missing: run `npm run seed` first (public-domain starter editions).');
    process.exit(2);
  }
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  console.log('[browser tests] ' + run.length + ' suite(s), sequential. Evidence: ' + path.relative(ROOT, OUT));
  console.log('[browser tests] Starter editions only; the full-library check is scripts/qa-full-catalogue.js (owner, on the Mac).');
  const results = [];
  for (const suite of run) {
    console.log(`\n========== ${suite.name} ==========`);
    const r = await runSuite(suite);
    results.push(r);
    console.log(`---------- ${suite.name}: ${r.ok ? 'PASSED' : 'FAILED (exit ' + (r.exitCode === null ? r.signal : r.exitCode) + ')'} in ${r.seconds} s`);
  }
  const failed = results.filter(r => !r.ok);
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ at: new Date().toISOString(), node: process.version, suites: results, passed: results.length - failed.length, failed: failed.length }, null, 2));
  console.log('\n[browser tests] Summary');
  for (const r of results) console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.suite.padEnd(18)} ${String(r.seconds).padStart(6)} s`);
  console.log(`[browser tests] ${results.length - failed.length} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
