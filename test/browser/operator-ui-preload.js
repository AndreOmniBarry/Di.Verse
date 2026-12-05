// Self-test of the test-only preload (test/browser/operator-ui.js) behind
//   npm run test:browser -- --ui=lushly --size=…
// Proves it passes only when every Operator page runs at the expected
// interface size, accepts exactly the expected fallbacks, marks and explains
// a window below the 1024 × 600 minimum (a degraded viewport, not a
// fallback), and fails otherwise. Each case runs a small browser script in a child process with
// the preload loaded, the way the runner loads it, and checks its exit code
// and report.
//
//   node test/browser/operator-ui-preload.js
//
// Starts its own Di.Verse on a free port with a throwaway copy of
// db/bible.db. Never touches db/bible.db.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const assert = require('assert');
const ROOT = path.join(__dirname, '..', '..');
const PRELOAD = path.join(__dirname, 'operator-ui.js');

const freePort = () => new Promise((resolve, reject) => {
  const p = net.createServer(); p.once('error', reject);
  p.listen(0, '127.0.0.1', () => { const port = p.address().port; p.close(() => resolve(port)); });
});
const wait = ms => new Promise(r => setTimeout(r, ms));

// one Operator page in a window of w × h; `tamper` runs after the preload's
// own setup, to make the page do something other than what was asked
// (direct: browser.newPage(), which opens its own context, as some suites do)
const child = (base, w, h, tamper, direct) => `
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  ${direct ? `const p = await b.newPage({ viewport: { width: ${w}, height: ${h} } });` : `const c = await b.newContext({ viewport: { width: ${w}, height: ${h} } });
  ${tamper ? `await c.addInitScript(() => { ${tamper} });` : ''}
  const p = await c.newPage();`}
  await p.goto('${base}/operator'); await p.waitForTimeout(800);
  await b.close();
})().catch(e => { console.error(e.message); process.exit(2); });`;

const CASES = [
  { name: 'window fits the size: runs at it', size: '1.25', w: 1600, h: 950, pass: true, expect: /1 at 1\.25, 0 expected fallback\(s\), 0 degraded viewport\(s\), 0 size failure\(s\)/ },
  { name: 'browser.newPage() (its own context): runs at it', size: '1.25', w: 1600, h: 950, pass: true, direct: true, expect: /1 Operator page load\(s\), 1 with the Lushly stylesheet; 1 at 1\.25, 0 expected fallback\(s\), 0 degraded viewport\(s\), 0 size failure\(s\)/ },
  { name: 'window too small for 125 %: falls back to 110 %, asserted, not degraded', size: '1.25', w: 1280, h: 720, pass: true, expect: /0 at 1\.25, 1 expected fallback\(s\), 0 degraded viewport\(s\)[\s\S]*fallback ✓ 1280×720 window: 1\.25 does not fit, 1\.1 used/ },
  { name: 'exactly the minimum (1024 × 600) at 100 %: not degraded', size: '1', w: 1024, h: 600, pass: true, expect: /1 at 1, 0 expected fallback\(s\), 0 degraded viewport\(s\), 0 size failure\(s\)/ },
  { name: 'below the minimum, 150 % asked: falls back to 100 % AND is degraded, both asserted', size: '1.5', w: 1000, h: 640, pass: true, expect: /1 expected fallback\(s\), 1 degraded viewport\(s\), 0 size failure[\s\S]*fallback ✓ 1000×640 window: 1\.5 does not fit, 1 used[\s\S]*degraded ✓ 1000×640 window: below the 1024 × 600 minimum even at 100 %/ },
  { name: 'below the minimum at 100 % (no fallback): degraded, asserted', size: '1', w: 1200, h: 560, pass: true, expect: /0 expected fallback\(s\), 1 degraded viewport\(s\), 0 size failure[\s\S]*degraded ✓ 1200×560 window/ },
  { name: 'page runs at another size than requested: fails', size: '1.25', w: 1600, h: 950, pass: false, tamper: "localStorage.setItem('diverse.operatorScale', '1.5');", expect: /SIZE FAILURE ✗ 1600×950 window: ran at 1\.5, expected 1\.25/ },
  { name: 'page ignores the size (100 %): fails', size: '1.25', w: 1600, h: 950, pass: false, tamper: "localStorage.removeItem('diverse.operatorScale');", expect: /ran at 1, expected 1\.25/ },
  { name: 'degraded window not marked: fails', size: '1', w: 1000, h: 640, pass: false, tamper: "new MutationObserver(() => document.documentElement.removeAttribute('data-ly-below-min')).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-ly-below-min'] });", expect: /SIZE FAILURE ✗ 1000×640 window: below the 1024 × 600 minimum even at 100 %, but not marked as degraded/ },
  { name: 'degraded window, notice hidden from the operator: fails', size: '1', w: 1000, h: 640, pass: false, tamper: "document.addEventListener('readystatechange', () => { const n = document.getElementById('lyViewport'); if (n) n.style.display = 'none'; });", expect: /SIZE FAILURE ✗ 1000×640 window: below the minimum even at 100 %, but the operator is not told/ },
  { name: 'window meeting the minimum marked degraded: fails', size: '1', w: 1600, h: 950, pass: false, tamper: "new MutationObserver(() => document.documentElement.setAttribute('data-ly-below-min', '1600×950')).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-ly-w'] });", expect: /SIZE FAILURE ✗ 1600×950 window: meets the minimum, but is marked degraded/ },
  { name: 'Operator opens in Classic: fails', size: '1.25', w: 1600, h: 950, pass: false, tamper: "localStorage.setItem('diverse.operatorUi', 'classic');", expect: /MISMATCH[\s\S]*not in Lushly/ },
];

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-preload-'));
  fs.mkdirSync(path.join(data, 'db'));
  fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
  const PORT = await freePort(), base = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, NODE_OPTIONS: '', PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
    DIVERSE_STATE_FILE: path.join(data, 'state.json'), VMIX_URL: '', OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' }, stdio: 'ignore' });
  let passed = 0;
  try {
    for (let i = 0; i < 150; i++) { try { await fetch(base + '/api/version'); break; } catch (e) { await wait(100); } }
    for (const k of CASES) {
      const r = spawnSync(process.execPath, ['-e', child(base, k.w, k.h, k.tamper, k.direct)], {
        cwd: ROOT, encoding: 'utf8', timeout: 60000,
        env: { ...process.env, DIVERSE_TEST_OPERATOR_UI: 'lushly', DIVERSE_TEST_OPERATOR_SIZE: k.size, NODE_OPTIONS: '--require ' + JSON.stringify(PRELOAD) },
      });
      const out = (r.stdout || '') + (r.stderr || '');
      const ok = (k.pass ? r.status === 0 : r.status === 1) && k.expect.test(out);
      assert.ok(ok, k.name + ': exit ' + r.status + ', report:\n' + out);
      passed++;
      console.log('  ✓ ' + k.name + ' (exit ' + r.status + ')');
    }
    console.log('\nInterface-size preload: ' + passed + ' checks passed');
  } finally { srv.kill(); fs.rmSync(data, { recursive: true, force: true }); }
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
