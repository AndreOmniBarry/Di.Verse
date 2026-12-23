'use strict';

// P1 AI reliability: the AI detection layer is bounded and fails closed.
// A local fake stands in for the primary Groq API; it hangs or answers on cue,
// so no key or network is used. Checks:
//  · a provider that never answers: the request ends at the deadline with
//    nothing shown, and an explicit "timed out" error for the operator;
//  · a named reference never waits for the AI (answered by the parser first);
//  · an AI answer is validated against the local Bible, never auto-push
//    eligible, never shown below the confidence floor, and an AI reference that
//    does not exist is never shown as a verse;
//  · the AI phase is timed and its timeouts counted (durations only).
//
// Run through `npm test` (or `node scripts/run-tests.js test/ai-failclosed.test.js`).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const net = require('node:net');
const os = require('node:os');
const fs = require('node:fs');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');

let server, fake, base, serverData;
const DEADLINE_MS = 1500;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); });
  });
}

// What the fake "model" answers, chosen by a marker word in the request
function answerFor(body) {
  if (body.includes('HANGNOW')) return null;
  if (body.includes('LOWCONF')) return { type: 'explicit', reference: { book: 'John', chapter: 3, verse: 16, translation: 'KJV' }, confidence: 0.5 };
  if (body.includes('BADREF')) return { type: 'explicit', reference: { book: 'John', chapter: 3, verse: 99, translation: 'KJV' }, confidence: 0.95 };
  return { type: 'explicit', reference: { book: 'John', chapter: 3, verse: 16, translation: 'KJV' }, confidence: 0.92 };
}

test.before(async () => {
  const fakePort = await freePort();
  fake = http.createServer((req, res) => {
    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
      res.writeHead(404); res.end(); return;
    }
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const a = answerFor(body);
      if (!a) return;   // never answers — exercises the primary Groq timeout
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        id: 'chatcmpl_test', object: 'chat.completion', created: 0, model: 'test-model',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(a) } }]
      }));
    });
  });
  await new Promise(r => fake.listen(fakePort, '127.0.0.1', r));

  const port = await freePort();
  base = 'http://127.0.0.1:' + port;
  const sourceDb = path.join(process.env.DIVERSE_DATA || path.resolve(__dirname, '..'), 'db', 'bible.db');
  serverData = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-ai-failclosed-'));
  fs.mkdirSync(path.join(serverData, 'db'), { recursive: true });
  const copy = spawnSync('sqlite3', [sourceDb, ".backup '" + path.join(serverData, 'db', 'bible.db') + "'"], { encoding: 'utf8' });
  if (copy.status !== 0) throw new Error('Could not copy the test database: ' + (copy.stderr || copy.stdout));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), DIVERSE_DATA: serverData, DIVERSE_NO_BROWSER: '1', DIVERSE_STATE_FILE: path.join(serverData, 'state.json'),
      NODE_ENV: 'test', GROQ_API_KEY: 'test-key-not-real', GROQ_DETECT_MODEL: 'test-model',
      GROQ_DETECT_BASE_URL: 'http://127.0.0.1:' + fakePort + '/v1', DIVERSE_AI_TIMEOUT_MS: String(DEADLINE_MS),
      ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', GEMINI_API_KEY: '', APIBIBLE_KEY: '', VMIX_URL: '' },
    stdio: 'pipe',
  });
  for (let i = 0; i < 300; i++) {
    try { if ((await fetch(base + '/api/version')).ok) return; } catch (_) {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('Di.Verse test server did not start');
});

test.after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = new Promise(r => server.once('exit', r));
    server.kill();
    await exited;
  }
  if (fake) { fake.closeAllConnections && fake.closeAllConnections(); fake.close(); }
  if (serverData) fs.rmSync(serverData, { recursive: true, force: true });
});

// The route spaces AI checks (2 s for the rolling window): wait between them
const gap = () => new Promise(r => setTimeout(r, 2200));
async function detect(text, opts = {}) {
  const t = Date.now();
  const r = await fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, activeTranslation: 'KJV', cues: false, heardAt: Date.now(), ...opts }) });
  assert.equal(r.ok, true);
  return { ms: Date.now() - t, body: await r.json() };
}

test('a provider that never answers: the request ends at the deadline, nothing shown, the operator told', async () => {
  const { ms, body } = await detect('and he spoke of how much the Lord cares for every one of us HANGNOW', { ai: true });
  assert.equal(body.type, 'none', JSON.stringify(body));
  assert.equal(body.verseData, undefined);
  assert.equal(body.candidates, undefined, 'no weak local hint is promoted when the AI fails');
  assert.match(String(body.error), /timed out/i, JSON.stringify(body));
  assert.ok(ms >= DEADLINE_MS - 800 && ms < DEADLINE_MS + 2500, 'provider bounded itself before the outer route deadline: ' + ms + ' ms');
});

test('a named reference never waits for the AI, even while the provider hangs', async () => {
  await gap();
  const { ms, body } = await detect('Turn to John 3:16 HANGNOW', { fast: false, via: 'captions' });
  assert.equal(body.type, 'explicit', JSON.stringify(body));
  assert.equal(body.verseData.reference, 'John 3:16');
  assert.equal(body.source, 'parser');
  assert.ok(ms < 1000, 'answered locally at once: ' + ms + ' ms');
});

test('an AI answer is checked against the local Bible and is never marked for automatic projection', async () => {
  await gap();
  const { body } = await detect('he told them about the love that gave everything for the whole world', { ai: true });
  assert.equal(body.type, 'explicit', JSON.stringify(body));
  assert.equal(body.verseData.reference, 'John 3:16');
  assert.match(body.verseData.text, /God so loved the world/, 'the text is the local Bible\'s, not the model\'s');
  assert.ok(!('autoPushEligible' in body), JSON.stringify(body));
  assert.notEqual(body.intent, 'cited');
});

test('an AI answer below the confidence floor shows nothing', async () => {
  await gap();
  const { body } = await detect('something vaguely like a verse LOWCONF', { ai: true });
  assert.equal(body.type, 'none', JSON.stringify(body));
});

test('an AI reference that does not exist is never shown as a verse', async () => {
  await gap();
  const { body } = await detect('a verse that the model gets wrong BADREF', { ai: true });
  assert.notEqual(body.type, 'explicit', JSON.stringify(body));
  assert.equal(body.verseData, undefined);
});

test('the AI phase is timed and its timeouts counted, without wording', async () => {
  const r = await (await fetch(base + '/api/latency')).json();
  assert.ok(r['server.ai.detect'] && r['server.ai.detect'].count >= 3, JSON.stringify(r));
  assert.ok(r['server.ai.detect'].failures && r['server.ai.detect'].failures.timeout >= 1, JSON.stringify(r['server.ai.detect']));
  assert.ok(!/John|love|HANG/.test(JSON.stringify(r)));
});
