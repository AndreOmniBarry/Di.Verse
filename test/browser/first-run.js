// Browser check: opening Di.Verse for the first time, again, and with a
// problem. The real page against a real server with a throwaway library;
// states that pass too quickly to see are given to the page as answers.
//
//   node test/browser/first-run.js [folder for screenshots]
const { spawn, execFileSync, execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), assert = require('assert');
let chromium; try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const audit = require('../helpers/pageAudit');
const ROOT = path.join(__dirname, '..', '..'), SRC = path.join(ROOT, 'db', 'bible.db'), shots = process.argv[2];
let passed = 0; const ok = (c, label) => { assert.ok(c, label); passed++; console.log('  ✓ ' + label); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (label, f) => { for (let i = 0; i < 200; i++) { if (await f()) return; await sleep(50); } throw new Error('Timed out: ' + label); };
const freePort = () => new Promise(done => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-first-run-'));
let server = null;
async function start() {
  const port = await freePort(), base = 'http://localhost:' + port;
  server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { stdio: 'ignore', env: { ...process.env, PORT: String(port), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', DIVERSE_SKIP_WELCOME: '',
    NODE_NO_WARNINGS: '1', GROQ_API_KEY: '', OPENAI_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' } });
  await until('server', () => fetch(base + '/api/version').then(() => true, () => false));
  return base;
}
const stop = () => new Promise(r => { server.once('exit', r); server.kill(); });
const record = () => { try { return JSON.parse(fs.readFileSync(path.join(data, 'db', 'startup.json'), 'utf8')); } catch (e) { return {}; } };

(async () => {
  if (!fs.existsSync(SRC)) throw new Error('db/bible.db not found: run npm run seed first');
  fs.mkdirSync(path.join(data, 'db'));
  execFileSync('sqlite3', [SRC, `.backup '${path.join(data, 'db', 'bible.db')}'`]);
  const b = await chromium.launch();
  const errors = [];
  const open = async (url, options = {}, setup) => { const p = await b.newPage({ viewport: { width: 1280, height: 760 }, ...options }); p.on('pageerror', e => errors.push(e.message)); if (setup) await setup(p); await p.goto(url); return p; };
  const shot = async (p, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await p.screenshot({ path: path.join(shots, name + '.png') }); } };
  try {
    console.log('— First launch —');
    let base = await start();
    const p = await open(base + '/operator');
    ok(p.url().startsWith(base + '/welcome'), 'opening Operator the first time shows the welcome, with no click in Settings');
    const others = await Promise.all([1, 2, 3].map(() => open(base + '/operator')));   // impatient refreshes and extra tabs
    await p.reload(); await others[0].reload();
    await p.waitForSelector('#choice:not([hidden])');
    const first = record().check;
    ok(first && first.result === 'ok', 'the full check ran by itself and passed');
    await Promise.all(others.map(o => o.waitForSelector('#choice:not([hidden])')));
    ok(record().check.at === first.at, 'refreshes and extra tabs did not start another one');
    for (const o of others) await o.close();

    console.log('— Editor\'s Choice —');
    const editions = (await (await fetch(base + '/api/startup')).json()).editions, words = await p.textContent('#choice');
    ok(words.includes(editions + ' Bible editions on this computer'), 'states the ' + editions + ' translations actually found');
    ok(editions === 57 || !words.includes('57'), 'and no other number');
    ok(/not an outside award/.test(await p.textContent('#foot')) && await p.isVisible('#foot') && !/%|★|rated|reviews|users|churches/i.test(words), 'says what it is; claims no ratings, reviews or users');
    ok(await p.evaluate(() => document.activeElement.id === 'enter'), 'Enter alone goes on: the button has the focus');
    ok(await p.evaluate(() => { const i = document.getElementById('emblem'); return !i.hidden && i.complete && i.naturalWidth > 0 && i.src.includes('/assets/brand/editors-choice.'); }), 'the gold fern is shown');
    await sleep(1000); await shot(p, 'highlight');
    let bad = await audit(p); ok(!bad.length, 'names, contrast, sizes and width' + (bad.length ? ': ' + bad.join(' | ') : ''));
    await p.focus('.look input[value=studio]'); await p.keyboard.press('ArrowRight');
    ok(await p.evaluate(() => document.documentElement.dataset.look) === 'daylight', 'the look can be chosen here, with the keyboard, and changes at once');
    await p.focus('#enter');
    await p.keyboard.press('Enter');
    await p.waitForURL(u => u.pathname.startsWith('/operator'));
    await p.fill('#quickRef', 'john 3 16'); await p.press('#quickRef', 'Enter');
    await p.waitForSelector('.queue-item:has-text("John 3:16")');
    ok(await p.evaluate(() => document.documentElement.dataset.look) === 'daylight', 'straight into a working Operator, in the chosen look');
    await p.reload(); ok(p.url().includes('/operator'), 'refreshing Operator stays there');
    await p.goto(base + '/welcome'); ok(p.url().includes('/operator'), 'the welcome is not shown again');
    await p.close(); await stop();

    console.log('— The next launch —');
    base = await start();
    const q = await open(base + '/operator');
    ok(q.url().includes('/operator'), 'a returning operator goes straight to Operator');
    await sleep(600); ok(record().check.at === first.at, 'and the whole library is not read again');
    await q.close(); await stop();

    console.log('— States of the page —');
    fs.rmSync(path.join(data, 'db', 'startup.json')); base = await start();
    const real = await (await fetch(base + '/api/startup')).json();
    const state = change => { const d = JSON.parse(JSON.stringify(real)); change(d); return d; };
    const answer = { now: null };
    const mocked = pg => pg.route('**/api/startup', r => r.fulfill({ json: answer.now }));
    const states = (d, list) => d.stages.forEach((s, i) => { s.state = list[i]; s.detail = null; });
    answer.now = state(d => { d.firstLaunch = false; d.phase = 'running'; d.editions = 57; d.elapsedMs = 42000; states(d, ['done', 'done', 'done', 'done', 'running', 'done']); });
    const w = await open(base + '/welcome', {}, mocked);
    await w.waitForSelector('li.running');
    ok(await w.getAttribute('#bar', 'aria-valuenow') === null && !/\d\s*%/.test(await w.textContent('#ready')), 'the full check shows no percentage: its end can\'t be known');
    ok(/0:42/.test(await w.textContent('#elapsed')) && /Checking the whole library/.test(await w.textContent('#doing')), 'it shows what is happening and for how long');
    ok(await w.isVisible('#goOn'), 'a long check does not hold anyone up: Operator can be opened');
    await sleep(900); await shot(w, 'checking'); bad = await audit(w); ok(!bad.length, 'accessible while checking' + (bad.length ? ': ' + bad.join(' | ') : ''));
    answer.now = state(d => { d.firstLaunch = false; d.phase = 'running'; d.editions = null; d.elapsedMs = 1500; states(d, ['done', 'done', 'done', 'running', 'waiting', 'waiting']); d.stages[3].done = 20; d.stages[3].total = 57; });
    await w.waitForSelector('li:nth-child(4).running');
    ok(await w.getAttribute('#bar', 'aria-valuenow') === '35' && /20 of 57/.test(await w.textContent('#stages')), 'counting translations shows the real count');
    ok(!(await w.isVisible('#goOn')), 'Operator is not offered before the library is known to be usable');
    answer.now = state(d => { d.phase = 'attention'; d.problem = { kind: 'damaged', message: 'page 12 is broken' }; states(d, ['done', 'done', 'done', 'done', 'failed', 'done']); });
    await w.waitForSelector('#trouble:not([hidden])');
    ok(/needs attention/.test(await w.textContent('#trouble')) && await w.isVisible('#retry') && await w.isVisible('#anyway') && (await w.getAttribute('#fix', 'href')).startsWith('/setup/'), 'a problem says what to do: check again, restore, or go on');
    await shot(w, 'problem'); bad = await audit(w); ok(!bad.length, 'accessible with a problem' + (bad.length ? ': ' + bad.join(' | ') : ''));
    let retries = 0; await w.route('**/api/startup/retry', async r => { retries++; await sleep(400); await r.fulfill({ json: {} }); });
    await w.click('#retry'); ok(await w.isDisabled('#retry') && /Checking/.test(await w.textContent('#retry')), 'Check again is off and says so while it runs');
    await sleep(700); ok(retries === 1, 'one click, one check'); await w.close();

    console.log('— Editor\'s Choice while the work goes on —');
    answer.now = state(d => { d.phase = 'running'; d.editions = null; d.elapsedMs = 2600; states(d, ['done', 'done', 'done', 'running', 'waiting', 'waiting', 'done']); });
    const c = await open(base + '/welcome', {}, mocked);
    ok(await c.isVisible('#ready') && !(await c.isVisible('#choice')), 'the splash comes first');
    await c.waitForSelector('#choice:not([hidden])');
    ok(await c.isDisabled('#enter') && /Counting your translations/.test(await c.textContent('#go')), 'it appears during the work, says what is being done, and Operator is not offered too early');
    answer.now = state(d => { d.phase = 'running'; d.editions = 57; d.elapsedMs = 42000; states(d, ['done', 'done', 'done', 'done', 'running', 'done', 'done']); });
    await c.waitForSelector('#enter:not([disabled])');
    ok(/57 Bible editions/.test(await c.textContent('#choice')) && /Checking the whole library.*start now.*0:42/.test(await c.textContent('#go')) && await c.getAttribute('#bar2', 'aria-valuenow') === null, 'a long check goes on beside it, without a percentage, and nobody has to wait');
    await sleep(900); await shot(c, 'choice-working'); bad = await audit(c); ok(!bad.length, 'accessible meanwhile' + (bad.length ? ': ' + bad.join(' | ') : ''));
    answer.now = state(d => { d.phase = 'attention'; d.problem = { kind: 'damaged', message: 'page 12 is broken' }; states(d, ['done', 'done', 'done', 'done', 'failed', 'done', 'done']); });
    await c.waitForSelector('#trouble:not([hidden])');
    ok(!(await c.isVisible('#choice')), 'a problem found meanwhile takes its place'); await c.close();

    console.log('— Reduced motion, small window, Escape —');
    const r = await open(base + '/operator', { reducedMotion: 'reduce', viewport: { width: 390, height: 720 } });
    await r.waitForSelector('#choice:not([hidden])');
    ok(await r.evaluate(() => document.getAnimations().length) === 0, 'nothing moves with reduced motion');
    bad = await audit(r); ok(!bad.length, 'fits a small window' + (bad.length ? ': ' + bad.join(' | ') : ''));
    await r.keyboard.press('Escape'); await r.waitForURL(u => u.pathname.startsWith('/operator'));
    ok(true, 'Escape skips the highlight');
    ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
    console.log(`\n${passed} checks passed`);
  } finally { await b.close(); if (server.exitCode === null) await stop(); fs.rmSync(data, { recursive: true, force: true }); }
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
