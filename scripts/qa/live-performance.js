#!/usr/bin/env node
'use strict';
// How fast Di.Verse answers during a service, measured through its own server
// on this computer: just started (cold) and in use (warm), kept apart.
//
// Cold is measured twice: the very first start, with no search index on disk,
// and a later one, with the indexes the first left behind.
//
//   node scripts/qa/live-performance.js --db "/path/to/bible.db" [--root /other/checkout] [--json out.json]
//
// Works on a temporary copy of the database (needs its size in free disk
// space); the original is only read. No AI key is used and nothing is sent
// anywhere. --root measures another checkout, for before and after.
// Prints times, counts and edition codes only.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');

const arg = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
const ROOT = path.resolve(arg('root') || path.join(__dirname, '..', '..'));
const DB = arg('db') || path.join(ROOT, 'db', 'bible.db');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const stats = list => { const a = [...list].sort((x, y) => x - y), at = p => +a[Math.min(a.length - 1, Math.ceil(p * a.length) - 1)].toFixed(1); return { n: a.length, p50: at(0.5), p95: at(0.95), max: at(1) }; };

const SEARCHES = ['I must do the works of him that sent me while it is day', 'the lord is my shepherd i shall not want', 'all things work togther for good', 'god loved the world so much he gave his son',
  'feeding of the five thousand', 'the prodigal son', 'be anxious for nothing', 'they that wait upon the lord shall renew their strength', 'works of him that sent me', 'no weapon formed against you shall prosper',
  'isaac sowed in the land and got a hundredfold', 'i can do all things through christ', 'elijah and the prophets of baal', 'faith is the substance of things hoped for', 'the truth shall make you free',
  'greater is he that is in you than he that is in the world', 'casting all your care upon him', 'when jesus was testing his disciples where can we get bread', 'the joy of the lord is your strength', 'seek ye first the kingdom'];
const PLACES = [['John', 3, 16], ['Romans', 8, 28], ['Psalms', 23, 1], ['Genesis', 1, 1], ['Isaiah', 40, 31], ['Matthew', 6, 33], ['Hebrews', 11, 1], ['Philippians', 4, 13], ['Revelation', 21, 4], ['Proverbs', 3, 5], ['1 Kings', 18, 21], ['Acts', 9, 3]];
const SPOKEN = ['turn with me to John 3:16 for God so', 'when Jesus was testing his disciples where can we get bread', 'the Lord is my shepherd I shall not want', 'good morning church please take your seats',
  'David slung a stone and struck the giant', 'he said they that wait upon the Lord shall renew', 'let us read Romans chapter 8 verse 28 and we know', 'God is good all the time and all the time'];

