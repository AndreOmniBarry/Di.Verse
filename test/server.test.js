// Boots the real server with no API keys and checks the routes that broke.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');
const net = require('node:net');

let PORT;
let base;
let server;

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

function spawnTestServer(port, env) {
  const child = spawn(process.execPath, [path.join(__dirname, '../server.js')], {
    env: { ...env, PORT: String(port), DIVERSE_NO_BROWSER: '1' },
    stdio: 'pipe',
  });
  child.testOutput = '';
  child.spawnError = null;
  child.once('error', error => { child.spawnError = error; });
  child.stdout.on('data', chunk => { child.testOutput += chunk.toString(); });
  child.stderr.on('data', chunk => { child.testOutput += chunk.toString(); });
  return child;
}

async function waitForTestServer(child, url, label) {
  // Packaged-data tests copy the full Bible database before listening. Give
  // that startup path enough time, while reporting the child process' real
  // error immediately instead of issuing requests against a closed port.
  for (let i = 0; i < 300; i++) {
    if (child.spawnError) {
      throw new Error(label + ' could not start: ' + child.spawnError.message + '\\n' + child.testOutput);
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(label + ' exited before becoming ready:\\n' + child.testOutput);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch (error) {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const output = child.testOutput;
  await stopTestServer(child);
  throw new Error(label + ' did not become ready within 30 seconds:\\n' + output);
}

async function stopTestServer(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise(resolve => {
    const done = () => resolve();
    child.once('exit', done);
    child.kill();
    setTimeout(done, 2500).unref();
  });
}

test.before(async () => {
  PORT = await freePort();
  base = 'http://127.0.0.1:' + PORT;
  const env = { ...process.env, OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', APIBIBLE_KEY: '',
    DIVERSE_STATE_FILE: require('path').join(require('os').tmpdir(), 'diverse-test-state-' + process.pid + '.json') };
  server = spawnTestServer(PORT, env);
  await waitForTestServer(server, base + '/api/songs/search', 'Main integration test server');
});
test.after(async () => { await stopTestServer(server); });

test('session report exposes transcript privacy controls to the operator', async () => {
  const before = await fetch(base + '/api/diag/report');
  assert.strictEqual(before.status, 200);
  assert.strictEqual((await before.json()).privacy.storeTranscriptText, false);

  const invalid = await fetch(base + '/api/diag/privacy', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeTranscriptText: 'true' })
  });
  assert.strictEqual(invalid.status, 400);

  const enabled = await fetch(base + '/api/diag/privacy', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeTranscriptText: true })
  });
  assert.strictEqual(enabled.status, 200);
  assert.strictEqual((await enabled.json()).storeTranscriptText, true);

  const disabled = await fetch(base + '/api/diag/privacy', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeTranscriptText: false })
  });
  assert.strictEqual(disabled.status, 200);
  assert.strictEqual((await disabled.json()).storeTranscriptText, false);

  const redacted = await fetch(base + '/api/diag/redact', { method: 'POST' });
  assert.strictEqual(redacted.status, 200);
  assert.strictEqual((await redacted.json()).ok, true);
});

test('server boots without an OpenAI key and explains why listening is off', async () => {
  const res = await fetch(base + '/api/transcribe', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio: Buffer.alloc(4000).toString('base64') })
  });
  assert.strictEqual(res.status, 503);
  assert.strictEqual((await res.json()).code, 'TRANSCRIBE_KEY_MISSING');
});

test('push forwards theme and font size to the projection screen', async () => {
  const ws = new WebSocket(`ws://localhost:${PORT}?type=projection`);
  await new Promise(r => ws.on('open', r));
  // A projection receives its current state immediately on connect. When
  // there is no saved passage that first message is CLEAR; wait for the actual
  // verse push rather than assuming the first WebSocket message is the push.
  const got = new Promise(r => ws.on('message', m => {
    const payload = JSON.parse(m);
    if (payload.action === 'SHOW_VERSE') r(payload);
  }));
  await fetch(base + '/api/push', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'SHOW_VERSE', verse: { reference: 'John 3:16', text: 'x', translation: 'KJV' }, theme: { bg: 'red' }, fontSize: 4 })
  });
  const msg = await got;
  ws.close();
  assert.deepStrictEqual(msg.theme, { bg: 'red' });
  assert.strictEqual(msg.fontSize, 4);
});

test('verse lookup rejects non-numeric chapter', async () => {
  const res = await fetch(base + '/api/verse?book=John&chapter=abc&verse=1');
  assert.strictEqual(res.status, 400);
});

test('editing a song replaces its slides instead of duplicating them', async () => {
  const json = { 'Content-Type': 'application/json' };
  const { id } = await (await fetch(base + '/api/songs', { method: 'POST', headers: json, body: JSON.stringify({ title: 'Test Song' }) })).json();
  const slides = [{ section: 'Verse 1', content: 'a' }, { section: 'Chorus', content: 'b' }];
  for (let i = 0; i < 2; i++) {
    await fetch(base + `/api/songs/${id}`, { method: 'PUT', headers: json, body: JSON.stringify({ title: 'Test Song 2', slides }) });
  }
  const saved = await (await fetch(base + `/api/songs/${id}/slides`)).json();
  assert.strictEqual(saved.length, 2);
  await fetch(base + `/api/songs/${id}`, { method: 'DELETE' });
  assert.strictEqual((await (await fetch(base + `/api/songs/${id}/slides`)).json()).length, 0);
});

