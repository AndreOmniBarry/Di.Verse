// Transcription provider choice and failover, with both APIs faked
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const path = require('path');
const net = require('node:net');
const WebSocket = require('ws');

const transcribeRoute = require('../routes/transcribe');

test('Whisper prompt builder accepts MSG and J. B. Phillips catalogue names', () => {
  const prompt = transcribeRoute.buildWhisperPrompt({
    MSG: 'The Message',
    PHILLIPS: 'PHILLIPS',
  });
  assert.match(prompt, /MSG Message/i);
  assert.match(prompt, /PHILLIPS J B Phillips/i);
});

async function boot(port, env) {
  const proc = spawn(process.execPath, ['--require', path.join(__dirname, 'helpers/mock-transcribe.js'), path.join(__dirname, '../server.js')], {
    env: { ...process.env, OPENAI_API_KEY: '', GROQ_API_KEY: '', ANTHROPIC_API_KEY: '', GEMINI_API_KEY: '', APIBIBLE_KEY: '', TRANSCRIBE_PROVIDER: '', DIVERSE_NO_BROWSER: '1', DIVERSE_STATE_FILE: require('path').join(require('os').tmpdir(), 'diverse-test-state-' + process.pid + '.json'), PORT: String(port), ...env },
    stdio: 'pipe',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://localhost:${port}/api/transcribe/config`); return proc; } catch (e) { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('server did not start');
}

async function transcribe(port) {
  const res = await fetch(`http://localhost:${port}/api/transcribe`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio: Buffer.alloc(32000).toString('base64'), sampleRate: 16000 }),
  });
  return { status: res.status, body: await res.json() };
}

test('Groq (free) is used first and gets longer chunks', async () => {
  const p = await boot(3921, { GROQ_API_KEY: 'g', OPENAI_API_KEY: 'o', MOCK_GROQ: 'ok', MOCK_OPENAI: 'ok' });
  try {
    const configResponse = await fetch('http://localhost:3921/api/transcribe/config');
    assert.match(configResponse.headers.get('cache-control') || '', /no-store/i,
      'transcription settings must not be cached by Chrome or an intermediary');
    const conf = await configResponse.json();
    assert.strictEqual(conf.provider, 'groq');
    assert.strictEqual(conf.model, 'whisper-large-v3');
    assert.strictEqual(conf.language, 'en');
    assert.deepStrictEqual(conf.chunk, { minSeconds: 6, maxSeconds: 20 });
    const r = await transcribe(3921);
    assert.strictEqual(r.body.provider, 'groq');
    assert.match(r.body.text, /groq heard/);
  } finally { p.kill(); }
});

test('Groq transcription request sends full Whisper Large V3 and English language', async () => {
  const p = await boot(3928, {
    GROQ_API_KEY: 'g',
    MOCK_GROQ: 'ok',
    MOCK_EXPECT_MODEL: 'whisper-large-v3',
    MOCK_EXPECT_LANGUAGE: 'en',
  });
  try {
    const r = await transcribe(3928);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.model, 'whisper-large-v3');
    assert.strictEqual(r.body.language, 'en');
    assert.strictEqual(r.body.provider, 'groq');
  } finally { p.kill(); }
});

test('Groq quota used up → OpenAI takes over and the operator is told', async () => {
  const p = await boot(3922, { GROQ_API_KEY: 'g', OPENAI_API_KEY: 'o', MOCK_GROQ: '429', MOCK_OPENAI: 'ok' });
  try {
    const r = await transcribe(3922);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.provider, 'openai');
    assert.match(r.body.warning, /Groq free-tier limit reached — .*using OpenAI instead/);
  } finally { p.kill(); }
});

test('OpenAI only, no credit → clear billing message', async () => {
  const p = await boot(3923, { OPENAI_API_KEY: 'o', MOCK_OPENAI: '429q' });
  try {
    const r = await transcribe(3923);
    assert.strictEqual(r.status, 502);
    assert.strictEqual(r.body.code, 'OPENAI_NO_CREDIT');
  } finally { p.kill(); }
});

