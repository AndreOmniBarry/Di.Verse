'use strict';

// Provider-order integration test. It uses local HTTP fakes and a disposable
// database; no live API keys, provider calls, or user data are involved.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const net = require('node:net');
const os = require('node:os');
const fs = require('node:fs');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');

let app, groq, claude, dataDir, base;
let groqMode = 'success';
let groqCalls = 0, claudeCalls = 0;

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function listen(server) {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function json(res, body, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

test.before(async () => {
  const groqPort = await freePort();
  const claudePort = await freePort();
  const appPort = await freePort();

  groq = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url.endsWith('/models')) {
      return json(res, { object: 'list', data: [{ id: 'test-model' }] });
    }
    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) return json(res, { error: 'not found' }, 404);
    groqCalls++;
    if (groqMode === 'slow-fail') return setTimeout(() => json(res, { error: { message: 'simulated slow Groq outage' } }, 503), 5200);
    if (groqMode === 'fail') return json(res, { error: { message: 'simulated Groq outage' } }, 503);
    return json(res, {
      id: 'chatcmpl-test', object: 'chat.completion', created: 0, model: 'test-model',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ type: 'none' }) } }]
    });
  });
  await new Promise(resolve => groq.listen(groqPort, '127.0.0.1', resolve));

  claude = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      claudeCalls++;
      return json(res, {
        id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-haiku-4-5',
        stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ type: 'none' }) }],
        usage: { input_tokens: 1, output_tokens: 1 }
      });
    });
  });
  await new Promise(resolve => claude.listen(claudePort, '127.0.0.1', resolve));

  const sourceData = process.env.DIVERSE_DATA || path.resolve(__dirname, '..');
  const sourceDb = path.join(sourceData, 'db', 'bible.db');
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-provider-order-'));
  fs.mkdirSync(path.join(dataDir, 'db'), { recursive: true });
  const copied = spawnSync('sqlite3', [sourceDb, ".backup '" + path.join(dataDir, 'db', 'bible.db') + "'"], { encoding: 'utf8' });
  if (copied.status !== 0) throw new Error('Could not copy the disposable test database: ' + (copied.stderr || copied.stdout));

  base = 'http://127.0.0.1:' + appPort;
  app = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env,
      PORT: String(appPort),
      DIVERSE_DATA: dataDir,
      DIVERSE_NO_BROWSER: '1',
      NODE_ENV: 'test',
      DIVERSE_STATE_FILE: path.join(dataDir, 'screen-state.json'),
      GROQ_API_KEY: 'fake-groq-key',
      GROQ_DETECT_MODEL: 'test-model',
      GROQ_DETECT_BASE_URL: 'http://127.0.0.1:' + groqPort + '/v1',
      ANTHROPIC_API_KEY: 'fake-claude-key',
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + claudePort,
      GEMINI_API_KEY: '',
      OPENAI_API_KEY: '',
      APIBIBLE_KEY: '',
      VMIX_URL: '',
      DIVERSE_AI_TIMEOUT_MS: '10000'
    },
    stdio: 'pipe'
  });

  for (let attempt = 0; attempt < 300; attempt++) {
    try { if ((await fetch(base + '/api/version')).ok) return; } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Di.Verse provider-order test server did not start');
});

test.after(async () => {
  if (app && app.exitCode === null && app.signalCode === null) {
    const exited = new Promise(resolve => app.once('exit', resolve));
    app.kill();
    await exited;
  }
  if (groq) { groq.closeAllConnections?.(); groq.close(); }
  if (claude) { claude.closeAllConnections?.(); claude.close(); }
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

async function detect(text) {
  const response = await fetch(base + '/api/detect', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, activeTranslation: 'KJV', ai: true, fast: false, cues: false, heardAt: Date.now() })
  });
  assert.equal(response.ok, true);
  return response.json();
}

test('Groq is used before Claude when both detection keys are configured', async () => {
  groqMode = 'success'; groqCalls = 0; claudeCalls = 0;
  const result = await detect('The preacher reflected on perseverance through a difficult journey in the wilderness.');
  assert.equal(result.type, 'none');
  assert.equal(groqCalls, 1, 'the primary Groq endpoint should receive the request');
  assert.equal(claudeCalls, 0, 'Claude must not be called when Groq succeeds');
});

test('Claude is used only as a fallback after the primary Groq request fails', async () => {
  await new Promise(resolve => setTimeout(resolve, 3200)); // exceed route AI pacing gap
  groqMode = 'fail'; groqCalls = 0; claudeCalls = 0;
  const result = await detect('The preacher reflected on perseverance through a difficult journey in the wilderness.');
  assert.equal(result.type, 'none');
  assert.equal(groqCalls, 1, 'Groq must be attempted first');
  assert.equal(claudeCalls, 1, 'Claude is the backup only after the Groq outage');
  assert.match(result.warning, /using Claude as the detection fallback/i);
});

test('a slow Groq failure leaves enough time for Claude before the route deadline', async () => {
  await new Promise(resolve => setTimeout(resolve, 3200)); // exceed route AI pacing gap
  groqMode = 'slow-fail'; groqCalls = 0; claudeCalls = 0;
  const started = Date.now();
  const result = await detect('The preacher reflected on perseverance through a difficult journey in the wilderness.');
  const elapsed = Date.now() - started;
  assert.equal(result.type, 'none');
  assert.equal(groqCalls, 1, 'Groq remains the first provider');
  assert.equal(claudeCalls, 1, 'Claude gets a bounded fallback window after Groq times out');
  assert.match(result.warning, /using Claude as the detection fallback/i);
  assert.ok(elapsed < 9500, 'fallback should return before the route deadline; elapsed ' + elapsed + 'ms');
});
