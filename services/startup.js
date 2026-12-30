// What happens between opening Di.Verse and the Operator page.
//
// The first launch, and any launch that finds something wrong with the Bible
// database, goes through /welcome, which shows the stages below as they really
// happen. Every other launch goes straight to the Operator page.
//
// The stages only read. The one thing kept is db/startup.json: when the
// database last passed its full check, how long that took, and whether the
// welcome has been shown. It is not Bible data; deleting it means one more
// welcome, nothing else.
//
// begin() and retry() can be called by anyone, any number of times: while the
// stages are running, everybody follows the same run.
const fs = require('fs');
const path = require('path');
const paths = require('./paths');

// Asked before anything opens the database: opening a missing one creates it
const presentAtStart = (() => { try { return fs.statSync(paths.BIBLE_DB).size > 0; } catch (e) { return false; } })();

const FILE = path.join(paths.DB_DIR, 'startup.json');
const EMBLEM = ['editors-choice.svg', 'editors-choice.png', 'editors-choice.webp'];

let record = read();
let run = null;        // the current or last run of the stages
// The operator has gone on to the Operator page. A restart by the supervisor may
// be in the middle of a service: it never puts the welcome in the way.
let entered = Boolean(process.env.DIVERSE_RESTARTED);

function read() {
  try { const r = JSON.parse(fs.readFileSync(FILE, 'utf8')); return r && typeof r === 'object' ? r : {}; }
  catch (e) { return {}; }
}
function keep(changes) {
  record = { ...record, ...changes };
  const tmp = FILE + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(record, null, 2)); fs.renameSync(tmp, FILE); }
  catch (e) { console.warn('[Startup] Could not remember this start:', e.message); }
}
if (record.check) require('./dbBackup').noteCheck(record.check);   // Settings shows it from the start
const passed = () => Boolean(record.check && record.check.result === 'ok');

const LABELS = [
  ['app', 'Di.Verse', 'Starting Di.Verse'],
  ['locate', 'Bible library', 'Finding your Bible library'],
  ['read', 'Library access', 'Opening your Bible library'],
  ['catalogue', 'Translations', 'Counting your translations'],
  ['integrity', 'Full integrity check', 'Checking the whole library for damage'],
  ['search', 'Scripture search', 'Preparing scripture search'],
  ['services', 'Listening and AI', 'Looking for your Groq key'],
];

function begin({ check = false } = {}) {
  if (run && run.phase === 'running') return run.done;
  const me = run = { phase: 'running', startedAt: Date.now(), finishedAt: null, full: check || !passed() || !presentAtStart,
    problem: null, editions: null, stages: LABELS.map(([id, label, doing]) => ({ id, label, doing, state: 'waiting', detail: null, startedAt: null, ms: null })) };
  me.done = stages(me).catch(err => { me.problem = me.problem || { kind: 'unreadable', message: err.message }; }).then(() => {
    me.finishedAt = Date.now();
    me.phase = me.problem ? 'attention' : 'ready';
    if (me.problem) console.error('[Startup] ' + me.problem.message);
    return status();
  });
  return me.done;
}
const retry = () => begin({ check: true });

async function stage(me, id, work) {
  const s = me.stages.find(x => x.id === id);
  s.state = 'running'; s.startedAt = Date.now();
  try { const detail = await work(s); s.state = s.state === 'running' ? 'done' : s.state; s.detail = detail || s.detail; }
  catch (err) { s.state = 'failed'; s.detail = err.message; throw err; }
  finally { s.ms = Date.now() - s.startedAt; }
}
const hasText = () => { try { return Boolean(require('./bibleDb').getDb().prepare('SELECT 1 AS yes FROM verses LIMIT 1').get()); } catch (e) { return false; } };
const stop = (me, kind, message) => { me.problem = { kind, message }; throw new Error(message); };

