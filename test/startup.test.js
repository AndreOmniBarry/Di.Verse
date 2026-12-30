// Opening Di.Verse: the stages between launch and Operator, the one full check
// everybody shares, and which launches go through the welcome page.
const temp = require('./helpers/tempCopy');
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DB = path.join(temp.dir, 'db', 'bible.db');
const RECORD = path.join(temp.dir, 'db', 'startup.json');
const servers = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(done => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

async function serve(data, env = {}) {
  const port = await freePort(), base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { stdio: 'ignore', env: { ...process.env, PORT: String(port), DIVERSE_DATA: data,
    DIVERSE_NO_BROWSER: '1', DIVERSE_SKIP_WELCOME: '', DIVERSE_RESTARTED: '', NODE_NO_WARNINGS: '1', GROQ_API_KEY: '', OPENAI_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '', ...env } });
  servers.push(child);
  const get = async p => (await fetch(base + p)).json();
  const goes = async p => { const r = await fetch(base + p, { redirect: 'manual' }); return r.status === 302 ? r.headers.get('location') : r.status === 200 ? (await r.text()).match(/<title>(.*?)<\/title>/)[1] : r.status; };
  for (let i = 0; i < 100; i++) { try { await get('/api/version'); break; } catch (e) { await sleep(100); } }
  const settled = async () => { for (let i = 0; i < 300; i++) { const s = await get('/api/startup'); if (s.phase !== 'running') return s; await sleep(100); } throw new Error('never settled'); };
  return { base, get, goes, settled, post: p => fetch(base + p, { method: 'POST' }).then(r => r.json()), stop: () => new Promise(r => { child.once('exit', r); child.kill(); }) };
}
function folder(prepare) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-startup-'));
  fs.mkdirSync(path.join(dir, 'db'));
  if (prepare) prepare(path.join(dir, 'db', 'bible.db'));
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const copy = file => execFileSync('sqlite3', [temp.source, `.backup '${file}'`]);
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test.after(async () => { for (const s of servers) s.kill(); require('../services/bibleDb').closeDb(); temp.cleanup(); });

test('however often it is asked for, one start and one full check run', async () => {
  const startup = require('../services/startup'), check = require('../services/dbCheck');
  const before = hash(DB);
  const all = await Promise.all([startup.begin(), startup.begin(), startup.retry(), check.run(), startup.begin()]);
  assert.strictEqual(check._started(), 1);
  assert.strictEqual(all[0].phase, 'ready');
  const s = startup.status();
  assert.deepStrictEqual(s.stages.map(x => x.id), ['app', 'locate', 'read', 'catalogue', 'integrity', 'search', 'services']);
  assert.ok(s.stages.every(x => x.state === (x.id === 'services' && !process.env.GROQ_API_KEY ? 'warning' : 'done')), JSON.stringify(s.stages));
  assert.strictEqual(s.phase, 'ready', 'a missing key is said, and holds nothing up');
  assert.strictEqual(s.editions, Object.keys(await require('../services/bibleDb').localCounts()).length, 'the number shown is the number counted');
  assert.strictEqual(hash(DB), before, 'the Bible database file is untouched');
});

test('a second start remembers the check and does not repeat it; asking again does', async () => {
  const startup = require('../services/startup'), check = require('../services/dbCheck');
  assert.strictEqual(JSON.parse(fs.readFileSync(RECORD, 'utf8')).check.result, 'ok');
  const again = await startup.begin();
  assert.strictEqual(check._started(), 1);
  assert.strictEqual(again.stages.find(x => x.id === 'integrity').state, 'skipped', 'and says so, not "done"');
  await startup.retry();
  assert.strictEqual(check._started(), 2);
});

test('a stage is never shown as finished before it is', async () => {
  const startup = require('../services/startup');
  const run = startup.retry(), seen = [];
  const timer = setInterval(() => seen.push(startup.status()), 5);
  await run; clearInterval(timer);
  const during = seen.filter(s => s.phase === 'running');
  assert.ok(during.length, 'watched it while it ran');
  for (const s of during) assert.ok(s.stages.some(x => x.state === 'running' || x.state === 'waiting'), 'running means something is unfinished');
  assert.ok(during.some(s => s.stages.find(x => x.id === 'integrity').state === 'running'));
});

test('a check that breaks off is not reported as damage, nor as passed', async () => {
  const startup = require('../services/startup'), check = require('../services/dbCheck'), run = check.run;
  check.run = () => Promise.reject(new Error('it stopped before the end'));
  let s; try { s = await startup.retry(); } finally { check.run = run; }
  assert.strictEqual(s.problem.kind, 'unchecked');
  assert.strictEqual(s.stages.find(x => x.id === 'integrity').state, 'failed');
  assert.strictEqual((await startup.retry()).phase, 'ready');
});

