#!/usr/bin/env node
'use strict';

// Release gate: run the browser suites sequentially. Some reserve fixed ports.
// Each suite uses a disposable copy of db/bible.db; the repository DB is read only.
//
// Usage: npm run test:browser
//        npm run test:browser -- screen-guard
//        npm run test:browser -- --ui=lushly   every Operator suite with the
//          Operator in its Lushly interface (evidence: qa-output/browser-lushly)
//        npm run test:browser -- --ui=lushly --size=1.5   the same, at the
//          Lushly interface size 150 % (Appearance)
//
// Logs, screenshots and result files go to qa-output/browser/ for CI upload.
// CI seeds four public-domain starter editions. The owner's 57-edition check
// remains a separate Mac validation against a copy of the owner's library.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const uiArg = process.argv.find(a => a.startsWith('--ui='));
const UI = uiArg ? uiArg.slice(5) : '';
if (UI && UI !== 'lushly' && UI !== 'classic') throw new Error('--ui must be lushly or classic');
const sizeArg = process.argv.find(a => a.startsWith('--size='));
const SIZE = sizeArg ? sizeArg.slice(7) : '';
if (SIZE && (UI !== 'lushly' || !['1', '1.1', '1.25', '1.5', '1.75', '2'].includes(SIZE))) throw new Error('--size needs --ui=lushly and one of 1, 1.1, 1.25, 1.5, 1.75, 2');
const OUT = path.join(ROOT, 'qa-output', UI ? 'browser-' + UI + (SIZE ? '-' + SIZE : '') : 'browser');
// Suites that already cover both interfaces themselves, or no Operator page
const BOTH_INTERFACES = ['operator-lushly', 'lushly-pages', 'lushly-live-safety', 'lushly-displays', 'operator-ui-preload'];
const SUITES = [
  { name: 'listening' },
  { name: 'lushly-pages' },
  { name: 'lushly-live-safety' },
  { name: 'lushly-displays' },
  { name: 'operator-ui-preload' },
  { name: 'operator-lushly' },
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
  ? requestedTimeout : DEFAULT_TIMEOUT_MS;
const IS_WINDOWS = process.platform === 'win32';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let activePid = null;
let interruptedBy = null;

function groupExists(pid) {
  try { process.kill(-pid, 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
}

async function terminateTree(pid) {
  if (!pid) return;
  if (IS_WINDOWS) {
    await new Promise(resolve => {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore', windowsHide: true
      });
      killer.once('error', resolve);
      killer.once('close', resolve);
    });
    return;
  }

  // Suites run in their own process group. This stops the test, server and
  // Chromium descendants together; killing only the test leaves orphans.
  try { process.kill(-pid, 'SIGTERM'); }
  catch (error) { if (error.code === 'ESRCH') return; else throw error; }

  const deadline = Date.now() + 1500;
  while (Date.now() < deadline && groupExists(pid)) await sleep(50);
  if (groupExists(pid)) {
    try { process.kill(-pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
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
      env: UI ? { ...process.env, DIVERSE_TEST_OPERATOR_UI: UI, DIVERSE_TEST_OPERATOR_SIZE: SIZE,
        NODE_OPTIONS: ((process.env.NODE_OPTIONS || '') + ' --require ' + JSON.stringify(path.join(ROOT, 'test', 'browser', 'operator-ui.js'))).trim() } : process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !IS_WINDOWS,
      windowsHide: true
    });
    activePid = child.pid;
    let settled = false, timedOut = false, spawnError = null;
    const relay = chunk => { process.stdout.write(chunk); log.write(chunk); };
    child.stdout?.on('data', relay);
    child.stderr?.on('data', relay);

    const finish = async (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { await terminateTree(child.pid); }
      catch (error) { spawnError = spawnError || error; }
      if (activePid === child.pid) activePid = null;
      await new Promise(done => log.end(done));
      const seconds = Math.round((Date.now() - started) / 100) / 10;
      resolve({
        suite: suite.name,
        ok: !timedOut && !spawnError && code === 0,
        timedOut,
        exitCode: code,
        signal: signal || null,
        seconds,
        error: spawnError ? spawnError.message : null
      });
    };

    child.once('error', error => {
      spawnError = error;
      void finish(null, null);
    });
    child.once('close', (code, signal) => { void finish(code, signal); });

    const timer = setTimeout(() => {
      timedOut = true;
      relay(Buffer.from('\n[browser tests] ' + suite.name + ' exceeded ' +
        Math.round(TIMEOUT_MS / 1000) + ' s; terminating its process tree\n'));
      void terminateTree(child.pid);
    }, TIMEOUT_MS);
  });
}

function handleSignal(signal) {
  if (interruptedBy) return;
  interruptedBy = signal;
  console.error('\n[browser tests] Received ' + signal + '; stopping the active suite.');
  if (activePid) void terminateTree(activePid);
}
process.on('SIGINT', () => handleSignal('SIGINT'));
process.on('SIGTERM', () => handleSignal('SIGTERM'));

async function main() {
  const wanted = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const unknown = wanted.filter(name => !SUITES.some(suite => suite.name === name));
  if (unknown.length) throw new Error('Unknown suite(s): ' + unknown.join(', '));

  const selected = wanted.length
    ? SUITES.filter(suite => wanted.includes(suite.name))
    : SUITES.filter(suite => !UI || !BOTH_INTERFACES.includes(suite.name));
  if (!fs.existsSync(path.join(ROOT, 'db', 'bible.db'))) {
    throw new Error('db/bible.db is missing. Run npm run seed first.');
  }

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  console.log('[browser tests] ' + selected.length + ' suite(s), sequential.' + (UI ? ' Operator interface: ' + UI + (SIZE ? ', interface size ' + SIZE : '') + '.' : ''));
  console.log('[browser tests] Per-suite timeout: ' + Math.round(TIMEOUT_MS / 1000) + ' s.');
  console.log('[browser tests] Evidence: ' + path.relative(ROOT, OUT));
  console.log('[browser tests] Starter editions only; full-library QA remains an owner Mac check.');

  const results = [];
  for (const suite of selected) {
    if (interruptedBy) break;
    console.log('\n========== ' + suite.name + ' ==========');
    const result = await runSuite(suite);
    results.push(result);
    const status = result.ok ? 'PASSED' :
      'FAILED (' + (result.timedOut ? 'timeout' : result.error || result.signal || result.exitCode) + ')';
    console.log('---------- ' + suite.name + ': ' + status + ' in ' + result.seconds + ' s');
  }

  const failed = results.filter(result => !result.ok);
  const summary = {
    at: new Date().toISOString(),
    operatorInterface: UI || 'default', operatorInterfaceSize: SIZE || null,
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
