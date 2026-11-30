#!/usr/bin/env node
'use strict';

// Release gate: the browser suites in test/browser/, one after another.
// Usage: npm run test:browser; or npm run test:browser -- listening
// Tests that reserve fixed ports must run sequentially. Every suite makes
// its own throwaway DB copy; the repository db/bible.db is only read.
//
// Logs and evidence go to qa-output/browser/ (git-ignored):
//   <suite>.log, suite screenshot/results directories, and summary.json.
// CI uploads this folder whether the workflow succeeds or fails.
//
// CI seeds only four public-domain starter editions. The owner's full
// 57-edition library is checked separately on the Mac against a copy.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'qa-output', 'browser');
const SUITES = [
  { name: 'listening' },
  { name: 'mic-lifecycle', evidence: dir => [path.join(dir, 'results.json')] },
  { name: 'regression', evidence: dir => [dir] },
  { name: 'screen-guard' },
  { name: 'sermon-virtualset', evidence: dir => [dir] },
  { name: 'setup-database' },
  { name: 'translations' }
];

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const requestedTimeout = Number.parseInt(process.env.BROWSER_SUITE_TIMEOUT_MS || '', 10);
const TIMEOUT_MS = Number.isFinite(requestedTimeout) && requestedTimeout > 0
  ? requestedTimeout
  : DEFAULT_TIMEOUT_MS;
const IS_WINDOWS = process.platform === 'win32';

let activeChild = null;
let interruptedBy = null;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function processGroupExists(pid) {
  if (!pid) return false;
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

async function killWindowsTree(pid) {
  if (!pid) return;
  await new Promise(resolve => {
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true
    });
    killer.once('error', resolve);
    killer.once('close', resolve);
  });
}

async function terminateProcessTree(pid) {
  if (!pid) return;

  if (IS_WINDOWS) {
    await killWindowsTree(pid);
    return;
  }

  // Each suite runs in its own process group. This includes the test runner,
  // its Di.Verse server and Chromium descendants. Killing only the Node test
  // process can leave those children behind after a timeout or assertion.
  try {
    process.kill(-pid, 'SIGTERM');
  } catch (error) {
    if (error.code === 'ESRCH') return;
    throw error;
  }

  const deadline = Date.now() + 2000;
  while (Date.now() < deadline && processGroupExists(pid)) await sleep(50);
  if (processGroupExists(pid)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
}

function relayOutput(chunk, log) {
  process.stdout.write(chunk);
  log.write(chunk);
}

function runSuite(suite) {
  const dir = path.join(OUT, suite.name);
  fs.mkdirSync(dir, { recursive: true });

  const args = [
    path.join('test', 'browser', suite.name + '.js'),
    ...(suite.evidence ? suite.evidence(dir) : [])
  ];
  const log = fs.createWriteStream(path.join(OUT, suite.name + '.log'));
  const started = Date.now();

  return new Promise(resolve => {
    const child = spawn(process.execPath, args, {
      cwd: ROOT,
      env: { ...process.env, NODE_NO_WARNINGS: process.env.NODE_NO_WARNINGS || '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !IS_WINDOWS,
      windowsHide: true
    });

    activeChild = child;
    let settled = false;
    let timedOut = false;
    let spawnError = null;
    let timeoutTimer;

    child.stdout?.on('data', chunk => relayOutput(chunk, log));
    child.stderr?.on('data', chunk => relayOutput(chunk, log));

    const finish = async (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);

      // Clean up descendants after success or failure. Some suites start a
      // local server before asserting and may exit before their teardown.
      try {
        await terminateProcessTree(child.pid);
      } catch (error) {
        spawnError = spawnError || error;
      }

      if (activeChild === child) activeChild = null;
      await new Promise(done => log.end(done));

      const durationMs = Date.now() - started;
      const ok = !timedOut && !spawnError && code === 0;
      resolve({
        suite: suite.name,
        ok,
        timedOut,
        exitCode: code === null ? null : code,
        signal: signal || null,
        seconds: Math.round(durationMs / 100) / 10,
        error: spawnError ? spawnError.message : null
      });
    };

    child.once('error', error => {
      spawnError = error;
      void finish(null, null);
    });
    child.once('close', (code, signal) => { void finish(code, signal); });

    timeoutTimer = setTimeout(() => {
      timedOut = true;
      relayOutput(
        Buffer.from('\n[browser tests] ' + suite.name + ' exceeded ' +
          Math.round(TIMEOUT_MS / 1000) + ' s; terminating its full process tree\n'),
        log
      );
      void terminateProcessTree(child.pid);
    }, TIMEOUT_MS);
  });
}

function handleParentSignal(signal) {
  if (interruptedBy) return;
  interruptedBy = signal;
  console.error('\n[browser tests] Received ' + signal + '; stopping the active suite.');
  if (activeChild) void terminateProcessTree(activeChild.pid);
}

process.on('SIGINT', () => handleParentSignal('SIGINT'));
process.on('SIGTERM', () => handleParentSignal('SIGTERM'));

async function main() {
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter(name => !SUITES.some(suite => suite.name === name));
  if (unknown.length) {
    throw new Error('Unknown suite(s): ' + unknown.join(', ') +
      '. Available: ' + SUITES.map(suite => suite.name).join(', '));
  }

  const selected = wanted.length
    ? SUITES.filter(suite => wanted.includes(suite.name))
    : SUITES;

  if (!fs.existsSync(path.join(ROOT, 'db', 'bible.db'))) {
    throw new Error('db/bible.db is missing. Run npm run seed first (public-domain starter editions).');
  }

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  console.log('[browser tests] ' + selected.length + ' suite(s), sequential.');
  console.log('[browser tests] Per-suite timeout: ' + Math.round(TIMEOUT_MS / 1000) + ' s.');
  console.log('[browser tests] Evidence: ' + path.relative(ROOT, OUT));
  console.log('[browser tests] Starter editions only; the full-library check is scripts/qa-full-catalogue.js (owner, on the Mac).');

  const results = [];
  for (const suite of selected) {
    if (interruptedBy) break;
    console.log('\n========== ' + suite.name + ' ==========');
    const result = await runSuite(suite);
    results.push(result);
    const status = result.ok
      ? 'PASSED'
      : 'FAILED (' + (result.timedOut ? 'timeout' : result.exitCode === null ? result.error || result.signal : 'exit ' + result.exitCode) + ')';
    console.log('---------- ' + suite.name + ': ' + status + ' in ' + result.seconds + ' s');
  }

  const failed = results.filter(result => !result.ok);
  const summary = {
    at: new Date().toISOString(),
    node: process.version,
    interruptedBy,
    requested: selected.map(suite => suite.name),
    suites: results,
    passed: results.length - failed.length,
    failed: failed.length,
    notRun: selected.length - results.length
  };

  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log('\n[browser tests] Summary');
  for (const result of results) {
    console.log('  ' + (result.ok ? 'PASS' : 'FAIL') + '  ' +
      result.suite.padEnd(18) + String(result.seconds).padStart(6) + ' s');
  }
  console.log('[browser tests] ' + summary.passed + ' passed, ' + summary.failed +
    ' failed, ' + summary.notRun + ' not run.');

  if (interruptedBy) process.exitCode = interruptedBy === 'SIGINT' ? 130 : 143;
  else if (failed.length || summary.notRun) process.exitCode = 1;
}

main().catch(error => {
  console.error('\n[BROWSER GATE ERROR] ' + error.message);
  process.exitCode = 1;
});
