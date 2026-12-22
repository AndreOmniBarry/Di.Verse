// Browser check: the Operator page acts on the server's reference arbitration.
// Through the page's own detectScripture/handleDetection, against the real
// /api/detect:
//  · with automatic display off, every detection, even one reference named in
//    final, current speech, waits in the queue for the operator;
//  · interim captions, several references, quotes and corrections wait in
//    the queue;
//  · a rejected reference's spoken queue card is removed, a typed one stays;
//  · a rejected reference already on screen raises an alert and is not
//    cleared by itself.
//
//   node test/browser/scripture-arbitration.js   (or npm run test:browser)
//
// Starts its own Di.Verse on a free port with a throwaway data folder.
const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(execFileSync(process.execPath, ['-e', "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString());
const BASE = 'http://localhost:' + PORT;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-arbitration-ui-'));
fs.mkdirSync(path.join(data, 'db')); fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
  DIVERSE_STATE_FILE: path.join(data, 'state.json'), OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '', VMIX_URL: '' }, stdio: 'ignore' });

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + e.message); }
}

(async () => {
  let b;
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(BASE + '/api/version')).ok; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    if (!up) throw new Error('Di.Verse did not start');
    b = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
    const op = await b.newPage({ viewport: { width: 1440, height: 900 } });
    const errs = []; op.on('pageerror', e => errs.push(e.message));
    await op.goto(BASE + '/operator'); await op.waitForTimeout(800);
    await op.evaluate(() => setAutoProject(false));   // the operator's override: everything waits in the queue
    assert.equal(await op.evaluate(() => typeof autoPush), 'undefined', 'auto-push no longer exists');
    assert.equal(await op.$('#autoPushToggle'), null, 'no auto-push control');

    let utt = 100;
    // a fresh listening session, an empty queue, nothing on screen
    const fresh = async () => {
      await op.evaluate(async () => {
        await fetch('/api/detect/reset', { method: 'POST' });
        await fetch('/api/clear', { method: 'POST' }).catch(() => {});
        isListening = true; queue.length = 0; recentlyQueued = {}; pendingSpoken = null; renderQueue();
        document.getElementById('alertContainer').innerHTML = '';
        lastScreenChange = Date.now() - 60000; currentVerse = null;
      });
    };
    const say = (text, opts = {}) => op.evaluate(([text, u, opts]) =>
      detectScripture(text, '', activeTranslation, sessionId, true, Object.assign({ utt: u, via: 'captions', heardAt: Date.now() }, opts)), [text, utt++, opts]);
    const state = () => op.evaluate(() => ({
      screen: currentVerse ? currentVerse.reference : null,
      queue: queue.map(q => q.reference + (q.type === 'manual' ? ' (typed)' : '')),
      alerts: [...document.querySelectorAll('#alertContainer .a-msg')].map(e => e.textContent),
      notes: [...document.querySelectorAll('#transcriptionFeed .sys')].map(e => e.textContent).slice(-4),
    }));
    const settle = () => op.waitForTimeout(250);

    await check('a single reference named in final speech is queued for review, never projected', async () => {
      await fresh();
      await say('Turn to John 3:16.'); await settle();
      const s = await state();
      assert.equal(s.screen, null, JSON.stringify(s));
      assert.ok(s.queue.includes('John 3:16'), JSON.stringify(s));
    });

    await check('even a forged "eligible" parser result at 99% is only queued', async () => {
      await fresh();
      const verse = await (await fetch(BASE + '/api/verse?book=Romans&chapter=8&verse=28&translation=KJV')).json();
      await op.evaluate(async ([v, u]) => {
        await handleDetection({ type: 'explicit', verseData: v, confidence: 0.99, source: 'parser', intent: 'cited',
          autoPushEligible: true, verification: 'verified' }, { utt: u, via: 'captions', heardAt: Date.now() });
      }, [verse, utt++]);
      await settle();
      const s = await state();
      assert.equal(s.screen, null, JSON.stringify(s));
      assert.ok(s.queue.includes('Romans 8:28'), JSON.stringify(s));
    });

    await check('an exact quotation is never auto-pushed, even at high confidence', async () => {
      await fresh();
      const verse = await (await fetch(BASE + '/api/verse?book=John&chapter=3&verse=16&translation=KJV')).json();
      await op.evaluate(async ([v, u]) => {
        await handleDetection({
          type: 'explicit', verseData: v, confidence: 0.99,
          source: 'quote', intent: 'cited', autoPushEligible: true
        }, { utt: u, via: 'captions', heardAt: Date.now() });
      }, [verse, utt++]);
      await settle();
      const s = await state();
      assert.equal(s.screen, null, JSON.stringify(s));
      assert.ok(s.queue.includes('John 3:16'), JSON.stringify(s));
    });

    await check('an interim caption is never auto-pushed; it waits in the queue', async () => {
      await fresh();
      await say('Turn to Romans 8:28', { interim: true, via: undefined }); await op.waitForTimeout(900);   // held briefly: "8:2" may still become "8:28"
     
      const s = await state();
      assert.equal(s.screen, null, JSON.stringify(s));
      assert.ok(s.queue.includes('Romans 8:28'), JSON.stringify(s));
    });

    await check('two references in one breath: both queued in spoken order, neither auto-pushed', async () => {
      await fresh();
      await say('Romans 8:28 and Philippians 4:13.'); await settle();
      const s = await state();
      assert.equal(s.screen, null, JSON.stringify(s));
      assert.deepEqual(s.queue.slice(0, 2), ['Romans 8:28', 'Philippians 4:13'], JSON.stringify(s));
    });

    await check('a correction: the replacement is queued, not auto-pushed; the rejected never appear', async () => {
      await fresh();
      await say('That is not correct. Malachi 3:8 is not the passage. Hebrews 7:3 is also wrong. The correct passage is Revelation 1:6.'); await settle();
      const s = await state();
      assert.equal(s.screen, null, 'speech that corrects itself waits for the operator ' + JSON.stringify(s));
      assert.deepEqual(s.queue, ['Revelation 1:6'], JSON.stringify(s));
    });

    await check('"that is not the passage" in the next sentence removes the spoken card; a typed card stays', async () => {
      await fresh();
      await say('Turn with me to Malachi 3:8.'); await settle();
      await op.evaluate(async () => {
        const v = await (await fetch('/api/verse?book=Hebrews&chapter=7&verse=3&translation=KJV')).json();
        addToQueue(Object.assign({}, v, { confidence: 1, type: 'manual' }));
      });
      let s = await state();
      assert.ok(s.queue.includes('Malachi 3:8') && s.queue.includes('Hebrews 7:3 (typed)'), JSON.stringify(s));
      await say('No, sorry, that is not the passage. The correct passage is Revelation 1:6.'); await settle();
      s = await state();
      assert.ok(!s.queue.includes('Malachi 3:8'), 'the rejected spoken card is removed ' + JSON.stringify(s));
      assert.ok(s.queue.includes('Revelation 1:6'), JSON.stringify(s));
      await say('Hebrews 7:3 is also wrong.'); await settle();
      s = await state();
      assert.ok(s.queue.includes('Hebrews 7:3 (typed)'), 'a card the operator typed is theirs to remove ' + JSON.stringify(s));
      assert.ok(s.notes.some(n => /Not the passage: Malachi 3:8/.test(n)), JSON.stringify(s));
    });

    await check('a rejected reference already on screen: alert, screen left for the operator', async () => {
      await fresh();
      await say('Turn to John 3:17.'); await settle();
      assert.equal((await state()).screen, null, 'queued, not projected');
      await op.click('#queueContainer .queue-item:first-child button:has-text("Full passage")');   // the operator projects it
      await settle();
      assert.equal((await state()).screen, 'John 3:17');
      await say('John 3:17 is not the passage.'); await settle();
      const s = await state();
      assert.equal(s.screen, 'John 3:17', 'never cleared on its own ' + JSON.stringify(s));
      assert.ok(s.alerts.some(a => /John 3:17 is on screen/.test(a)), JSON.stringify(s));
    });

    await check('a late result for earlier words cannot bring a rejected reference back', async () => {
      await fresh();
      const t = Date.now();
      await say('John 3:16 is not the passage, it is John 3:17.', { heardAt: t + 5000 }); await settle();
      await say('Turn to John 3:16.', { heardAt: t, via: 'whisper' }); await settle();
      const s = await state();
      assert.ok(!s.queue.includes('John 3:16'), JSON.stringify(s));
      assert.ok(s.queue.includes('John 3:17'), JSON.stringify(s));
    });

    await check('no page errors', async () => { assert.deepEqual(errs, []); });
  } catch (e) {
    failed++; console.log('FAIL setup: ' + e.message);
  } finally {
    if (b) await b.close();
    srv.kill();
    fs.rmSync(data, { recursive: true, force: true });
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
  }
})();