async function detect(port, text = 'God loved everybody so much that He sent Jesus to rescue all of us') {
  const res = await fetch(`http://localhost:${port}/api/detect`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  return res.json();
}

test('detection runs free on Groq when there is no Anthropic key', async () => {
  const p = await boot(3924, { GROQ_API_KEY: 'g', MOCK_GROQ_CHAT: 'ok' });
  try {
    const d = await detect(3924);
    assert.strictEqual(d.type, 'implicit');
    assert.strictEqual(d.candidates[0].book, 'John');
    assert.strictEqual(d.error, undefined);
  } finally { p.kill(); }
});

test('Groq remains primary when a Claude key is also configured', async () => {
  // A dead optional Claude key must not be contacted when the primary Groq
  // detection succeeds. A Claude-first implementation would emit a fallback
  // warning here, which this assertion deliberately rejects.
  const p = await boot(3925, { GROQ_API_KEY: 'g', ANTHROPIC_API_KEY: 'bad', MOCK_CLAUDE: '401', MOCK_GROQ_CHAT: 'ok' });
  try {
    const d = await detect(3925);
    assert.strictEqual(d.type, 'implicit');
    assert.strictEqual(d.candidates[0].book, 'John');
    assert.strictEqual(d.warning, undefined, 'Claude was not called; Groq handled the request');
    assert.strictEqual(d.error, undefined);
  } finally { p.kill(); }
});

test('an unsupported AI explicit reference is rejected instead of entering the queue', async () => {
  const p = await boot(3929, {
    GROQ_API_KEY: 'g',
    MOCK_GROQ_CHAT: 'ok',
    MOCK_GROQ_CHAT_RESPONSE: JSON.stringify({
      type: 'explicit',
      reference: { book: 'Revelation', chapter: 1, verse: 6, translation: 'KJV' },
      confidence: 0.99
    })
  });
  try {
    const d = await detect(3929, 'The Lord guides families through every season with wisdom and peace for everyone who seeks him.');
    assert.strictEqual(d.type, 'none');
    assert.strictEqual(d.verseData, undefined);
  } finally { p.kill(); }
});

test('an unsupported AI implicit candidate is rejected instead of cluttering the queue', async () => {
  const p = await boot(3930, {
    GROQ_API_KEY: 'g',
    MOCK_GROQ_CHAT: 'ok',
    MOCK_GROQ_CHAT_RESPONSE: JSON.stringify({
      type: 'implicit',
      candidates: [{ book: 'John', chapter: 3, verse: 16, confidence: 0.99 }],
      confidence: 0.99
    })
  });
  try {
    const d = await detect(3930, 'The preacher speaks about courage, service, and the importance of living with purpose every single day.');
    assert.strictEqual(d.type, 'none');
    assert.deepStrictEqual(d.candidates, undefined);
  } finally { p.kill(); }
});

test('no AI keys at all → parser-only, no error spam', async () => {
  const p = await boot(3926, {});
  try {
    const d = await detect(3926);
    assert.strictEqual(d.type, 'none');
    assert.ok(!('autoPushEligible' in d), 'no auto-push flag exists');
  } finally { p.kill(); }
});

test('backup Groq key: first key out of quota → second key carries on, same request', async () => {
  const p = await boot(3927, { GROQ_API_KEY: 'gsk_main1111, gsk_backup2222', MOCK_GROQ: 'ok', MOCK_EXHAUSTED_KEY: 'gsk_main1111' });
  try {
    const r = await transcribe(3927);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.provider, 'groq');
    assert.match(r.body.text, /groq heard/);
  } finally { p.kill(); }
});


async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

function openWebSocket(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

test('Windows audio bridge preserves chunk age through delayed Whisper transcription', async () => {
  const port = await freePort();
  const delayMs = 900;
  const p = await boot(port, {
    GROQ_API_KEY: 'g',
    MOCK_GROQ: 'ok',
    MOCK_TRANSCRIBE_DELAY_MS: String(delayMs),
  });
  let operator, bridge;
  try {
    // The downloaded connector contains the one-time token used by the
    // Windows audio bridge. Loopback is an authorized operator connection.
    const connector = await fetch('http://127.0.0.1:' + port + '/api/audio-bridge/connector.bat');
    const script = await connector.text();
    assert.strictEqual(connector.status, 200, script);
    const token = script.match(/audio-bridge\?token=([a-f0-9]+)/i)?.[1];
    assert.ok(token, 'connector should contain the one-time audio bridge token');

    operator = await openWebSocket('ws://127.0.0.1:' + port + '?type=operator');
    const transcriptPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Windows audio transcript was not delivered')), 10000);
      operator.on('message', raw => {
        const message = JSON.parse(raw.toString());
        if (message.action === 'AUDIO_TRANSCRIPT') {
          clearTimeout(timer);
          resolve(message);
        }
      });
    });

    bridge = await openWebSocket('ws://127.0.0.1:' + port + '?type=audio-bridge&token=' + token);
    bridge.send(JSON.stringify({ action: 'AUDIO_BRIDGE_INFO', inputLabel: 'test input', sampleRate: 16000 }));
    bridge.send(JSON.stringify({ action: 'AUDIO_CHUNK', sequence: 1, sampleRate: 16000 }));
    bridge.send(Buffer.alloc(32000)); // valid 1 s, 16 kHz mono PCM chunk

    const transcript = await transcriptPromise;
    assert.match(transcript.text, /John 3 16/);
    const ageAtDelivery = Date.now() - transcript.heardAt;
    assert.ok(
      ageAtDelivery >= delayMs - 250,
      'heardAt must include the ' + delayMs + ' ms transcription wait; age was ' + ageAtDelivery + ' ms'
    );
  } finally {
    if (bridge && bridge.readyState === WebSocket.OPEN) bridge.close();
    if (operator && operator.readyState === WebSocket.OPEN) operator.close();
    p.kill();
  }
});
