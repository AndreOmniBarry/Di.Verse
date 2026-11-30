#!/usr/bin/env node
'use strict';

// Run the complete Di.Verse browser regression gate sequentially.
// Each suite starts its own server and uses an isolated, disposable database.
// Sequential execution avoids collisions in suites that reserve fixed ports.
//
// Usage:
//   node scripts/run-browser-tests.js
//   DIVERSE_BROWSER_TEST_TIMEOUT_MS=420000 node scripts/run-browser-tests.js
//
// Playwright must be installed locally or globally, and its Chromium browser
// must be installed. CI should pin the Playwright version explicitly.

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const BROWSER_DIR = path.join(ROOT, 'test', 'browser');
const SUITES = [
  'listening.js',
  'mic-lifecycle.js',
  'regression.js',
  'screen-guard.js',
  'sermon-virtualset.js',
  'setup-database.js',
  'translations.js'
];

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const configuredTimeout = Number.parseInt(process.env.DIVERSE_BROWSER_TEST_TIMEOUT_MS || '', 10);
const SUITE_TIMEOUT_MS = Number.isFinite(configuredTimeout) && configuredTimeout > 0
  ? configuredTimeout
  : DEFAULT_TIMEOUT_MS;

function loadPlaywright() {
  try {
    return require('playwright');
  } catch (localError) {
    try {
      const globalRoot = execSync('npm root -g', { encoding: 'utf8' }).trim();
      return require(path.join(globalRoot, 'playwright'));
    } catch (globalError) {
      throw new Error(
        'Playwright is not installed. Install the project-pinned Playwright package ' +
        'and run "npx playwright install chromium" before running browser tests.'
      );
    }
  }
}

function signalProcessTree(pid, signal) {
  if (!pid) return;
  if (process.platform === 'win32') {
    // taskkill is asynchronous; the caller waits briefly before continuing.
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true
    });
    killer.unref();
    return;
  }

  try {
    // POSIX suites run in their own process group so their server and browser
    // descendants can be cleaned up together on failure or timeout.
    process.kill(-pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

function processGroupExists(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function cleanProcessTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    signalProcessTree(pid, 'SIGTERM');
    await sleep(150);
    return;
  }

  signalProcessTree(pid, 'SIGTERM');
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline && processGroupExists(pid)) {
    await sleep(50);
  }
  if (processGroupExists(pid)) signalProcessTree(pid, 'SIGKILL');
}

function runSuite(file, index) {
  return new Promise(resolve => {
    const suitePath = path.join(BROWSER_DIR, file);
    const startedAt = Date.now();
    let timedOut = false;
    let settled = false;
    let timeoutTimer;
    let forceTimer;

    console.log('\n' + '='.repeat(76));
    console.log('[' + (index + 1) + '/' + SUITES.length + '] ' + file);
    console.log('Timeout: ' + Math.round(SUITE_TIMEOUT_MS / 1000) + ' seconds');
    console.log('='.repeat(76));

    const child = spawn(process.execPath, [suitePath], {
      cwd: ROOT,
      env: {
        ...process.env,
        NODE_NO_WARNINGS: process.env.NODE_NO_WARNINGS || '1'
      },
      stdio: 'inherit',
      detached: process.platform !== 'win32',
      windowsHide: true
    });

    const finish = async (code, signal, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      clearTimeout(forceTimer);
      await cleanProcessTree(child.pid);
      const durationMs = Date.now() - startedAt;
      const passed = !timedOut && !error && code === 0;
      const result = {
        suite: file,
        passed,
        timedOut,
        code: code === null ? null : code,
        signal: signal || null,
        durationMs,
        error: error ? error.message : null
      };
      console.log(
        '\n' + (passed ? 'PASS' : 'FAIL') + ' ' + file +
        ' (' + (durationMs / 1000).toFixed(1) + 's)' +
        (timedOut ? ' — timed out' : '') +
        (error ? ' — ' + error.message : '') +
        (!passed && code !== null ? ' — exit ' + code : '')
      );
      resolve(result);
    };

    child.once('error', error => { finish(null, null, error); });
    child.once('close', (code, signal) => { finish(code, signal, null); });

    timeoutTimer = setTimeout(() => {
      timedOut = true;
      console.error('\nTIMEOUT: terminating ' + file);
      signalProcessTree(child.pid, 'SIGTERM');
      forceTimer = setTimeout(() => signalProcessTree(child.pid, 'SIGKILL'), 2000);
      forceTimer.unref();
    }, SUITE_TIMEOUT_MS);
  });
}

async function main() {
  console.log('Di.Verse browser regression gate');
  console.log('Root: ' + ROOT);
  console.log('Suites: ' + SUITES.length + ', sequential execution');
  console.log('Per-suite timeout: ' + Math.round(SUITE_TIMEOUT_MS / 1000) + ' seconds');

  const playwright = loadPlaywright();
  const chromiumPath = playwright.chromium.executablePath();
  if (!fs.existsSync(chromiumPath)) {
    throw new Error(
      'Playwright is installed but Chromium is missing at:\n' + chromiumPath +
      '\nRun "npx playwright install chromium" (or the equivalent for the pinned global package).'
    );
  }

  for (const file of SUITES) {
    if (!fs.existsSync(path.join(BROWSER_DIR, file))) {
      throw new Error('Browser test is missing: ' + path.join(BROWSER_DIR, file));
    }
  }

  const results = [];
  for (let index = 0; index < SUITES.length; index++) {
    results.push(await runSuite(SUITES[index], index));
  }

  const passed = results.filter(result => result.passed).length;
  const failed = results.length - passed;
  const totalSeconds = results.reduce((sum, result) => sum + result.durationMs, 0) / 1000;

  console.log('\n' + '='.repeat(76));
  console.log('BROWSER REGRESSION SUMMARY');
  for (const result of results) {
    console.log(
      (result.passed ? 'PASS' : 'FAIL') + '  ' +
      result.suite.padEnd(24) + (result.durationMs / 1000).toFixed(1) + 's'
    );
  }
  console.log('-'.repeat(76));
  console.log(passed + ' passed, ' + failed + ' failed, ' + results.length + ' total');
  console.log('Suite runtime: ' + totalSeconds.toFixed(1) + 's');
  console.log('No suite is counted as passed until its process exits successfully.');
  console.log('='.repeat(76));

  if (failed) process.exitCode = 1;
}

main().catch(error => {
  console.error('\n[BROWSER GATE ERROR] ' + error.message);
  process.exitCode = 1;
});
