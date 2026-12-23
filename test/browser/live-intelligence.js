// Browser check: scripture found while the preacher is still speaking, and
// what of it may reach the screen by itself (v1.12.2 live intelligence).
// The page listens as it does in a service; a stand-in for Chrome's speech
// recognition delivers the sentence word by word, without a pause, at a
// preacher's pace. Real Operator page, projection page and server.
//
//   node test/browser/live-intelligence.js   (or npm run test:browser)
const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(execFileSync(process.execPath, ['-e', "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString());
const BASE = 'http://localhost:' + PORT;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-live-intelligence-'));
fs.mkdirSync(path.join(data, 'db')); fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
  DIVERSE_STATE_FILE: path.join(data, 'state.json'), OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '', VMIX_URL: '' }, stdio: 'ignore' });

const WORD_MS = 200;   // 300 words a minute: a preacher in full flow
let failed = 0;
const timings = {};
async function check(name, fn) {
  try { await fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n').join('\n     ')); }
}

(async () => {
  let b;
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(BASE + '/api/version')).ok; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    if (!up) throw new Error('Di.Verse did not start');
    b = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['microphone'] });
    const scr = await ctx.newPage();
    await scr.setViewportSize({ width: 1920, height: 1080 });   // as a vMix browser input opens it
    await scr.goto(BASE + '/projection'); await scr.waitForTimeout(300);
    const op = await ctx.newPage();
    const errs = []; op.on('pageerror', e => errs.push(e.message)); scr.on('pageerror', e => errs.push('projection: ' + e.message));
    await op.addInitScript(() => {
      function Rec() {}
      Rec.prototype.start = function() { window.__rec = this; if (this.onstart) this.onstart(); };
      Rec.prototype.stop = Rec.prototype.abort = function() { if (window.__rec === this) window.__rec = null; };
      window.SpeechRecognition = window.webkitSpeechRecognition = Rec;
      window.__hear = (text, final) => { const res = [{ transcript: text }]; res.isFinal = !!final; window.__rec.onresult({ resultIndex: 0, results: [res] }); };
    });
    await op.route('**/api/transcribe', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ text: '', provider: 'groq', model: 'test' }) }));
    // every push sent, and how many live checks were under way at once
    const pushes = [];
    let live = 0, liveMost = 0, liveSent = 0;
    op.on('request', q => {
      const at = new URL(q.url()).pathname;
      if (q.method() !== 'POST') return;
      const body = q.postData() ? JSON.parse(q.postData()) : {};
      if (at === '/api/push' && /^SHOW_(VERSE|REFERENCE)$/.test(body.action)) pushes.push({ ref: body.verse ? body.verse.reference : body.reference, translation: body.verse && body.verse.translation, why: body.why, at: Date.now() });
      if (at === '/api/detect' && body.interim) { liveSent++; liveMost = Math.max(liveMost, ++live); const done = () => { live--; }; q.response().then(done, done); }
    });
    await op.goto(BASE + '/operator');
    await op.waitForFunction(() => typeof toggleListening === 'function' && translations.KJV && translations.KJV.available);
    // LIVE_CPU_SLOWDOWN=4: both pages at a quarter of this machine's speed
    const slow = Number(process.env.LIVE_CPU_SLOWDOWN) || 0;
    if (slow > 1) for (const p of [op, scr]) await (await ctx.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate: slow });
    await op.click('#listenBtn');
    await op.waitForFunction(() => isListening && window.__rec, null, { timeout: 8000 });

    const reset = async (verse, edition) => {
      await op.evaluate(async code => {
        await fetch('/api/detect/reset', { method: 'POST' });
        cancelPendingSteps(); queue.length = 0; recentlyQueued = {}; shownAt = {}; readingUntil = 0; transcriptionContext = []; lastPressedStep = null; lastSpeechPush = null; aiBuffer = []; aiFresh = [];
        renderQueue(); setTranslation(code, false); await clearScreen();
      }, edition || 'KJV');
      if (verse) {
        await op.evaluate(async ([q, code]) => { const v = await (await fetch('/api/verse?' + q + '&translation=' + code)).json(); await pushVerse(Object.assign(v, { type: 'manual', confidence: 1 }), false, 'manual'); lastPressedStep = null; }, [verse, edition || 'KJV']);
      }
      await op.waitForTimeout(150);
      pushes.length = 0; live = 0; liveMost = 0; liveSent = 0;
    };
    // words as Chrome reports them: the sentence so far, growing; then final.
    // at(i): called as word i is heard. Returns when each word was heard.
    const speak = async (text, { final = true, wordMs = WORD_MS } = {}) => {
      const words = text.split(' '), heard = [];
      for (let i = 0; i < words.length; i++) {
        heard.push(Date.now());
        await op.evaluate(t => __hear(t, false), words.slice(0, i + 1).join(' '));
        await op.waitForTimeout(wordMs);
      }
      const end = Date.now();
      if (final) await op.evaluate(t => __hear(t, true), text);
      return { heard, end };
    };
    const watch = (what, arg) => op.waitForFunction(what, arg, { timeout: 9000, polling: 15 }).then(() => Date.now(), () => null);
    const screen = () => op.evaluate(() => currentVerse ? currentVerse.reference + ' ' + currentVerse.translation : null);
    const cards = () => op.evaluate(() => queue.map(q => q.reference));
    const onProjection = () => scr.evaluate(() => document.getElementById('lowerThird').classList.contains('show') ? document.getElementById('ltRef').textContent + ' | ' + document.getElementById('ltText').textContent : '');
    const quiet = () => op.waitForTimeout(1300);

    // ── while the sentence is still being said ──
    await check('the owner\'s example: the story of John 6 is ready, as a passage, before the sentence ends', async () => {
      await reset();
      const ready = watch(() => queue.some(q => q.type === 'story' && q.previewText));
      const said = 'when Jesus was testing his disciples where can we get bread so that all of these people who have followed him can eat today church';
      const { heard, end } = await speak(said);
      const at = await ready;
      assert.ok(at, 'no story card');
      assert.ok(at < end, 'only after the sentence ended');
      const card = await op.evaluate(() => { const q = queue.find(q => q.type === 'story'); return { ref: q.reference, text: q.previewText, first: q.story.verse, last: q.story.endVerse }; });
      assert.equal(card.ref, 'John 6:1–14');
      assert.match(card.text, /Philip/);
      const bread = said.split(' ').indexOf('bread');
      timings['story ready, ms after its deciding word'] = at - Math.max(...heard.filter((t, i) => i <= bread && t <= at));
      timings['story ready, ms before the sentence ended'] = end - at;
      await quiet();
      assert.deepEqual(pushes, [], 'a story never goes up by itself');
    });

    await check('a verse named mid-sentence is on the projection while the preacher goes on, once', async () => {
      await reset();
      const shown = scr.waitForFunction(() => /John 3:16/.test(document.getElementById('ltRef').textContent) && document.getElementById('lowerThird').classList.contains('show'), null, { timeout: 9000, polling: 15 }).then(() => Date.now(), () => null);
      const { heard, end } = await speak('please turn with me to John 3:16 for God so loved the world that he gave his only begotten Son that whosoever believeth');
      const at = await shown;
      assert.ok(at, 'never projected');
      assert.ok(at < end, 'only after the sentence ended');
      timings['named verse on the projection, ms after it was named'] = at - heard[6];
      timings['named verse on the projection, ms after the third following word'] = at - heard[9];
      await quiet();
      assert.deepEqual(pushes.map(p => p.ref + ' ' + p.why), ['John 3:16 auto'], 'one push for the whole sentence');
      assert.equal(liveMost, 1, 'one live check at a time');
      assert.ok(liveSent <= 14, liveSent + ' live checks for 23 words');
      timings['live checks for a sentence of 23 words'] = liveSent;
    });

    await check('a verse named at the end of the sentence goes up when it ends', async () => {
      await reset();
      const up = watch(() => currentVerse && currentVerse.reference === 'Romans 8:28');
      const { end } = await speak('I want everyone to open their Bibles to Romans 8:28');
      const at = await up;
      assert.ok(at);
      timings['verse named last: ms after the sentence was final'] = at - end;
      await quiet();
      assert.deepEqual(pushes.map(p => p.ref), ['Romans 8:28']);
    });

    await check('a number still being said is not taken for a finished one ("John 3:1" → "John 3:16")', async () => {
      await reset();
      const seen = op.evaluate(() => new Promise(done => { const all = new Set(); const t = setInterval(() => queue.concat(currentVerse || []).forEach(q => all.add(q.reference)), 10); setTimeout(() => { clearInterval(t); done([...all]); }, 4200); }));
      for (const t of ['turn with me to', 'turn with me to John', 'turn with me to John 3', 'turn with me to John 3:1', 'turn with me to John 3:16', 'turn with me to John 3:16 for', 'turn with me to John 3:16 for God so loved']) {
        await op.evaluate(t => __hear(t, false), t); await op.waitForTimeout(220);
      }
      await op.evaluate(() => __hear('turn with me to John 3:16 for God so loved', true));
      assert.deepEqual(await seen, ['John 3:16']);
      assert.deepEqual(pushes.map(p => p.ref), ['John 3:16']);
    });

    await check('a quotation waits for the operator, prepared while it is said', async () => {
      await reset();
      const ready = watch(() => queue.some(q => /^Psalms 23:1/.test(q.reference) && q.text));
      const { end } = await speak('and David said the Lord is my shepherd I shall not want and I tell you this morning that he is able');
      const at = await ready;
      assert.ok(at && at < end, 'prepared during the sentence');
      timings['quotation ready, ms before the sentence ended'] = end - at;
      await quiet();
      assert.deepEqual(pushes, []);
      assert.equal((await cards()).filter(r => /^Psalms 23:1/.test(r)).length, 1, 'one card however the words grew');
    });

    await check('ordinary preaching puts nothing on screen and nothing in the queue', async () => {
      await reset();
      await speak('good morning church it is so good to see every one of you please greet your neighbour and take your seats');
      await speak('the offering will be received after the choir has sung and the ushers will show you where to go');
      await quiet();
      assert.deepEqual(pushes, []);
      assert.deepEqual(await cards(), []);
    });

    await check('a slip of the tongue: neither the wrong verse nor the right one goes up unasked', async () => {
      await reset();
      await speak('turn with me to John 3:16 sorry I mean John 4:24 God is a spirit');
      await quiet();
      assert.deepEqual(pushes, []);
      assert.ok((await cards()).includes('John 4:24'), JSON.stringify(await cards()));
    });

    await check('a valid verse on screen is not disturbed by quotations and stories that follow', async () => {
      await reset('book=Romans&chapter=8&verse=28');
      await speak('the Lord is my shepherd I shall not want', { wordMs: 90 });
      await speak('David slung a stone and struck the giant Goliath in his forehead', { wordMs: 90 });
      await quiet();
      assert.deepEqual(pushes, []);
      assert.equal(await screen(), 'Romans 8:28 KJV');
      assert.ok((await cards()).length >= 2);
    });

    await check('the same verse named again by both listeners is not pushed again', async () => {
      await reset();
      await speak('turn to Ephesians 2:8 for by grace are ye saved', { wordMs: 120 });
      await quiet();
      await op.evaluate(() => detectScripture('turn to Ephesians 2:8 for by grace are ye saved', '', activeTranslation, sessionId, true, { via: 'whisper', recheck: true, audioFrom: Date.now() - 6000, heardAt: Date.now() - 3000 }));
      await speak('as Ephesians 2:8 tells us it is by grace', { wordMs: 120 });
      await quiet();
      assert.deepEqual(pushes.map(p => p.ref), ['Ephesians 2:8']);
    });

    await check('a verse heard before the operator changed the screen does not come back over it', async () => {
      await reset('book=Romans&chapter=8&verse=28');
      await op.evaluate(async () => { await detectScripture('turn to Isaiah 40:31', '', activeTranslation, sessionId, true, { via: 'whisper', heardAt: Date.now() - 5000 }); });
      await quiet();
      assert.equal(await screen(), 'Romans 8:28 KJV');
      assert.ok((await cards()).includes('Isaiah 40:31'), 'kept for the operator');
    });

    // ── spoken navigation ──
    await check('spoken navigation: every way of asking, from the verse on screen, in its edition', async () => {
      const times = [];
      for (const [said, want] of [['next', 'Romans 8:29'], ['next verse', 'Romans 8:29'], ['move to the next verse', 'Romans 8:29'], ['go forward', 'Romans 8:29'],
        ['previous', 'Romans 8:27'], ['previous verse', 'Romans 8:27'], ['go back', 'Romans 8:27'], ['next chapter', 'Romans 9:1'], ['previous chapter', 'Romans 7:1'], ['jump to verse 8', 'Romans 8:8'],
        ['to them who are the called according to his purpose next verse', 'Romans 8:29']]) {
        await reset('book=Romans&chapter=8&verse=28', 'ASV');
        const up = watch(r => currentVerse && currentVerse.reference === r, want);
        const { heard } = await speak(said, { wordMs: 90 });
        const at = await up;
        assert.ok(at, `"${said}" → ${await screen()}`);
        times.push(at - heard[heard.length - 1]);
        await op.waitForTimeout(900);
        assert.equal(await screen(), want + ' ASV', said);
        assert.equal(pushes.length, 1, `"${said}": ${JSON.stringify(pushes)}`);
        assert.deepEqual(await cards(), [], 'not taken for a quotation: ' + said);
      }
      times.sort((a, b) => a - b);
      timings['spoken command → operator screen state, ms after its last word'] = { p50: times[times.length >> 1], max: times[times.length - 1] };
    });

    await check('quick commands add up in order: three in one breath, and three in a row', async () => {
      await reset('book=Romans&chapter=8&verse=28');
      await speak('next verse next verse next verse', { wordMs: 150 });
      await quiet();
      assert.equal(await screen(), 'Romans 8:31 KJV', JSON.stringify(pushes));
      await reset('book=Romans&chapter=8&verse=28');
      for (let i = 0; i < 3; i++) await speak('next verse', { wordMs: 60 });
      await quiet();
      assert.equal(await screen(), 'Romans 8:31 KJV', JSON.stringify(pushes));
      await speak('previous verse', { wordMs: 60 }); await speak('next verse', { wordMs: 60 }); await speak('previous verse', { wordMs: 60 });
      await quiet();
      assert.equal(await screen(), 'Romans 8:30 KJV', JSON.stringify(pushes));
      const nums = pushes.map(p => Number(p.ref.split(':')[1]));
      const after = pushes.length;
      await op.waitForTimeout(1500);
      assert.equal(pushes.length, after, 'no late burst');
      assert.ok(nums.length <= 6, JSON.stringify(nums));
    });

    await check('the operator pressed Next as the preacher said it: one step, not two', async () => {
      await reset('book=Romans&chapter=8&verse=28');
      await op.evaluate(() => __hear('next', false));
      await op.click('button:has-text("Next verse")');
      await op.waitForFunction(() => currentVerse.reference === 'Romans 8:29');
      await op.evaluate(() => __hear('next verse', true));
      await quiet();
      assert.equal(await screen(), 'Romans 8:29 KJV');
    });

    await check('talk about verses does not move the screen', async () => {
      await reset('book=Romans&chapter=8&verse=28');
      for (const t of ['as we will see in the next verse Paul explains', 'the next generation will rise', 'I will go back to Lagos next week', 'do not go to the next verse yet']) await speak(t, { wordMs: 90 });
      await quiet();
      assert.equal(await screen(), 'Romans 8:28 KJV', JSON.stringify(pushes));
    });

    await check('"in the American Standard": the verse on screen again, in that edition\'s own words', async () => {
      await reset('book=John&chapter=3&verse=16');
      const up = watch(() => currentVerse && currentVerse.translation === 'ASV');
      const { end } = await speak('can we have that in the American Standard Version', { wordMs: 120 });
      const at = await up;
      assert.ok(at, await screen());
      timings['spoken edition change, ms after the sentence was final'] = at - end;
      await op.waitForTimeout(300);
      assert.match(await onProjection(), /John 3:16.*\|.*should not perish, but have eternal life/);
    });

    await check('an edition asked for before the verse just named had gone up still applies to that verse', async () => {
      await reset();
      await op.evaluate(async () => {
        const now = Date.now();
        await detectScripture('turn with me to Isaiah 59:19', '', activeTranslation, sessionId, true, { utt: 'slow', via: 'whisper', heardAt: now + 5 });
        await detectScripture('can we have that in the American Standard Version', '', activeTranslation, sessionId, true, { via: 'captions', heardAt: now + 6 });
      });
      await op.waitForFunction(() => currentVerse && currentVerse.translation === 'ASV', null, { timeout: 4000 });
      assert.equal(await screen(), 'Isaiah 59:19 ASV');
    });

    await check('reading on aloud: the next verse comes up as the preacher gets to it', async () => {
      await reset('book=Mark&chapter=9&verse=9');
      await speak('and they kept that saying with themselves questioning one with another what the rising from the dead should mean', { wordMs: 120 });
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'Mark 9:10', null, { timeout: 4000 });
      await quiet();
      assert.deepEqual(pushes.map(p => p.ref), ['Mark 9:10']);
    });

    await check('stopping in mid-sentence: nothing said before goes up afterwards', async () => {
      await reset('book=Romans&chapter=8&verse=28');
      await speak('turn with me to John 3:16', { final: false, wordMs: 120 });
      await op.click('#listenBtn');
      await op.waitForTimeout(1500);
      assert.deepEqual(pushes, []);
      await op.click('#listenBtn'); await op.waitForFunction(() => isListening && window.__rec, null, { timeout: 8000 });
    });

    // ── the operator's override ──
    await check('"Show named verses automatically" off: the same speech only prepares; remembered after a reload', async () => {
      await reset('book=Romans&chapter=8&verse=28');
      await op.click('#autoProjectToggle');
      await speak('turn with me to John 3:16 for God so loved the world', { wordMs: 120 });
      await speak('next verse', { wordMs: 90 });
      await quiet();
      assert.deepEqual(pushes, []);
      const q = await cards();
      assert.ok(q.includes('John 3:16') && q.includes('Romans 8:29'), JSON.stringify(q));
      await op.reload(); await op.waitForFunction(() => typeof autoProject !== 'undefined' && translations.KJV);
      assert.equal(await op.evaluate(() => autoProject || document.getElementById('autoProjectToggle').checked), false);
      await op.click('#autoProjectToggle');
      await op.click('#listenBtn'); await op.waitForFunction(() => isListening && window.__rec, null, { timeout: 8000 });
    });

    // ── the projection ──
    await check('a projection page opened late or reconnected shows the current verse, not an older one', async () => {
      await reset();
      await speak('turn to Philippians 4:13 I can do all things', { wordMs: 110 });
      await quiet();
      const late = await ctx.newPage(); await late.setViewportSize({ width: 1920, height: 1080 });
      await late.goto(BASE + '/projection?overlay=1');
      await late.waitForFunction(() => /Philippians 4:13/.test(document.getElementById('ltRef').textContent), null, { timeout: 4000 });
      await scr.reload();
      await scr.waitForFunction(() => /Philippians 4:13/.test(document.getElementById('ltRef').textContent), null, { timeout: 4000 });
      assert.equal(await late.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgba(0, 0, 0, 0)', 'still transparent for vMix');
      await late.close();
    });

    await check('no page errors', async () => { assert.deepEqual(errs, []); });
  } catch (e) {
    failed++; console.log('FAIL setup: ' + e.stack);
  } finally {
    if (Object.keys(timings).length) console.log('timings (headless, this machine): ' + JSON.stringify(timings, null, 1));
    if (b) await b.close();
    srv.kill();
    fs.rmSync(data, { recursive: true, force: true });
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
  }
})();
