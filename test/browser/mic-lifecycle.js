// Browser harness: microphone lifecycle, caption/Whisper handoff and
// projection responsiveness on the real Operator and projection pages.
//
//   node test/browser/mic-lifecycle.js [results.json]
//   MIC_LONG_SECONDS=600 node test/browser/mic-lifecycle.js   (prolonged run)
//
// Real Chromium with a fake audio device (getUserMedia, AudioContext, the PCM
// worklet and its chunking are all real). Chrome's speech recognition is
// replaced by a scripted stand-in so captions can be healthy, silent or
// blocked on demand; /api/transcribe is answered locally with a chosen delay,
// so no key or internet is needed. Startup phases come from Track A's
// window.DiVerseLatencyReport(); this harness adds no app instrumentation.
// Records outcome codes and durations only: no audio and no real speech.
const { spawn, execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const OUT = process.argv[2];
const LONG_SECONDS = Number(process.env.MIC_LONG_SECONDS || 60);
const freePort = () => new Promise((resolve, reject) => { const p = net.createServer(); p.once('error', reject); p.listen(0, '127.0.0.1', () => { const n = p.address().port; p.close(() => resolve(n)); }); });
const wait = ms => new Promise(r => setTimeout(r, ms));
const stats = xs => { const s = xs.slice().sort((a, b) => a - b); if (!s.length) return null; const q = p => s[Math.min(s.length - 1, Math.ceil(s.length * p) - 1)];
  return { n: s.length, min: +s[0].toFixed(1), median: +(s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2).toFixed(1), p95: +q(0.95).toFixed(1), max: +s[s.length - 1].toFixed(1) }; };

// Synthetic "speech": 2 s bursts of syllable-rate modulated noise, 1.2 s of
// near-silence between them (enough for the worklet to cut a sentence).
// Not speech; nothing is recognised from it.
function speechLikeWav(file, seconds = 30, rate = 48000) {
  const n = seconds * rate, data = Buffer.alloc(n * 2);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = i / rate, inBurst = (t % 3.2) < 2.0;
    const env = inBurst ? 0.25 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t)) : 0.0005;
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(rnd() * env * 32767))), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

const results = [];
function record(id, outcome, detail = {}) {
  results.push({ id, outcome, ...detail });
  const mark = outcome === 'PASS' ? '✓' : outcome === 'INFO' ? '·' : '✗';
  console.log(`  ${mark} ${outcome.padEnd(4)} ${id}${detail.note ? ' — ' + detail.note : ''}${detail.timing ? ' ' + JSON.stringify(detail.timing) : ''}`);
}
const check = (id, cond, detail) => record(id, cond ? 'PASS' : 'FAIL', detail);

