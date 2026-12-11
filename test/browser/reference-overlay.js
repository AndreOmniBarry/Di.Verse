// Browser check: Reference · 10s is an overlay over the screen, never a
// replacement for it (v1.12.2). Through the real server, two projection
// pages, three Operator pages and a fake vMix Web Controller:
//  · after the full 10-second slot the reference graphic is gone from every
//    projection and the passage underneath is still visible;
//  · every Operator page (the one that pushed it, another one, one opened
//    mid-overlay and one whose connection drops and comes back) shows the
//    overlay while it is on air and the underlying passage as Now Playing
//    once it ends; Next steps on from that passage;
//  · the overlay window causes no SHOW_VERSE push and no vMix request
//    (the squeezed camera stays as it is);
//  · a projection reconnecting mid-overlay shows it only for the time left;
//  · a verse pushed during the overlay takes the graphic off at once;
//  · an Operator that reconnects after another page cleared the screen
//    shows nothing on screen.
//
//   node test/browser/reference-overlay.js   (or npm run test:browser)
const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const freePort = () => Number(execFileSync(process.execPath, ['-e', "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString());
const PORT = freePort();
const BASE = 'http://localhost:' + PORT;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// fake vMix: records every request the server makes
const vmixCalls = [];
const fakeVmix = http.createServer((req, res) => {
  vmixCalls.push(req.url);
  res.end('<vmix><active>3</active><inputs><input number="3" title="Camera 1"/></inputs></vmix>');
});

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-ref-overlay-'));
fs.mkdirSync(path.join(data, 'db')); fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
let srv;

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n').join('\n     ')); }
}

(async () => {
  let b;
  try {
    await new Promise(r => fakeVmix.listen(0, '127.0.0.1', r));
    srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
      DIVERSE_STATE_FILE: path.join(data, 'state.json'), OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '',
      VMIX_URL: 'http://127.0.0.1:' + fakeVmix.address().port, VMIX_SQUEEZE_INPUT: '' }, stdio: 'ignore' });
    let up = false;
    for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(BASE + '/api/version')).ok; } catch (e) { await sleep(100); } }
    if (!up) throw new Error('Di.Verse did not start');
    b = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const errs = [];
    const pushes = [];   // every /api/push from any Operator page
    async function operator() {
      const p = await ctx.newPage();
      p.on('pageerror', e => errs.push(e.message));
      p.on('request', r => { if (r.url().endsWith('/api/push') && r.method() === 'POST') { try { pushes.push(JSON.parse(r.postData() || '{}')); } catch (e) {} } });
      await p.goto(BASE + '/operator');
      await p.waitForFunction(() => typeof ws !== 'undefined' && ws && ws.readyState === 1);
      await p.evaluate(async () => { await loadTranslations(); setTranslation('KJV', false); setMode('squeeze', false); });
      return p;
    }
    const scr1 = await ctx.newPage(); scr1.on('pageerror', e => errs.push('projection: ' + e.message));
    await scr1.goto(BASE + '/projection'); await scr1.waitForTimeout(400);
    const op1 = await operator(), op2 = await operator();

    const nowPlaying = p => p.evaluate(() => ({
      overlay: !!document.getElementById('refOverlayNow'),
      overlayText: (document.getElementById('refOverlayNow') || {}).textContent || '',
      text: document.getElementById('nowPlaying').textContent,
      current: currentVerse ? currentVerse.reference : null,
      onScreen: onScreen ? onScreen.type : null,
      refOnScreen: refOnScreen
    }));
    const projection = p => p.evaluate(() => {
      const shown = ['lowerThird', 'fullScreen', 'squeeze'].filter(id => document.getElementById(id).classList.contains('show'));
      const box = shown[0] ? document.getElementById(shown[0]) : null;
      return { refNote: document.getElementById('refNote').classList.contains('show'),
               refText: document.getElementById('refNote').textContent, box: shown.join(','), boxText: box ? box.textContent : '' };
    });
    // project John 3:16 the way an operator does: queue card → Full passage
    async function projectPassage(p, ref) {
      await p.evaluate(async ref => {
        const m = ref.match(/^(.+) (\d+):(\d+)$/);
        const v = await fetchVerseFast('/api/verse?book=' + encodeURIComponent(m[1]) + '&chapter=' + m[2] + '&verse=' + m[3], 'KJV');
        addToQueue(Object.assign({}, v, { type: 'manual', confidence: 1 })); renderQueue();
      }, ref);
      await p.locator('#queueContainer button:has-text("Full passage")').first().click();
      await p.waitForFunction(r => currentVerse && currentVerse.reference === r, ref);
    }
    async function referenceCard(p, ref) {
      await p.evaluate(async ref => {
        const m = ref.match(/^(.+) (\d+):(\d+)$/);
        const v = await fetchVerseFast('/api/verse?book=' + encodeURIComponent(m[1]) + '&chapter=' + m[2] + '&verse=' + m[3], 'KJV');
        addToQueue(Object.assign({}, v, { type: 'manual', confidence: 1 })); renderQueue();
      }, ref);
    }
    const queueIsReady = await op1.locator('#queueContainer').count();
    assert.ok(queueIsReady, 'the Operator page has a queue');

    await check('the full 10-second Reference overlay ends on every page with the passage underneath intact', async () => {
      await projectPassage(op1, 'John 3:16');
      await scr1.waitForFunction(() => document.getElementById('squeeze').classList.contains('show'));
      await op2.waitForFunction(() => currentVerse && currentVerse.reference === 'John 3:16');
      await sleep(400);
      assert.ok(vmixCalls.some(u => /SetZoom/.test(u)), 'the squeezed passage reached vMix: ' + JSON.stringify(vmixCalls));
      const vmixBefore = vmixCalls.length;
      const pushesBefore = pushes.length;

      await referenceCard(op1, 'Romans 8:28');
      const t0 = Date.now();
      await op1.locator('#queueContainer button:has-text("Reference · 10s")').first().click();
      await scr1.waitForFunction(() => document.getElementById('refNote').classList.contains('show'));
      let pj = await projection(scr1);
      assert.ok(/Romans 8:28/.test(pj.refText), 'the reference is on the projection: ' + pj.refText);
      assert.ok(/squeeze/.test(pj.box) && /John 3:16/.test(pj.boxText), 'the passage stays underneath: ' + JSON.stringify(pj));
      for (const p of [op1, op2]) {
        await p.waitForFunction(() => !!document.getElementById('refOverlayNow'));
        const np = await nowPlaying(p);
        assert.ok(/Romans 8:28/.test(np.overlayText), 'Now Playing shows the overlay: ' + JSON.stringify(np));
        assert.strictEqual(np.current, 'John 3:16', 'the passage underneath stays the screen state');
        assert.strictEqual(np.onScreen, 'verse');
        assert.strictEqual(np.refOnScreen, null);
      }

      // a third Operator opens mid-overlay
      await sleep(2500);
      const op3 = await operator();
      await op3.waitForFunction(() => !!document.getElementById('refOverlayNow'));
      let np3 = await nowPlaying(op3);
      assert.strictEqual(np3.current, 'John 3:16', 'a newly opened Operator gets the passage: ' + JSON.stringify(np3));
      // op2's connection drops and comes back mid-overlay
      await op2.evaluate(() => ws.close());
      await op2.waitForFunction(() => ws && ws.readyState === 1, null, { timeout: 8000 });
      await op2.waitForFunction(() => !!document.getElementById('refOverlayNow'));
      // a projection (vMix browser input) reloads mid-overlay
      const scr2 = await ctx.newPage(); scr2.on('pageerror', e => errs.push('projection 2: ' + e.message));
      await scr2.goto(BASE + '/projection');
      await scr2.waitForFunction(() => document.getElementById('refNote').classList.contains('show'), null, { timeout: 5000 });
      pj = await projection(scr2);
      assert.ok(/Romans 8:28/.test(pj.refText) && /John 3:16/.test(pj.boxText), 'a reconnected projection shows the overlay over the passage: ' + JSON.stringify(pj));

      // wait out the complete slot (plus the fade and a margin)
      await sleep(Math.max(0, 10000 - (Date.now() - t0)) + 1200);
      for (const [name, s] of [['projection', scr1], ['reconnected projection', scr2]]) {
        pj = await projection(s);
        assert.strictEqual(pj.refNote, false, name + ': the reference overlay has gone after 10 s');
        assert.ok(/squeeze/.test(pj.box) && /John 3:16/.test(pj.boxText), name + ': the passage is still visible: ' + JSON.stringify(pj));
      }
      for (const [name, p] of [['op1 (pushed it)', op1], ['op2 (reconnected)', op2], ['op3 (opened mid-overlay)', op3]]) {
        const np = await nowPlaying(p);
        assert.strictEqual(np.overlay, false, name + ': the overlay row is gone: ' + JSON.stringify(np));
        assert.strictEqual(np.current, 'John 3:16', name + ': Now Playing is the passage');
        assert.strictEqual(np.onScreen, 'verse', name);
        assert.ok(/John 3:16/.test(np.text) && !/Nothing displayed/.test(np.text), name + ': ' + np.text);
      }
      const newPushes = pushes.slice(pushesBefore).map(x => x.action);
      assert.deepStrictEqual(newPushes, ['SHOW_REFERENCE'], 'only the one SHOW_REFERENCE was pushed, no SHOW_VERSE: ' + JSON.stringify(newPushes));
      assert.deepStrictEqual(vmixCalls.slice(vmixBefore), [], 'no vMix request during or after the overlay');

      // Next carries on from the passage underneath
      await op1.evaluate(() => stepVerse(1));
      await scr1.waitForFunction(() => /John 3:17/.test(document.getElementById('squeeze').textContent), null, { timeout: 5000 });
      for (const p of [op1, op2, op3]) await p.waitForFunction(() => currentVerse && currentVerse.reference === 'John 3:17', null, { timeout: 5000 });
      await scr2.close(); await op3.close();
    });

    await check('a verse pushed during the overlay takes the graphic off at once, on every page', async () => {
      await referenceCard(op2, 'Psalm 23:1');
      await op2.locator('#queueContainer button:has-text("Reference · 10s")').first().click();
      await scr1.waitForFunction(() => document.getElementById('refNote').classList.contains('show'));
      await op1.waitForFunction(() => !!document.getElementById('refOverlayNow'));
      await sleep(1500);
      await projectPassage(op1, 'Isaiah 40:31');
      await scr1.waitForFunction(() => !document.getElementById('refNote').classList.contains('show'), null, { timeout: 2000 });
      const pj = await projection(scr1);
      assert.ok(/Isaiah 40:31/.test(pj.boxText), JSON.stringify(pj));
      for (const p of [op1, op2]) {
        await p.waitForFunction(() => !document.getElementById('refOverlayNow') && currentVerse && currentVerse.reference === 'Isaiah 40:31', null, { timeout: 3000 });
      }
      // and it does not come back when the old 10-second timer would have run out
      await sleep(9500);
      assert.strictEqual((await projection(scr1)).refNote, false, 'the old overlay did not reappear');
      assert.ok(/Isaiah 40:31/.test((await projection(scr1)).boxText));
    });

    await check('an Operator reconnecting after another page cleared the screen shows nothing on screen', async () => {
      await op1.evaluate(() => { ws.onclose = null; ws.close(); });
      await op2.evaluate(() => clearScreen());
      await scr1.waitForFunction(() => !['lowerThird', 'fullScreen', 'squeeze'].some(id => document.getElementById(id).classList.contains('show')));
      let np = await nowPlaying(op1);
      assert.strictEqual(np.current, 'Isaiah 40:31', 'precondition: the disconnected page missed the clear');
      await op1.evaluate(() => connectWS());
      await op1.waitForFunction(() => currentVerse === null && !document.getElementById('refOverlayNow'), null, { timeout: 5000 });
      np = await nowPlaying(op1);
      assert.ok(/Nothing displayed/.test(np.text), np.text);
      // a reference shown over a cleared screen ends on the logo, not a passage
      await referenceCard(op1, 'John 1:1');
      await op1.locator('#queueContainer button:has-text("Reference · 10s")').first().click();
      await op2.waitForFunction(() => !!document.getElementById('refOverlayNow'));
      await op2.waitForFunction(() => !document.getElementById('refOverlayNow'), null, { timeout: 12000 });
      np = await nowPlaying(op2);
      assert.strictEqual(np.current, null);
      assert.ok(/Nothing displayed/.test(np.text), np.text);
      assert.strictEqual((await projection(scr1)).refNote, false);
    });

    await check('no page errors', async () => { assert.deepStrictEqual(errs, []); });
  } catch (e) { failed++; console.log('FAIL setup\n     ' + e.message); }
  finally {
    if (b) await b.close();
    if (srv) srv.kill();
    fakeVmix.close();
    try { fs.rmSync(data, { recursive: true, force: true }); } catch (e) {}
  }
  console.log(failed ? '\n' + failed + ' check(s) failed' : '\nall reference-overlay checks passed');
  process.exit(failed ? 1 : 0);
})();