async function stages(me) {
  const bibleDb = require('./bibleDb');
  await stage(me, 'app', () => 'Version ' + require('../package.json').version);
  await stage(me, 'locate', () => {
    let bytes = 0;
    try { bytes = fs.statSync(paths.BIBLE_DB).size; } catch (e) {}
    // one that was made empty by opening it is still a missing one
    if (!bytes || (!presentAtStart && !hasText())) stop(me, 'missing', 'No Bible library was found on this computer.');
    return (bytes / 1048576).toFixed(bytes < 104857600 ? 1 : 0) + ' MB on this computer';
  });
  await stage(me, 'read', () => {
    let found;
    try { found = bibleDb.getDb().prepare('SELECT 1 AS yes FROM verses LIMIT 1').get(); }
    catch (err) { stop(me, 'unreadable', 'The Bible library could not be opened: ' + err.message); }
    if (!found) stop(me, 'empty', 'The Bible library has no Bible text in it.');
    return 'Opened and readable';
  });
  await stage(me, 'catalogue', async s => {
    const timer = setInterval(() => { const p = bibleDb.countProgress(); if (p) { s.done = p.done; s.total = p.total; } }, 100);
    try { me.editions = Object.keys(await bibleDb.localCounts()).length; } finally { clearInterval(timer); }
    delete s.done; delete s.total;
    return me.editions + ' translation' + (me.editions === 1 ? '' : 's') + ' stored on this computer';
  });
  await Promise.all([
    stage(me, 'integrity', async s => {
      if (!me.full) { s.state = 'skipped'; return 'Passed its last full check'; }
      const { result, ms } = await require('./dbCheck').run().catch(err => stop(me, 'unchecked', 'The full check of the Bible library did not finish: ' + err.message));
      if (result !== 'ok') stop(me, 'damaged', 'The full check of the Bible library found a problem: ' + result);
      return 'No problems found, ' + new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + ', in ' + seconds(ms);
    }),
    stage(me, 'search', async s => {
      try { await Promise.all([require('./quoteMatch').ready(), require('./verseFinder').ready()]); return 'Ready'; }
      catch (err) { s.state = 'warning'; return 'Still being prepared. Searches read the Bible directly until then.'; }
    }),
    // Only whether a key is there: nothing is sent anywhere, and a missing one never holds up the start
    stage(me, 'services', s => {
      if (process.env.GROQ_API_KEY) return 'Groq key saved';
      s.state = 'warning';
      return process.env.OPENAI_API_KEY ? 'No Groq key yet. The backup listener has its own.' : 'No Groq key yet. Typing and search work without it.';
    }),
  ]);
}
const seconds = ms => ms < 950 ? 'under a second' : Math.round(ms / 1000) + ' second' + (Math.round(ms / 1000) === 1 ? '' : 's');

// Every full check counts, whoever asked for it (Settings, too)
require('./dbCheck').events.on('done', check => {
  keep({ check });
  if (check.result === 'ok' && run && run.phase === 'attention' && run.problem.kind === 'damaged') begin();
});
// A restored backup was checked as part of restoring it
function databaseReplaced(check) {
  if (check) keep({ check });
  return run && run.phase === 'running' ? run.done.then(() => begin()) : begin();
}

// The first launch, or something the operator has to know before a service
const needsWelcome = () => !entered && (!record.welcomedAt || !passed() || Boolean(run && run.phase === 'attention'));
function enter() {
  entered = true;
  if (!record.welcomedAt) keep({ welcomedAt: new Date().toISOString() });
}

// The approved gold fern, once it is in public/assets/brand. Never a stand-in.
function emblem() {
  const file = EMBLEM.find(f => fs.existsSync(path.join(paths.ROOT, 'public', 'assets', 'brand', f)));
  return file ? '/assets/brand/' + file : null;
}

function status() {
  const now = Date.now();
  return {
    phase: run ? run.phase : 'running', welcome: needsWelcome(), firstLaunch: !record.welcomedAt, fullCheck: Boolean(run && run.full),
    elapsedMs: run ? (run.finishedAt || now) - run.startedAt : 0, problem: run ? run.problem : null, editions: run ? run.editions : null,
    lastCheck: record.check || null, emblem: emblem(),
    stages: run ? run.stages.map(({ startedAt, ...s }) => ({ ...s, ms: s.ms == null && startedAt ? now - startedAt : s.ms })) : [],
  };
}

module.exports = { begin, retry, status, enter, needsWelcome, databaseReplaced, FILE };