// Installed in the Operator page before its own scripts run
function instrument() {
  const md = navigator.mediaDevices;
  const realGum = md.getUserMedia.bind(md), realEnum = md.enumerateDevices.bind(md);
  window.__mic = { calls: 0, tracks: [], contexts: [], fail: null, unplugged: new Set(), usb: true, nodes: 0 };
  // Deferred hold points: the test decides exactly when (and how) each held
  // step completes. __hold.x = n holds the next n calls of step x.
  window.__hold = { gum: 0, worklet: 0, config: 0 };
  window.__held = { gum: [], worklet: [], config: [] };
  const holdPoint = name => {
    if (!window.__hold[name]) return null;
    window.__hold[name]--;
    let d; const p = new Promise((resolve, reject) => { d = { resolve, reject }; });
    window.__held[name].push(d);
    return p;
  };
  window.__release = (name, errName) => { const d = window.__held[name].shift(); if (!d) return false;
    if (errName) { const e = new Error('late ' + errName); e.name = errName; d.reject(e); } else d.resolve(); return true; };
  const realFetch = window.fetch.bind(window);
  window.__configSignals = [];
  window.fetch = async function(url, opts) {
    if (String(url).indexOf('/api/transcribe/config') >= 0) {
      if (opts && opts.signal) window.__configSignals.push(opts.signal);
      const held = holdPoint('config'); if (held) await held;
    }
    return realFetch(url, opts);
  };
  const realAddModule = AudioWorklet.prototype.addModule;
  AudioWorklet.prototype.addModule = async function(url, o) { const r = await realAddModule.call(this, url, o); const held = holdPoint('worklet'); if (held) await held; return r; };
  const RealNode = window.AudioWorkletNode;
  window.AudioWorkletNode = function(ctx, name, o) { window.__mic.nodes++; return new RealNode(ctx, name, o); };
  window.AudioWorkletNode.prototype = RealNode.prototype;
  md.getUserMedia = async function(c) {
    window.__mic.calls++;
    const heldGum = holdPoint('gum');
    if (window.__mic.fail) { const f = window.__mic.fail; const e = new Error(f.message || f.name); e.name = f.name; throw e; }
    const want = c && c.audio && c.audio.deviceId && c.audio.deviceId.exact;
    if (want && (window.__mic.unplugged.has(want) || (want === 'usb-test' && !window.__mic.usb))) { const e = new Error('Requested device not found'); e.name = 'OverconstrainedError'; e.constraint = 'deviceId'; throw e; }
    const audio = Object.assign({}, c.audio); delete audio.deviceId;    // the fake device stands in for the USB interface
    const stream = await realGum({ audio });
    stream.getAudioTracks().forEach(t => { t.__device = want || 'default'; window.__mic.tracks.push(t); });
    if (heldGum) {
      // the device was acquired; the answer reaches the page only when released
      try { await heldGum; } catch (e) { stream.getTracks().forEach(t => t.stop()); throw e; }
    }
    return stream;
  };
  md.enumerateDevices = async function() {
    const list = await realEnum();
    return window.__mic.usb ? list.concat([{ kind: 'audioinput', deviceId: 'usb-test', label: 'USB Audio Interface (test)', groupId: 'usb' }]) : list;
  };
  window.__liveTracks = () => window.__mic.tracks.filter(t => t.readyState === 'live').length;
  const RealCtx = window.AudioContext;
  window.AudioContext = function(o) { const ctx = new RealCtx(o); window.__mic.contexts.push(ctx); return ctx; };
  window.AudioContext.prototype = RealCtx.prototype;
  window.__openContexts = () => window.__mic.contexts.filter(c => c.state !== 'closed').length;

  // Scripted stand-in for Chrome speech recognition
  window.__cap = { mode: 'healthy', instances: 0, starts: 0, live: null, startDelay: 0 };
  function FakeRec() { window.__cap.instances++; this.continuous = false; this.interimResults = false; this.lang = 'en-US'; }
  FakeRec.prototype.start = function() {
    window.__cap.starts++;
    if (window.__cap.mode === 'blocked') { window.__cap.live = this; setTimeout(() => { this.onerror && this.onerror({ error: 'not-allowed' }); this.onend && this.onend(); }, 20); return; }
    // Chrome takes a moment to begin listening again (startDelay); words in
    // between are not captioned
    const begin = () => { window.__cap.live = this; this.onstart && this.onstart(); };
    if (window.__cap.startDelay) setTimeout(begin, window.__cap.startDelay); else begin();
  };
  FakeRec.prototype.stop = FakeRec.prototype.abort = function() { if (window.__cap.live === this) window.__cap.live = null; };
  window.SpeechRecognition = window.webkitSpeechRecognition = FakeRec;
  window.__caption = (text, final) => {
    const r = window.__cap.live; if (!r || !r.onresult) return false;
    const res = [{ transcript: text }]; res.isFinal = !!final;
    r.onresult({ resultIndex: 0, results: [res] });
    return true;
  };
  window.__captionEnd = () => { const r = window.__cap.live; window.__cap.live = null; if (r && r.onend) r.onend(); };
  window.__captionError = error => {
    const r = window.__cap.live;
    if (!r) return false;
    if (r.onerror) r.onerror({ error });
    if (r.onend) r.onend();
    return true;
  };
  // a timed caption script: [[delayMs, text, final], ...] relative to now
  window.__captionScript = steps => new Promise(resolve => { let t = 0; steps.forEach(([d, text, fin]) => { t += d; setTimeout(() => __caption(text, fin), t); }); setTimeout(resolve, t + 10); });
}

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-mic-'));
  fs.mkdirSync(path.join(data, 'db'));
  execSync(`sqlite3 "${path.join(ROOT, 'db', 'bible.db')}" ".backup '${path.join(data, 'db', 'bible.db')}'"`);
  const PORT = await freePort(), base = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
    DIVERSE_STATE_FILE: path.join(data, 'state.json'), VMIX_URL: '', OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' }, stdio: 'ignore' });
  const wav = path.join(data, 'speech-like.wav');
  speechLikeWav(wav);
  const b = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + wav, '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'] });
  const errors = [];
  let exitCode = 0;
  try {
    for (let i = 0; i < 200; i++) { try { await fetch(base + '/api/version'); break; } catch (e) { await wait(100); } }
    const ctx = await b.newContext({ viewport: { width: 1500, height: 900 }, permissions: ['microphone'] });
    const op = await ctx.newPage();
    op.on('pageerror', e => errors.push(e.message));
    await op.addInitScript(instrument);

    // Whisper stand-in: delay and text chosen per phase; counts requests
    const tx = { delay: 300, text: 'and the people said amen', calls: 0, focus: 0, log: [], hashes: [], hang: 0 };
    // The application appends session/attempt query parameters, so match
    // the complete config URL. CI has no secrets; return a deterministic
    // local Groq-shaped response for provider-readiness lifecycle coverage.
    await op.route('**/api/transcribe/config**', r => r.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ provider: 'groq', model: 'test', language: 'en', chunk: { minSeconds: 2.5, maxSeconds: 8 } })
    }));
    const crypto = require('crypto');
    await op.route('**/api/transcribe', async r => { tx.calls++; const at = Date.now();
      if (tx.hang > 0) { tx.hang--; return; }   // never answered
      let key = null;
      try { const audio = JSON.parse(r.request().postData()).audio; tx.hashes.push(crypto.createHash('sha1').update(audio).digest('hex'));
        const pcm = new Int16Array(Buffer.from(audio, 'base64').buffer.slice(0)); key = pcm.length + ':'; for (let i = 0; i < 32; i++) key += pcm[i] + ','; } catch (e) {} await wait(tx.delay); tx.log.push({ at, done: Date.now(), key }); r.fulfill({ contentType: 'application/json', body: JSON.stringify({ text: tx.text, provider: 'groq', model: 'test' }) }); });

    await op.goto(base + '/operator');
    await op.waitForFunction(() => typeof toggleListening === 'function' && typeof DiVerseLatencyReport === 'function');
    await op.evaluate(() => setAutoProject(false));   // the operator's override: spoken references wait in the queue
    const state = () => op.evaluate(() => ({ listening: isListening, live: __liveTracks(), contexts: __openContexts(), label: document.getElementById('listenLabel').textContent,
      btn: document.getElementById('listenBtn').textContent, custom: activeUsesCustomAudioInput, pref: localStorage.getItem('diverse.audioInput') || '',
      alerts: [...document.querySelectorAll('#alertContainer .a-msg')].map(e => e.textContent) }));
    const startTimed = () => op.evaluate(async () => { const t0 = performance.now(); await toggleListening(); return performance.now() - t0; });
    const stop = async () => { await op.evaluate(() => { if (isListening) toggleListening(); }); await wait(250); };
    const sys = () => op.evaluate(() => [...document.querySelectorAll('#transcriptionFeed .sys, #transcriptionFeed .err')].map(e => e.textContent));
    const clearAlerts = () => op.evaluate(() => { document.getElementById('alertContainer').innerHTML = ''; });
    const held = (name, n = 1) => op.waitForFunction(([name, n]) => __held[name].length >= n, [name, n], { timeout: 5000 });
    const until = (fn, arg) => op.waitForFunction(fn, arg, { timeout: 3000 }).then(() => true, () => false);
    const reset = async () => {
      await op.evaluate(() => { __hold = { gum: 0, worklet: 0, config: 0 }; ['gum', 'worklet', 'config'].forEach(n => { while (__release(n)) {} }); });
      await stop(); await op.evaluate(() => { if (isListening) toggleListening(); __mic.tracks.forEach(t => t.stop()); });
      await clearAlerts();
    };
    // Snapshot of what a session owns, compared by identity
    const snap = () => op.evaluate(() => { window.__snapRef = { stream: audioStream, ctx: audioCtx, node: workletNode, wd: watchdogTimer }; });
    const sameAsSnap = () => op.evaluate(() => { const r = window.__snapRef; return { stream: audioStream === r.stream, ctx: audioCtx === r.ctx, node: workletNode === r.node, wd: watchdogTimer === r.wd,
      streamLive: !!(audioStream && audioStream.getAudioTracks()[0].readyState === 'live'), ctxRunning: !!(audioCtx && audioCtx.state !== 'closed') }; });
    // Each scenario presses Start and Stop the way the operator does (toggleListening).
    // A deliberate click a moment after Start is a Stop; the double-click guard
    // window is set to 0 here so no test waits on a timer.
    // Real clicks on the listening button (Playwright), the normal 400 ms
    // double-click window left in place: the test waits for that window to
    // pass (a condition, not a sleep) before clicking Stop.
    const button = () => op.evaluate(() => { const b = document.getElementById('listenBtn'); const r = b.getBoundingClientRect();
      return { text: b.textContent.trim(), disabled: b.disabled, visible: r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== 'hidden', label: document.getElementById('listenLabel').textContent }; });
    const clickButton = () => op.click('#listenBtn', { timeout: 2000 }).then(() => true, e => (console.log('    click failed: ' + e.message.split('\n')[0]), false));
    async function uiCancelScenarios() {
      // U1: Start, then Stop while the microphone request is still pending
      await reset();
      let base = await op.evaluate(() => ({ nodes: __mic.nodes, caps: __cap.starts }));
      await op.evaluate(() => { __hold.gum = 1; __hold.config = 1; });
      await clickButton();                                         // Start
      await held('gum');
      await held('config');
      const pending = await button();
      const usable = pending.visible && !pending.disabled && /stop/i.test(pending.text);
      check('ui-pending-start-shows-usable-stop', usable, { note: `button "${pending.text}", disabled ${pending.disabled}, label "${pending.label}"` });
      await op.waitForFunction(() => typeof startClickedAt !== 'number' || Date.now() - startClickedAt >= startClickGuardMs, null, { timeout: 3000 }).catch(() => {});
      const clicked = await clickButton();                         // Stop
      const afterStop = await button();
      const configAbortedAtStop = await op.evaluate(() => __configSignals.length > 0 && __configSignals[__configSignals.length - 1].aborted);
      check('ui-stop-cancels-pending-start', clicked && !(await op.evaluate(() => isListening)) && /start/i.test(afterStop.text) && /not listening/i.test(afterStop.label) && configAbortedAtStop,
        { note: clicked ? `button "${afterStop.text}", label "${afterStop.label}", configuration fetch aborted: ${configAbortedAtStop}` : 'the button could not be clicked' });
      await op.evaluate(() => { __release('config'); __release('gum'); }); // release both held requests after verifying cancellation
      const freed = await until(() => __liveTracks() === 0 && __openContexts() === 0);
      await op.evaluate(() => new Promise(r => setTimeout(() => setTimeout(r, 0), 0)));
      const st = await state(); const after = await op.evaluate(() => ({ nodes: __mic.nodes, caps: __cap.starts, restart: typeof restartTimer !== 'undefined' && !!restartTimer }));
      check('ui-cancelled-start-released-and-inert', freed && !st.listening && after.nodes === base.nodes && after.caps === base.caps && !after.restart && /not listening/i.test(st.label),
        { note: `live tracks ${st.live}, AudioContexts ${st.contexts}, worklet nodes +${after.nodes - base.nodes}, caption starts +${after.caps - base.caps}, restart pending ${after.restart}, label "${st.label}"` });
      // Start / Stop still work normally afterwards
      await clickButton();
      const restarted = await until(() => isListening);
      await op.waitForFunction(() => typeof startClickedAt !== 'number' || Date.now() - startClickedAt >= startClickGuardMs, null, { timeout: 3000 }).catch(() => {});
      await clickButton();
      const stoppedAgain = await until(() => !isListening && __liveTracks() === 0 && __openContexts() === 0);
      check('ui-start-stop-normal-after-cancel', restarted && stoppedAgain, { note: `started ${restarted}, stopped cleanly ${stoppedAgain}` });

      // U2: an unanswered permission prompt is not waited on for ever
      await reset();
      const hasTimers = await op.evaluate(() => typeof permissionHintMs === 'number');
      if (hasTimers) await op.evaluate(() => { window.__pt = [permissionHintMs, permissionGiveUpMs]; permissionHintMs = 150; permissionGiveUpMs = 600; });
      base = await op.evaluate(() => ({ nodes: __mic.nodes, caps: __cap.starts }));
      await op.evaluate(() => { __hold.gum = 1; });
      await clickButton();
      await held('gum');
      const hinted = await until(() => /permission/i.test(document.getElementById('listenLabel').textContent) && /permission/i.test(document.getElementById('alertContainer').textContent));
      const hintUi = await button();
      check('ui-permission-wait-explained', hinted && /stop/i.test(hintUi.text) && !hintUi.disabled, { note: `label "${hintUi.label}", button "${hintUi.text}"` });
      const gaveUp = await until(() => !isListening && /not listening/i.test(document.getElementById('listenLabel').textContent) && /not answered/i.test(document.getElementById('alertContainer').textContent));
      await op.evaluate(() => __release('gum'));                   // the prompt is answered after Di.Verse gave up
      const freed2 = await until(() => __liveTracks() === 0 && __openContexts() === 0);
      await op.evaluate(() => new Promise(r => setTimeout(() => setTimeout(r, 0), 0)));
      const st2 = await state(); const after2 = await op.evaluate(() => ({ nodes: __mic.nodes, caps: __cap.starts }));
      check('ui-unanswered-permission-gives-up-and-releases', gaveUp && freed2 && !st2.listening && after2.nodes === base.nodes && after2.caps === base.caps,
        { note: `gave up ${gaveUp}, live tracks ${st2.live}, AudioContexts ${st2.contexts}, worklet nodes +${after2.nodes - base.nodes}, caption starts +${after2.caps - base.caps}` });
      if (hasTimers) await op.evaluate(() => { permissionHintMs = __pt[0]; permissionGiveUpMs = __pt[1]; });

      // U4: Stop through the button while the worklet module and the config are
      // held; the startup already owns its stream and AudioContext. They must be
      // released at the moment of Stop, before either held promise settles.
      const guardOver = () => op.waitForFunction(() => typeof startClickedAt !== 'number' || Date.now() - startClickedAt >= startClickGuardMs, null, { timeout: 3000 }).catch(() => {});
      for (const withNewer of [false, true]) {
        const id = withNewer ? 'ui-stop-during-worklet-config-newer-session-intact' : 'ui-stop-during-worklet-config-releases-immediately';
        await reset();
        let b0 = await op.evaluate(() => ({ nodes: __mic.nodes, caps: __cap.starts }));
        await op.evaluate(() => { __hold.worklet = 1; __hold.config = 1; });
        await clickButton();                                      // Start
        await held('worklet'); await held('config');              // getUserMedia resolved; AudioContext created
        const owned = await op.evaluate(() => ({ live: __liveTracks(), ctx: __openContexts() }));
        await guardOver();
        await clickButton();                                      // Stop
        // immediately, with both promises still held
        const atStop = await op.evaluate(() => ({ live: __liveTracks(), ctx: __openContexts(), held: __held.worklet.length + __held.config.length,
          listening: isListening, label: document.getElementById('listenLabel').textContent, btn: document.getElementById('listenBtn').textContent.trim() }));
        const immediate = owned.live === 1 && owned.ctx === 1 && atStop.held === 2 && atStop.live === 0 && atStop.ctx === 0 && !atStop.listening && /not listening/i.test(atStop.label) && /start/i.test(atStop.btn);
        let newerOk = true, newerNote = '';
        if (withNewer) {
          await guardOver();
          await clickButton();                                    // Start: the newer session (nothing held)
          newerOk = await until(() => isListening);
          await snap();
          b0 = await op.evaluate(() => ({ nodes: __mic.nodes, caps: __cap.starts }));
        }
        await op.evaluate(() => { __release('worklet'); __release('config'); });
        await op.evaluate(() => new Promise(r => setTimeout(() => setTimeout(r, 0), 0)));
        const end = await state(); const b1 = await op.evaluate(() => ({ nodes: __mic.nodes, caps: __cap.starts }));
        if (withNewer) {
          const same = await sameAsSnap();
          newerOk = newerOk && end.listening && end.live === 1 && end.contexts === 1 && same.stream && same.ctx && same.node && same.wd && same.streamLive && same.ctxRunning && /Listening/.test(end.label) && end.alerts.length === 0;
          newerNote = `; newer session: listening ${end.listening}, kept stream ${same.stream && same.streamLive}, AudioContext ${same.ctx && same.ctxRunning}, worklet ${same.node}, watchdog ${same.wd}, alerts ${end.alerts.length}`;
        }
        const inert = b1.nodes === b0.nodes && b1.caps === b0.caps && (withNewer || (!end.listening && end.live === 0 && end.contexts === 0 && /not listening/i.test(end.label)));
        check(id, immediate && inert && newerOk,
          { note: `owned before Stop: tracks ${owned.live}, AudioContexts ${owned.ctx}; at Stop (${atStop.held} promises still held): tracks ${atStop.live}, AudioContexts ${atStop.ctx}, label "${atStop.label}"; after release: worklet nodes +${b1.nodes - b0.nodes}, caption starts +${b1.caps - b0.caps}${newerNote}` });
      }

      // U3: a real double click on Start still opens exactly one session
      await reset();
      await op.dblclick('#listenBtn', { timeout: 2000 }).catch(() => {});
      const one = await until(() => isListening && __liveTracks() === 1 && __openContexts() === 1);
      const s3 = await state();
      check('ui-double-click-one-session', one, { note: `listening ${s3.listening}, live tracks ${s3.live}, AudioContexts ${s3.contexts}` });
      await reset();
    }

    async function continuityScenarios() {
      // every request to /api/detect: finished caption sentences and interim checks
      const det = { finals: [], interims: 0 };
      await op.route('**/api/detect', async r => { try { const b = JSON.parse(r.request().postData()); if (b.interim) det.interims++; else if (b.via === 'captions') det.finals.push(b.text); } catch (e) {} r.continue(); });
      const verse = (book, ch, v) => op.evaluate(async ([book, ch, v]) => { const d = await (await fetch('/api/verse?book=' + book + '&chapter=' + ch + '&verse=' + v + '&translation=KJV')).json(); await pushVerse(Object.assign({}, d, { type: 'manual', confidence: 1 })); lastScreenChange = Date.now() - 60000; window.__pushes = 0; }, [book, ch, v]);
      await op.evaluate(() => { if (!window.__pushWrapped) { window.__pushWrapped = true; window.__pushes = 0; const real = broadcast; window.broadcast = function(p) { if (p && p.action === 'SHOW_VERSE') window.__pushes++; return real.apply(this, arguments); }; } });
      const view = () => op.evaluate(() => ({ screen: currentVerse && currentVerse.reference, pushes: __pushes, queue: queue.map(q => q.reference),
        lines: [...document.querySelectorAll('#transcriptionFeed > span')].filter(e => !/sys|err|interim/.test(e.className)).map(e => e.textContent.trim()) }));
      await reset();
      await op.evaluate(() => { __cap.mode = 'healthy'; __cap.startDelay = 0; whisperAlways = false; });
      await startTimed();

      // K1: a pause mid-sentence makes Chrome finalise "and the next"; the sentence goes on
      await verse('John', 3, 16);
      let f0 = det.finals.length;
      await op.evaluate(() => __captionScript([[0, 'and the next', true], [350, 'generation will rise up', false], [300, 'generation will rise up', true]]));
      await op.evaluate(() => new Promise(r => setTimeout(r, 1500)));
      let v = await view();
      check('caption-fragment-is-not-a-command', v.screen === 'John 3:16' && v.pushes === 0, { note: `screen ${v.screen}, pushes ${v.pushes} (the sentence was "and the next generation will rise up")` });
      const sent = det.finals.slice(f0);
      check('caption-fragment-joins-its-sentence', sent.length === 1 && /and the next generation will rise up/.test(sent[0]) && v.lines.some(l => /and the next generation will rise up/.test(l)),
        { note: `finished sentences sent: ${JSON.stringify(sent)}` });

      // K1b: a longer mid-sentence fragment ("and then the next one" + "of you will stand")
      await verse('John', 3, 16);
      f0 = det.finals.length;
      await op.evaluate(() => __captionScript([[0, 'and then the next one', true], [350, 'of you will stand', false], [300, 'of you will stand up', true]]));
      await op.evaluate(() => new Promise(r => setTimeout(r, 1500)));
      v = await view();
      check('five-word-fragment-is-not-a-command', v.screen === 'John 3:16' && v.pushes === 0 && det.finals.slice(f0).length === 1, { note: `screen ${v.screen}, pushes ${v.pushes}, sentences sent ${JSON.stringify(det.finals.slice(f0))}` });

      // K2: a bare "Next." on its own (nothing follows) prepares the next verse once
      // (v1.12.2: spoken cues never move the screen; the operator does)
      const clearQueue = () => op.evaluate(() => { queue.length = 0; renderQueue(); recentlyQueued = {}; });
      await verse('John', 3, 16); await clearQueue();
      await op.evaluate(() => __captionScript([[0, 'next', true]]));
      await op.evaluate(() => new Promise(r => setTimeout(r, 1500)));
      v = await view();
      check('bare-next-on-its-own-prepares-once', v.screen === 'John 3:16' && v.pushes === 0 && v.queue.filter(q => q === 'John 3:17').length === 1, { note: `screen ${v.screen}, pushes ${v.pushes}, queue ${JSON.stringify(v.queue.slice(0, 3))}` });

      // K3: an unambiguous short command is acted on at once (prepared) even when speech carries on
      await verse('John', 3, 16); await clearQueue();
      await op.evaluate(() => __captionScript([[0, 'next verse', true], [300, 'now look at this', false], [300, 'now look at this with me', true]]));
      await op.evaluate(() => new Promise(r => setTimeout(r, 1500)));
      v = await view();
      check('short-unambiguous-command-prepares-once', v.screen === 'John 3:16' && v.pushes === 0 && v.queue.filter(q => q === 'John 3:17').length === 1, { note: `screen ${v.screen}, pushes ${v.pushes}, queue ${JSON.stringify(v.queue.slice(0, 3))}` });

      // K4: a reference split over two caption finals is found once
      await verse('John', 3, 16);
      await op.evaluate(() => { queue.length = 0; renderQueue(); recentlyQueued = {}; });
      await op.evaluate(() => __captionScript([[0, 'turn to Romans', true], [400, 'chapter 8 verse 28', true]]));
      await op.evaluate(() => new Promise(r => setTimeout(r, 1500)));
      v = await view();
      check('split-reference-found-once', v.screen === 'John 3:16' && v.pushes === 0 && v.queue.filter(q => q === 'Romans 8:28').length === 1, { note: `screen ${v.screen}, pushes ${v.pushes}, queue ${JSON.stringify(v.queue.slice(0, 3))}` });

      // K5: Chrome ends recognition mid-speech and takes 1.5 s to listen again;
      // the audio it missed must still reach Whisper (as a check: no cue repeats)
      tx.delay = 300; tx.text = 'turn with me to Romans 8:28';
      await verse('John', 3, 16);
      // "turn to Romans" above asked for 8 s of listening harder: wait it out so only the gap can send audio
      await op.evaluate(() => new Promise(r => setTimeout(r, Math.max(0, focusUntil - Date.now()) + 100)));
      await op.evaluate(() => { focusUntil = 0; queue.length = 0; renderQueue(); recentlyQueued = {}; window.__capTimer = setInterval(() => __caption('the preacher is speaking', false), 250); });
      // wait for a sentence to end, then end recognition 1 s later: ~0.35 s into the
      // next burst of speech, after the captions already wrote part of it
      await op.evaluate(() => new Promise(r => { const first = lastChunk && lastChunk.at; const t = setInterval(() => { if (lastChunk && lastChunk.at !== first) { clearInterval(t); setTimeout(r, 1000); } }, 50); }));
      const callsBefore = tx.calls;
      await op.evaluate(() => { __cap.startDelay = 1500; __captionEnd(); });
      await op.evaluate(() => new Promise(r => setTimeout(r, 6000)));
      await op.evaluate(() => { clearInterval(window.__capTimer); __cap.startDelay = 0; });
      v = await view();
      check('caption-restart-gap-reaches-whisper', tx.calls > callsBefore && v.queue.concat(v.screen ? [v.screen] : []).includes('Romans 8:28'), { note: `Whisper requests during/after the gap: ${tx.calls - callsBefore}; Romans 8:28 found: ${v.queue.includes('Romans 8:28') || v.screen === 'Romans 8:28'}` });

      // W2: double-check on, captions writing, transcription slow (6 s): requests
      // that only repeat captioned words are not sent once they are stale
      tx.delay = 6000; tx.log.length = 0;
      await stop();
      await op.evaluate(() => { whisperAlways = true; focusUntil = 0; });
      await startTimed();
      // each sentence is identified by its audio (length + first samples), in the page and in the request
      await op.evaluate(() => { window.__capTimer = setInterval(() => __caption('the preacher is speaking', false), 250); window.__chunks = {}; window.__chunkPoll = setInterval(() => {
        if (!lastChunk || window.__chunks.last === lastChunk) return; window.__chunks.last = lastChunk;
        let k = lastChunk.pcm.length + ':'; for (let i = 0; i < 32; i++) k += lastChunk.pcm[i] + ','; window.__chunks[k] = lastChunk.at; }, 50); });
      await op.evaluate(() => new Promise(r => setTimeout(r, 40000)));
      const chunkAt = await op.evaluate(() => { clearInterval(window.__capTimer); clearInterval(window.__chunkPoll); const c = Object.assign({}, window.__chunks); delete c.last; return c; });
      await op.evaluate(() => { whisperAlways = false; });
      await stop();
      const waits = tx.log.filter(l => chunkAt[l.key]).map(l => l.at - chunkAt[l.key]);
      const maxWait = waits.length ? Math.max(...waits) : 0;
      check('double-check-backlog-bounded', waits.length > 0 && maxWait <= 10500, { timing: { sentences: Object.keys(chunkAt).length, sent: tx.log.length, waitBeforeSendMs: stats(waits) }, note: 'requests that only repeat captioned words are not sent once older than 10 s' });
      tx.delay = 300;
      // W1: a transcription request that never answers must not stop Whisper for good
      await stop();
      // captions running but writing nothing: every sentence goes to Whisper as the transcript
      await op.evaluate(() => { focusUntil = 0; if (typeof WHISPER_REQUEST_TIMEOUT_MS === 'number') { window.__wt = WHISPER_REQUEST_TIMEOUT_MS; WHISPER_REQUEST_TIMEOUT_MS = 1500; } });
      tx.hang = 1; tx.text = 'and the people said amen';
      const hangStart = tx.calls;
      await op.evaluate(() => { window.__enq = []; window.__chunkN = 0; if (!window.__enqWrapped && typeof whisperEnqueue === 'function') { window.__enqWrapped = true; const real = whisperEnqueue; window.whisperEnqueue = function(j) { window.__enq.push({ p: j.primary, g: j.gap, r: j.redundant, f: j.focus, t: Date.now() }); return real(j); }; } });
      await startTimed();
      await op.evaluate(() => { window.__w1poll = setInterval(() => { if (lastChunk && lastChunk !== window.__w1last) { window.__w1last = lastChunk; window.__chunkN++; } }, 50); });
      await op.evaluate(() => new Promise(r => setTimeout(r, 12000)));
      const afterHang = tx.calls - hangStart;
      const answered = await op.evaluate(() => [...document.querySelectorAll('#transcriptionFeed span')].filter(e => /^\[WHISPER · groq/.test(e.textContent)).length);
      const counters = await op.evaluate(() => ({ c: typeof DiVerseAudioReport === 'function' ? DiVerseAudioReport() : null, enq: window.__enq, chunks: window.__chunkN, rec: !!recognition, lastRes: Date.now() - captionsLastResult, gap: typeof captionGap !== 'undefined' ? captionGap : null }));
      await op.evaluate(() => clearInterval(window.__w1poll));
      check('whisper-survives-a-hung-request', afterHang >= 2 && answered >= 1, { note: `${afterHang} request(s) after one hung; ${answered} transcript line(s); counters ${JSON.stringify(counters)}` });
      tx.hang = 0;
      await stop();
      await op.evaluate(() => { if (window.__wt) WHISPER_REQUEST_TIMEOUT_MS = window.__wt; });

      // K7: captions written just before Stop must not count as covering the next session's first sentence
      await startTimed();
      await op.evaluate(() => __caption('the last words before stopping', false));
      await stop();
      await startTimed();
      const carried = await op.evaluate(() => Date.now() - captionsLastResult);
      check('previous-session-captions-not-counted', carried > 60000, { note: `a new session starts with the captions' last result ${carried > 60000 ? 'cleared' : carried + ' ms ago (carried over from the stopped session)'}` });
      await stop();

      // K6: Chrome refused live captions once (permission); after the operator
      // allows them and presses Stop / Start, captions are used again
      await op.evaluate(() => { __cap.mode = 'blocked'; });
      await startTimed();
      await op.evaluate(() => new Promise(r => setTimeout(r, 400)));
      const blockedLabel = await op.evaluate(() => document.getElementById('engineLabel').textContent);
      await stop();
      await op.evaluate(() => { __cap.mode = 'healthy'; });
      const inst0 = await op.evaluate(() => __cap.instances);
      await startTimed();
      await op.evaluate(() => new Promise(r => setTimeout(r, 400)));
      const retried = await op.evaluate(([i0]) => ({ made: __cap.instances - i0, live: !!__cap.live, blocked: captionsBlocked, label: document.getElementById('engineLabel').textContent }), [inst0]);
      check('captions-retried-after-restart', retried.made >= 1 && retried.live && !retried.blocked, { note: `while blocked: "${blockedLabel}"; after Stop/Start: ${retried.made} recogniser(s) started, blocked flag ${retried.blocked}` });
      await stop();

      tx.delay = 300;
      await reset();
    }

    async function raceScenarios() {
      await op.evaluate(() => { window.__guardWas = typeof startClickGuardMs === 'number' ? startClickGuardMs : null; if (window.__guardWas !== null) startClickGuardMs = 0; });

      // Configuration is useful for Whisper chunking, but it must not gate
      // microphone readiness. Hold the settings response while the worklet
      // loads; the audio graph and live captions should still become active.
      await reset();
      await op.evaluate(() => { __hold.config = 1; __cap.startDelay = 350; });
      const startClicked = await clickButton(); // real user activation, not page.evaluate()
      const configHeld = await until(() => __held.config.length === 1, 3000);
      // Listening may become active before Chrome finishes its own caption
      // startup. Require the fake recognizer's actual onstart callback, not
      // just the existence of a SpeechRecognition object.
      const readyWithoutConfig = await until(() => isListening && __cap.live === recognition, 3000);
      const beforeConfigRelease = await op.evaluate(() => ({
        listening: isListening,
        heldConfig: __held.config.length,
        liveTracks: __liveTracks(),
        contexts: __openContexts(),
        audioRunning: __mic.contexts.some(ctx => ctx.state === 'running'),
        captionObject: !!recognition,
        captionsStarted: !!recognition && __cap.live === recognition,
        captionStartDelayMs: 350
      }));
      await op.evaluate(() => __release('config'));
      await until(() => __held.config.length === 0);
      check('mic-start-does-not-wait-for-transcription-config',
        startClicked && configHeld && readyWithoutConfig && beforeConfigRelease.listening &&
        beforeConfigRelease.heldConfig === 1 && beforeConfigRelease.liveTracks === 1 &&
        beforeConfigRelease.contexts === 1 && beforeConfigRelease.audioRunning && beforeConfigRelease.captionObject && beforeConfigRelease.captionsStarted,
        { note: `config response held: ${beforeConfigRelease.heldConfig}; listening: ${beforeConfigRelease.listening}; tracks: ${beforeConfigRelease.liveTracks}; AudioContexts: ${beforeConfigRelease.contexts}; audio running: ${beforeConfigRelease.audioRunning}; caption object: ${beforeConfigRelease.captionObject}; caption onstart fired: ${beforeConfigRelease.captionsStarted} after ${beforeConfigRelease.captionStartDelayMs} ms` });
      await stop();

      // Stop after audio capture has committed must still abort its outstanding
      // settings request and clear that request's timeout.
      await reset();
      await op.evaluate(() => { __hold.config = 1; });
      const committedStartClicked = await clickButton();
      const committedConfigHeld = await until(() => __held.config.length === 1, 3000);
      const committedListening = await until(() => isListening, 3000);
      const committedSignalBeforeStop = await op.evaluate(() => {
        const signal = __configSignals[__configSignals.length - 1];
        return !!signal && !signal.aborted;
      });
      const stopCommittedClicked = await clickButton();
      const committedSignalAborted = await op.evaluate(() => {
        const signal = __configSignals[__configSignals.length - 1];
        return !!signal && signal.aborted;
      });
      await op.evaluate(() => __release('config'));
      await until(() => __held.config.length === 0);
      check('stop-aborts-config-after-capture-commits',
        committedStartClicked && committedConfigHeld && committedListening && committedSignalBeforeStop &&
        stopCommittedClicked && committedSignalAborted,
        { note: `capture ready: ${committedListening}; config held: ${committedConfigHeld}; signal active before Stop: ${committedSignalBeforeStop}; signal aborted at Stop: ${committedSignalAborted}` });
      await stop();

      // A human permission decision may take longer than the settings timeout.
      // Do not report Whisper/config failure while the microphone request is
      // still waiting for the browser permission prompt.
      await reset();
      await op.evaluate(() => { __hold.gum = 1; __hold.config = 1; });
      const permissionStartClicked = await clickButton();
      await held('gum');
      await held('config');
      await op.evaluate(() => new Promise(resolve => setTimeout(resolve, 5200)));
      const beforePermission = await state();
      const falseTimeoutDuringPermission = beforePermission.alerts.some(message =>
        /Transcription settings could not be loaded|No listening key yet/.test(message));
      // Allow the settings request to finish while microphone permission is
      // still pending, then grant permission and ensure Whisper becomes ready.
      await op.evaluate(() => __release('config'));
      await until(() => __held.config.length === 0);
      await op.evaluate(() => __release('gum'));
      const readyAfterPermission = await op.waitForFunction(() => isListening && whisperReady, null, { timeout: 7000 }).then(() => true, () => false);
      const afterPermission = await state();
      check('mic-config-timeout-starts-after-permission',
        permissionStartClicked && !falseTimeoutDuringPermission && readyAfterPermission &&
        afterPermission.listening && !afterPermission.alerts.some(message => /Transcription settings could not be loaded/.test(message)),
        { note: `permission was held for 5.2 s; no premature config warning: ${!falseTimeoutDuringPermission}; listening: ${afterPermission.listening}; Whisper ready: ${await op.evaluate(() => whisperReady)}` });
      await stop();

      // A settings endpoint that never responds must also settle cleanly:
      // listening remains active, the Whisper path is marked unavailable,
      // and the operator receives a clear degraded-mode notice after 5 s.
      await reset();
      await op.evaluate(() => { __hold.config = 1; });
      const timeoutStartClicked = await clickButton();
      const timeoutConfigHeld = await until(() => __held.config.length === 1, 3000);
      const timeoutListenReady = await until(() => isListening, 3000);
      const configTimedOut = await op.waitForFunction(
        () => !whisperReady &&
          document.getElementById('alertContainer').textContent.indexOf('Transcription settings could not be loaded') >= 0,
        null,
        { timeout: 7000 }
      ).then(() => true, () => false);
      const timeoutState = await op.evaluate(() => ({
        listening: isListening,
        whisperReady,
        alert: document.getElementById('alertContainer').textContent
      }));
      // Release the deliberately-held mock request before leaving this test.
      await op.evaluate(() => __release('config'));
      check('mic-config-timeout-degrades-without-stopping-listening',
        timeoutStartClicked && timeoutConfigHeld && timeoutListenReady && configTimedOut &&
        timeoutState.listening && !timeoutState.whisperReady &&
        /Transcription settings could not be loaded/.test(timeoutState.alert),
        { note: `config held: ${timeoutConfigHeld}; listening: ${timeoutState.listening}; Whisper ready: ${timeoutState.whisperReady}; degraded notice: ${/Transcription settings could not be loaded/.test(timeoutState.alert)}` });
      await stop();

      // R1: Stop while the microphone is still being acquired
      await reset();
      let base = await op.evaluate(() => ({ nodes: __mic.nodes, caps: __cap.starts }));
      await op.evaluate(() => { __hold.gum = 1; toggleListening(); });
      await held('gum');
      await op.evaluate(() => toggleListening());               // Stop
      const uiStopped = await op.evaluate(() => !isListening && !/Listening/.test(document.getElementById('listenLabel').textContent));
      await op.evaluate(() => __release('gum'));
      const released = await until(() => __liveTracks() === 0 && __openContexts() === 0);
      let s1 = await state(); let after = await op.evaluate(() => ({ nodes: __mic.nodes, caps: __cap.starts }));
      check('race-stop-during-getUserMedia', uiStopped && released && !s1.listening && after.nodes === base.nodes && after.caps === base.caps && !/Listening/.test(s1.label),
        { note: `listening ${s1.listening}, live tracks ${s1.live}, AudioContexts ${s1.contexts}, worklet nodes +${after.nodes - base.nodes}, caption starts +${after.caps - base.caps}, label "${s1.label}"` });

      // R2: Stop while the worklet module and the transcription config are loading
      await reset();
      base = await op.evaluate(() => ({ nodes: __mic.nodes, caps: __cap.starts }));
      await op.evaluate(() => { __hold.worklet = 1; __hold.config = 1; toggleListening(); });
      await held('worklet'); await held('config');
      await op.evaluate(() => toggleListening());               // Stop
      // released at Stop, while both promises are still held (not merely once they settle)
      const atStop2 = await op.evaluate(() => ({ live: __liveTracks(), ctx: __openContexts(), held: __held.worklet.length + __held.config.length }));
      await op.evaluate(() => __release('worklet'));
      await op.evaluate(() => __release('config'));
      const released2 = atStop2.held === 2 && atStop2.live === 0 && atStop2.ctx === 0 && await until(() => __liveTracks() === 0 && __openContexts() === 0);
      s1 = await state(); after = await op.evaluate(() => ({ nodes: __mic.nodes, caps: __cap.starts }));
      check('race-stop-during-worklet-and-config', released2 && !s1.listening && after.nodes === base.nodes && after.caps === base.caps && !/Listening/.test(s1.label),
        { note: `at Stop (${atStop2.held} held): tracks ${atStop2.live}, AudioContexts ${atStop2.ctx}; after release: listening ${s1.listening}, live tracks ${s1.live}, AudioContexts ${s1.contexts}, worklet nodes +${after.nodes - base.nodes}, caption starts +${after.caps - base.caps}, label "${s1.label}"` });

      // R3: an old start (held at the microphone) finishes after a newer session is running
      await reset();
      await op.evaluate(() => { __hold.gum = 1; toggleListening(); });
      await held('gum');
      await op.evaluate(() => toggleListening());               // Stop
      await op.evaluate(() => toggleListening());               // Start again: the new session
      const bUp = await until(() => isListening);
      await snap();
      await op.evaluate(() => __release('gum'));                // the old attempt's microphone answers now
      await until(() => __liveTracks() <= 1);
      let same = await sameAsSnap(); s1 = await state();
      check('race-old-start-after-new-session (microphone)', bUp && s1.listening && s1.live === 1 && s1.contexts === 1 && same.stream && same.ctx && same.node && same.wd && same.streamLive && same.ctxRunning && /Listening/.test(s1.label),
        { note: `listening ${s1.listening}, live tracks ${s1.live}, AudioContexts ${s1.contexts}, newer session kept: stream ${same.stream && same.streamLive}, AudioContext ${same.ctx && same.ctxRunning}, worklet ${same.node}, watchdog ${same.wd}` });

      // R3b: the old start is held at the worklet stage instead
      await reset();
      await op.evaluate(() => { __hold.worklet = 1; toggleListening(); });
      await held('worklet');
      await op.evaluate(() => toggleListening());
      await op.evaluate(() => toggleListening());
      const bUp2 = await until(() => isListening);
      await snap();
      await op.evaluate(() => __release('worklet'));
      await until(() => __liveTracks() <= 1 && __openContexts() <= 1);
      same = await sameAsSnap(); s1 = await state();
      check('race-old-start-after-new-session (worklet)', bUp2 && s1.listening && s1.live === 1 && s1.contexts === 1 && same.stream && same.ctx && same.node && same.wd && same.streamLive && same.ctxRunning,
        { note: `listening ${s1.listening}, live tracks ${s1.live}, AudioContexts ${s1.contexts}, newer session kept: stream ${same.stream && same.streamLive}, AudioContext ${same.ctx && same.ctxRunning}, worklet ${same.node}, watchdog ${same.wd}` });

      // R4: a late error from the obsolete start (microphone refused after all)
      await reset();
      await op.evaluate(() => { __hold.gum = 1; toggleListening(); });
      await held('gum');
      await op.evaluate(() => toggleListening());
      await op.evaluate(() => toggleListening());
      const bUp3 = await until(() => isListening);
      await snap();
      await op.evaluate(() => __release('gum', 'NotAllowedError'));
      // the rejection is handled within microtasks: two task turns later every late handler has run
      await op.evaluate(() => new Promise(r => setTimeout(() => setTimeout(r, 0), 0)));
      same = await sameAsSnap(); s1 = await state();
      check('race-late-error-ignored (microphone)', bUp3 && s1.listening && s1.alerts.length === 0 && same.stream && same.ctx && same.streamLive && /Listening/.test(s1.label),
        { note: `listening ${s1.listening}, alerts ${JSON.stringify(s1.alerts)}, newer session kept ${same.stream && same.ctx && same.streamLive}` });

      // R4b: the obsolete start's worklet load fails late
      await reset();
      await op.evaluate(() => { __hold.worklet = 1; toggleListening(); });
      await held('worklet');
      await op.evaluate(() => toggleListening());
      await op.evaluate(() => toggleListening());
      const bUp4 = await until(() => isListening);
      await snap();
      await op.evaluate(() => __release('worklet', 'AbortError'));
      await until(() => __openContexts() <= 1 && __liveTracks() <= 1);
      same = await sameAsSnap(); s1 = await state();
      check('race-late-error-ignored (worklet)', bUp4 && s1.listening && s1.alerts.length === 0 && s1.live === 1 && s1.contexts === 1 && same.stream && same.ctx && same.node && same.streamLive && same.ctxRunning,
        { note: `listening ${s1.listening}, alerts ${JSON.stringify(s1.alerts)}, live tracks ${s1.live}, AudioContexts ${s1.contexts}` });

      await reset();
      await op.evaluate(() => { if (window.__guardWas !== null) startClickGuardMs = window.__guardWas; });
    }

    console.log('\nStart / Stop');
    const cold = await startTimed();
    let s = await state();
    check('cold-start', s.listening && s.live === 1 && s.contexts === 1, { timing: { startMs: +cold.toFixed(1) }, note: `label "${s.label}"` });
    await wait(600);
    const heartbeat = await op.evaluate(() => Date.now() - lastHeartbeat);
    check('worklet-heartbeat', heartbeat < 500, { timing: { msSinceHeartbeat: heartbeat } });
    await stop();
    s = await state();
    check('stop-releases-everything', !s.listening && s.live === 0 && s.contexts === 0, { note: `live tracks ${s.live}, open AudioContexts ${s.contexts}` });

    const warm = [];
    for (let i = 0; i < 12; i++) { warm.push(await startTimed()); await wait(150); await stop(); }
    s = await state();
    check('repeated-stop-start-x12', !s.listening && s.live === 0 && s.contexts === 0, { timing: { startMs: stats(warm) }, note: `${await op.evaluate(() => __mic.calls)} getUserMedia calls; no leaks` });
    record('track-a-phase-report', 'INFO', { timing: await op.evaluate(() => DiVerseLatencyReport()) });

    // Double click on Start (or a click during the permission prompt)
    await op.evaluate(() => { toggleListening(); toggleListening(); });
    await wait(1500);
    s = await state();
    check('double-start-one-stream', s.listening && s.live === 1 && s.contexts === 1, { note: `live tracks ${s.live}, open AudioContexts ${s.contexts}` });
    await stop();
    s = await state();
    check('double-start-cleans-up', s.live === 0 && s.contexts === 0, { note: `after Stop: live tracks ${s.live}, open AudioContexts ${s.contexts}` });
    await op.evaluate(() => __mic.tracks.forEach(t => t.stop()));

    // The watchdog restarts the mic, and the operator presses Stop meanwhile
    await startTimed();
    await op.evaluate(() => { hardRestart(); toggleListening(); });
    await wait(1200);
    s = await state();
    check('stop-wins-over-pending-restart', !s.listening && s.live === 0, { note: `listening ${s.listening}, live tracks ${s.live}` });
    await stop(); await op.evaluate(() => __mic.tracks.forEach(t => t.stop()));

    console.log('\nStartup races (deferred promises)');
    await raceScenarios();

    console.log('\nCancelling a pending start through the Operator UI');
    await uiCancelScenarios();

    console.log('\nCaption continuity and Whisper orchestration');
    await continuityScenarios();

    console.log('\nPermission and device errors');
    await clearAlerts();
    await op.evaluate(() => { __mic.fail = { name: 'NotAllowedError' }; });
    await op.evaluate(() => toggleListening());
    s = await state();
    check('permission-denied', !s.listening && s.live === 0 && /denied|allow/i.test(s.alerts.join(' ')) && /start/i.test(s.btn), { note: s.alerts[0] || 'no alert' });
    await clearAlerts();
    await op.evaluate(() => { __mic.fail = { name: 'NotReadableError', message: 'Could not start audio source' }; });
    await op.evaluate(() => toggleListening());
    s = await state();
    check('input-busy-message', !s.listening && /another app|in use|busy/i.test(s.alerts.join(' ')), { note: s.alerts[0] || 'no alert' });
    await clearAlerts();
    await op.evaluate(() => { __mic.fail = { name: 'NotFoundError', message: 'Requested device not found' }; });
    await op.evaluate(() => toggleListening());
    s = await state();
    check('no-input-message', !s.listening && /no (microphone|audio input)|not found|connect/i.test(s.alerts.join(' ')), { note: s.alerts[0] || 'no alert' });
    await op.evaluate(() => { __mic.fail = null; });
    await clearAlerts();

    // USB interface selected, then unplugged mid-service, then plugged back in
    await op.evaluate(async () => { await refreshAudioInputs(); const sel = document.getElementById('audioInputSelect'); sel.value = 'usb-test'; savePref('audioInput', 'usb-test'); });
    await startTimed();
    s = await state();
    check('usb-input-selected', s.listening && s.custom && await op.evaluate(() => __mic.tracks[__mic.tracks.length - 1].__device) === 'usb-test', { note: 'custom input: Whisper hears it, captions off' });
    const unplugAt = Date.now();
    await op.evaluate(() => { __mic.usb = false; navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
      const t = __mic.tracks.filter(x => x.readyState === 'live').pop(); t.stop(); t.dispatchEvent(new Event('ended')); });
    await wait(2000);
    s = await state();
    const lastDevice = await op.evaluate(() => { const t = __mic.tracks.filter(x => x.readyState === 'live').pop(); return t ? t.__device : null; });
    check('unplug-no-silent-switch', !(s.listening && lastDevice === 'default'), { note: s.listening ? `listening on "${lastDevice}"` : 'waiting for the interface' });
    check('unplug-keeps-choice', s.pref === 'usb-test', { note: `saved input "${s.pref || '(system default)'}"` });
    check('unplug-tells-operator', /disconnect|unplug|reconnect|not found/i.test(s.alerts.join(' ') + ' ' + (await sys()).join(' ')), { note: s.alerts[0] || (await sys()).slice(-1)[0] });
    await op.evaluate(() => { __mic.usb = true; navigator.mediaDevices.dispatchEvent(new Event('devicechange')); });
    let resumed = null;
    for (let i = 0; i < 40 && !resumed; i++) { await wait(100); const x = await state(); if (x.listening && x.custom) resumed = Date.now() - unplugAt - 2000; }
    check('replug-resumes-automatically', resumed !== null, { timing: resumed !== null ? { resumeAfterReplugMs: resumed } : undefined });
    await stop(); await op.evaluate(() => { __mic.tracks.forEach(t => t.stop()); document.getElementById('audioInputSelect').value = ''; savePref('audioInput', ''); });
    await clearAlerts();

    console.log('\nCaptions, Whisper and the second listen');
    // Captions healthy and writing: the worklet's chunks are covered, Whisper stays idle
    await startTimed();
    await op.evaluate(() => { window.__capTimer = setInterval(() => __caption('the preacher is speaking', false), 300); });
    const before = tx.calls;
    await wait(9000);
    const chunksCovered = await op.evaluate(() => !!lastChunk);
    check('captions-healthy-whisper-standby', chunksCovered && tx.calls === before, { note: `worklet chunks produced: ${chunksCovered}; Whisper requests: ${tx.calls - before}` });
    // second listen: exactly one request for the unsent sentence, never twice
    // the unclear sentence is identified by a hash of its audio (the following
    // sentences also go to Whisper for 8 s by design: "listening harder")
    const sysBefore = (await sys()).filter(t => /listened again/.test(t)).length;
    const hashesBefore = tx.hashes.length;   // the synthetic audio loops: identical chunks were sent earlier in the run
    // Snapshot the unclear chunk and fire both signals in the same browser task.
    // Otherwise another AudioWorklet message can replace lastChunk between the
    // snapshot and the next Playwright round-trip, making the assertion compare
    // a valid submission with the wrong chunk.
    const target = await op.evaluate(() => {
      if (!lastChunk) return null;
      lastChunk.sent = false;
      lastChunk.at = Date.now();
      const u8 = new Uint8Array(lastChunk.pcm.buffer);
      let bin = '';
      for (let i = 0; i < u8.length; i += 8192) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
      const audio = btoa(bin);
      const state = { listening: isListening, whisperReady: whisperReady };
      handleDetection({ type: 'none', listenAgain: true });
      handleDetection({ type: 'none', listenAgain: true });
      return { audio, state };
    });
    const targetHash = target && crypto.createHash('sha1').update(target.audio).digest('hex');
    await wait(1500);
    const sameAudio = targetHash ? tx.hashes.slice(hashesBefore).filter(h => h === targetHash).length : 0;
    check('second-listen-exactly-once', !!target && target.state.listening && target.state.whisperReady && sameAudio === 1,
      { note: `the unclear sentence was sent ${sameAudio} time(s) for two listen-again signals; listening: ${!!(target && target.state.listening)}, Whisper ready: ${!!(target && target.state.whisperReady)}` });
    const listened = (await sys()).filter(t => /listened again/.test(t)).length - sysBefore;
    check('second-listen-reaches-detection', listened >= 1, { note: `${listened} "listened again" line(s) (the unclear sentence, plus any sentence in the next 8 s)` });
    await op.evaluate(() => clearInterval(window.__capTimer));
    // a stopped session never sends its old sentence when listening starts again
    await stop();
    await startTimed();
    const stale = tx.calls;
    await op.evaluate(() => handleDetection({ type: 'none', listenAgain: true }));
    await wait(700);
    check('second-listen-not-across-sessions', tx.calls === stale, { note: `${tx.calls - stale} request(s) after Stop/Start` });
    // captions go deaf while speech is heard: rebuilt within 3 to 8 s, Whisper covers meanwhile
    const inst0 = await op.evaluate(() => __cap.instances);
    await wait(9000);
    const rebuilt = (await op.evaluate(() => __cap.instances)) - inst0;
    check('deaf-captions-rebuilt', rebuilt >= 1, { note: `${rebuilt} rebuild(s) in 9 s of uncaptioned audio; Whisper requests meanwhile: ${tx.calls - stale}` });
    // Chrome ends recognition after a pause: create a fresh object, not
    // merely call start() again on an instance Chrome may have retired.
    const starts0 = await op.evaluate(() => __cap.starts);
    const instances0 = await op.evaluate(() => __cap.instances);
    const endAt = Date.now();
    await op.evaluate(() => __captionEnd());
    let restartMs = null;
    for (let i = 0; i < 30 && restartMs === null; i++) { await wait(50); if ((await op.evaluate(() => __cap.starts)) > starts0) restartMs = Date.now() - endAt; }
    const instancesAfterEnd = await op.evaluate(() => __cap.instances);
    check('caption-onend-restart', restartMs !== null && restartMs < 1500, { timing: { restartMs } });
    check('caption-onend-uses-fresh-recognizer', instancesAfterEnd > instances0,
      { note: `SpeechRecognition instances before/after: ${instances0}/${instancesAfterEnd}` });

    // Network errors are a common Chrome caption gap. The live capture must
    // remain intact while a fresh recognition instance is created.
    const networkInstances = await op.evaluate(() => __cap.instances);
    const networkStarts = await op.evaluate(() => __cap.starts);
    await op.evaluate(() => __captionError('network'));
    let networkRecovered = false;
    for (let i = 0; i < 30 && !networkRecovered; i++) {
      await wait(50);
      networkRecovered = await op.evaluate(initial => __cap.instances > initial && !!__cap.live, networkInstances);
    }
    const networkState = await op.evaluate(() => ({ instances: __cap.instances, starts: __cap.starts, live: !!__cap.live }));
    check('caption-network-recreates-recognizer', networkRecovered && networkState.instances > networkInstances && networkState.starts > networkStarts,
      { note: `instances ${networkInstances}→${networkState.instances}, starts ${networkStarts}→${networkState.starts}, live ${networkState.live}` });
    await stop();

    // Captions blocked: Whisper is the transcript; chunk → transcript timing
    await op.evaluate(() => { __cap.mode = 'blocked'; });
    tx.delay = 400; tx.text = 'turn with me to Romans 8:28';
    await startTimed();
    const t0 = tx.calls;
    await wait(12000);
    const primary = (await op.evaluate(() => [...document.querySelectorAll('#transcriptionFeed span')].filter(e => /^\[WHISPER · groq/.test(e.textContent)).length));
    const queued = await op.evaluate(() => queue.some(q => q.reference === 'Romans 8:28'));
    check('captions-blocked-whisper-primary', tx.calls > t0 && primary > 0 && queued, { note: `${tx.calls - t0} Whisper request(s), ${primary} transcript line(s), Romans 8:28 queued: ${queued}` });
    check('engine-label-honest', /whisper/i.test(await op.evaluate(() => document.getElementById('engineLabel').textContent)), { note: await op.evaluate(() => document.getElementById('engineLabel').textContent) });
    await stop();

    // Slow transcription: requests take 6 s while sentences keep coming
    tx.delay = 6000; tx.text = 'and the people said amen'; tx.log.length = 0;
    await startTimed();
    const chunkTimes = [];
    for (let i = 0; i < 150; i++) { await wait(200); const at = await op.evaluate(() => lastChunk && lastChunk.at); if (at && at !== chunkTimes[chunkTimes.length - 1]) chunkTimes.push(at); }
    // caption path while Whisper is backed up: a caption final reaches the queue on its own
    await op.evaluate(() => { __cap.mode = 'healthy'; stopCaptions(); startCaptions(sessionId); queue.length = 0; renderQueue(); });
    const capAt = Date.now();
    await op.evaluate(() => __caption('turn with me to John 3:16', true));
    let capMs = null;
    for (let i = 0; i < 100 && capMs === null; i++) { await wait(50); if (await op.evaluate(() => queue.some(q => q.reference === 'John 3:16'))) capMs = Date.now() - capAt; }
    check('caption-path-not-blocked-by-whisper', capMs !== null && capMs < 2000, { timing: { captionFinalToQueueMs: capMs }, note: `${chunkTimes.length - tx.log.length} sentence(s) still waiting for Whisper` });
    const sentBeforeStop = tx.calls;
    await stop();
    await wait(13000);
    const afterStop = tx.calls - sentBeforeStop;
    const lags = tx.log.slice(0, chunkTimes.length).map((l, i) => l.at - chunkTimes[i]).filter(x => x >= 0);
    record('slow-transcription-backlog', 'INFO', { timing: { sentences: chunkTimes.length, transcribed: tx.log.length, waitBeforeSendMs: stats(lags) },
      note: `6 s per request, a sentence every ~3.2 s: the serial chain falls behind; the holdback guard decides whether late words may still change the screen` });
    check('no-whisper-requests-after-stop', afterStop <= 1, { note: `${afterStop} request(s) sent after Stop (at most the one already in flight)` });
    await op.evaluate(() => { __cap.mode = 'blocked'; });
    await op.evaluate(() => { __cap.mode = 'healthy'; });
    tx.delay = 300;

    console.log('\nProjection responsiveness while listening');
    const scr = await ctx.newPage();
    await scr.goto(base + '/projection');
    await scr.evaluate(() => { window.__seen = []; new MutationObserver(() => { const t = document.getElementById('ltRef').textContent; if (t && (!__seen.length || __seen[__seen.length - 1].ref !== t)) __seen.push({ ref: t, at: Date.now() }); })
      .observe(document.body, { subtree: true, childList: true, characterData: true }); });
    await startTimed();
    await op.evaluate(() => { window.__capTimer = setInterval(() => __caption('the preacher is speaking', false), 300); });
    const pushed = [];
    for (let v = 1; v <= 20; v++) {
      const at = await op.evaluate(async v => { const at = Date.now(); await pushVerse({ reference: 'Psalms 23:' + (v % 6 + 1) + ' (' + v + ')', translation: 'KJV', text: 'Synthetic verse ' + v, book: 'Psalms', chapter: 23, verse: v % 6 + 1, type: 'manual', confidence: 1 }); return at; }, v);
      pushed.push({ ref: 'Psalms 23:' + (v % 6 + 1) + ' (' + v + ')', at });
      await wait(250);
    }
    await wait(800);
    const seen = await scr.evaluate(() => __seen);
    const lat = pushed.map(p => { const hit = seen.find(x => x.ref === p.ref); return hit ? hit.at - p.at : null; });
    check('projection-under-push', lat.every(x => x !== null) && stats(lat.filter(x => x !== null)).p95 < 500, { timing: { pushToScreenMs: stats(lat.filter(x => x !== null)) }, note: `${lat.filter(x => x !== null).length}/20 rendered` });
    // End-to-end trace: one id per push, carried to the screen and acknowledged once painted
    const hasTrace = await op.evaluate(() => typeof DiVerseTraceLog === 'function');
    if (!hasTrace) check('trace-push-to-painted', false, { note: 'no end-to-end trace on this build (DiVerseTraceLog missing)' });
    else {
      await wait(500);
      const tlog = await op.evaluate(() => DiVerseTraceLog());
      const painted = await scr.evaluate(() => (window.DiVerseRenderLog ? DiVerseRenderLog() : []).map(r => r.id));
      const manual = tlog.filter(t => t.origin === 'manual').slice(-20);
      check('trace-push-to-painted', manual.length === 20 && manual.every(t => t.screens.length >= 1 && painted.includes(t.id) && t.stagesMs.pushAck >= 0),
        { timing: { pushToPaintedMs: stats(manual.map(t => t.screens[0] && t.screens[0].afterPushMs).filter(x => x != null)), screenPaintMs: stats(manual.map(t => t.screens[0] && t.screens[0].paintMs).filter(x => x != null)) },
          note: `${manual.filter(t => t.screens.length).length}/20 pushes acknowledged by the screen, same ids on both sides: ${manual.every(t => painted.includes(t.id))}` });
      // a spoken reference: observe the real HTTP push, not a replacement of
      // window.broadcast (classic-script global bindings need not follow that
      // property assignment). Then independently verify that the projection
      // rendered the reference and that its RENDER_ACK reached the Operator.
      const spokenPushes = [];
      const observeSpokenPush = request => {
        if (request.method() !== 'POST' || request.url().indexOf('/api/push') < 0) return;
        try {
          const payload = JSON.parse(request.postData() || '{}');
          if (payload.action === 'SHOW_VERSE') spokenPushes.push({
            ref: payload.verse && payload.verse.reference,
            why: payload.why,
            trace: payload.trace && payload.trace.id,
            at: Date.now()
          });
        } catch (e) {}
      };
      op.on('request', observeSpokenPush);
      // Wait for the actual push request instead of assuming detection and the
      // browser event loop always finish within 2.5 s. Under parallel CI load,
      // the request can legitimately arrive later even when the pipeline works.
      // v1.12.2: the spoken reference is prepared, never pushed by speech.
      await op.evaluate(() => { queue.length = 0; renderQueue(); recentlyQueued = {}; lastScreenChange = Date.now() - 60000; });
      await op.evaluate(() => __caption('turn with me to Ephesians 2:8', true));
      const prepared = await op.waitForFunction(() => queue.some(q => q.reference === 'Ephesians 2:8'), null, { timeout: 10000 }).then(() => true, () => false);
      await wait(1500);   // a window in which an automatic push would have arrived
      const pushesBySpeech = spokenPushes.length;
      const cards = await op.evaluate(() => queue.filter(q => q.reference === 'Ephesians 2:8').length);
      check('spoken-reference-prepared-not-pushed', prepared && pushesBySpeech === 0 && cards === 1,
        { note: `prepared: ${prepared}; cards: ${cards}; SHOW_VERSE requests from speech: ${JSON.stringify(spokenPushes)}` });
      // the operator authorises it: exactly one push, from the queue card
      const pushSeen = op.waitForRequest(request => {
        if (request.method() !== 'POST' || request.url().indexOf('/api/push') < 0) return false;
        try { return JSON.parse(request.postData() || '{}').action === 'SHOW_VERSE'; } catch (e) { return false; }
      }, { timeout: 10000 }).then(() => true, () => false);
      await op.evaluate(async () => { await pushQueuePassage(queue.findIndex(q => q.reference === 'Ephesians 2:8')); });
      const pushReceived = await pushSeen;
      if (pushReceived) await wait(500);
      op.off('request', observeSpokenPush);
      check('operator-push-of-spoken-reference-once', pushReceived && spokenPushes.length === 1 && spokenPushes[0].ref === 'Ephesians 2:8' && spokenPushes[0].why === 'queue',
        { note: `push received: ${pushReceived}; SHOW_VERSE requests: ${JSON.stringify(spokenPushes)}` });

      const projectionPainted = await scr.waitForFunction(
        ref => (window.__seen || []).some(x => x.ref === ref),
        'Ephesians 2:8',
        { timeout: 6000 }
      ).then(() => true, () => false);
      const renderedEphesians = projectionPainted
        ? await scr.evaluate(() => (window.__seen || []).find(x => x.ref === 'Ephesians 2:8') || null)
        : null;
      check('approved-spoken-reference-rendered-on-projection', !!renderedEphesians, {
        timing: renderedEphesians ? { pushToPaintMs: renderedEphesians.at - (spokenPushes[0] && spokenPushes[0].at || 0) } : undefined,
        note: renderedEphesians ? 'Ephesians 2:8 observed in the projection DOM' : 'Ephesians 2:8 was not observed in the projection DOM within 6 s'
      });
      const traceId = spokenPushes[0] && spokenPushes[0].trace;
      const traceAcknowledged = traceId ? await op.waitForFunction(id => {
        const t = DiVerseTraceLog().find(x => x.id === id);
        return !!(t && t.screens && t.screens.length >= 1);
      }, traceId, { timeout: 6000 }).then(() => true, () => false) : false;
      const tlog2 = await op.evaluate(() => DiVerseTraceLog());
      const sp = traceId ? tlog2.find(t => t.id === traceId) : null;
      const st = sp && sp.stagesMs, order = st && ['pushStart', 'pushAck'];
      const ordered = !!st && order.every(k => typeof st[k] === 'number') && order.every((k, i) => i === 0 || st[k] >= st[order[i - 1]]);
      check('trace-review-push-to-painted', ordered && traceAcknowledged && !!renderedEphesians,
        { timing: st ? Object.assign({}, st, { painted: sp.screens[0] && sp.screens[0].afterSpeechMs }) : undefined,
          note: sp ? `stages ${JSON.stringify(st)}, ${sp.screens.length} screen ack(s), projection rendered: ${!!renderedEphesians}, ack wait: ${traceAcknowledged}` : 'no matching push trace' });
      const blob = JSON.stringify(tlog2) + JSON.stringify(await scr.evaluate(() => DiVerseRenderLog()));
      check('trace-holds-no-wording', !/Ephesians|Psalms|turn with me|grace/i.test(blob), { note: `${blob.length} bytes of trace data, ids and milliseconds only` });
      record('trace-e2e-report', 'INFO', { timing: await op.evaluate(() => { const r = DiVerseLatencyReport(), o = {}; Object.keys(r).filter(k => k.indexOf('e2e.') === 0).forEach(k => o[k] = r[k]); return o; }) });
    }
    await op.evaluate(() => clearInterval(window.__capTimer));

    console.log(`\nProlonged listening (${LONG_SECONDS} s)`);
    const heap0 = await op.evaluate(() => performance.memory ? performance.memory.usedJSHeapSize : 0);
    const restarts0 = (await sys()).filter(t => /Watchdog/.test(t)).length;
    let maxGap = 0;
    await op.evaluate(() => { window.__capTimer = setInterval(() => __caption('the preacher is speaking', false), 400); window.__capEnd = setInterval(() => __captionEnd(), 15000); });
    for (let i = 0; i < LONG_SECONDS * 2; i++) { await wait(500); maxGap = Math.max(maxGap, await op.evaluate(() => Date.now() - lastHeartbeat)); }
    await op.evaluate(() => { clearInterval(window.__capTimer); clearInterval(window.__capEnd); });
    const heap1 = await op.evaluate(() => performance.memory ? performance.memory.usedJSHeapSize : 0);
    s = await state();
    const restarts = (await sys()).filter(t => /Watchdog/.test(t)).length - restarts0;
    check('prolonged-listening', s.listening && s.live === 1 && restarts === 0 && maxGap < 1000, { timing: { maxHeartbeatGapMs: maxGap, heapGrowthKB: Math.round((heap1 - heap0) / 1024) }, note: `${restarts} watchdog restart(s), ${await op.evaluate(() => __cap.starts)} caption starts` });

    // the pipeline's own stage timings and counters (durations and counts only)
    record('pipeline-timing-report', 'INFO', { timing: await op.evaluate(() => DiVerseLatencyReport()), note: 'counters ' + JSON.stringify(await op.evaluate(() => typeof DiVerseAudioReport === 'function' ? DiVerseAudioReport() : null)) });

    // Audio stops arriving (AudioContext stalls): the watchdog restarts after 30 s
    const stallAt = Date.now();
    await op.evaluate(() => audioCtx.suspend());
    let recovered = null;
    for (let i = 0; i < 90 && recovered === null; i++) { await wait(500); if ((await sys()).some(t => /Watchdog: restarting/.test(t)) && await op.evaluate(() => isListening && Date.now() - lastHeartbeat < 1000)) recovered = Date.now() - stallAt; }
    check('watchdog-recovers-stalled-audio', recovered !== null, { timing: recovered !== null ? { recoverMs: recovered } : undefined });
    await stop();
    s = await state();
    check('final-cleanup', s.live === 0 && s.contexts === 0, { note: `live tracks ${s.live}, open AudioContexts ${s.contexts}` });
    check('no-page-errors', errors.length === 0, { note: errors.slice(0, 3).join(' | ') });
  } catch (err) {
    console.error('\nHarness error: ' + err.stack);
    exitCode = 2;
  } finally {
    await b.close(); srv.kill(); fs.rmSync(data, { recursive: true, force: true });
  }
  const failed = results.filter(r => r.outcome === 'FAIL');
  console.log(`\n${results.filter(r => r.outcome === 'PASS').length} passed, ${failed.length} failed, ${results.filter(r => r.outcome === 'INFO').length} measurements`);
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), longSeconds: LONG_SECONDS, results }, null, 2));
  process.exit(exitCode || (failed.length ? 1 : 0));
})();
