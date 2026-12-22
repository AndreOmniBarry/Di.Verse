// Search indexes kept on disk between starts, so they are built once and not
// at every launch.
//
// They live in their own folder beside the Bible (cache/search-v<n>), never in
// bible.db, and can be deleted at any time: they are only ever a faster way to
// the same answer. A file is used only if
//   · it was made by this version of the index code (VERSION),
//   · it was made from exactly this text (fingerprint: every stored verse of
//     the editions it covers, read afresh at each start), and
//   · it is whole (checksum).
// Anything else is deleted and built again. Files appear under their final
// name only when complete. If the folder can't be written, Di.Verse carries on
// with indexes in memory.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { DATA } = require('./paths');
const { getDb, dbStamp } = require('./bibleDb');

const VERSION = 1;        // raise when what is in the files, or how words are read, changes
const DIR = path.join(DATA, 'cache', 'search-v' + VERSION);
const KEEP_EDITIONS = 12; // phrase indexes kept on disk, about 4 MB each

let usable = null;
function ready() {
  if (usable === null) {
    try {
      fs.mkdirSync(DIR, { recursive: true });
      for (const f of fs.readdirSync(DIR)) if (/\.tmp(-journal)?$/.test(f)) fs.rmSync(path.join(DIR, f), { force: true });   // cut off by a crash
      usable = true;
    } catch (err) { usable = false; console.warn('[Search] Indexes are not kept between starts:', err.message); }
  }
  return usable;
}

// What the stored text of these editions is, in 24 characters. A generator:
// one book at a time (see background.js).
const printed = new Map();   // code -> { stamp, print }
function* fingerprint(codes) {
  const prints = [];
  const rows = getDb().prepare(`SELECT chapter, verse, verse_end, text FROM verses
    WHERE translation = ? AND book_num = ? AND COALESCE(substr(source, 1, 3), '') != 'ai_' ORDER BY chapter, verse, id`);
  for (const code of codes) {
    const stamp = dbStamp(), known = printed.get(code);
    if (known && known.stamp === stamp) { prints.push(known.print); continue; }   // read since the text last changed
    const h = crypto.createHash('sha1');
    for (let book = 1; book <= 66; book++) {
      let all = '';
      for (const r of rows.all(code, book)) all += r.chapter + '|' + r.verse + '|' + r.verse_end + '|' + r.text + '\n';
      h.update(code + '|' + book + '|' + all);
      yield;
    }
    const print = h.digest('hex').slice(0, 24);
    if (dbStamp() === stamp) printed.set(code, { stamp, print });
    prints.push(print);
  }
  return prints.length === 1 ? prints[0] : crypto.createHash('sha1').update(prints.join('|')).digest('hex').slice(0, 24);
}

const fileOf = (name, print) => path.join(DIR, name + '-' + print + '.idx');
let count = 0;
const temporary = name => path.join(DIR, name + '-' + process.pid + '-' + (++count) + '.tmp');
const sum = buffer => crypto.createHash('sha1').update(buffer).digest('hex');

// Older files of the same index
async function drop(name, keep) {
  for (const f of await fsp.readdir(DIR)) {
    if (f.startsWith(name + '-') && !f.startsWith(keep) && !f.endsWith('.tmp')) await fsp.rm(path.join(DIR, f), { force: true });
  }
}

// parts: buffers, given back in the same order
async function save(name, print, parts) {
  if (!ready()) return;
  const tmp = temporary(name);
  try {
    const body = Buffer.concat(parts);
    const head = Buffer.from(JSON.stringify({ version: VERSION, name, print, parts: parts.map(p => p.length), sum: sum(body) }) + '\n');
    await fsp.writeFile(tmp, Buffer.concat([head, body]));
    await fsp.rename(tmp, fileOf(name, print));
    await drop(name, path.basename(fileOf(name, print)));
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    console.warn('[Search] Could not keep the ' + name + ' index:', err.message);
  }
}

async function load(name, print) {
  if (!ready()) return null;
  const file = fileOf(name, print);
  let all;
  try { all = await fsp.readFile(file); } catch (err) { return null; }
  try {
    const end = all.indexOf(10), head = JSON.parse(all.subarray(0, end)), body = all.subarray(end + 1);
    if (head.version !== VERSION || head.name !== name || head.print !== print || head.sum !== sum(body)) throw new Error('damaged');
    let at = 0;
    return head.parts.map(n => {
      const part = new Uint8Array(n);           // its own memory: numbers must start on their boundary
      part.set(body.subarray(at, at + n)); at += n;
      return part.buffer;
    });
  } catch (err) {
    console.warn('[Search] The stored ' + name + ' index is not usable; building it again');
    await fsp.rm(file, { force: true }).catch(() => {});
    return null;
  }
}

// The phrase index of an edition is a small database of its own, with its
// checksum beside it.
const phraseFile = (code, print) => path.join(DIR, 'phrases_' + code + '-' + print + '.db');
async function phrases(code, print) {
  if (!ready()) return null;
  const file = phraseFile(code, print);
  try {
    const [bytes, expected] = await Promise.all([fsp.readFile(file), fsp.readFile(file + '.sum', 'utf8')]);
    if (sum(bytes) !== expected.trim()) throw new Error('damaged');
    const now = new Date();
    await fsp.utimes(file, now, now).catch(() => {});    // most recently used
    return file;
  } catch (err) {
    if (err.code !== 'ENOENT' || fs.existsSync(file)) console.warn('[Search] The stored ' + code + ' phrase index is not usable; building it again');
    await fsp.rm(file, { force: true }).catch(() => {});
    await fsp.rm(file + '.sum', { force: true }).catch(() => {});
    return null;
  }
}
async function keepPhrases(code, print, tmp) {
  const file = phraseFile(code, print);
  await fsp.writeFile(file + '.sum', sum(await fsp.readFile(tmp)));
  await fsp.rename(tmp, file);
  await drop('phrases_' + code, path.basename(file)).catch(() => {});
  const kept = (await fsp.readdir(DIR)).filter(f => /^phrases_.*\.db$/.test(f)).map(f => ({ f, t: fs.statSync(path.join(DIR, f)).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const { f } of kept.slice(KEEP_EDITIONS)) for (const x of [f, f + '.sum']) await fsp.rm(path.join(DIR, x), { force: true }).catch(() => {});   // in use (Windows): next time
  return file;
}

module.exports = { DIR, VERSION, ready, fingerprint, save, load, phrases, keepPhrases, temporary, _reset: () => { usable = null; } };