async function run() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-perf-'));
  fs.mkdirSync(path.join(data, 'db'));
  const { DatabaseSync } = require('node:sqlite');
  const from = new DatabaseSync(DB, { readOnly: true });     // includes anything still in its WAL
  from.exec('PRAGMA busy_timeout = 20000');                    // Di.Verse may be running
  from.exec(`VACUUM INTO '${path.join(data, 'db', 'bible.db').replace(/'/g, "''")}'`);
  from.close();
  let srv, base;
  const boot = async () => {
    const port = await freePort();
    base = 'http://127.0.0.1:' + port;
    const env = { ...process.env, PORT: String(port), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1', DIVERSE_STATE_FILE: path.join(data, 'state.json'), VMIX_URL: '' };
    for (const k of ['OPENAI_API_KEY', 'GROQ_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'APIBIBLE_KEY']) env[k] = '';
    const t = performance.now();
    const logFile = path.join(data, 'server-startup.log');
    const logFd = fs.openSync(logFile, 'a');
    srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', logFd, logFd] });
    let lastError = '';
    for (;;) {
      if (srv.exitCode !== null) {
        try { lastError = fs.readFileSync(logFile, 'utf8').slice(-12000); } catch {}
        throw new Error(`Di.Verse server exited during startup (code ${srv.exitCode}).\n${lastError || 'No startup output was captured.'}`);
      }
      try {
        const response = await fetch(base + '/api/version', { signal: AbortSignal.timeout(1000) });
        if (response.ok) { fs.closeSync(logFd); return performance.now() - t; }
      } catch (err) { /* server is still starting or not listening yet */ }
      if (performance.now() - t > 60000) {
        try { lastError = fs.readFileSync(logFile, 'utf8').slice(-12000); } catch {}
        throw new Error(`Di.Verse did not become ready within 60 seconds.\n${lastError || 'No startup output was captured.'}`);
      }
      await sleep(50);
    }
  };
  const stop = () => new Promise(r => { srv.once('exit', r); srv.kill(); });
  const time = async (url, body) => {
    const t = performance.now();
    const res = await fetch(base + url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
    await res.arrayBuffer();
    return performance.now() - t;
  };
  const verse = ([b, c, v], t) => '/api/verse?' + new URLSearchParams({ book: b, chapter: c, verse: v, translation: t, manual: 1 });
  const search = (q, t) => '/api/search?' + new URLSearchParams({ q, translation: t || 'KJV' });
  const rss = () => { try { return Math.round(Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${srv.pid}/status`, 'utf8'))[1]) / 1024); } catch { try { return Math.round(Number(require('node:child_process').execFileSync('ps', ['-o', 'rss=', '-p', String(srv.pid)])) / 1024); } catch { return null; } } };
  const cpu = () => { try { const f = fs.readFileSync(`/proc/${srv.pid}/stat`, 'utf8').split(') ')[1].split(' '); return (Number(f[11]) + Number(f[12])) * 10; } catch { return null; } };

  const out = { root: path.basename(ROOT), cpus: os.cpus().length, cold: {}, warm: {} };
  // which database: the first 16 characters of its checksum, and its size
  { const h = require('node:crypto').createHash('sha256'); for await (const part of fs.createReadStream(path.join(data, 'db', 'bible.db'))) h.update(part); out.database = { sha256: h.digest('hex').slice(0, 16), MB: Math.round(fs.statSync(path.join(data, 'db', 'bible.db')).size / 1e6) }; }
  try {
    // Cold: each on its own fresh start, nothing asked before it
    const cache = path.join(data, 'cache');
    const spoken = i => ({ text: SPOKEN[i], said: SPOKEN[i], fast: true, interim: true, cues: true });
    const COLD = {
      'first reference': () => time(verse(PLACES[0], 'KJV')),
      'first wording search': () => time(search(SEARCHES[0])),
      'first wording search, another edition': () => time(search(SEARCHES[0], 'ASV')),
      'first named verse heard': () => time('/api/detect', spoken(0)),
      'first quotation heard': () => time('/api/detect', spoken(2)),
      'first next verse': () => time('/api/verse/step?' + new URLSearchParams({ book: 'Romans', chapter: 8, verse: 5, dir: 'next', unit: 'verse', translation: 'ASV' })),
    };
    const starts = [];
    const measure = async (label, before) => {
      for (const [name, ask] of Object.entries(COLD)) {
        const a = [];
        for (let i = 0; i < 3; i++) { before(); starts.push(await boot()); a.push(await ask()); await stop(); }
        out.cold[label + ': ' + name] = stats(a);
      }
    };
    await measure('very first start', () => fs.rmSync(cache, { recursive: true, force: true }));
    // how long the full index takes to be there, and what is kept
    let t = performance.now(); fs.rmSync(cache, { recursive: true, force: true }); await boot();
    const readyIn = async () => { for (;;) { const r = await fetch(base + '/api/search/status'); if (!r.ok || (await r.json()).ready) return r.ok ? performance.now() - t : null; await sleep(100); } };
    out.indexBuiltAfterMs = Math.round(await readyIn());
    await time('/api/search/warm?translation=ASV');
    if (fs.existsSync(cache)) { for (let i = 0; i < 100; i++) { const s = await (await fetch(base + '/api/search/status?translation=ASV')).json(); if (s.edition && s.edition.ready) break; await sleep(200); } await sleep(1500); }
    await stop();
    t = performance.now(); await boot(); out.indexReadAfterMs = Math.round(await readyIn()); await stop();
    await measure('later start', () => {});
    out.cold['start to answering'] = stats(starts);

    // Warm: as the pages use it, once everything has been built
    await boot();
    await time(search(SEARCHES[0])); await time('/api/detect', { text: SPOKEN[0], fast: true });
    const list = await (await fetch(base + '/api/translations')).json();
    const editions = (Array.isArray(list) ? list : list.translations).filter(t => t.available && t.provider === 'local').map(t => t.code);
    out.editions = editions.length;
    const many = async (name, n, fn) => { const a = []; for (let i = 0; i < n; i++) a.push(await fn(i)); out.warm[name] = stats(a); };
    await many('reference', 60, i => time(verse(PLACES[i % PLACES.length], 'KJV')));
    await many('phrase or story search', 40, i => time(search(SEARCHES[i % SEARCHES.length])));
    await many('edition change (one verse, every edition)', editions.length * 2, i => time(verse(PLACES[Math.floor(i / editions.length)], editions[i % editions.length])));
    await many('next / previous', 60, i => time('/api/verse/step?' + new URLSearchParams({ book: 'Romans', chapter: 8, verse: 5 + (i % 30), dir: i % 2 ? 'prev' : 'next', unit: 'verse', translation: editions[i % editions.length] })));
    await many('words still being spoken', 40, i => time('/api/detect', { text: SPOKEN[i % SPOKEN.length], said: SPOKEN[i % SPOKEN.length], fast: true, interim: true, cues: true }));
    await many('edition list', 10, () => time('/api/translations'));
    await many('push to screens', 30, () => time('/api/push', { action: 'SHOW_VERSE', verse: { reference: 'John 3:16', translation: 'KJV', text: 'x' } }));
    // What else the server is doing must not hold up a verse
    const during = [];
    for (let i = 0; i < 6; i++) { const slow = time('/api/translations'); during.push(await time(verse(PLACES[i], 'KJV'))); await slow; }
    out.warm['reference while the edition list is read'] = stats(during);
    out.memoryMB = rss();
    const c0 = cpu();
    if (c0 != null) { await sleep(3000); out.idleCpuPercent = +((cpu() - c0) / 30).toFixed(1); }
    await stop();
  } finally {
    if (srv && srv.exitCode === null) srv.kill();
    fs.rmSync(data, { recursive: true, force: true });
  }
  return out;
}

run().then(out => {
  console.log(`Database ${out.database.sha256} (copy), ${out.database.MB} MB. Indexes built ${out.indexBuiltAfterMs} ms after a first start, read back ${out.indexReadAfterMs} ms after a later one.`);
  console.log(`${out.root}: ${out.editions} editions, ${out.memoryMB} MB in memory${out.idleCpuPercent != null ? ', ' + out.idleCpuPercent + '% of one core when idle' : ''}`);
  for (const part of ['cold', 'warm']) for (const [k, s] of Object.entries(out[part])) console.log(`  ${part}  ${k.padEnd(56)} p50 ${String(s.p50).padStart(7)}  p95 ${String(s.p95).padStart(7)}  max ${String(s.max).padStart(7)} ms  (${s.n})`);
  if (arg('json')) fs.writeFileSync(arg('json'), JSON.stringify(out, null, 2));
}).catch(e => { console.error(e.message); process.exit(1); });