test('the server answers while the full check runs, and two askers share it', async () => {
  const s = await serve(folder(copy));
  await s.settled();
  const asked = [s.get('/api/db/health?integrity=1'), s.get('/api/db/health?integrity=1')];
  let watched = false;
  for (let i = 0; i < 100 && !watched; i++) watched = (await s.get('/api/db/check')).running;
  assert.ok(watched, 'another request is answered during the check');
  const [a, b] = await Promise.all(asked);
  assert.strictEqual(a.integrity, 'ok');
  assert.strictEqual(a.integrityCheckedAt, b.integrityCheckedAt, 'one check, one result');
  await s.stop();
});

test('first launch: welcome; afterwards straight to Operator, also after a restart', async () => {
  const data = folder(copy);
  let s = await serve(data);
  assert.strictEqual(await s.goes('/operator?token=x'), '/welcome?token=x');
  assert.strictEqual(await s.goes('/operator/'), '/welcome');
  assert.match(await s.goes('/welcome/'), /Welcome/);
  const ready = await s.settled();
  assert.ok(ready.welcome && ready.firstLaunch && ready.fullCheck);
  await s.post('/api/startup/enter');
  assert.notStrictEqual(await s.goes('/operator/'), '/welcome');
  assert.strictEqual(await s.goes('/welcome/'), '/operator');
  await s.stop();
  s = await serve(data);
  assert.notStrictEqual(await s.goes('/operator/'), '/welcome', 'at once, without waiting for the stages');
  const later = await s.settled();
  assert.ok(!later.welcome && !later.firstLaunch && !later.fullCheck);
  await s.stop();
});

test('a supervisor restart during a service never puts the welcome in the way', async () => {
  const s = await serve(folder(copy), { DIVERSE_RESTARTED: '1' });
  assert.notStrictEqual(await s.goes('/operator/'), '/welcome');
  await s.stop();
});

test('a damaged library is reported, left as it is, and cleared by a restore', async () => {
  const data = folder(file => {
    copy(file);
    const fd = fs.openSync(file, 'r+'), size = fs.statSync(file).size;   // overwrite pages of verse text, not the header
    for (let i = 4; i < 9; i++) fs.writeSync(fd, Buffer.alloc(4096, 0xa7), 0, 4096, Math.floor(size * i / 10 / 4096) * 4096);
    fs.closeSync(fd);
  });
  const file = path.join(data, 'db', 'bible.db');
  fs.writeFileSync(path.join(data, 'db', 'startup.json'), JSON.stringify({ welcomedAt: '2026-01-01T00:00:00.000Z' }));
  const good = 'bible-2026-01-01T00-00-00Z-manual.db';
  fs.mkdirSync(path.join(data, 'backups')); copy(path.join(data, 'backups', good));
  const before = hash(file);
  const s = await serve(data);
  const bad = await s.settled();
  assert.strictEqual(bad.phase, 'attention');
  assert.ok(['damaged', 'unreadable'].includes(bad.problem.kind), JSON.stringify(bad.problem));
  assert.strictEqual(await s.goes('/operator'), '/welcome', 'known to the operator before a service, though welcomed before');
  assert.strictEqual(hash(file), before, 'nothing tried to repair it');
  const r = await fetch(s.base + '/api/db/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: good, confirm: good }) });
  const answer = await r.json();
  assert.strictEqual(r.status, 200, answer.error);
  assert.strictEqual(hash(path.join(data, 'backups', answer.safetyBackup)), before, 'the damaged file is kept, byte for byte');
  assert.strictEqual((await s.settled()).phase, 'ready');
  assert.notStrictEqual(await s.goes('/operator/'), '/welcome');
  await s.stop();
});

test('no library, and a file that is not one, are told apart', async () => {
  const [none, junk] = await Promise.all([serve(folder()), serve(folder(f => fs.writeFileSync(f, 'not a database '.repeat(9000))))]);
  const a = await none.settled(), b = await junk.settled();
  assert.strictEqual(a.problem.kind, 'missing');
  assert.strictEqual(a.stages.find(x => x.id === 'locate').state, 'failed');
  assert.strictEqual(b.problem.kind, 'unreadable');
  assert.ok(![...a.stages, ...b.stages].some(x => x.id === 'integrity' && x.state === 'done'));
  // a file that can't even be opened can still be replaced by a backup
  const good = 'bible-2026-01-01T00-00-00Z-manual.db', data = path.dirname(path.dirname((await junk.get('/api/db/health')).database));
  fs.mkdirSync(path.join(data, 'backups'), { recursive: true }); copy(path.join(data, 'backups', good));
  const r = await fetch(junk.base + '/api/db/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: good, confirm: good }) });
  assert.strictEqual(r.status, 200, (await r.json()).error);
  assert.strictEqual((await junk.settled()).phase, 'ready');
  await Promise.all([none.stop(), junk.stop()]);
});

test('the emblem is offered only when the approved file is there', () => {
  const dir = path.join(ROOT, 'public', 'assets', 'brand');
  const there = ['svg', 'png', 'webp'].some(x => fs.existsSync(path.join(dir, 'editors-choice.' + x)));
  assert.strictEqual(Boolean(require('../services/startup').status().emblem), there);
});
