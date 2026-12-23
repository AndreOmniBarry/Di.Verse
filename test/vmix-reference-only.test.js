// Reference-only display (the 10-second "Scripture Reference" lower third)
// must never touch vMix: no input change, no zoom/pan, no restore. It sits
// over whatever is live — the camera and the current Program stay as they are.
// A fake vMix Web Controller records every request the service makes.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

test('reference-only display sends nothing to vMix, even while squeezed', async () => {
  const calls = [];
  const fake = http.createServer((req, res) => {
    calls.push(req.url);
    res.end('<vmix><active>3</active><inputs><input number="3" title="Camera 1"/></inputs></vmix>');
  });
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  const prev = { url: process.env.VMIX_URL, scene: process.env.VMIX_SQUEEZE_INPUT };
  process.env.VMIX_URL = 'http://127.0.0.1:' + fake.address().port;
  delete process.env.VMIX_SQUEEZE_INPUT;
  const vmix = require('../services/vmix');
  vmix._reset();
  const notes = [];
  const settle = () => new Promise(r => setTimeout(r, 150));
  const waitForSqueeze = async () => {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const urls = calls.join('\n');
      if (/SetZoom/.test(urls) && /SetPanX/.test(urls) && /SetPanY/.test(urls)) return;
      await new Promise(r => setTimeout(r, 25));
    }
    assert.fail('the initial squeeze did not finish all vMix geometry calls: ' + JSON.stringify(calls));
  };
  try {
    // A squeezed passage is live: vMix moved the camera into the window.
    vmix.onScreen({ action: 'SHOW_VERSE', verse: { reference: 'John 3:16', displayMode: 'squeeze' } }, n => notes.push(n), () => ({}));
    await waitForSqueeze();
    const before = calls.length;

    // The operator shows a reference over it.
    vmix.onScreen({ action: 'SHOW_REFERENCE', reference: 'Genesis 22:1–19', durationMs: 10000 }, n => notes.push(n), () => ({}));
    await settle();
    assert.equal(calls.length, before, 'no vMix request for a reference overlay: ' + JSON.stringify(calls.slice(before)));
    assert.deepEqual(notes, []);

    // The squeeze is still remembered: the next Clear restores the camera once.
    vmix.onScreen({ action: 'CLEAR' }, n => notes.push(n), () => ({}));
    await settle();
    assert.ok(calls.slice(before).some(u => /SetZoom.*Value=1\b/.test(u)), 'Clear still restores the camera: ' + JSON.stringify(calls.slice(before)));
  } finally {
    vmix._reset();
    if (prev.url === undefined) delete process.env.VMIX_URL; else process.env.VMIX_URL = prev.url;
    if (prev.scene !== undefined) process.env.VMIX_SQUEEZE_INPUT = prev.scene;
    await new Promise(r => fake.close(r));
  }
});
