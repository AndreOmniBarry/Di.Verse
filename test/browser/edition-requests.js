// Browser check: a spoken edition request ("read that in the ASV") is never
// redirected by a stale or conflicting recognition (v1.12.2). Each case hands
// the real /api/detect answers to the Operator page's handleDetection with
// chosen timing (heardAt, Whisper recheck, audioFrom), then checks which
// passage, if any, was prepared in the new edition, the active edition, and
// that nothing was projected:
//  1. a request heard before the operator changed the screen is ignored;
//  2. a Whisper re-hearing that names a different edition than the captions
//     did is ignored;
//  3. an older request answered after a newer one is ignored;
//  4. Whisper mishearing the reference the captions caught (59:9 for 59:19)
//     does not become what the request applies to;
//  5. a reference named after the request was said is not its target;
//  6. a reference heard before the operator changed the screen is not its target;
//  7. the operator changing the screen while the edition loads: nothing is
//     prepared for the old screen (on-screen and queued-reference paths).
//
//   node test/browser/edition-requests.js   (or npm run test:browser)
const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(execFileSync(process.execPath, ['-e', "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString());
const BASE = 'http://localhost:' + PORT;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-edition-requests-'));
fs.mkdirSync(path.join(data, 'db')); fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
  DIVERSE_STATE_FILE: path.join(data, 'state.json'), OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '', VMIX_URL: '' }, stdio: 'ignore' });

const ASV = 'read that in the American Standard Version';
const YLT = "give it to me in Young's Literal Translation";
const BBE = 'in the Bible in Basic English please';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n').join('\n     ')); }
}

