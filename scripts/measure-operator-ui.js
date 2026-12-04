#!/usr/bin/env node
'use strict';

// Measures what the Operator's Lushly interface costs against Classic, on the
// computer it runs on. Run it on the church workstation during the rehearsal:
//
//   node scripts/measure-operator-ui.js            Playwright's Chromium
//   node scripts/measure-operator-ui.js --chrome   the installed Google Chrome
//   options: --runs=5  --throttle=4 (CPU slowed 4x)  --size=1920x1080
//            --out=report.json  --from=<Di.Verse data folder>
//            --lushly-size=1.5 (Lushly at an interface size from Appearance)
//
// Starts its own Di.Verse on a free port with a throwaway copy of the Bibles:
// db/bible.db in this checkout if there is one, otherwise a read-only snapshot
// of the installed app's data folder (or --from), made the same way as
// scripts/rehearsal.js: the installed files are copied, never opened or
// written, and are checked unchanged afterwards. For each interface it
// measures, median of the runs:
//   load            navigation to the load event, and first contentful paint
//   idle            main-thread busy time per second with nothing happening,
//                   running animations, rendered elements with backdrop-filter
//   verse step      → to the next verse until the On Screen card has painted
//                   (includes the verse lookup), and the style + layout time
//                   each step costs
//   frames          frames over 50 ms while stepping through 20 verses
//   sections        style + layout time to switch through the 7 sections
//   heap            JavaScript heap after the run

const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { chromium } = require('playwright');
const { installedDataFolder, fingerprints, snapshotDb } = require('./data-snapshot');

const ROOT = path.resolve(__dirname, '..');
const arg = (name, def) => { const a = process.argv.find(x => x.startsWith('--' + name + '=')); return a ? a.split('=')[1] : def; };
const RUNS = +arg('runs', 3), THROTTLE = +arg('throttle', 1), OUT = arg('out', '');
const [W, H] = arg('size', '1920x1080').split('x').map(Number);
const CHROME = process.argv.includes('--chrome');
const LUSHLY_SIZE = arg('lushly-size', '1');
if (!['1', '1.1', '1.25', '1.5', '1.75', '2'].includes(LUSHLY_SIZE)) throw new Error('--lushly-size must be 1, 1.1, 1.25, 1.5, 1.75 or 2');
const wait = ms => new Promise(r => setTimeout(r, ms));
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const freePort = () => new Promise((resolve, reject) => {
  const p = net.createServer(); p.once('error', reject);
  p.listen(0, '127.0.0.1', () => { const port = p.address().port; p.close(() => resolve(port)); });
});

async function metrics(cdp) {
  const { metrics: m } = await cdp.send('Performance.getMetrics');
  const o = {}; for (const x of m) o[x.name] = x.value; return o;
}

