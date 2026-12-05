// Browser check: in the Lushly Operator, nothing Lushly adds can interrupt
// listening or clear the projection by accident.
//
// A real listening session (Chromium's fake audio device, the real audio
// pipeline, scripted Chrome captions, Whisper answered by a stand-in) with a
// verse on a projection page. While it runs, every Lushly-only control is
// used: the command palette (open, type, Esc, scrim, keys pressed inside
// it, commands run), Appearance (theme, contrast, motion, interface size),
// the rail fold, an appearance change from another tab, and the Interface
// switch. After
// each one: the same audio stream, AudioContext and caption recogniser are
// still live, and the projection still shows the verse. Then captions and
// detection still work, an explicit palette Clear does clear, Stop releases
// the microphone, and switching interface when not listening reloads the
// Operator without touching what the screen shows.
//
//   node test/browser/lushly-live-safety.js
//
// Starts its own Di.Verse on a free port with a throwaway copy of
// db/bible.db. Never touches db/bible.db.
const { spawn, execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');

const freePort = () => new Promise((resolve, reject) => {
  const p = net.createServer(); p.once('error', reject);
  p.listen(0, '127.0.0.1', () => { const port = p.address().port; p.close(() => resolve(port)); });
});
let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log('  ✓ ' + label); };
const wait = ms => new Promise(r => setTimeout(r, ms));

// Speech-like noise bursts, so the audio pipeline sees voice activity
function speechLikeWav(file, seconds = 30, rate = 16000) {
  const n = seconds * rate, data = Buffer.alloc(n * 2);
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = i / rate, env = (t % 3.2) < 2.0 ? 0.25 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t)) : 0.0005;
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(rnd() * env * 32767))), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

