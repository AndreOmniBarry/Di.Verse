// Browser check: manual lookup (the Operator's quick reference box), P1 of
// the v1.12.1 reliability programme. Through the real page and server:
//  · Enter and Show call the same single submission routine;
//  · one submission → exactly one lookup, however often Enter/Show is pressed
//    while it is in flight; an immediate, visible pending state;
//  · a newer submission supersedes an older one: the older answer never
//    reaches the screen;
//  · the typed text stays until a result is accepted;
//  · invalid input, a verse that doesn't exist, an unavailable edition, a
//    timeout and a network failure each give immediate visible feedback;
//  · the supported reference forms (exo 14:14, Exodus 14:14, EXO 14:14,
//    ranges, numbered books, chapter only);
//  · stage timings: submit → HTTP → rendered → pushed → painted.
//
//   node test/browser/manual-lookup.js   (or npm run test:browser)
const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(execFileSync(process.execPath, ['-e', "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString());
const BASE = 'http://localhost:' + PORT;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-manual-lookup-'));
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
    const scr = await b.newPage();
    await scr.goto(BASE + '/projection'); await scr.waitForTimeout(400);
    const op = await b.newPage({ viewport: { width: 1440, height: 900 } });
    const errs = []; op.on('pageerror', e => errs.push(e.message));
    await op.goto(BASE + '/operator'); await op.waitForTimeout(900);

    // every /api/verse request the page makes, optionally slowed, failed or held
    const verseRequests = [];
    let behaviour = null;   // (url) => 'abort' | 'hang' | number (delay ms) | null
    let searchDelay = 0;
    const searchRequests = [];
    await op.route('**/api/search?**', async route => {
      searchRequests.push(route.request().url());
      if (searchDelay) await new Promise(resolve => setTimeout(resolve, searchDelay));
      try { await route.continue(); } catch (e) {}
    });
    await op.route('**/api/verse?**', async route => {
      const url = route.request().url();
      verseRequests.push(url);
      const how = behaviour ? behaviour(url) : null;
      if (how === 'abort') return route.abort('failed');
      if (how === 'hang') return;   // never answered: the page must time out by itself
      if (typeof how === 'number') await new Promise(r => setTimeout(r, how));
      try { await route.continue(); } catch (e) {}
    });
    const pushes = [];
    await op.exposeFunction('__pushed', ref => pushes.push(ref));
    await op.evaluate(() => {
      const orig = window.broadcast;
      window.broadcast = function(msg) { if (msg && msg.action === 'SHOW_VERSE') window.__pushed(msg.verse.reference); return orig.apply(this, arguments); };
    });
    const reset = async () => {
      behaviour = null; verseRequests.length = 0; pushes.length = 0;
      await op.evaluate(() => {
        if (manualSearch.inFlight && manualSearch.inFlight.controller) manualSearch.inFlight.controller.abort();
        manualSearch.inFlight = null;
        manualSearchSequence++;
        if (lookupInFlight && lookupInFlight.controller) lookupInFlight.controller.abort();
        lookupInFlight = null;
        lookupSeq++;
        lookupRetryAttemptKey = null;
        if (verseResponseCache) verseResponseCache.clear();
        queue.length = 0; recentlyQueued = {}; renderQueue();
        setTranslation('KJV', false);
        document.getElementById('bookInput').value = '';
        document.getElementById('chapterInput').value = '';
        document.getElementById('verseInput').value = '';
        document.getElementById('alertContainer').innerHTML = '';
        document.getElementById('quickRef').value = '';
        lookupBusy(false);
        showView('live');
        clearScreen();   // each check starts with nothing on air
      });
      await op.waitForTimeout(100);
    };
    const state = () => op.evaluate(() => ({
      screen: currentVerse ? currentVerse.reference + ' ' + currentVerse.translation : null,
      box: document.getElementById('quickRef').value,
      alerts: [...document.querySelectorAll('#alertContainer .a-msg')].map(e => e.textContent),
      notes: [...document.querySelectorAll('#transcriptionFeed .sys')].map(e => e.textContent).slice(-3),
      queue: queue.map(q => q.reference),
    }));
    const showButton = 'button[onclick="quickGo()"]';
    // v1.12.1+: every manual lookup is review-first. The result is prepared as
    // a queue card and only the operator's explicit queue action changes air.
    const approveTop = async () => {
      await op.click('#queueContainer .queue-item:first-child button:has-text("Show passage")');
      await op.waitForTimeout(150);
    };
    const lookupsFor = frag => verseRequests.filter(u => decodeURIComponent(u).includes(frag)).length;

    await check('Enter and Show call the same submission routine (no second Enter listener)', async () => {
      const src = fs.readFileSync(path.join(ROOT, 'public', 'operator', 'index.html'), 'utf8');
      assert.equal((src.match(/getElementById\('quickRef'\)\.addEventListener\('keydown'/g) || []).length, 1, 'one keydown listener on the box');
      assert.ok(/onclick="quickGo\(\)"/.test(src), 'Show calls quickGo');
    });

    await check('one lookup per submission: Enter ×3 and Show ×2 while in flight → one request, one push', async () => {
      await reset();
      behaviour = () => 700;
      await op.fill('#quickRef', 'exo 14:14');
      await op.press('#quickRef', 'Enter');
      await op.press('#quickRef', 'Enter');
      await op.press('#quickRef', 'Enter');
      await op.click(showButton, { force: true }).catch(() => {});
      await op.click(showButton, { force: true }).catch(() => {});
      await op.waitForTimeout(1600);
      const s = await state();
      assert.equal(lookupsFor('book=exo'), 1, 'requests: ' + JSON.stringify(verseRequests));
      assert.deepEqual(pushes, [], 'a lookup never projects by itself: ' + JSON.stringify(pushes));
      assert.equal(s.screen, null, JSON.stringify(s));
      assert.deepEqual(s.queue, ['Exodus 14:14'], 'one prepared card: ' + JSON.stringify(s));
      assert.equal(s.box, '', 'cleared once the result was accepted');
      await approveTop();
      assert.deepEqual(pushes, ['Exodus 14:14'], JSON.stringify(pushes));
      assert.equal((await state()).screen, 'Exodus 14:14 KJV');
    });

    await check('the book/chapter/verse form: Enter ×3 while in flight → one request', async () => {
      await reset();
      await op.evaluate(() => showView('scripture'));
      behaviour = () => 600;
      await op.evaluate(() => { document.getElementById('bookInput').value = 'Exodus'; document.getElementById('chapterInput').value = '14'; document.getElementById('verseInput').value = '14'; });
      // the form sits in a collapsed panel by default: the key events go straight to its field
      await op.evaluate(() => { const el = document.getElementById('verseInput'); for (let i = 0; i < 3; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
      await op.waitForTimeout(1200);
      assert.equal(lookupsFor('book=Exodus'), 1, 'requests: ' + JSON.stringify(verseRequests));
      assert.ok((await state()).queue.includes('Exodus 14:14'));
    });

    await check('manual book/chapter/verse form returns the selected translation, not KJV', async () => {
      await reset();
      await op.evaluate(() => showView('scripture'));
      await op.evaluate(async () => {
        await loadTranslations();
        if (!translations.ASV || !translations.ASV.available) throw new Error('ASV must be installed for this test');
        setTranslation('ASV', false);
        document.getElementById('bookInput').value = 'John';
        document.getElementById('chapterInput').value = '3';
        document.getElementById('verseInput').value = '16';
      });
      await op.press('#verseInput', 'Enter');
      await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:16'), null, { timeout: 5000 });
      const result = await op.evaluate(() => {
        const item = queue.find(q => q.reference === 'John 3:16');
        return item && { translation: item.translation, text: item.text };
      });
      assert.equal(result.translation, 'ASV', JSON.stringify(result));
      assert.match(result.text, /only begotten Son/i, JSON.stringify(result));
      await reset();
    });

    await check('the manual form upgrades its queued KJV placeholder when the selected edition arrives late', async () => {
      await reset();
      await op.evaluate(() => showView('scripture'));
      await op.evaluate(async () => {
        await loadTranslations();
        if (!translations.ASV || !translations.ASV.available) throw new Error('ASV must be installed for this test');
        setTranslation('ASV', false);
        document.getElementById('bookInput').value = 'John';
        document.getElementById('chapterInput').value = '3';
        document.getElementById('verseInput').value = '16';
      });
      behaviour = url => /translation=ASV/.test(url) ? 3300 : null;
      await op.press('#verseInput', 'Enter');
      await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:16' && q.pendingTranslation), null, { timeout: 3500 });
      const placeholder = await op.evaluate(() => {
        const item = queue.find(q => q.reference === 'John 3:16');
        return item && { translation: item.translation, pending: item.pendingTranslation, requested: item.requestedTranslation };
      });
      assert.equal(placeholder.translation, 'KJV', JSON.stringify(placeholder));
      assert.equal(placeholder.requested, 'ASV', JSON.stringify(placeholder));
      await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:16' && q.translation === 'ASV' && !q.pendingTranslation), null, { timeout: 4000 });
      const upgraded = await op.evaluate(() => queue.find(q => q.reference === 'John 3:16'));
      assert.equal(upgraded.translation, 'ASV', JSON.stringify(upgraded));
      assert.match(upgraded.text, /only begotten Son/i, JSON.stringify(upgraded));
      assert.ok(!(await op.evaluate(() => queue.some(q => q.reference === 'John 3:16' && q.pendingTranslation))), 'temporary KJV placeholder removed');
      await reset();
    });

    await check('recently opened verses are served from the bounded translation-aware cache', async () => {
      await reset();
      await op.evaluate(() => showView('scripture'));
      await op.evaluate(() => {
        document.getElementById('bookInput').value = 'John';
        document.getElementById('chapterInput').value = '3';
        document.getElementById('verseInput').value = '16';
      });
      await op.press('#verseInput', 'Enter');
      await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:16'), null, { timeout: 4000 });
      const firstCount = lookupsFor('book=John');
      await op.evaluate(() => { queue.length = 0; recentlyQueued = {}; renderQueue(); });
      await op.press('#verseInput', 'Enter');
      await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:16'), null, { timeout: 2000 });
      assert.equal(lookupsFor('book=John'), firstCount, 'second lookup should not issue another verse request');
      await reset();
    });

    await check('changing translation during a manual form lookup cannot queue stale edition text', async () => {
      await reset();
      await op.evaluate(() => showView('scripture'));
      await op.evaluate(async () => {
        await loadTranslations();
        if (!translations.ASV || !translations.ASV.available) throw new Error('ASV must be installed for this test');
        setTranslation('ASV', false);
        document.getElementById('bookInput').value = 'John';
        document.getElementById('chapterInput').value = '3';
        document.getElementById('verseInput').value = '16';
      });
      behaviour = () => 700;
      await op.press('#verseInput', 'Enter');
      await op.waitForTimeout(100);
      await op.evaluate(() => setTranslation('KJV', false));
      await op.waitForTimeout(900);
      const queued = await op.evaluate(() => queue.filter(q => q.reference === 'John 3:16').map(q => q.translation));
      assert.deepEqual(queued, [], 'stale ASV result must not enter queue: ' + JSON.stringify(queued));
      await reset();
    });

    await check('an immediate pending state: Show disabled and the box marked busy until the answer', async () => {
      await reset();
      behaviour = () => 800;
      await op.fill('#quickRef', 'Exodus 14:14');
      await op.press('#quickRef', 'Enter');
      await op.waitForTimeout(60);
      const pending = await op.evaluate(sel => ({ disabled: document.querySelector(sel).disabled, busy: document.getElementById('quickRef').getAttribute('aria-busy'),
        label: document.querySelector(sel).textContent.trim() }), showButton);
      assert.equal(pending.disabled, true, JSON.stringify(pending));
      assert.equal(pending.busy, 'true', JSON.stringify(pending));
      await op.waitForTimeout(1200);
      const after = await op.evaluate(sel => ({ disabled: document.querySelector(sel).disabled, busy: document.getElementById('quickRef').getAttribute('aria-busy') }), showButton);
      assert.equal(after.disabled, false, JSON.stringify(after));
      assert.notEqual(after.busy, 'true', JSON.stringify(after));
    });

    await check('a newer submission supersedes an older one: the older answer never reaches the screen', async () => {
      await reset();
      behaviour = url => decodeURIComponent(url).includes('book=jn') ? 1200 : 50;
      await op.fill('#quickRef', 'jn 3:16');
      await op.press('#quickRef', 'Enter');
      await op.waitForTimeout(100);
      await op.fill('#quickRef', 'rom 8 28');
      await op.press('#quickRef', 'Enter');
      await op.waitForTimeout(1800);
      const s = await state();
      assert.deepEqual(s.queue, ['Romans 8:28'], 'the older answer is never prepared: ' + JSON.stringify(s));
      assert.deepEqual(pushes, [], JSON.stringify(pushes));
      await approveTop();
      assert.equal((await state()).screen, 'Romans 8:28 KJV');
      assert.ok(!pushes.includes('John 3:16'), 'pushes: ' + JSON.stringify(pushes));
    });

    await check('an exact selected-edition phrase hit uses its returned verse text without a second lookup request', async () => {
      await reset();
      await op.fill('#quickRef', 'The LORD is my shepherd');
      await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => queue.some(q => q.reference === 'Psalms 23:1'), null, { timeout: 5000 });
      const s = await state();
      assert.equal(s.screen, null, 'a phrase hit is prepared, not projected: ' + JSON.stringify(s));
      const card = await op.evaluate(() => queue.find(q => q.reference === 'Psalms 23:1'));
      assert.equal(card.translation, 'KJV', JSON.stringify(card));
      assert.match(card.text, /The LORD is my shepherd/i);
      assert.equal(verseRequests.length, 0, 'exact selected-edition result must not trigger a duplicate /api/verse fetch: ' + JSON.stringify(verseRequests));
      await reset();
    });

    await check('a phrase search is bound to the selected edition and cannot project after an edition switch', async () => {
      await reset();
      await op.fill('#quickRef', 'jn 3:16');
      await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => document.getElementById('quickRef').value === '' || document.querySelector('#alertContainer .a-msg'), null, { timeout: 4000 });
      await op.evaluate(async () => {
        await loadTranslations();
        if (!translations.ASV || !translations.ASV.available) throw new Error('ASV must be installed for the selected-edition phrase race test');
        setTranslation('KJV', false);
      });
      const before = await state();
      pushes.length = 0;
      searchRequests.length = 0;
      searchDelay = 900;
      await op.fill('#quickRef', 'The Lord is my shepherd');
      await op.press('#quickRef', 'Enter');
      await op.waitForTimeout(100);
      assert.ok(searchRequests.length >= 1, 'phrase search request was sent');
      assert.match(decodeURIComponent(searchRequests[0]), /translation=KJV/, searchRequests[0]);
      await op.evaluate(() => setTranslation('ASV', false));
      await op.waitForTimeout(1300);
      searchDelay = 0;
      const after = await state();
      assert.equal(after.screen, before.screen, JSON.stringify({ before, after }));
      assert.equal(pushes.length, 0, 'stale phrase search must not project: ' + JSON.stringify(pushes));
      assert.ok(after.notes.concat(after.alerts).some(message => /edition changed/i.test(message)),
        'operator should be told to repeat the search in the newly selected edition: ' + JSON.stringify(after));
      await reset();
    });

    await check('a verse that does not exist: immediate visible feedback, text kept', async () => {
      await reset();
      await op.fill('#quickRef', 'exo 14:99');
      await op.press('#quickRef', 'Enter');
      await op.waitForTimeout(500);
      const s = await state();
      assert.ok(s.alerts.length >= 1, JSON.stringify(s));
      assert.equal(s.box, 'exo 14:99', JSON.stringify(s));
      assert.equal(pushes.length, 0);
    });

    await check('invalid input (not a reference, one word): immediate visible feedback, text kept', async () => {
      await reset();
      await op.fill('#quickRef', 'xyzzy');
      await op.press('#quickRef', 'Enter');
      await op.waitForTimeout(300);
      const s = await state();
      assert.ok(s.alerts.length >= 1, JSON.stringify(s));
      assert.equal(s.box, 'xyzzy', JSON.stringify(s));
    });

    await check('a network failure: visible feedback, text kept, Show usable again', async () => {
      await reset();
      behaviour = () => 'abort';
      await op.fill('#quickRef', 'jn 3:16');
      await op.press('#quickRef', 'Enter');
      await op.waitForTimeout(2500);   // includes the one automatic retry, if any
      const s = await state();
      assert.ok(s.alerts.some(a => /reach|network|connection|failed/i.test(a)), JSON.stringify(s));
      assert.equal(s.box, 'jn 3:16', JSON.stringify(s));
      assert.equal(lookupsFor('book=jn'), 2, 'one failed request plus exactly one bounded retry: ' + JSON.stringify(verseRequests));
      assert.equal(await op.evaluate(sel => document.querySelector(sel).disabled, showButton), false);
    });

    await check('a request that never answers times out with visible feedback, text kept', async () => {
      await reset();
      behaviour = () => 'hang';
      await op.evaluate(() => { window.DIVERSE_LOOKUP_TIMEOUT_MS = 1200; });
      await op.fill('#quickRef', 'jn 3:16');
      await op.press('#quickRef', 'Enter');
      await op.waitForTimeout(2200);
      const s = await state();
      await op.evaluate(() => { delete window.DIVERSE_LOOKUP_TIMEOUT_MS; });
      assert.ok(s.alerts.some(a => /timed out|taking too long|did not answer/i.test(a)), JSON.stringify(s));
      assert.equal(s.box, 'jn 3:16', JSON.stringify(s));
      assert.equal(await op.evaluate(sel => document.querySelector(sel).disabled, showButton), false);
    });

    await check('an edition that cannot give the verse: KJV shown, and the operator is told', async () => {
      await reset();
      await op.evaluate(() => { activeTranslation = 'NIV'; });
      await op.fill('#quickRef', 'jn 3:16');
      await op.press('#quickRef', 'Enter');
      await op.waitForTimeout(3500);
      const s = await state();
      assert.ok(s.notes.concat(s.alerts).some(n => /NIV/.test(n)), JSON.stringify(s));
      const card = await op.evaluate(() => queue[0] && { ref: queue[0].reference, t: queue[0].translation, fallback: !!queue[0].fallback, req: queue[0].requestedTranslation });
      assert.deepEqual(card, { ref: 'John 3:16', t: 'KJV', fallback: true, req: 'NIV' }, 'KJV stand-in is labelled KJV, never NIV');
      assert.match(await op.evaluate(() => document.querySelector('#queueContainer .queue-item .q-meta').textContent), /NIV unavailable.*showing KJV/);
      assert.equal(s.screen, null, JSON.stringify(s));
      await approveTop();
      assert.equal((await state()).screen, 'John 3:16 KJV');
    });

    await check('supported reference forms reach the right verse', async () => {
      const forms = [
        ['exo 14:14', 'Exodus 14:14'], ['Exodus 14:14', 'Exodus 14:14'], ['EXO 14:14', 'Exodus 14:14'], ['ex 14 14', 'Exodus 14:14'],
        ['jn 3:16-18', 'John 3:16-18'], ['1 cor 13 4-7', '1 Corinthians 13:4-7'], ['ps 23', 'Psalms 23:1'], ['rom 8.28', 'Romans 8:28'],
      ];
      const wrong = [];
      for (const [typed, want] of forms) {
        await reset();
        await op.fill('#quickRef', typed);
        await op.press('#quickRef', 'Enter');
        await op.waitForFunction(() => document.getElementById('quickRef').value === '' || document.querySelector('#alertContainer .a-msg'), null, { timeout: 4000 }).catch(() => {});
        const s = await state();
        const got = s.queue[0] ? s.queue[0].replace('–', '-') : '(none) ' + JSON.stringify(s.alerts);
        if (got !== want) wrong.push(typed + ' → ' + got + ' (want ' + want + ')');
      }
      assert.deepEqual(wrong, []);
    });

    await check('stage timings are recorded: submit → HTTP → rendered, and push → painted', async () => {
      await reset();
      for (const ref of ['jn 3:16', 'rom 8 28', 'exo 14:14', 'ps 23 1', 'gen 1 1']) {
        await op.fill('#quickRef', ref); await op.press('#quickRef', 'Enter');
        await op.waitForFunction(() => document.getElementById('quickRef').value === '', null, { timeout: 4000 }).catch(() => {});
        await op.waitForTimeout(150);
      }
      await approveTop();
      await op.waitForTimeout(400);
      const report = await op.evaluate(() => window.DiVerseLatencyReport());
      for (const phase of ['manual.http', 'manual.submitToReady', 'e2e.pushToPainted']) {
        assert.ok(report[phase] && report[phase].count >= 1, phase + ' missing: ' + JSON.stringify(report));
        assert.ok('maxMs' in report[phase], phase + ' has no maxMs');
        timings[phase] = report[phase];
      }
    });

    await check('manual Auto Display is opt-in and remains off by default', async () => {
      await reset();
      const setting = await op.evaluate(() => ({
        checked: document.getElementById('manualSearchAutoDisplay').checked,
        stored: localStorage.getItem('diverse.manualSearchAutoDisplay')
      }));
      assert.equal(setting.checked, false, JSON.stringify(setting));
      assert.notEqual(setting.stored, '1', JSON.stringify(setting));
      await op.fill('#quickRef', 'Exodus 14:14');
      await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => queue.some(q => q.reference === 'Exodus 14:14'), null, { timeout: 4000 });
      assert.deepEqual(pushes, [], 'default-off manual lookup must remain review-first');
      assert.equal((await state()).screen, null);
    });

    await check('manual Auto Display persists and projects an explicit manual reference when enabled', async () => {
      await reset();
      await op.evaluate(() => {
        const toggle = document.getElementById('manualSearchAutoDisplay');
        toggle.checked = true;
        setManualSearchAutoDisplay(true);
      });
      await op.reload();
      await op.waitForFunction(() => document.getElementById('manualSearchAutoDisplay').checked === true);
      // Reload replaces window.broadcast; reinstall the test spy after navigation.
      await op.evaluate(() => {
        const orig = window.broadcast;
        window.broadcast = function(msg) {
          if (msg && msg.action === 'SHOW_VERSE') window.__pushed(msg.verse.reference);
          return orig.apply(this, arguments);
        };
      });
      // reset() leaves the operator on Live, where #quickRef is visible.
      await op.fill('#quickRef', 'Exodus 14:14');
      await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'Exodus 14:14', null, { timeout: 5000 });
      assert.deepEqual(pushes, ['Exodus 14:14'], 'one manual result should cause one projection');
      assert.equal((await state()).screen, 'Exodus 14:14 KJV');
      await op.evaluate(() => {
        const toggle = document.getElementById('manualSearchAutoDisplay');
        toggle.checked = false;
        setManualSearchAutoDisplay(false);
      });
      await reset();
    });

    await check('manual Auto Display never airs a KJV fallback as if it were the requested edition', async () => {
      await reset();
      await op.evaluate(() => {
        setManualSearchAutoDisplay(true);
        document.getElementById('manualSearchAutoDisplay').checked = true;
        setManualSearchAutoDisplayMode('passage');
        document.getElementById('manualSearchAutoDisplayMode').value = 'passage';
        activeTranslation = 'NIV';
      });
      await op.fill('#quickRef', 'John 3:16');
      await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:16'), null, { timeout: 5000 });
      const result = await op.evaluate(() => ({
        card: queue.find(q => q.reference === 'John 3:16') && {
          translation: queue.find(q => q.reference === 'John 3:16').translation,
          fallback: !!queue.find(q => q.reference === 'John 3:16').fallback
        },
        screen: currentVerse && currentVerse.reference
      }));
      assert.deepEqual(result, { card: { translation: 'KJV', fallback: true }, screen: null }, JSON.stringify(result));
      assert.deepEqual(pushes, [], 'fallback stays in the queue for operator review');
      await op.evaluate(() => {
        setManualSearchAutoDisplay(false);
        document.getElementById('manualSearchAutoDisplay').checked = false;
        activeTranslation = 'KJV';
      });
      await reset();
    });

    await check('manual Auto Display can show reference only without replacing the passage underneath', async () => {
      await reset();
      await op.evaluate(() => {
        const toggle = document.getElementById('manualSearchAutoDisplay');
        toggle.checked = true;
        setManualSearchAutoDisplay(true);
        document.getElementById('manualSearchAutoDisplayMode').value = 'reference';
        setManualSearchAutoDisplayMode('reference');
      });
      await op.reload();
      await op.waitForFunction(() =>
        document.getElementById('manualSearchAutoDisplay').checked === true &&
        document.getElementById('manualSearchAutoDisplayMode').value === 'reference');
      await op.fill('#quickRef', 'Romans 8:28');
      await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => refOverlay && refOverlay.reference === 'Romans 8:28', null, { timeout: 5000 });
      const result = await op.evaluate(() => ({
        overlay: refOverlay && refOverlay.reference,
        verse: currentVerse && currentVerse.reference,
        screen: onScreen && onScreen.type
      }));
      assert.deepEqual(result, { overlay: 'Romans 8:28', verse: null, screen: null }, JSON.stringify(result));
      await op.evaluate(() => {
        setManualSearchAutoDisplay(false);
        setManualSearchAutoDisplayMode('passage');
        document.getElementById('manualSearchAutoDisplay').checked = false;
        document.getElementById('manualSearchAutoDisplayMode').value = 'passage';
      });
      await reset();
    });

    await check('no page errors', async () => { assert.deepEqual(errs, []); });
  } catch (e) {
    failed++; console.log('FAIL setup: ' + e.message);
  } finally {
    if (Object.keys(timings).length) console.log('timings (synthetic, headless, same machine): ' + JSON.stringify(timings));
    if (b) await b.close();
    srv.kill();
    fs.rmSync(data, { recursive: true, force: true });
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
  }
})();