async function measure(browser, base, ui) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H } });
  await ctx.addInitScript(([u, size]) => { try { localStorage.setItem('diverse.operatorUi', u); localStorage.setItem('diverse.appearance', '{}'); localStorage.setItem('diverse.operatorScale', size); } catch (e) { /* ignore */ } }, [ui, LUSHLY_SIZE]);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  if (THROTTLE > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  await page.goto(base + '/operator', { waitUntil: 'load' });
  const load = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    return { loadMs: n.loadEventStart, fcpMs: fcp ? fcp.startTime : null, ui: document.documentElement.getAttribute('data-ui') || 'classic' };
  });
  if (load.ui !== ui) throw new Error('expected the ' + ui + ' interface, got ' + load.ui);
  await wait(1500);
  await page.evaluate(() => showView('live'));

  // idle: nothing on screen changes
  const i0 = await metrics(cdp); await wait(5000); const i1 = await metrics(cdp);
  const idle = await page.evaluate(() => ({
    animations: document.getAnimations().filter(a => a.playState === 'running').length,
    backdrop: [...document.querySelectorAll('*')].filter(e => e.getClientRects().length).filter(e => { const s = getComputedStyle(e); return (s.backdropFilter && s.backdropFilter !== 'none') || (s.webkitBackdropFilter && s.webkitBackdropFilter !== 'none'); }).length,
  }));
  idle.busyMsPerSec = (i1.TaskDuration - i0.TaskDuration) * 1000 / 5;

  // a verse on screen, then 20 steps
  await page.fill('#quickRef', 'ps 119 1'); await page.press('#quickRef', 'Enter');
  await page.waitForSelector('#nowPlaying .verse-card'); await wait(500);
  await page.evaluate(() => { window.__frames = []; let last = performance.now(); (function f(t) { window.__frames.push(t - last); last = t; window.__raf = requestAnimationFrame(f); })(performance.now()); });
  const steps = [], stepStyle = [];
  for (let i = 0; i < 20; i++) {
    const m0 = await metrics(cdp);
    steps.push(await page.evaluate(() => new Promise(res => {
      const el = document.getElementById('nowPlaying'), t0 = performance.now();
      const mo = new MutationObserver(() => { mo.disconnect(); requestAnimationFrame(() => requestAnimationFrame(() => res(performance.now() - t0))); });
      mo.observe(el, { childList: true, subtree: true, characterData: true });
      stepVerse('next', 'verse');
    })));
    const m1 = await metrics(cdp);
    stepStyle.push(((m1.RecalcStyleDuration - m0.RecalcStyleDuration) + (m1.LayoutDuration - m0.LayoutDuration)) * 1000);
    await wait(150);
  }
  const frames = await page.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__frames.slice(1); });

  // sections
  const s0 = await metrics(cdp);
  for (const v of ['scripture', 'sermon', 'songs', 'vset', 'history', 'settings', 'live']) { await page.evaluate(x => showView(x), v); await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r()))); }
  const s1 = await metrics(cdp);
  const heap = (await metrics(cdp)).JSHeapUsedSize / 1048576;
  await ctx.close();
  return {
    loadMs: load.loadMs, fcpMs: load.fcpMs,
    idleBusyMsPerSec: idle.busyMsPerSec, runningAnimations: idle.animations, backdropFilterElements: idle.backdrop,
    stepMedianMs: median(steps), stepMaxMs: Math.max(...steps), stepStyleLayoutMs: median(stepStyle),
    longFrames: frames.filter(f => f > 50).length, frames: frames.length,
    sectionsStyleLayoutMs: ((s1.RecalcStyleDuration - s0.RecalcStyleDuration) + (s1.LayoutDuration - s0.LayoutDuration)) * 1000,
    heapMB: heap,
  };
}

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-measure-'));
  const local = path.join(ROOT, 'db', 'bible.db');
  const from = arg('from', '') ? path.resolve(arg('from', '')) : fs.existsSync(local) ? null : installedDataFolder();
  let source, untouched = () => true;
  if (from) {
    if (!fs.existsSync(path.join(from, 'db', 'bible.db'))) throw new Error('no db/bible.db in this checkout and none at ' + from + ' (use --from=<Di.Verse data folder>)');
    const before = fingerprints(from);
    snapshotDb(from, 'bible.db', data);
    untouched = () => fingerprints(from) === before;
    source = 'snapshot of ' + from;
  } else {
    fs.mkdirSync(path.join(data, 'db'));
    fs.copyFileSync(local, path.join(data, 'db', 'bible.db'));
    source = local;
  }
  const PORT = await freePort(), base = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
    OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' }, stdio: 'ignore' });
  const browser = await chromium.launch(CHROME ? { channel: 'chrome' } : {});
  try {
    for (let i = 0; i < 150; i++) { try { await fetch(base + '/api/translations'); break; } catch (e) { await wait(100); } }
    const runs = { classic: [], lushly: [] };
    await measure(browser, base, 'classic'); // warm the server's caches; not counted
    for (let r = 0; r < RUNS; r++) for (const ui of r % 2 ? ['lushly', 'classic'] : ['classic', 'lushly']) runs[ui].push(await measure(browser, base, ui));
    const keys = Object.keys(runs.classic[0]);
    const result = { bibles: source, browser: (CHROME ? 'Google Chrome ' : 'Chromium ') + browser.version(), cpu: os.cpus()[0].model, cores: os.cpus().length, platform: os.platform() + ' ' + os.release(),
      viewport: W + 'x' + H, lushlyInterfaceSize: +LUSHLY_SIZE, cpuThrottle: THROTTLE, runs: RUNS, median: {} };
    for (const ui of ['classic', 'lushly']) { result.median[ui] = {}; for (const k of keys) { const v = runs[ui].map(x => x[k]).filter(x => typeof x === 'number'); result.median[ui][k] = v.length ? +median(v).toFixed(2) : null; } }
    console.log(result.browser + ' · ' + result.cpu + ' (' + result.cores + ' cores) · ' + result.viewport + ' · CPU ×' + THROTTLE + (LUSHLY_SIZE !== '1' ? ' · Lushly interface size ' + Math.round(LUSHLY_SIZE * 100) + ' %' : '') + ' · median of ' + RUNS);
    console.log('Bibles: ' + source + (from ? (untouched() ? ' (installed files unchanged)' : ' (NOTE: the installed files changed meanwhile: the installed Di.Verse was running; this script never writes to them)') : ''));
    console.log('\n| Measure | Classic | Lushly |\n|---|---:|---:|');
    for (const k of keys) console.log('| ' + k + ' | ' + result.median.classic[k] + ' | ' + result.median.lushly[k] + ' |');
    if (OUT) fs.writeFileSync(OUT, JSON.stringify(result, null, 2) + '\n');
  } finally { await browser.close(); srv.kill(); fs.rmSync(data, { recursive: true, force: true }); }
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
