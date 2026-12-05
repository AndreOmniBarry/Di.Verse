'use strict';

// Test-first scripture-intent and parser-conformance corpus.
// This file intentionally does not change production parser/detection code.
// The integration baseline has known failures documented in the v1.12.1 audit.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const net = require('node:net');
const os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { parse, parseAll } = require('../services/parser');

function display(ref) {
  if (!ref) return null;
  return ref.book + ' ' + ref.chapter + ':' + ref.verse + (ref.verseEnd ? '-' + ref.verseEnd : '');
}

test('punctuation at the end of a spoken number does not change the reference', () => {
  const cases = [
    ['Turn to John chapter three verse sixteen.', 'John 3:16'],
    ['Romans chapter eight verse twenty eight.', 'Romans 8:28'],
    ['Romans chapter eight, verse twenty-eight.', 'Romans 8:28'],
  ];
  for (const [spoken, expected] of cases) {
    assert.equal(display(parse(spoken)), expected, spoken);
  }
});

test('punctuation and hyphenation are stable across references in one sentence', () => {
  const actual = parseAll('John chapter three verse sixteen; then Romans chapter eight, verse twenty-eight.');
  assert.deepEqual(actual.map(display), ['John 3:16', 'Romans 8:28']);
});

test('punctuated explicit references retain their chapter and verse in ranges', () => {
  const cases = [
    ['Read John chapter three verses sixteen to eighteen.', 'John 3:16-18'],
    ['Read Romans chapter eight, verses twenty-eight through thirty.', 'Romans 8:28-30'],
  ];
  for (const [spoken, expected] of cases) {
    assert.equal(display(parse(spoken)), expected, spoken);
  }
});

let server;
let base;
let serverData;

function freePort() {
  return new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const port = socket.address().port;
      socket.close(() => resolve(port));
    });
  });
}

test.before(async () => {
  const port = await freePort();
  base = 'http://127.0.0.1:' + port;
  const sourceData = process.env.DIVERSE_DATA || path.resolve(__dirname, '..');
  const sourceDb = path.join(sourceData, 'db', 'bible.db');
  if (!fs.existsSync(sourceDb)) throw new Error('Test source Bible database not found: ' + sourceDb);
  serverData = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-scripture-data-'));
  fs.mkdirSync(path.join(serverData, 'db'), { recursive: true });
  const backupPath = path.join(serverData, 'db', 'bible.db');
  const backup = spawnSync('sqlite3', [sourceDb, ".backup '" + backupPath + "'"], { encoding: 'utf8' });
  if (backup.status !== 0) throw new Error('Could not create isolated Bible test copy: ' + (backup.stderr || backup.stdout));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env,
      PORT: String(port),
      DIVERSE_DATA: serverData,
      DIVERSE_NO_BROWSER: '1',
      OPENAI_API_KEY: '',
      ANTHROPIC_API_KEY: '',
      GROQ_API_KEY: '',
      GEMINI_API_KEY: '',
      APIBIBLE_KEY: '',
      DIVERSE_STATE_FILE: path.join(os.tmpdir(), 'diverse-scripture-conformance-' + process.pid + '.json'),
    },
    stdio: 'pipe',
  });
  for (let i = 0; i < 300; i++) {
    try {
      const response = await fetch(base + '/api/version');
      if (response.ok) return;
    } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Di.Verse test server did not start');
});

test.after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await exited;
  }
  if (serverData) fs.rmSync(serverData, { recursive: true, force: true });
});

async function detect(text) {
  const response = await fetch(base + '/api/detect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, activeTranslation: 'KJV', fast: true, cues: false }),
  });
  assert.equal(response.ok, true, 'detection route should respond');
  return response.json();
}

test('a rejected reference with no replacement is not actionable', async () => {
  const result = await detect('It is not Revelation 1:6.');
  assert.equal(result.type, 'none', JSON.stringify(result));
  assert.equal(result.verseData, undefined);
});

test('a correction retracts the rejected reference and keeps the final passage', async () => {
  const result = await detect(
    'That is not correct. Malachi 3:8 is not the passage. Hebrews 7:3 is also wrong. The correct passage is Revelation 1:6.'
  );
  assert.equal(result.type, 'explicit', JSON.stringify(result));
  assert.equal(result.verseData && result.verseData.reference, 'Revelation 1:6');
  assert.deepEqual(result.also || [], [], 'rejected references must not remain in the actionable queue');
  assert.deepEqual(result.candidates || [], [], 'rejected references must not remain as suggestions');
});

test('a local correction phrase chooses the replacement, not the rejected verse', async () => {
  const result = await detect('Not John 3:16; I mean John 3:17.');
  assert.equal(result.type, 'explicit', JSON.stringify(result));
  assert.equal(result.verseData && result.verseData.reference, 'John 3:17');
  assert.deepEqual(result.also || [], [], 'the rejected John 3:16 must be retracted');
});

test('a rejected first reference does not outrank a positive later citation', async () => {
  const result = await detect('John 3:16 is not the passage; today we are using Romans 8:28 instead.');
  assert.equal(result.type, 'explicit', JSON.stringify(result));
  assert.equal(result.verseData && result.verseData.reference, 'Romans 8:28');
  assert.deepEqual(result.also || [], []);
});
