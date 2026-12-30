// Browser check: the live scripture workflow end to end (v1.12.2 handover).
// Through the real Operator page, projection page and server:
//  · with "Show named verses automatically" off (the operator's override),
//    voice detection never projects, and an older build's saved auto-push
//    preference is wiped and has no effect; named,
//    forged-"eligible", implied, story, cue, edition-request, AI-window and
//    stale results all only enter the review queue, observed at the HTTP
//    push layer and on the projection page; only the operator's Reference ·
//    10s / Show passage actions push;
//  · explicit, implied and story detections arrive as reviewable queue cards
//    with their passage text in the selected edition;
//  · reference-only display keeps the passage on the projection underneath;
//  · Next / Previous: rapid taps in both directions land where the taps add
//    up to, in order; a slow step never overwrites a newer operator choice;
//  · after the edition is changed, Next / Previous and queued cards use it;
//  · a story opens at its first verse, never as one huge block;
//  · local reference preparation stays under one second.
//
//   node test/browser/live-workflow.js   (or npm run test:browser)
const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(execFileSync(process.execPath, ['-e', "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString());
const BASE = 'http://localhost:' + PORT;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-live-workflow-'));
fs.mkdirSync(path.join(data, 'db')); fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
  DIVERSE_STATE_FILE: path.join(data, 'state.json'), OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '', VMIX_URL: '' }, stdio: 'ignore' });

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
    b = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const scr = await ctx.newPage();
    await scr.goto(BASE + '/projection'); await scr.waitForTimeout(400);
    const op = await ctx.newPage();
    const errs = []; op.on('pageerror', e => errs.push(e.message));
    // an older build stored auto-push as on: it must be wiped and have no effect
    await op.goto(BASE + '/operator');
    await op.evaluate(() => localStorage.setItem('diverse.autoPush', '1'));
    await op.reload(); await op.waitForTimeout(900);
    await op.evaluate(() => setAutoProject(false));   // the operator's override: everything waits in the queue
    await op.evaluate(async () => { await loadTranslations(); });

    // slow chosen /api/verse/step requests on demand
    let stepDelay = () => 0;
    const stepRequests = [];
    await op.route('**/api/verse/step?**', async route => {
      const url = decodeURIComponent(route.request().url());
      stepRequests.push(url);
      const d = stepDelay(url);
      if (d) await new Promise(r => setTimeout(r, d));
      try { await route.continue(); } catch (e) {}
    });
    const pushes = [];
    await op.exposeFunction('__pushed', ref => pushes.push(ref));
    await op.evaluate(() => {
      const orig = window.broadcast;
      window.broadcast = function(msg) { if (msg && msg.action === 'SHOW_VERSE') window.__pushed(msg.verse.reference + ' ' + msg.verse.translation); return orig.apply(this, arguments); };
    });
    const reset = async () => {
      stepDelay = () => 0; stepRequests.length = 0; pushes.length = 0;
      await op.evaluate(async () => {
        await fetch('/api/detect/reset', { method: 'POST' });   // a fresh listening session
        cancelPendingSteps();
        queue.length = 0; recentlyQueued = {}; handledInUtt = {}; cuesDone = {}; spokenInUtt = {}; renderQueue();
        if (verseResponseCache) verseResponseCache.clear();
        setTranslation('KJV', false);
        document.getElementById('alertContainer').innerHTML = '';
        await clearScreen();
        lastScreenChange = 0;
      });
      await op.waitForTimeout(150);
      pushes.length = 0;
    };
    const screen = () => op.evaluate(() => currentVerse ? currentVerse.reference + ' ' + currentVerse.translation : null);
    const projection = () => scr.evaluate(() => {
      const t = id => (document.getElementById(id) || {}).textContent || '';
      return { lt: t('ltRef'), ltText: t('ltText'), note: t('refNote'), ltShown: document.getElementById('lowerThird').classList.contains('show'),
        noteShown: document.getElementById('refNote').classList.contains('show') };
    });
    // operator puts a verse on air the review-first way: look it up, then Show passage on its card
    const showVerse = async ref => {
      await op.evaluate(() => { queue.length = 0; recentlyQueued = {}; renderQueue(); });
      await op.fill('#quickRef', ref); await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => queue.length > 0, null, { timeout: 4000 });
      await op.click('#queueContainer .queue-item:first-child button:has-text("Show passage")');
      await op.waitForTimeout(250);
      await op.evaluate(() => { queue.length = 0; recentlyQueued = {}; renderQueue(); });
      pushes.length = 0;
    };
    const say = (text, utt) => op.evaluate(([t, u]) => { isListening = true; return detectScripture(t, '', activeTranslation, sessionId, true, { utt: u, via: 'captions' }); }, [text, utt]);
    let utt = 7000;

    // every push the page sends to the server, as it goes over HTTP
    const httpPushes = [];
    op.on('request', req => {
      if (req.method() !== 'POST' || !/\/api\/push$/.test(new URL(req.url()).pathname)) return;
      try { const b = JSON.parse(req.postData() || '{}'); if (b.action === 'SHOW_VERSE' || b.action === 'SHOW_REFERENCE') httpPushes.push(b.action + ' ' + (b.verse ? b.verse.reference : b.reference)); } catch (e) {}
    });
    const projected = () => scr.evaluate(() => ({ lt: (document.getElementById('ltRef') || {}).textContent || '', note: document.getElementById('refNote').classList.contains('show') ? document.getElementById('refNote').textContent : '' }));
    // speech must leave the screen exactly as it was: nothing over HTTP, nothing on the projection
    const noProjection = async (label, before) => {
      await op.waitForTimeout(600);
      assert.deepEqual(httpPushes, [], label + ': pushed ' + JSON.stringify(httpPushes));
      assert.deepEqual(await projected(), before, label + ': projection changed');
    };

    await check('the older auto-push setting is gone: no control, no state, saved preference wiped', async () => {
      const st = await op.evaluate(() => ({ state: typeof autoPush, gate: typeof mayAutoPush, box: !!document.getElementById('autoPushToggle'),
        label: /auto-push/i.test(document.body.innerText), pref: localStorage.getItem('diverse.autoPush') }));
      assert.deepEqual(st, { state: 'undefined', gate: 'undefined', box: false, label: false, pref: null }, JSON.stringify(st));
    });

    await check('automatic display defaults on for a fresh Operator', async () => {
      const st = await op.evaluate(() => ({ enabled: autoProject, checked: document.getElementById('autoProjectToggle').checked }));
      assert.deepEqual(st, { enabled: true, checked: true }, JSON.stringify(st));
    });

    await check('automatic display on: a named verse and spoken edition change re-display on screen', async () => {
      try {
        await reset();
        await showVerse('Psalms 23:1');
        await op.evaluate(() => setAutoProject(true));
        httpPushes.length = 0;
        pushes.length = 0;

        await say('please turn with me to John 3:16', utt++);
        await op.waitForFunction(() => currentVerse && currentVerse.reference === 'John 3:16', null, { timeout: 4000 });
        await scr.waitForFunction(() => /John 3:16/.test(document.getElementById('ltRef').textContent), null, { timeout: 4000 });
        assert.equal(await screen(), 'John 3:16 KJV', 'an explicit, verified named reference is shown');
        assert.match((await projected()).lt, /John 3:16/, 'the audience projection receives the named verse');

        httpPushes.length = 0;
        await say('can we have that in the American Standard Version', utt++);
        await op.waitForFunction(() => currentVerse && currentVerse.reference === 'John 3:16' && currentVerse.translation === 'ASV', null, { timeout: 4000 });
        await scr.waitForFunction(() => /John 3:16/.test(document.getElementById('ltRef').textContent), null, { timeout: 4000 });
        assert.equal(await screen(), 'John 3:16 ASV', 'the spoken edition change re-displays the passage in ASV');
        assert.match((await projected()).lt, /John 3:16/, 'the audience projection retains the same reference');
        assert.ok(httpPushes.some(p => p === 'SHOW_VERSE John 3:16'), 'the edition change reaches the projection through the push API');
      } finally {
        await op.evaluate(() => setAutoProject(false));
      }
    });

    await check('automatic display off: voice never projects: named, forged-eligible, implied, story, cue, edition, AI window and stale results only queue', async () => {
      await reset();
      // with something on air (the case that matters during a service)
      await showVerse('Psalms 23:1');
      await op.waitForTimeout(300);
      httpPushes.length = 0;
      const before = await projected();
      assert.match(before.lt, /Psalms 23:1/);
      const queued = r => op.evaluate(x => queue.some(q => q.reference === x), r);
      // 1. a single reference named outright in final, current speech
      await say('please turn with me to John 3:16', utt++);
      await noProjection('named reference', before);
      assert.ok(await queued('John 3:16'), 'named reference queued');
      // 2. a hand-made detection claiming every old auto-push condition
      const rom = await (await fetch(BASE + '/api/verse?book=Romans&chapter=8&verse=28&translation=KJV')).json();
      await op.evaluate(async ([v, u]) => handleDetection({ type: 'explicit', verseData: v, confidence: 1, source: 'parser', intent: 'cited', autoPushEligible: true, verification: 'verified' },
        { utt: u, via: 'captions', heardAt: Date.now() }), [rom, utt++]);
      await noProjection('forged eligible detection', before);
      assert.ok(await queued('Romans 8:28'), 'forged detection queued');
      // 3. the interim caption then the final sentence of the same utterance
      const u3 = utt++;
      await op.evaluate(u => detectScripture('turn to Ephesians 2:8', '', activeTranslation, sessionId, true, { interim: true, utt: u }), u3);
      await op.evaluate(u => detectScripture('turn to Ephesians 2:8', '', activeTranslation, sessionId, true, { utt: u, via: 'captions' }), u3);
      await noProjection('interim then final', before);
      assert.ok(await queued('Ephesians 2:8'));
      // 4. an implied quotation
      await say('the Lord is my shepherd I shall not want', utt++);
      await noProjection('implied quotation', before);
      // 5. a Bible story (a different one from the later story checks: the server tells each story once a while)
      await say('David took a stone and slung it and struck the Philistine Goliath in his forehead', utt++);
      await noProjection('Bible story', before);
      assert.ok(await op.evaluate(() => queue.some(q => q.type === 'story')), 'story queued');
      // 6. spoken navigation cues
      for (const cue of ['next verse', 'go to verse 4', 'read that again']) {
        await op.evaluate(async ([text, u]) => {
          const cur = { book: currentVerse.book, chapter: currentVerse.chapter, verse: currentVerse.verse, translation: baseTranslation(currentVerse.translation) };
          const d = await fetch('/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, activeTranslation, fast: true, current: cur, cues: true, via: 'captions' }) }).then(r => r.json());
          await handleDetection(d, { utt: u, heardAt: Date.now() - 500 });
        }, [cue, utt++]);
        await noProjection('spoken cue "' + cue + '"', before);
      }
      assert.ok(await queued('Psalms 23:2'), '"next verse" target prepared');
      // 7. a spoken edition request
      await say('can we have that in the American Standard Version', utt++);
      await op.waitForFunction(() => queue.some(q => q.source === 'translation' && q.translation === 'ASV'), null, { timeout: 4000 });
      await noProjection('spoken edition request', before);
      // 8. the rolling AI window
      await op.evaluate(async () => { aiBuffer = ['turn with me to Hebrews 11:1']; aiFresh = aiBuffer.slice(); aiBusy = false; aiLastSent = 0; await sendAI(sessionId); });
      await noProjection('AI window', before);
      // 9. a late result about words heard before the screen last changed
      await op.evaluate(async () => {
        const d = await fetch('/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'turn to Isaiah 40:31', fast: true }) }).then(r => r.json());
        await handleDetection(Object.assign({}, d, { stale: true }), { heardAt: Date.now() - 30000 });
      });
      await noProjection('stale result', before);
      assert.equal(await screen(), 'Psalms 23:1 KJV', 'Now Playing unchanged');
    });

    await check('only explicit operator actions project: Reference · 10s pushes a reference, Show passage pushes the passage', async () => {
      httpPushes.length = 0;
      // bring each card to the top (selecting it as the operator would), then use its own button
      const toTop = r => op.evaluate(x => { const i = queue.findIndex(q => q.reference === x); const [c] = queue.splice(i, 1); queue.unshift(c); selectedIndex = 0; renderQueue(); }, r);
      await toTop('John 3:16');
      await op.click('#queueContainer .queue-item:first-child button:has-text("Reference")');
      await op.waitForTimeout(400);
      assert.deepEqual(httpPushes, ['SHOW_REFERENCE John 3:16'], JSON.stringify(httpPushes));
      await toTop('Romans 8:28');
      await op.click('#queueContainer .queue-item:first-child button:has-text("Show passage")');
      await op.waitForTimeout(400);
      assert.deepEqual(httpPushes, ['SHOW_REFERENCE John 3:16', 'SHOW_VERSE Romans 8:28'], JSON.stringify(httpPushes));
      assert.match((await projected()).lt, /Romans 8:28/);
    });

    await check('automatic display off, nothing on air: voice detection leaves the projection empty', async () => {
      await reset();
      httpPushes.length = 0;
      const before = await projected();
      await say('turn with me to Philippians 4:13', utt++);
      await say('the Lord is my shepherd I shall not want', utt++);
      await noProjection('empty screen', before);
      assert.equal(await screen(), null);
    });

    await check('an explicit spoken reference is prepared with its passage, not projected', async () => {
      await reset();
      const t0 = Date.now();
      await say('please turn with me to Romans 8:28', utt++);
      await op.waitForFunction(() => queue.some(q => q.reference === 'Romans 8:28'), null, { timeout: 3000 });
      timings['voice.explicit.prepareMs'] = Date.now() - t0;
      const card = await op.evaluate(() => queue.find(q => q.reference === 'Romans 8:28'));
      assert.equal(card.translation, 'KJV');
      assert.match(card.text, /all things work together for good/i);
      assert.equal(await screen(), null);
      assert.deepEqual(pushes, []);
      assert.ok(timings['voice.explicit.prepareMs'] < 1000, 'local preparation took ' + timings['voice.explicit.prepareMs'] + ' ms');
    });

    await check('an explicit spoken reference uses the selected edition (ASV)', async () => {
      await reset();
      await op.evaluate(() => setTranslation('ASV', false));
      await say('turn with me to John 3:16', utt++);
      await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:16'), null, { timeout: 3000 });
      const card = await op.evaluate(() => queue.find(q => q.reference === 'John 3:16'));
      assert.equal(card.translation, 'ASV', JSON.stringify(card));
      assert.match(card.text, /only begotten Son/i);
      assert.deepEqual(pushes, []);
    });

    await check('an implied quotation is prepared as a suggestion, not projected', async () => {
      await reset();
      await say('the Lord is my shepherd I shall not want', utt++);
      await op.waitForFunction(() => queue.some(q => /^Psalms 23:1/.test(q.reference)), null, { timeout: 4000 });
      const card = await op.evaluate(() => queue.find(q => /^Psalms 23:1/.test(q.reference)));
      assert.match(card.text, /shepherd/i);
      assert.equal(await screen(), null);
      assert.deepEqual(pushes, []);
    });

    await check('a Bible story is prepared with a full preview in the selected edition, not projected', async () => {
      await reset();
      await say('Abraham took the knife to sacrifice Isaac his son on the mountain', utt++);
      await op.waitForFunction(() => queue.some(q => q.type === 'story' && q.previewText), null, { timeout: 4000 });
      const card = await op.evaluate(() => queue.find(q => q.type === 'story'));
      assert.match(card.reference, /Genesis 22/);
      assert.equal(card.previewTranslation, 'KJV');
      assert.equal(await screen(), null);
      assert.deepEqual(pushes, []);
    });

    await check('a story opens at its first verse in the selected edition, never as one block', async () => {
      await op.evaluate(() => setTranslation('ASV', false));
      await op.waitForFunction(() => queue.some(q => q.type === 'story' && q.previewTranslation === 'ASV'), null, { timeout: 4000 });
      const idx = await op.evaluate(() => queue.findIndex(q => q.type === 'story'));
      await op.click(`#queueContainer .queue-item:nth-child(${idx + 1}) button:has-text("Open from start")`);
      await op.waitForTimeout(400);
      assert.equal(await screen(), 'Genesis 22:1 ASV');
      await op.click('button:has-text("Next verse")');
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'Genesis 22:2', null, { timeout: 3000 });
      assert.equal(await screen(), 'Genesis 22:2 ASV');
    });

    await check('reference-only display shows the reference and keeps the passage underneath', async () => {
      await reset();
      await showVerse('John 3:16');
      await op.fill('#quickRef', 'rom 8 28'); await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => queue.length > 0, null, { timeout: 4000 });
      await op.click('#queueContainer .queue-item:first-child button:has-text("Reference")');
      await op.waitForTimeout(500);
      const p = await projection();
      assert.ok(p.noteShown && /Romans 8:28/.test(p.note), JSON.stringify(p));
      assert.ok(p.ltShown && /John 3:16/.test(p.lt), 'passage still on the projection: ' + JSON.stringify(p));
      assert.deepEqual(pushes, [], 'no SHOW_VERSE for a reference: ' + JSON.stringify(pushes));
    });

    await check('Next / Previous: one step each way', async () => {
      await reset();
      await showVerse('John 3:16');
      await op.click('button:has-text("Next verse")');
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'John 3:17', null, { timeout: 3000 });
      await op.click('button:has-text("Previous verse")');
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'John 3:16', null, { timeout: 3000 });
      assert.deepEqual(pushes, ['John 3:17 KJV', 'John 3:16 KJV']);
    });

    await check('rapid mixed taps during slow steps: +3 −1 +2 lands on John 3:20, in order, no backlog', async () => {
      await reset();
      await showVerse('John 3:16');
      stepDelay = () => 350;
      await op.evaluate(() => {
        stepVerse('next', 'verse'); stepVerse('next', 'verse'); stepVerse('next', 'verse');
        setTimeout(() => stepVerse('prev', 'verse'), 120);
        setTimeout(() => { stepVerse('next', 'verse'); stepVerse('next', 'verse'); }, 240);
      });
      await op.waitForFunction(() => !stepWorkerRunning && !stepPending.length, null, { timeout: 8000 });
      await op.waitForTimeout(200);
      assert.equal(await screen(), 'John 3:20 KJV', 'pushes: ' + JSON.stringify(pushes));
      const nums = pushes.map(p => Number(p.match(/3:(\d+)/)[1]));
      assert.deepEqual(nums, [19, 18, 20], 'each burst applied once, in tap order: ' + JSON.stringify(pushes));
      assert.equal(pushes.length, 3, 'three screen changes for six taps, not a backlog: ' + JSON.stringify(pushes));
      assert.ok(stepRequests.some(u => /count=3/.test(u)) && stepRequests.some(u => /count=2/.test(u)), 'same-direction bursts coalesced into one request each: ' + JSON.stringify(stepRequests));
    });

    await check('a slow Next never overwrites a newer verse the operator put up', async () => {
      await reset();
      await showVerse('John 3:16');
      stepDelay = () => 900;
      await op.evaluate(() => stepVerse('next', 'verse'));
      await op.waitForTimeout(150);
      stepDelay = () => 0;
      await showVerse('Romans 8:28');
      await op.waitForTimeout(1200);
      assert.equal(await screen(), 'Romans 8:28 KJV');
    });

    await check('after an edition change, Next / Previous step in the selected edition', async () => {
      await reset();
      await showVerse('John 3:16');
      await op.evaluate(() => setTranslation('ASV', false));
      await op.click('button:has-text("Next verse")');
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'John 3:17', null, { timeout: 3000 });
      assert.equal(await screen(), 'John 3:17 ASV');
      assert.ok(stepRequests.some(u => /translation=ASV/.test(u)), JSON.stringify(stepRequests));
    });

    await check('queued cards are re-prepared in the newly selected edition before review', async () => {
      await reset();
      await op.fill('#quickRef', 'jn 3:16'); await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:16' && q.translation === 'KJV'), null, { timeout: 4000 });
      await op.evaluate(() => setTranslation('YLT', false));
      await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:16' && q.translation === 'YLT'), null, { timeout: 3000 });
      const card = await op.evaluate(() => queue.find(q => q.reference === 'John 3:16'));
      assert.doesNotMatch(card.text, /only begotten Son, that whosoever believeth in him should not perish, but have everlasting life/, 'text is YLT, not KJV');
      await op.click('#queueContainer .queue-item:first-child button:has-text("Show passage")');
      await op.waitForTimeout(300);
      assert.equal(await screen(), 'John 3:16 YLT');
    });

    await check('re-preparing a card that is on air never relabels what is on screen', async () => {
      await reset();
      await op.fill('#quickRef', 'jn 3:17'); await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:17'), null, { timeout: 4000 });
      await op.click('#queueContainer .queue-item:first-child button:has-text("Show passage")');
      await op.waitForTimeout(300);
      await op.evaluate(() => setTranslation('YLT', false));
      await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:17' && q.translation === 'YLT'), null, { timeout: 3000 });
      assert.equal(await screen(), 'John 3:17 KJV', 'Now Playing still matches the projection');
      assert.match(await op.textContent('#nowPlaying'), /KJV/);
      assert.deepEqual(pushes, ['John 3:17 KJV']);
    });

    await check('local manual reference preparation stays under one second', async () => {
      await reset();
      const samples = [];
      for (const ref of ['gen 1 1', 'ps 23 1', 'rom 12 2', 'heb 11 1', 'jn 14 6']) {
        const t0 = Date.now();
        await op.fill('#quickRef', ref); await op.press('#quickRef', 'Enter');
        await op.waitForFunction(() => document.getElementById('quickRef').value === '', null, { timeout: 4000 });
        samples.push(Date.now() - t0);
      }
      timings['manual.prepareMs'] = samples;
      assert.ok(Math.max(...samples) < 1000, JSON.stringify(samples));
    });

    await check('no page errors', async () => { assert.deepEqual(errs, []); });
  } catch (e) {
    failed++; console.log('FAIL setup: ' + e.message);
  } finally {
    if (Object.keys(timings).length) console.log('timings (headless, same machine): ' + JSON.stringify(timings));
    if (b) await b.close();
    srv.kill();
    fs.rmSync(data, { recursive: true, force: true });
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
  }
})();
