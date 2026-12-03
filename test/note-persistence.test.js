// A sermon note left on screen must not come back on its own after a long
// break (Di.Verse restarted the next day): the saved screen already expires
// after 30 minutes, and the note must follow the same rule. A restart during
// the service still brings both back.
const temp = require('./helpers/tempCopy');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const freePort = () => new Promise((resolve, reject) => { const p = net.createServer(); p.once('error', reject); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
const wait = ms => new Promise(r => setTimeout(r, ms));
test.after(() => temp.cleanup());

async function replayAfterRestart(savedAgoMs) {
  const stateFile = path.join(temp.dir, 'state-' + savedAgoMs + '.json');
  const savedAt = Date.now() - savedAgoMs;
  fs.writeFileSync(stateFile, JSON.stringify({
    screen: { action: 'SHOW_VERSE', verse: { reference: 'John 3:16', translation: 'KJV', text: 'For God so loved the world', displayMode: 'lower-third' } },
    note: { action: 'SHOW_NOTE', note: { id: 1, kind: 'point', number: 1, text: 'God has a plan for your life', refs: [] }, durationMs: 0, shownAt: savedAt },
    savedAt,
  }));
  const port = await freePort();
  const srv = spawn(process.execPath, [path.join(__dirname, '../server.js')], {
    env: { ...process.env, PORT: String(port), DIVERSE_DATA: temp.dir, DIVERSE_NO_BROWSER: '1', DIVERSE_STATE_FILE: stateFile, VMIX_URL: '', OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '' },
    stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 200; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/version`)).ok) break; } catch (e) {} await wait(100); }
    const got = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}?type=projection`);
    ws.on('message', m => got.push(JSON.parse(m).action));
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
    await wait(500);
    ws.close();
    return got;
  } finally { srv.kill(); await new Promise(r => srv.once('exit', r)); }
}

test('a note left on screen does not reappear after a long break', async () => {
  const got = await replayAfterRestart(2 * 60 * 60000);
  assert.ok(!got.includes('SHOW_VERSE'), 'the two-hour-old verse is not replayed (existing rule)');
  assert.ok(!got.includes('SHOW_NOTE'), 'the two-hour-old note is not replayed either: ' + JSON.stringify(got));
});

test('a restart during the service still brings the note back', async () => {
  const got = await replayAfterRestart(60000);
  assert.ok(got.includes('SHOW_VERSE') && got.includes('SHOW_NOTE'), 'verse and note come back after a restart a minute later: ' + JSON.stringify(got));
});