(async () => {
  let b;
  try {
    let up = false;
    for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(BASE + '/api/version')).ok; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    if (!up) throw new Error('Di.Verse did not start');
    b = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const scr = await ctx.newPage(); await scr.goto(BASE + '/projection');
    const op = await ctx.newPage();
    const errs = []; op.on('pageerror', e => errs.push(e.message));
    await op.goto(BASE + '/operator');
    await op.waitForFunction(() => typeof ws !== 'undefined' && ws && ws.readyState === 1);
    await op.evaluate(async () => {
      setAutoProject(false);   // the operator's override: requests are prepared (live-intelligence.js: shown)
      await loadTranslations();
      window.__shows = [];
      const real = broadcast;
      window.broadcast = function(p) { if (p && p.action === 'SHOW_VERSE') window.__shows.push(p.verse.reference + ' ' + p.verse.translation); return real.apply(this, arguments); };
      // helpers the cases share
      window.__det = (text, current) => fetch('/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, activeTranslation, fast: true, via: 'captions', current }) }).then(r => r.json());
      window.__onAir = async ref => {   // the operator projects ref (review-first: queue card → Full passage)
        const m = ref.match(/^(.+) (\d+):(\d+)$/);
        const v = await fetchVerseFast('/api/verse?book=' + encodeURIComponent(m[1]) + '&chapter=' + m[2] + '&verse=' + m[3], activeTranslation);
        addToQueue(Object.assign({}, v, { type: 'manual', confidence: 1 }));
        await pushQueuePassage(0);
      };
    });
    // a clean starting point: KJV, John 3:16 on air (unless onAir is null), the screen
    // last changed a minute ago, no earlier request or named reference, 0 pushes counted
    const start = (onAir = 'John 3:16', screenAgoMs = 60000) => op.evaluate(async ([onAir, screenAgoMs]) => {
      await fetch('/api/detect/reset', { method: 'POST' });
      setTranslation('KJV', false);
      if (onAir) await __onAir(onAir); else await clearScreen();
      queue.length = 0; recentlyQueued = {}; handledInUtt = {}; spokenInUtt = {}; cuesDone = {}; renderQueue();
      pendingSpoken = null; lastEditionRequest = null;
      lastScreenChange = Date.now() - screenAgoMs;
      window.__shows = [];
      document.getElementById('transcriptionFeed').innerHTML = '';
    }, [onAir, screenAgoMs]);
    // the real detection answer for text, handled as heard ageMs ago with extra meta
    const hear = (text, ageMs, meta = {}) => op.evaluate(async ([text, ageMs, meta]) => {
      const d = await __det(text);
      const m = Object.assign({ heardAt: Date.now() - ageMs }, meta);
      if (m.audioFromAgo != null) { m.audioFrom = Date.now() - m.audioFromAgo; delete m.audioFromAgo; }
      await handleDetection(d, m);
      return d.type + (d.new_translation ? ':' + d.new_translation : d.verseData ? ':' + d.verseData.reference : '');
    }, [text, ageMs, meta]);
    const settle = () => op.waitForFunction(() => !switchingTo, null, { timeout: 15000 });
    const state = () => op.evaluate(() => ({
      edition: activeTranslation,
      prepared: queue.filter(q => q.source === 'translation').map(q => q.reference + ' ' + q.translation),
      screen: currentVerse ? currentVerse.reference + ' ' + currentVerse.translation : null,
      shows: window.__shows.slice(),
      notes: [...document.querySelectorAll('#transcriptionFeed .sys')].map(e => e.textContent).join(' | ')
    }));

    await check('1. a request heard before the operator changed the screen is ignored', async () => {
      await start('John 3:16', 0);   // the operator put John 3:16 up just now
      assert.strictEqual(await hear(ASV, 3000), 'translation_change:ASV');
      await settle();
      const s = await state();
      assert.strictEqual(s.edition, 'KJV', JSON.stringify(s));
      assert.deepStrictEqual(s.prepared, []);
      assert.ok(/request ignored — the screen changed after it was said/.test(s.notes), s.notes);
      assert.deepStrictEqual(s.shows, []);
    });

    await check('2. a Whisper re-hearing naming a different edition than the captions is ignored', async () => {
      await start();
      await hear(ASV, 1500, { via: 'captions' });
      await settle();
      assert.deepStrictEqual((await state()).prepared, ['John 3:16 ASV']);
      // Whisper re-hears the same words (audio from 3 s ago) as YLT
      assert.strictEqual(await hear(YLT, 500, { recheck: true, audioFromAgo: 3000 }), 'translation_change:YLT');
      await settle();
      const s = await state();
      assert.strictEqual(s.edition, 'ASV', JSON.stringify(s));
      assert.deepStrictEqual(s.prepared, ['John 3:16 ASV'], 'no YLT card');
      assert.ok(/Whisper re-heard the same words as YLT, the captions heard ASV/.test(s.notes), s.notes);
      assert.deepStrictEqual(s.shows, []);
      // a genuinely new request later (not a re-hearing of those words) still works
      await hear(BBE, 100, { via: 'captions' });
      await settle();
      assert.strictEqual((await state()).edition, 'BBE');
    });

    await check('3. an older request answered after a newer one is ignored', async () => {
      await start();
      await hear(BBE, 500);
      await settle();
      await hear(YLT, 2500);   // said before BBE, its answer arrived late
      await settle();
      const s = await state();
      assert.strictEqual(s.edition, 'BBE', JSON.stringify(s));
      assert.deepStrictEqual(s.prepared, ['John 3:16 BBE']);
      assert.ok(/newer edition request \(BBE\)/.test(s.notes), s.notes);
      assert.deepStrictEqual(s.shows, []);
    });

    await check('4. Whisper mishearing the captioned reference does not redirect the request', async () => {
      await start(null);
      assert.strictEqual(await hear('turn with me to Isaiah 59:19', 2000, { utt: 'c1', via: 'captions' }), 'explicit:Isaiah 59:19');
      assert.strictEqual(await hear('Isaiah 59 verse 9', 1200, { utt: 'w1', via: 'whisper', recheck: true, audioFromAgo: 2500 }), 'explicit:Isaiah 59:9');
      await hear(ASV, 500);
      await settle();
      const s = await state();
      assert.deepStrictEqual(s.prepared, ['Isaiah 59:19 ASV'], JSON.stringify(s));
      assert.strictEqual(s.edition, 'ASV');
      assert.strictEqual(s.screen, null, 'nothing projected');
      assert.deepStrictEqual(s.shows, []);
    });

    await check('5. a reference named after the request was said is not its target', async () => {
      await start();
      await hear('turn with me to Romans 8:28', 300, { utt: 'c2' });   // named after the request below
      await hear(ASV, 2000);
      await settle();
      const s = await state();
      assert.deepStrictEqual(s.prepared, ['John 3:16 ASV'], 'the request was about the verse on screen: ' + JSON.stringify(s));
      assert.deepStrictEqual(s.shows, []);
    });

    await check('6. a reference heard before the operator changed the screen is not the target', async () => {
      await start('John 3:16', 0);
      await hear('turn with me to Romans 8:28', 3000, { utt: 'c3' });   // about the old screen
      await hear(ASV, 0);
      await settle();
      const s = await state();
      assert.deepStrictEqual(s.prepared, ['John 3:16 ASV'], JSON.stringify(s));
      assert.deepStrictEqual(s.shows, []);
    });

    await check('7a. the operator changes the screen while the edition loads: nothing prepared for the old verse', async () => {
      await start();
      await op.route('**/api/verse?**translation=ASV**', async r => { await new Promise(x => setTimeout(x, 1500)); try { await r.continue(); } catch (e) {} });
      await op.evaluate(async t => { const d = await __det(t); handleDetection(d, { heardAt: Date.now() - 200 }); }, ASV);
      await op.waitForFunction(() => switchingTo === 'ASV');
      await op.evaluate(() => __onAir('Psalm 23:1'));
      await settle();
      const s = await state();
      assert.deepStrictEqual(s.prepared, [], JSON.stringify(s));
      assert.strictEqual(s.screen, 'Psalms 23:1 KJV', 'the operator\'s choice stays on air');
      assert.strictEqual(s.edition, 'ASV', 'the edition applies from the next verse');
      assert.deepStrictEqual(s.shows, ['Psalms 23:1 KJV'], 'only the operator pushed');
      await op.unroute('**/api/verse?**translation=ASV**');
    });

    await check('7b. ...and the same for a reference waiting in the queue', async () => {
      await start();
      await hear('turn with me to Romans 8:28', 800, { utt: 'c4' });
      await op.route('**/api/verse?**translation=ASV**', async r => { await new Promise(x => setTimeout(x, 1500)); try { await r.continue(); } catch (e) {} });
      await op.evaluate(async t => { const d = await __det(t); handleDetection(d, { heardAt: Date.now() - 200 }); }, ASV);
      await op.waitForFunction(() => switchingTo === 'ASV');
      await op.evaluate(() => __onAir('Psalm 23:1'));
      await settle();
      const s = await state();
      assert.deepStrictEqual(s.prepared, [], JSON.stringify(s));
      assert.strictEqual(s.screen, 'Psalms 23:1 KJV');
      assert.deepStrictEqual(s.shows, ['Psalms 23:1 KJV']);
      await op.unroute('**/api/verse?**translation=ASV**');
    });

    await check('no page errors', async () => { assert.deepStrictEqual(errs, []); });
  } catch (e) { failed++; console.log('FAIL setup\n     ' + e.message); }
  finally {
    if (b) await b.close();
    srv.kill();
    try { fs.rmSync(data, { recursive: true, force: true }); } catch (e) {}
  }
  console.log(failed ? '\n' + failed + ' check(s) failed' : '\nall edition-request checks passed');
  process.exit(failed ? 1 : 0);
})();