// In the Operator before its own scripts: count the microphone tracks and
// AudioContexts it owns, and stand in for Chrome's speech recognition
function instrument() {
  try { if (!localStorage.getItem('diverse.operatorUi')) localStorage.setItem('diverse.operatorUi', 'lushly'); } catch (e) { /* ignore */ }
  const md = navigator.mediaDevices, realGum = md.getUserMedia.bind(md);
  window.__mic = { tracks: [], contexts: [] };
  md.getUserMedia = async function (c) {
    const audio = Object.assign({}, c && c.audio); delete audio.deviceId;
    const s = await realGum({ audio });
    s.getAudioTracks().forEach(t => window.__mic.tracks.push(t));
    return s;
  };
  const RealCtx = window.AudioContext;
  window.AudioContext = function (o) { const ctx = new RealCtx(o); window.__mic.contexts.push(ctx); return ctx; };
  window.AudioContext.prototype = RealCtx.prototype;
  window.__cap = { starts: 0, live: null };
  function FakeRec() { this.continuous = false; this.interimResults = false; this.lang = 'en-US'; }
  FakeRec.prototype.start = function () { window.__cap.starts++; window.__cap.live = this; if (this.onstart) this.onstart(); };
  FakeRec.prototype.stop = FakeRec.prototype.abort = function () { if (window.__cap.live === this) window.__cap.live = null; };
  window.SpeechRecognition = window.webkitSpeechRecognition = FakeRec;
  window.__caption = (text, final) => {
    const r = window.__cap.live; if (!r || !r.onresult) return false;
    const res = [{ transcript: text }]; res.isFinal = !!final;
    r.onresult({ resultIndex: 0, results: [res] });
    return true;
  };
}

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-safety-'));
  fs.mkdirSync(path.join(data, 'db'));
  fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
  const wav = path.join(data, 'speech.wav'); speechLikeWav(wav);
  const PORT = await freePort(), base = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
    DIVERSE_STATE_FILE: path.join(data, 'state.json'), VMIX_URL: '', OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' }, stdio: 'ignore' });
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + wav, '--autoplay-policy=no-user-gesture-required'] });
  const errs = [];
  try {
    for (let i = 0; i < 150; i++) { try { await fetch(base + '/api/version'); break; } catch (e) { await wait(100); } }
    const ctx = await b.newContext({ viewport: { width: 1600, height: 950 }, permissions: ['microphone'] });

    // the screen: what the audience would see
    const scr = await ctx.newPage();
    await scr.goto(base + '/projection'); await scr.waitForTimeout(500);
    // the reference in the layer that is showing (a cleared screen keeps its text, hidden)
    const onScreen = () => scr.evaluate(() => [['lowerThird', 'ltRef'], ['squeeze', 'sqRef'], ['fullScreen', 'fsRef']]
      .filter(([layer]) => { const e = document.getElementById(layer); return e && e.classList.contains('show'); })
      .map(([, ref]) => (document.getElementById(ref) || {}).textContent || '').find(t => t.trim()) || '');

    const op = await ctx.newPage();
    op.on('pageerror', e => errs.push(e.message));
    await op.addInitScript(instrument);
    const tx = { calls: 0 };
    await op.route('**/api/transcribe/config', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ provider: 'groq', model: 'test', chunk: { minSeconds: 2.5, maxSeconds: 8 } }) }));
    await op.route('**/api/transcribe', async r => { tx.calls++; await wait(150); r.fulfill({ contentType: 'application/json', body: JSON.stringify({ text: 'and the people said amen', provider: 'groq', model: 'test' }) }); });
    await op.goto(base + '/operator');
    await op.waitForFunction(() => typeof toggleListening === 'function');
    await op.evaluate(() => { showView('live'); window.__samePage = true; });

    console.log('— Listening in Lushly —');
    ok(await op.evaluate(() => document.documentElement.getAttribute('data-ui')) === 'lushly', 'Operator is in Lushly');
    await op.click('#listenBtn');
    await op.waitForFunction(() => isListening && __mic.tracks.some(t => t.readyState === 'live') && __cap.live, null, { timeout: 8000 });
    ok(/Listening/.test(await op.textContent('#listenLabel')), 'Start: listening, microphone live, captions running');
    await op.evaluate(() => { window.__session = { stream: audioStream, ctx: audioCtx, starts: __cap.starts }; });

    await op.evaluate(() => __caption('turn with me to John 3:16', true));
    await op.waitForFunction(() => queue.some(q => /John 3:16/.test(q.reference)), null, { timeout: 8000 });
    ok(true, 'live caption "turn with me to John 3:16" detected and queued');
    await op.evaluate(() => { selectedIndex = queue.findIndex(q => /John 3:16/.test(q.reference)); renderQueue(); document.activeElement.blur(); });
    await op.keyboard.press('Space');
    await scr.waitForFunction(() => /John 3:16/.test(['ltRef', 'sqRef', 'fsRef'].map(id => (document.getElementById(id) || {}).textContent).join(' ')), null, { timeout: 8000 });
    ok(/John 3:16/.test(await onScreen()), 'Space pushed it: the projection shows John 3:16');

    await op.evaluate(() => { const t = document.getElementById('whisperToggle'); if (!t.checked) t.click(); });
    for (let i = 0; i < 60 && !tx.calls; i++) await wait(250);
    ok(tx.calls > 0, 'Whisper double-check sends speech while listening (' + tx.calls + ' request' + (tx.calls === 1 ? '' : 's') + ')');

    // A real recogniser writes words while the preacher speaks; without them
    // Classic's deaf-caption watchdog would (rightly) rebuild the captions,
    // which would hide whether a Lushly control restarted them
    await op.evaluate(() => { window.__talk = setInterval(() => __caption('and the people said', false), 1500); });

    const intact = async label => {
      await wait(400);
      const s = await op.evaluate(() => ({
        page: window.__samePage === true, listening: isListening,
        same: audioStream === __session.stream && audioCtx === __session.ctx,
        live: !!(audioStream && audioStream.getAudioTracks()[0].readyState === 'live'),
        ctx: !!(audioCtx && audioCtx.state === 'running'),
        captions: !!__cap.live, restarts: __cap.starts - __session.starts,
        label: document.getElementById('listenLabel').textContent,
      }));
      const shown = await onScreen();
      ok(s.page && s.listening && s.same && s.live && s.ctx && s.captions && s.restarts === 0 && /Listening/.test(s.label) && /John 3:16/.test(shown),
        label + ': still listening on the same session, screen still John 3:16' + (s.page && s.listening && s.same && s.live && s.ctx && s.captions && s.restarts === 0 ? '' : ' ' + JSON.stringify(s)) + (/John 3:16/.test(shown) ? '' : ' (screen: "' + shown + '")'));
    };

    console.log('— Lushly controls while listening, verse on screen —');
    await op.keyboard.press('Control+k');
    await op.keyboard.type('clear');
    await op.keyboard.press('Escape');
    await intact('palette opened, "clear" typed, Esc');
    const before = await op.evaluate(() => ({ mode: document.getElementById('modeBtn').textContent, verse: currentVerse && currentVerse.reference, sel: selectedIndex, q: queue.length }));
    await op.keyboard.press('Control+k');
    for (const k of ['Space', 'm', 'r', 'ArrowRight', 'ArrowDown', 'h', '-']) await op.keyboard.press(k);
    await op.keyboard.press('Escape');
    const after = await op.evaluate(() => ({ mode: document.getElementById('modeBtn').textContent, verse: currentVerse && currentVerse.reference, sel: selectedIndex, q: queue.length }));
    ok(JSON.stringify(before) === JSON.stringify(after) && !(await op.isVisible('#lyPalette')), 'keys typed into the palette stay in the palette (mode, verse, selection and queue unchanged)' + (JSON.stringify(before) === JSON.stringify(after) ? '' : ' ' + JSON.stringify([before, after])));
    await intact('palette: Space, M, R, →, ↓, H, − pressed inside it, then Esc');
    await op.click('#lyPaletteOpen'); await op.click('#lyOverlay .scrim', { position: { x: 10, y: 10 } });
    await intact('palette closed by clicking outside it');
    await op.keyboard.press('Control+k'); await op.keyboard.type('theme: light'); await op.keyboard.press('Enter');
    await intact('palette command "Theme: light"');
    await op.keyboard.press('Control+k'); await op.keyboard.type('fold'); await op.keyboard.press('Enter');
    await intact('palette command "Fold the rail"');
    await op.keyboard.press('Control+Backslash');
    await intact('Ctrl+\\ rail fold');
    await op.click('#lyAppearanceOpen');
    for (const [pref, value] of [['theme', 'dark'], ['contrast', 'high'], ['motion', 'reduced'], ['theme', 'system'], ['contrast', 'normal'], ['motion', 'system'], ['theme', 'dark']]) {
      await op.click(`#lyAppearance button[data-pref="${pref}"][data-value="${value}"]`);
    }
    await op.keyboard.press('Escape');
    await intact('Appearance: theme, contrast and motion changed, closed with Esc');
    await op.click('#lyAppearanceOpen');
    ok(await op.evaluate(() => { const t = document.getElementById('lySizeNote').textContent; return t.includes('this browser profile for ' + location.origin + ' only') && /not system-wide/.test(t) && !/this computer/.test(t); }), 'Interface-size note says it is saved per browser profile and address, not system-wide');
    for (const size of ['1.25', '1.5', '1.1', '1.25']) await op.click(`#lyAppearance button[data-size="${size}"]`);
    await op.keyboard.press('Escape');
    ok(await op.evaluate(() => document.documentElement.getAttribute('data-ly-scale') === '1.25' && document.scrollingElement.scrollHeight <= innerHeight + 1), 'Interface size 125 % applied, the Operator still fits the window');
    await intact('Interface size changed four times (125, 150, 110, 125 %)');
    await op.keyboard.press('Control+k'); await op.keyboard.type('larger interface'); await op.keyboard.press('Enter');
    await op.keyboard.press('Control+k'); await op.keyboard.type('interface size: 100'); await op.keyboard.press('Enter');
    ok(await op.evaluate(() => !document.documentElement.getAttribute('data-ly-scale') && !document.documentElement.style.zoom), 'palette "Larger interface", then "Interface size: 100 %"');
    await intact('Interface size changed from the palette');
    const about = await ctx.newPage(); await about.goto(base + '/about'); await about.waitForTimeout(600);
    await about.click('#lyAppearanceOpen'); await about.click('#lyAppearance button[data-pref="theme"][data-value="light"]');
    await op.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'light', null, { timeout: 4000 });
    await intact('appearance changed from another tab (the Operator follows it)');
    await about.click('#lyAppearance button[data-pref="theme"][data-value="dark"]'); await about.close();
    await op.evaluate(() => showView('settings'));
    await op.selectOption('#uiSelect', 'classic');
    ok(/next time the Operator opens/.test(await op.textContent('#alertContainer')), 'Interface switch while listening: saved, with a notice, no reload');
    await intact('Interface switched to Classic while listening');
    await op.click('#lyAppearanceOpen'); await op.click('#lyBackToClassic');
    await intact('"Back to Classic" pressed while listening');
    await op.evaluate(() => { showView('live'); localStorage.setItem('diverse.operatorUi', 'lushly'); });

    console.log('— Still working afterwards —');
    await op.evaluate(() => __caption('and in Romans 8:28 we know that all things work together', true));
    await op.waitForFunction(() => queue.some(q => /Romans 8:28/.test(q.reference)), null, { timeout: 8000 });
    ok(/John 3:16/.test(await onScreen()), 'captions still detected (Romans 8:28 queued); the screen kept John 3:16');
    await op.evaluate(() => __caption('turn with me to John 3:16', true));
    await wait(1200);
    ok(await op.evaluate(() => queue.filter(q => /John 3:16/.test(q.reference)).length) === 1, 'a repeated reference does not add a second queue item');
    await op.keyboard.press('Control+k'); await op.keyboard.type('clear the'); await op.keyboard.press('Enter');
    await op.waitForFunction(() => !currentVerse, null, { timeout: 5000 }).catch(() => {});
    for (let i = 0; i < 40 && /John 3:16/.test(await onScreen()); i++) await wait(100);
    ok(await op.evaluate(() => !currentVerse && isListening) && !/John 3:16/.test(await onScreen()), 'an explicit palette "Clear the screens" clears the projection, and listening carries on');
    await op.evaluate(() => clearInterval(window.__talk));
    await op.click('#listenBtn');
    await op.waitForFunction(() => !isListening && !__mic.tracks.some(t => t.readyState === 'live'), null, { timeout: 5000 });
    ok(/Not listening/.test(await op.textContent('#listenLabel')), 'Stop releases the microphone');

    console.log('— Interface switch when not listening —');
    await op.fill('#quickRef', 'ps 23 1'); await op.press('#quickRef', 'Enter');
    await scr.waitForFunction(() => /Psalm/.test(['ltRef', 'sqRef', 'fsRef'].map(id => (document.getElementById(id) || {}).textContent).join(' ')), null, { timeout: 8000 });
    await op.evaluate(() => showView('settings'));
    await Promise.all([op.waitForNavigation(), op.selectOption('#uiSelect', 'classic')]);
    await op.waitForTimeout(1200);
    ok(await op.evaluate(() => document.documentElement.getAttribute('data-ui')) === null, 'not listening: the switch reloads the Operator into Classic');
    ok(/Psalm/.test(await onScreen()), 'the reload left the projection showing Psalm 23:1');
    await op.evaluate(() => showView('settings'));
    await Promise.all([op.waitForNavigation(), op.selectOption('#uiSelect', 'lushly')]);
    await op.waitForTimeout(1200);
    ok(await op.evaluate(() => document.documentElement.getAttribute('data-ui')) === 'lushly' && /Psalm/.test(await onScreen()), 'and back to Lushly, the screen still unchanged');

    ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    console.log('\nLushly live safety: ' + passed + ' checks passed');
  } finally { await b.close(); srv.kill(); fs.rmSync(data, { recursive: true, force: true }); }
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