test('saving a song that was deleted elsewhere says so (404, not a crash)', async () => {
  const res = await fetch(base + '/api/songs/999999', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'x', slides: [{ content: 'a' }] }) });
  assert.strictEqual(res.status, 404);
  assert.match((await res.json()).error, /no longer exists/);
});

test('a reference that doesn\'t exist gets the closest verses offered, once, with no red error', async () => {
  const ws = new WebSocket(`ws://localhost:${PORT}?type=operator`);
  await new Promise(r => ws.on('open', r));
  const pushed = [];
  ws.on('message', m => { const msg = JSON.parse(m); if (msg.action !== 'STATE' && msg.action !== 'SCREENS') pushed.push(msg); });   // both only say how things stand on connecting
  const d = await (await fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Jude chapter 2 verse 1' }) })).json();
  await new Promise(r => setTimeout(r, 200));
  ws.close();
  assert.strictEqual(d.type, 'implicit');
  assert.strictEqual(d.source, 'nearest');
  assert.match(d.notice, /Jude only has 1 chapter/);
  assert.ok(d.candidates.length >= 1 && d.candidates.every(c => c.book === 'Jude' && c.chapter === 1));
  assert.strictEqual(pushed.length, 0);
  // Matthew 11 ends at verse 30: the likeliest mishearings first
  const m = await (await fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Matthew 11:35' }) })).json();
  assert.match(m.notice, /Matthew chapter 11 ends at verse 30/);
  assert.deepStrictEqual(m.candidates.map(c => c.chapter + ':' + c.verse), ['11:25', '11:30', '11:15']);
  // and in the manual box
  const r = await fetch(base + '/api/verse?book=Matthew&chapter=11&verse=35');
  assert.strictEqual(r.status, 422);
  assert.deepStrictEqual((await r.json()).suggestions.map(x => x.reference), ['Matthew 11:25', 'Matthew 11:30', 'Matthew 11:15']);
});

test('several references in one breath: the first is shown, the others queued; "Psalm 11" also offers 1:1', async () => {
  const detect = body => fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  const d = await detect({ text: 'turn to Romans 8:28 and also Philippians 4:13 and Jude 24' });
  assert.strictEqual(d.verseData.reference, 'Romans 8:28');
  assert.deepStrictEqual(d.also.map(v => v.reference), ['Philippians 4:13', 'Jude 1:24']);
  const p = await detect({ text: 'Psalm 11' });
  assert.strictEqual(p.verseData.reference, 'Psalms 11:1');
  assert.ok(p.candidates.some(c => c.chapter === 1 && c.verse === 1));
  const j = await detect({ text: 'John 316' });   // captions running the numbers together
  assert.strictEqual(j.verseData.reference, 'John 3:16');
});

test('spoken MSG and PHILLIPS references preserve translation and verse range', async () => {
  const detect = body => fetch(base + '/api/detect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).then(r => r.json());

  const phillips = await detect({
    text: 'Turn to Titus 3:3-11 in J. B. Phillips',
    activeTranslation: 'KJV',
    fast: true,
  });
  assert.strictEqual(phillips.type, 'explicit');
  assert.strictEqual(phillips.reference.translation, 'PHILLIPS');
  assert.strictEqual(phillips.verseData.reference, 'Titus 3:3-11');
  assert.ok(phillips.verseData.translation === 'PHILLIPS' ||
    (phillips.verseData.fallback && phillips.verseData.requestedTranslation === 'PHILLIPS'));

  const msg = await detect({
    text: 'Zephaniah chapter three verses one to five',
    activeTranslation: 'MSG',
    fast: true,
  });
  assert.strictEqual(msg.type, 'explicit');
  assert.strictEqual(msg.reference.translation, 'MSG');
  assert.strictEqual(msg.verseData.reference, 'Zephaniah 3:1-5');
  assert.ok(msg.verseData.translation === 'MSG' ||
    (msg.verseData.fallback && msg.verseData.requestedTranslation === 'MSG'));
});

test('the preacher\'s cues follow what is really on screen, even when another operator page put it there', async () => {
  await fetch(base + '/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'SHOW_VERSE', verse: { reference: 'Esther 8:9', translation: 'KJV', text: 'x', book: 'Esther', chapter: 8, verse: 9 } }) });
  const detect = body => fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  let d = await detect({ text: 'the next one please', fast: true });   // no `current` from this page
  assert.strictEqual(d.type, 'navigate'); assert.strictEqual(d.verseData.reference, 'Esther 8:10');
  d = await detect({ text: 'take it back', fast: true });
  assert.strictEqual(d.verseData.reference, 'Esther 8:8');
});

test('a quoted verse is shown without a reference; a misheard reference gets the quoted verse offered', async () => {
  const post = body => fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  const quoted = await post({ text: 'I wish above all things that thou mayest prosper', fast: true });
  assert.strictEqual(quoted.type, 'explicit');
  assert.strictEqual(quoted.source, 'quote');
  assert.strictEqual(quoted.verseData.reference, '3 John 1:2');

  // "1st John" misheard for "3rd John" while quoting it: corrected
  const misheard = await post({ text: 'I wish above all things that thou mayest prosper. 1st John 1 verse 2', fast: true });
  assert.strictEqual(misheard.verseData.reference, '3 John 1:2');

  // A genuinely different reference: shown as said, the quoted verse offered
  const different = await post({ text: 'I wish above all things that thou mayest prosper. Romans 8 verse 28', fast: true });
  assert.strictEqual(different.verseData.reference, 'Romans 8:28');
  assert.deepStrictEqual(different.candidates.map(c => `${c.book} ${c.chapter}:${c.verse}`), ['3 John 1:2']);
});

test('a screen that reconnects gets the current picture back', async () => {
  await fetch(base + '/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'APPLY_BACKGROUND', background: 'crystal-ocean', frame: 'glass' }) });
  await fetch(base + '/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'SHOW_VERSE', verse: { reference: 'Psalms 23:1', text: 'The LORD is my shepherd', translation: 'KJV' } }) });
  const ws = new WebSocket(`ws://localhost:${PORT}?type=projection`);
  const got = [];
  ws.on('message', m => got.push(JSON.parse(m)));
  await new Promise(r => setTimeout(r, 400));
  ws.close();
  assert.deepStrictEqual(got.map(m => m.action), ['APPLY_BACKGROUND', 'SHOW_VERSE']);
  assert.strictEqual(got[1].verse.reference, 'Psalms 23:1');
});

test('a screen reports its browser and errors; the operator is told', async () => {
  const op = new WebSocket(`ws://localhost:${PORT}?type=operator`);
  const notices = [];
  op.on('message', m => { const msg = JSON.parse(m); if (msg.action === 'NOTICE') notices.push(msg.message); });
  await new Promise(r => op.on('open', r));
  const scr = new WebSocket(`ws://localhost:${PORT}?type=projection&overlay=1`);
  await new Promise(r => scr.on('open', r));
  scr.send(JSON.stringify({ action: 'CLIENT_INFO', ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/75.0.3770.100 vMix/24', width: 1280, height: 720, overlay: true, webgl: false }));
  scr.send(JSON.stringify({ action: 'CLIENT_ERROR', message: 'layout: test failure' }));
  await new Promise(r => setTimeout(r, 300));
  const info = await (await fetch(base + '/api/vmix')).json();
  scr.close(); op.close();
  const screen = info.screens.find(s => s.where.startsWith('vMix'));
  assert.ok(screen, JSON.stringify(info.screens));
  assert.strictEqual(screen.browser, 'Chrome 75');
  assert.strictEqual(screen.size, '1280×720');
  assert.strictEqual(screen.errors, 1);
  assert.ok(notices.some(n => /vMix.*Chrome 75.*layout: test failure/.test(n)), notices.join(' | '));
});

test('an operator cannot send screen reports (projection pages only)', async () => {
  const op = new WebSocket(`ws://localhost:${PORT}?type=operator`);
  await new Promise(r => op.on('open', r));
  op.send(JSON.stringify({ action: 'CLIENT_INFO', ua: 'Chrome/99', width: 1, height: 1 }));
  await new Promise(r => setTimeout(r, 200));
  const info = await (await fetch(base + '/api/vmix')).json();
  op.close();
  assert.ok(!info.screens.some(s => s.browser === 'Chrome 99'));
});

test('squeeze mode switches vMix to the squeeze scene and back to the camera that was live', async () => {
  // Stand-in for vMix's web API on another port
  const http = require('http');
  const calls = [];
  const fake = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.searchParams.get('Function')) calls.push(u.searchParams.get('Function') + ' ' + u.searchParams.get('Input'));
    res.end('<vmix><inputs><input key="a" number="1" type="Capture" title="Camera 1"/><input key="b" number="3" type="Capture" title="Camera 3"/><input key="c" number="5" type="Colour" title="Di.Verse Squeeze"/></inputs><active>3</active></vmix>');
  }).listen(3931);
  const { spawn } = require('child_process');
  const srv = spawn(process.execPath, [path.join(__dirname, '../server.js')], { env: { ...process.env, PORT: '3932', OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', DIVERSE_NO_BROWSER: '1',
    DIVERSE_STATE_FILE: require('path').join(require('os').tmpdir(), 'diverse-vmix-state-' + process.pid + '.json'), VMIX_URL: 'http://localhost:3931', VMIX_SQUEEZE_INPUT: 'Di.Verse Squeeze' }, stdio: 'pipe' });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch('http://localhost:3932/api/songs/search'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const check = await (await fetch('http://localhost:3932/api/vmix')).json();
    assert.strictEqual(check.reachable, true);
    assert.strictEqual(check.squeezeInputFound, true);
    const push = body => fetch('http://localhost:3932/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    await push({ action: 'SHOW_VERSE', verse: { reference: 'John 3:16', text: 'x', translation: 'KJV', displayMode: 'squeeze' } });
    await push({ action: 'SHOW_VERSE', verse: { reference: 'John 3:17', text: 'y', translation: 'KJV', displayMode: 'squeeze' } });
    await push({ action: 'CLEAR' });
    await new Promise(r => setTimeout(r, 400));
    assert.deepStrictEqual(calls, ['Fade Di.Verse Squeeze', 'Fade 3']); // one switch in, back to Camera 3
  } finally { srv.kill(); fake.close(); }
});

test('automatic squeeze: vMix zooms the live camera into the window, then puts it back', async () => {
  const http = require('http');
  const calls = [];
  const fake = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const fn = u.searchParams.get('Function');
    if (fn) calls.push(`${fn} ${u.searchParams.get('Input')}${u.searchParams.has('Value') ? ' ' + u.searchParams.get('Value') : ''}`);
    res.end('<vmix><inputs><input key="a" number="1" type="Capture" title="Blackmagic Design"/><input key="b" number="2" type="Browser" title="Browser 192.168.0.133"/></inputs><active>1</active></vmix>');
  }).listen(3933);
  const { spawn } = require('child_process');
  const srv = spawn(process.execPath, [path.join(__dirname, '../server.js')], { env: { ...process.env, PORT: '3934', OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', DIVERSE_NO_BROWSER: '1',
    DIVERSE_STATE_FILE: require('path').join(require('os').tmpdir(), 'diverse-vmix-auto-' + process.pid + '.json'), VMIX_URL: 'http://localhost:3933', VMIX_SQUEEZE_INPUT: '' }, stdio: 'pipe' });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch('http://localhost:3934/api/songs/search'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const check = await (await fetch('http://localhost:3934/api/vmix')).json();
    assert.strictEqual(check.mode, 'automatic');
    assert.strictEqual(check.live, '1 Blackmagic Design');
    const push = body => fetch('http://localhost:3934/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    await push({ action: 'APPLY_BACKGROUND', background: 'theme', frame: 'glass', size: 'large', camera: '46' });
    await push({ action: 'SHOW_VERSE', verse: { reference: 'Jeremiah 27:13', text: 'x', translation: 'KJV', displayMode: 'squeeze' } });
    await new Promise(r => setTimeout(r, 300));
    // camera 46% → left edge at 3%, top edge at 5% of the frame
    assert.deepStrictEqual(calls, ['SetZoom 1 0.46', 'SetPanX 1 -0.48', 'SetPanY 1 0.44']);
    calls.length = 0;
    await push({ action: 'APPLY_BACKGROUND', background: 'theme', frame: 'glass', size: 'large', camera: '25' }); // resized while up
    await push({ action: 'CLEAR' });
    await new Promise(r => setTimeout(r, 300));
    assert.deepStrictEqual(calls, ['SetZoom 1 0.25', 'SetPanX 1 -0.69', 'SetPanY 1 0.65', 'SetZoom 1 1', 'SetPanX 1 0', 'SetPanY 1 0']);
  } finally { srv.kill(); fake.close(); }
});

test('an old page left open in vMix is reported, and vMix is told to reload it', async () => {
  const http = require('http');
  const calls = [];
  const fake = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const fn = u.searchParams.get('Function');
    if (fn) calls.push(`${fn} ${u.searchParams.get('Input')}`);
    res.end('<vmix><inputs><input key="a" number="1" type="Capture" title="Camera"/>' +
      '<input key="b" number="2" type="Browser" title="Browser 192.168.0.133">http://192.168.0.133:3936/projection?overlay=1</input>' +
      '<input key="c" number="3" type="Browser" title="Browser news">https://example.com/</input></inputs><active>1</active></vmix>');
  }).listen(3935);
  const srv = spawn(process.execPath, [path.join(__dirname, '../server.js')], { env: { ...process.env, PORT: '3936', OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', DIVERSE_NO_BROWSER: '1', DIVERSE_STALE_MS: '300',
    DIVERSE_STATE_FILE: path.join(require('os').tmpdir(), 'diverse-vmix-stale-' + process.pid + '.json'), VMIX_URL: 'http://localhost:3935', VMIX_SQUEEZE_INPUT: '' }, stdio: 'pipe' });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch('http://localhost:3936/api/songs/search'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    const op = new WebSocket('ws://localhost:3936?type=operator');
    const notices = [];
    op.on('message', m => { const msg = JSON.parse(m); if (msg.action === 'NOTICE') notices.push(msg.message); });
    await new Promise(r => op.on('open', r));
    const fresh = new WebSocket('ws://localhost:3936?type=projection&overlay=1'); // a current page introduces itself
    await new Promise(r => fresh.on('open', r));
    fresh.send(JSON.stringify({ action: 'CLIENT_INFO', ua: 'Chrome/120', width: 1280, height: 720, overlay: true }));
    const old = new WebSocket('ws://localhost:3936?type=projection'); // an old page doesn't
    await new Promise(r => old.on('open', r));
    await new Promise(r => setTimeout(r, 900));
    old.close(); fresh.close(); op.close();
    assert.strictEqual(notices.filter(n => /OLD Di\.Verse page/.test(n)).length, 1, notices.join(' | '));
    assert.deepStrictEqual(calls, ['BrowserReload 2']);
  } finally { srv.kill(); fake.close(); }
});

test('pages are never cached (vMix kept old copies)', async () => {
  for (const p of ['/projection', '/operator', '/projection/backgrounds.js']) {
    const res = await fetch(base + p);
    assert.strictEqual(res.headers.get('cache-control'), 'no-store', p);
  }
});

test('next / previous verse endpoint', async () => {
  const get = async q => { const r = await fetch(base + '/api/verse/step?' + q); return [r.status, await r.json()]; };
  let [st, v] = await get('book=Romans&chapter=8&verse=39&dir=next');
  assert.strictEqual(st, 200); assert.strictEqual(v.reference, 'Romans 9:1');
  [st, v] = await get('book=rom&chapter=8&verse=28&verseEnd=30&dir=next');
  assert.strictEqual(v.reference, 'Romans 8:31');
  [st, v] = await get('book=Esther&chapter=8&verse=9&dir=prev&unit=chapter');
  assert.strictEqual(v.reference, 'Esther 7:1');
  [st, v] = await get('book=Genesis&chapter=1&verse=1&dir=prev');
  assert.strictEqual(st, 404);
  // A burst of five Next presses is resolved server-side from the original
  // screen reference, with one response for the final destination.
  [st, v] = await get('book=Romans&chapter=8&verse=28&dir=next&count=5');
  assert.strictEqual(st, 200);
  assert.strictEqual(v.reference, 'Romans 8:33');
  // Bound click bursts to protect the route from accidental huge traversals.
  [st, v] = await get('book=Romans&chapter=8&verse=28&dir=next&count=999');
  assert.strictEqual(st, 200);
  assert.strictEqual(v.reference, 'Romans 9:9');
});

test('verse-step API follows the selected local partial translation', async () => {
  const source = [
    { book: 'LUK', chapter: 1, verse: 1, text: 'Synthetic partial translation beginning.' },
    { book: 'LUK', chapter: 1, verse: 3, text: 'Synthetic partial translation end of first stored chapter.' },
    { book: 'LUK', chapter: 3, verse: 1, text: 'Synthetic partial translation next stored chapter.' },
  ];
  const query = new URLSearchParams({ code: 'ZZPTST', name: 'Test Partial Translation', filename: 'partial.json',
    obtained: 'Authorized synthetic test fixture', authorized: 'true' });
  await fetch(base + '/api/library/ZZPTST', { method: 'DELETE' });
  try {
    const imported = await fetch(base + '/api/library/import?' + query.toString(), {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: JSON.stringify(source),
    });
    const importBody = await imported.json();
    assert.strictEqual(imported.status, 200, JSON.stringify(importBody));
    const response = await fetch(base + '/api/verse/step?' + new URLSearchParams({
      book: 'Luke', chapter: '1', verse: '3', dir: 'next', unit: 'verse', translation: 'ZZPTST',
    }).toString());
    const verse = await response.json();
    assert.strictEqual(response.status, 200);
    assert.strictEqual(verse.reference, 'Luke 3:1');
    assert.strictEqual(verse.translation, 'ZZPTST');
  } finally {
    await fetch(base + '/api/library/ZZPTST', { method: 'DELETE' });
  }
});

test('the preacher says "next verse" / "verse 17" while a verse is on screen', async () => {
  const detect = body => fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  const current = { book: 'Romans', chapter: 8, verse: 28, translation: 'KJV' };
  let d = await detect({ text: 'alright church let us go to the next verse', current, fast: true });
  assert.strictEqual(d.type, 'navigate'); assert.strictEqual(d.verseData.reference, 'Romans 8:29');
  d = await detect({ text: 'take it back', current, fast: true });
  assert.strictEqual(d.verseData.reference, 'Romans 8:27');
  d = await detect({ text: 'look at verse 31', current, fast: true });
  assert.strictEqual(d.verseData.reference, 'Romans 8:31');
  // still being spoken: "verse 3" may become "verse 31", so the page is told to wait
  d = await detect({ text: 'look at verse 3', current, fast: true, interim: true });
  assert.strictEqual(d.unsettled, true);
  d = await detect({ text: 'look at verse 3 with me', current, fast: true, interim: true });
  assert.strictEqual(d.unsettled, undefined);
  // nothing on screen: no cue
  d = await detect({ text: 'the next verse says', fast: true });
  assert.notStrictEqual(d.type, 'navigate');
  // a named book is a normal reference, not a cue
  d = await detect({ text: 'turn to John 3 verse 16', current, fast: true });
  assert.strictEqual(d.type, 'explicit'); assert.strictEqual(d.verseData.reference, 'John 3:16');
});

test('manual box: words of a verse find it', async () => {
  let r = await (await fetch(base + '/api/search?q=' + encodeURIComponent('i wish above all things that thou mayest prosper'))).json();
  assert.strictEqual(r.best, '3 John 1:2');
  r = await (await fetch(base + '/api/search?q=' + encodeURIComponent('the man Isaac sowed in the land'))).json();
  assert.strictEqual(r.best, 'Genesis 26:12');
  assert.ok(r.results[0].text.startsWith('Then Isaac sowed'));
});

test('manual phrase search prioritises exact wording in the selected edition', async () => {
  const db = require('../services/bibleDb').getDb();
  db.prepare("DELETE FROM verses WHERE translation = 'ZZSEARCH'").run();
  const insert = db.prepare('INSERT INTO verses (translation, book, book_num, chapter, verse, text, source) VALUES (?, ?, ?, ?, ?, ?, ?)');
  insert.run('ZZSEARCH', 'Philippians', 50, 4, 6, 'Be anxious for nothing, but in everything by prayer and supplication.', 'qa_fixture');
  insert.run('ZZSEARCH', 'Ezekiel', 26, 37, 3, 'Son of man, can these bones live?', 'qa_fixture');
  try {
    const anxious = await (await fetch(base + '/api/search?' + new URLSearchParams({ q: 'Be anxious for nothing', translation: 'ZZSEARCH' }))).json();
    assert.strictEqual(anxious.best, 'Philippians 4:6');
    assert.deepStrictEqual(anxious.results.map(r => r.reference), ['Philippians 4:6']);
    assert.strictEqual(anxious.results[0].how, 'exact-selected');

    const bones = await (await fetch(base + '/api/search?' + new URLSearchParams({ q: 'Can these bones live?', translation: 'ZZSEARCH' }))).json();
    assert.strictEqual(bones.best, 'Ezekiel 37:3');
    assert.deepStrictEqual(bones.results.map(r => r.reference), ['Ezekiel 37:3']);

    const fs = require('fs');
    const operator = fs.readFileSync(path.join(__dirname, '../public/operator/index.html'), 'utf8');
    assert.match(operator, /new URLSearchParams\(\{ q: q, translation: requestedTranslation \}\)/,
      'Operator phrase search sends the snapshotted selected edition to /api/search');
  } finally {
    db.prepare("DELETE FROM verses WHERE translation = 'ZZSEARCH'").run();
    require('../services/quoteMatch').invalidateTranslation('ZZSEARCH');
  }
});

test('a misheard paraphrase in the sermon is shown', async () => {
  const d = await fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'then Isaac souled in that land and received in the same year an hundredfold', fast: true }) }).then(r => r.json());
  assert.strictEqual(d.type, 'explicit'); assert.ok(['quote', 'finder'].includes(d.source)); assert.strictEqual(d.verseData.reference, 'Genesis 26:12');
  const s = await fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'the man Isaac sowed in the land', fast: true }) }).then(r => r.json());
  assert.strictEqual(s.type, 'implicit'); assert.strictEqual(s.candidates[0].book + ' ' + s.candidates[0].chapter + ':' + s.candidates[0].verse, 'Genesis 26:12');
});

test('packaged app: data lives in its own folder; settings save keys without ever sending them back', async () => {
  const os = require('os'), fs = require('fs');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-data-'));
  const port = await freePort();
  const url = 'http://127.0.0.1:' + port;
  const srv = spawnTestServer(port, { ...process.env, DIVERSE_DATA: data,
    DIVERSE_BUNDLED_DB: path.join(__dirname, '../db/bible.db'), DIVERSE_STATE_FILE: '', GROQ_API_KEY: '', OPENAI_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '', VMIX_URL: '' });
  try {
    await waitForTestServer(srv, url + '/api/version', 'Packaged-app test server');
    assert.ok(fs.existsSync(path.join(data, 'db', 'bible.db')), 'Bibles copied on first run');
    assert.ok(fs.existsSync(path.join(data, '.env')), '.env created');
    const v = await (await fetch('http://127.0.0.1:' + port + '/api/verse?book=John&chapter=3&verse=16')).json();
    assert.match(v.text, /^For God so loved/);
    const secret = 'gsk_test_1234567890abcdefWXYZ';
    let r = await fetch('http://127.0.0.1:' + port + '/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ GROQ_API_KEY: secret, VMIX_URL: 'http://192.168.0.120:8088' }) });
    assert.strictEqual(r.status, 200);
    assert.match(fs.readFileSync(path.join(data, '.env'), 'utf8'), new RegExp('^GROQ_API_KEY=' + secret + '$', 'm'));
    const shown = await (await fetch('http://127.0.0.1:' + port + '/api/setup')).text();
    assert.ok(!shown.includes(secret.slice(0, 20)), 'the key itself is never sent back');
    assert.match(shown, /…WXYZ/); assert.match(shown, /192\.168\.0\.120:8088/);
    r = await fetch('http://127.0.0.1:' + port + '/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ GROQ_API_KEY: 'a\nINJECTED=1' }) });
    assert.strictEqual(r.status, 400);
  } finally { await stopTestServer(srv); fs.rmSync(data, { recursive: true, force: true }); }
});

test('every link and page address in the interface leads somewhere', async () => {
  const fs = require('fs'), pages = ['operator/index.html', 'welcome/index.html', 'setup/index.html', 'admin/index.html', 'admin/bibles.html', 'about/index.html'];
  const wanted = new Map();
  for (const file of pages) {
    const html = fs.readFileSync(path.join(__dirname, '../public', file), 'utf8');
    for (const [, url] of html.matchAll(/(?:href=|src=|location(?:\.href)?\s*=\s*|,\s*)["'](\/(?!api\/|\/)[\w./-]*)/g)) wanted.set(url, file);
  }
  assert.ok(wanted.has('/admin/bibles.html') && wanted.has('/setup/') && wanted.has('/assets/ui.css'), [...wanted.keys()].join(' '));
  for (const [url, file] of wanted) assert.strictEqual((await fetch(base + url)).status, 200, `${url}, used in ${file}`);
  assert.strictEqual((await fetch(base + '/admin/bibles')).status, 200, 'the address used before 1.12.3');
});

test('the Operator page is told how many audience screens are open; previews and the preacher page do not count', async () => {
  const port = await freePort(), at = `://127.0.0.1:${port}`;
  const os = require('os'), fs = require('fs'), data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-screens-'));
  const srv = spawnTestServer(port, { ...process.env, DIVERSE_DATA: data, DIVERSE_BUNDLED_DB: path.join(__dirname, '../db/bible.db'), DIVERSE_STATE_FILE: '' });
  const join = type => new Promise(r => { const w = new WebSocket('ws' + at + '?type=' + type); w.on('open', () => r(w)); });
  const pause = () => new Promise(r => setTimeout(r, 150));
  try {
    await waitForTestServer(srv, 'http' + at + '/api/version', 'Screen-count test server');
    const seen = [], op = new WebSocket('ws' + at + '?type=operator');
    op.on('message', m => { const d = JSON.parse(m); if (d.action === 'SCREENS') seen.push(d.count); });
    await new Promise(r => op.on('open', r)); await pause();
    const others = [await join('preview'), await join('preacher')], screen = await join('projection'); await pause();
    assert.deepStrictEqual(seen, [0], 'a page counts once it has introduced itself');
    screen.send(JSON.stringify({ action: 'CLIENT_INFO', ua: 'Chrome/120', width: 1920, height: 1080 })); await pause();
    screen.close(); await pause();
    assert.deepStrictEqual(seen, [0, 1, 0]);
    others.forEach(w => w.close()); op.close();
  } finally { srv.kill(); await pause(); fs.rmSync(data, { recursive: true, force: true }); }
});

test('system check lists what a service depends on, each with a state and what to do', async () => {
  const d = await (await fetch(base + '/api/health')).json();
  const names = d.checks.map(c => c.name);
  for (const n of ['Di.Verse', 'Internet', 'Listening backup (Whisper)', 'API.Bible', 'vMix link', 'Screens', 'Bibles on this computer', 'Data folder']) assert.ok(names.includes(n), n);
  for (const c of d.checks) { assert.ok(['ok', 'warn', 'fail', 'off'].includes(c.state), c.name); assert.ok(c.detail, c.name); }
  // the test server has no keys: says so and how to fix it, never shows a key
  assert.strictEqual(d.checks.find(c => c.name === 'Listening backup (Whisper)').state, 'warn');   // a missing backup is worth fixing; typing and captions still work
  assert.match(d.checks.find(c => c.name === 'Bibles on this computer').detail, /KJV/);
  assert.ok(['ok', 'warn', 'fail'].includes(d.worst));
});

test('session report: success rate, opted-in missed wording, false alarms, sound health and advice', async () => {
  const os = require('os'), fs = require('fs');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-diag-'));
  const port = await freePort();
  const B = 'http://127.0.0.1:' + port;
  const srv = spawnTestServer(port, { ...process.env, DIVERSE_DATA: data,
    DIVERSE_BUNDLED_DB: path.join(__dirname, '../db/bible.db'), DIVERSE_STATE_FILE: '', GROQ_API_KEY: '', OPENAI_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' });
  const post = (u, body) => fetch(B + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  try {
    await waitForTestServer(srv, B + '/api/version', 'Session-report test server');
    await post('/api/diag/privacy', { storeTranscriptText: true }); // this test explicitly exercises verbatim wording
    await post('/api/detect', { text: 'turn with me to John 3:16', fast: true, via: 'captions' });                 // found
    await post('/api/detect', { text: 'turn with me to John 3:16', fast: true, interim: true });                 // same verse mid-sentence: counted once
    await post('/api/detect', { text: 'let us look at romance 8:28 this morning', fast: true, via: 'captions' }); // misheard book: missed
    await post('/api/detect', { text: 'good morning church', fast: true, via: 'captions' });                      // just talk: not missed
    await post('/api/detect', { text: 'Matthew 11:35', fast: true, via: 'whisper' });                            // doesn't exist: nearest
    const v = r => ({ reference: r, translation: 'KJV', text: 'x' });
    await post('/api/push', { action: 'SHOW_VERSE', verse: v('John 3:16'), why: 'auto', listening: true, detected: true });
    await post('/api/push', { action: 'SHOW_VERSE', verse: v('Romans 8:28'), why: 'manual', listening: true });
    await post('/api/push', { action: 'SHOW_VERSE', verse: v('Psalms 23:1'), why: 'auto', listening: true, detected: true });
    await post('/api/push', { action: 'CLEAR' });                                                                  // right after an automatic push
    await post('/api/push', { action: 'SHOW_VERSE', verse: v('Psalms 23:1'), why: 'mode' });                      // not counted
    await post('/api/diag', { kind: 'audio', okSec: 20, whisperSec: 30, speechSec: 50, rebuilds: 1, level: 0.01 });
    const r = await (await fetch(B + '/api/diag/report')).json();
    assert.strictEqual(r.privacy.storeTranscriptText, true);
    assert.strictEqual(r.numbers.found, 1);
    assert.strictEqual(r.numbers.fromSpeech, 2);
    assert.strictEqual(r.numbers.typedWhileListening, 1);
    // 2 from speech, 1 typed; Psalms 23:1 was cleared at once, so only John 3:16 stood
    assert.strictEqual(r.numbers.successRate, 33);
    assert.strictEqual(r.numbers.missed, 1);
    assert.match(r.examples.missed[0].text, /romance 8:28/);
    assert.strictEqual(r.numbers.nearest, 1);
    assert.strictEqual(r.numbers.falseAlarms, 1);
    assert.strictEqual(r.examples.falseAlarms[0].ref, 'Psalms 23:1');
    assert.strictEqual(r.numbers.captionsWorking, 40);
    assert.ok(r.advice.some(a => /mic level was low/.test(a)), r.advice.join(' | '));
    assert.ok(r.advice.some(a => /named a book and a number/.test(a)));
    const txt = await (await fetch(B + '/api/diag/export')).text();
    assert.match(txt, /MISSED: "let us look at romance 8:28 this morning"/);
    assert.match(txt, /on screen: John 3:16 \(auto\)/);
    assert.ok(fs.readdirSync(path.join(data, 'logs', 'sessions')).some(f => f.endsWith('.jsonl')), 'kept on the Di.Verse computer');
  } finally { await stopTestServer(srv); fs.rmSync(data, { recursive: true, force: true }); }
});


test('Windows audio connector is paired, loopback-only and streams PCM through Whisper', async () => {
  const download = await fetch(base + '/api/audio-bridge/connector.bat');
  assert.strictEqual(download.status, 200);
  assert.match(download.headers.get('content-disposition'), /DiVerse-Windows-Audio-Bridge\.bat/);
  const batch = await download.text();
  assert.match(batch, /listenaddress=127\.0\.0\.1/);
  assert.match(batch, /connectaddress=/);
  assert.match(batch, /Run this file again using Run as administrator/);
  const token = (batch.match(/audio-bridge\?token=([a-f0-9]{48})/) || [])[1];
  assert.ok(token, 'connector includes a one-run pairing token');

  const invalidPage = await fetch(base + '/audio-bridge?token=wrong');
  assert.strictEqual(invalidPage.status, 403);
  const page = await fetch(base + '/audio-bridge?token=' + token);
  assert.strictEqual(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /Start sending audio/);
  assert.strictEqual((await fetch(base + '/audio-bridge/')).status, 403, 'the trailing-slash route still requires the pairing token');

  const bad = new WebSocket(`ws://localhost:${PORT}?type=audio-bridge&token=wrong`);
  const badCode = await new Promise(resolve => bad.on('close', resolve));
  assert.strictEqual(badCode, 1008);

  const operator = new WebSocket(`ws://localhost:${PORT}?type=operator`);
  await new Promise(resolve => operator.on('open', resolve));
  const waitFor = action => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for ' + action)), 2500);
    operator.on('message', function handler(raw) {
      const msg = JSON.parse(raw);
      if (msg.action !== action) return;
      clearTimeout(timer);
      operator.off('message', handler);
      resolve(msg);
    });
  });

  const bridge = new WebSocket(`ws://localhost:${PORT}?type=audio-bridge&token=${token}`);
  await new Promise(resolve => bridge.on('open', resolve));
  const connected = waitFor('AUDIO_BRIDGE_STATUS');
  bridge.send(JSON.stringify({ action: 'AUDIO_BRIDGE_INFO', inputLabel: 'Focusrite USB Audio', sampleRate: 48000 }));
  const status = await connected;
  assert.strictEqual(status.connected, true);
  assert.strictEqual(status.inputLabel, 'Focusrite USB Audio');

  const failed = waitFor('AUDIO_BRIDGE_ERROR');
  bridge.send(JSON.stringify({ action: 'AUDIO_CHUNK', sequence: 1, sampleRate: 16000 }));
  bridge.send(Buffer.alloc(32000));
  const error = await failed;
  assert.match(error.message, /No transcription key/);

  bridge.close(); operator.close();
});

test('listening harder: a book now and its numbers next are joined; an unclear reference asks for a second listen and is completed by what follows; reading holds the screen', async () => {
  const detect = body => fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fast: true, via: 'captions', ...body }) }).then(r => r.json());
  await fetch(base + '/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'SHOW_VERSE', verse: { reference: 'Genesis 1:1', translation: 'KJV', text: 'x', book: 'Genesis', chapter: 1, verse: 1 } }) });
  let d = await detect({ text: 'turn with me to Romans' });
  assert.strictEqual(d.type, 'none'); assert.strictEqual(d.listenAgain, true);
  d = await detect({ text: 'chapter eight verse twenty eight' });          // not Genesis 8:28 (the book on screen)
  assert.strictEqual(d.verseData.reference, 'Romans 8:28');
  d = await detect({ text: 'that is the book of Genesis 32:36' });         // doesn't exist
  assert.strictEqual(d.source, 'nearest'); assert.strictEqual(d.listenAgain, true);
  d = await detect({ text: 'I will not let thee go' });                    // a loose match to a likely reading
  assert.strictEqual(d.type, 'explicit'); assert.strictEqual(d.verseData.reference, 'Genesis 32:26');
  await fetch(base + '/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'SHOW_VERSE', verse: { reference: 'Mark 9:9', translation: 'KJV', text: 'x', book: 'Mark', chapter: 9, verse: 9 } }) });
  d = await detect({ text: 'and as they came down from the mountain Jesus charged them saying tell the vision to no man' });
  assert.strictEqual(d.type, 'reading');                                   // not Matthew 17:9, whose words these are
  d = await detect({ text: 'and they kept that saying with themselves questioning one with another' });
  assert.strictEqual(d.type, 'navigate'); assert.strictEqual(d.verseData.reference, 'Mark 9:10');
});

test('a story told across two sentences is offered once; a reference-only note goes to the screens', async () => {
  const detect = body => fetch(base + '/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fast: true, via: 'captions', ...body }) }).then(r => r.json());
  await fetch(base + '/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'CLEAR' }) });
  let d = await detect({ text: 'up the mountain to offer him on the altar', context: 'remember Moses? no, remember when Abraham took his son Isaac' });
  assert.deepStrictEqual((d.stories || []).map(s => s.reference), ['Genesis 22:1–19']);
  d = await detect({ text: 'and Abraham took the knife to sacrifice Isaac', context: '' });   // same story, moments later: not offered again
  assert.strictEqual(d.stories, undefined);
  const ws = new WebSocket(`ws://localhost:${PORT}?type=projection`);
  await new Promise(r => ws.on('open', r));
  const got = new Promise(r => ws.on('message', m => { const msg = JSON.parse(m); if (msg.action === 'SHOW_REFERENCE') r(msg); }));
  await fetch(base + '/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'SHOW_REFERENCE', reference: 'Genesis 22:1–19', title: 'Abraham offers Isaac' }) });
  const msg = await got; ws.close();
  assert.strictEqual(msg.reference, 'Genesis 22:1–19');
});
