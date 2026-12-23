// Browser check: changing edition (P1 of the v1.12.1 reliability programme).
// Through the real Operator page and server:
//  · an immediate busy state, and a visible completion or failure state;
//  · the visible passage is never changed by speech: the new edition's real
//    text is prepared as a queue card for the operator to put on air;
//  · newest request wins: an older, slower answer never overwrites a newer choice;
//  · a request that never answers times out, says so, and does not block
//    asking for the same edition again;
//  · ranges are kept; fallback text is never labelled as the requested edition;
//  · timings separate a local lookup from an online one.
//
//   node test/browser/translation-switch.js   (or npm run test:browser)
const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(execFileSync(process.execPath, ['-e', "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString());
const BASE = 'http://localhost:' + PORT;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-translation-switch-'));
fs.mkdirSync(path.join(data, 'db')); fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
  DIVERSE_STATE_FILE: path.join(data, 'state.json'), OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '', VMIX_URL: '' }, stdio: 'ignore' });

let failed = 0;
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
    b = await chromium.launch();
    const scr = await b.newPage();
    await scr.goto(BASE + '/projection'); await scr.waitForTimeout(400);
    const op = await b.newPage({ viewport: { width: 1440, height: 900 } });
    const errs = []; op.on('pageerror', e => errs.push(e.message));
    await op.goto(BASE + '/operator'); await op.waitForTimeout(1000);
    await op.evaluate(() => setAutoProject(false));   // the operator's override: everything waits in the queue

    let behaviour = null;   // (url) => 'hang' | number | null
    await op.route('**/api/verse?**', async route => {
      const how = behaviour ? behaviour(decodeURIComponent(route.request().url())) : null;
      if (how === 'hang') return;
      if (typeof how === 'number') await new Promise(r => setTimeout(r, how));
      try { await route.continue(); } catch (e) {}
    });
    const pushes = [];
    await op.exposeFunction('__pushed', v => pushes.push(v));
    await op.evaluate(() => {
      const orig = window.broadcast;
      window.broadcast = function(msg) { if (msg && msg.action === 'SHOW_VERSE') window.__pushed(msg.verse.reference + ' ' + msg.verse.translation); return orig.apply(this, arguments); };
    });
    const show = async (typed) => {
      behaviour = null;
      await op.evaluate(() => { activeTranslation = 'KJV'; document.getElementById('translationSelect').value = 'KJV'; document.getElementById('alertContainer').innerHTML = ''; });
      await op.fill('#quickRef', typed); await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => document.getElementById('quickRef').value === '', null, { timeout: 4000 });
      await op.click('#queueContainer .queue-item:first-child button:has-text("Full passage")');
      await op.waitForTimeout(150);
      await op.evaluate(() => { queue.length = 0; recentlyQueued = {}; renderQueue(); });
      pushes.length = 0;
    };
    const state = () => op.evaluate(() => ({
      screen: currentVerse ? currentVerse.reference + ' ' + currentVerse.translation : null,
      active: activeTranslation,
      busy: document.getElementById('translationSelect').getAttribute('aria-busy'),
      status: (document.getElementById('translationStatus') || {}).textContent || '',
      alerts: [...document.querySelectorAll('#alertContainer .a-msg')].map(e => e.textContent),
      // what a spoken edition request prepared for review (the screen is never changed by speech)
      prepared: (queue.find(q => q.source === 'translation') || {}).reference ? queue.find(q => q.source === 'translation').reference + ' ' + queue.find(q => q.source === 'translation').translation : null,
    }));
    const approvePrepared = async () => {
      const i = await op.evaluate(() => queue.findIndex(q => q.source === 'translation'));
      await op.click('#queueContainer .queue-item:nth-child(' + (i + 1) + ') button:has-text("Full passage")');
      await op.waitForTimeout(200);
    };

    await check('an immediate busy state while the edition loads, the passage unchanged, then a visible completion', async () => {
      await show('jn 3:16');
      behaviour = url => /translation=ASV/.test(url) ? 700 : null;
      const done = op.evaluate(() => switchTranslation('ASV'));
      await op.waitForTimeout(80);
      const during = await state();
      assert.equal(during.busy, 'true', JSON.stringify(during));
      assert.match(during.status, /ASV/, JSON.stringify(during));
      assert.equal(during.screen, 'John 3:16 KJV', 'the visible passage stays until the new text arrives ' + JSON.stringify(during));
      await done; await op.waitForTimeout(200);
      const after = await state();
      assert.equal(after.screen, 'John 3:16 KJV', 'speech never changes the screen ' + JSON.stringify(after));
      assert.equal(after.prepared, 'John 3:16 ASV', 'the ASV wording is prepared for review ' + JSON.stringify(after));
      assert.deepEqual(pushes, [], JSON.stringify(pushes));
      await approvePrepared();
      assert.equal((await state()).screen, 'John 3:16 ASV', 'the operator puts it on air');
      assert.notEqual(after.busy, 'true', JSON.stringify(after));
      assert.match(after.status, /ASV/, 'completion is shown ' + JSON.stringify(after));
    });

    await check('newest request wins: a slow older edition never overwrites a newer choice', async () => {
      await show('rom 8 28');
      behaviour = url => /translation=ASV/.test(url) ? 1000 : /translation=YLT/.test(url) ? 50 : null;
      const a = op.evaluate(() => switchTranslation('ASV'));
      await op.waitForTimeout(100);
      const y = op.evaluate(() => switchTranslation('YLT'));
      await Promise.all([a, y]); await op.waitForTimeout(1100);
      const s = await state();
      assert.equal(s.screen, 'Romans 8:28 KJV', JSON.stringify(s));
      assert.equal(s.prepared, 'Romans 8:28 YLT', JSON.stringify(s));
      assert.equal(s.active, 'YLT');
      assert.ok(!(await op.evaluate(() => queue.some(q => q.translation === 'ASV'))), 'the slower ASV answer is discarded');
      assert.deepEqual(pushes, [], JSON.stringify(pushes));
    });

    await check('a request that never answers times out visibly and does not block asking again', async () => {
      await show('jn 3:16');
      await op.evaluate(() => { window.DIVERSE_SWITCH_TIMEOUT_MS = 1000; });
      behaviour = url => /translation=BBE/.test(url) ? 'hang' : null;
      op.evaluate(() => switchTranslation('BBE')).catch(() => {});
      await op.waitForTimeout(1600);
      let s = await state();
      assert.ok(s.alerts.some(a => /BBE/.test(a) && /timed out|did not answer/i.test(a)), JSON.stringify(s));
      assert.equal(s.screen, 'John 3:16 KJV', 'screen unchanged ' + JSON.stringify(s));
      assert.notEqual(s.busy, 'true', JSON.stringify(s));
      behaviour = null;
      await op.evaluate(() => switchTranslation('BBE'));
      await op.waitForTimeout(300);
      s = await state();
      await op.evaluate(() => { delete window.DIVERSE_SWITCH_TIMEOUT_MS; });
      assert.equal(s.prepared, 'John 3:16 BBE', 'asking for the same edition again works ' + JSON.stringify(s));
      assert.equal(s.screen, 'John 3:16 KJV', JSON.stringify(s));
    });

    await check('a range is kept when the edition changes', async () => {
      await show('jn 3:16-18');
      await op.evaluate(() => switchTranslation('ASV'));
      await op.waitForTimeout(300);
      const s = await state();
      assert.equal(String(s.prepared).replace('–', '-'), 'John 3:16-18 ASV', JSON.stringify(s));
      await approvePrepared();
      assert.equal((await state()).screen.replace('–', '-'), 'John 3:16-18 ASV');
    });

    await check('an edition asked for while a verse is still going up applies to that verse', async () => {
      await show('jn 3:16');
      await op.route('**/api/push', async r => { await new Promise(ok => setTimeout(ok, 400)); await r.continue(); });
      await op.evaluate(() => { pushVerse({ reference: 'Romans 8:28', book: 'Romans', chapter: 8, verse: 28, translation: 'KJV', text: 'x', type: 'manual' }); return switchTranslation('ASV'); });
      await op.unroute('**/api/push');
      const s = await state();
      assert.equal(s.screen, 'Romans 8:28 KJV', JSON.stringify(s));
      assert.equal(s.prepared, 'Romans 8:28 ASV', JSON.stringify(s));
    });

    await check('an edition that cannot give the text: refused, failure shown, nothing relabelled', async () => {
      await show('jn 3:16');
      await op.evaluate(() => switchTranslation('NIV'));
      await op.waitForTimeout(400);
      const s = await state();
      assert.equal(s.screen, 'John 3:16 KJV', JSON.stringify(s));
      assert.equal(s.prepared, null, 'nothing prepared under the NIV name ' + JSON.stringify(s));
      assert.ok(s.alerts.some(a => /NIV/.test(a)), JSON.stringify(s));
      assert.ok(!pushes.some(p => / NIV$/.test(p)), JSON.stringify(pushes));
      assert.notEqual(s.busy, 'true', JSON.stringify(s));
    });

    await check('timings separate a local edition lookup from an online one', async () => {
      const report = await op.evaluate(() => window.DiVerseLatencyReport());
      assert.ok(report['translation.fetch.local'] && report['translation.fetch.local'].count >= 1, JSON.stringify(report));
      assert.ok(report['translation.switch'] && 'maxMs' in report['translation.switch'], JSON.stringify(report));
      assert.ok(report['translation.switch'].failures && report['translation.switch'].failures.timeout >= 1, 'the timeout is counted ' + JSON.stringify(report['translation.switch']));
      console.log('     timings (synthetic, headless): ' + JSON.stringify({ local: report['translation.fetch.local'], switch: report['translation.switch'] }));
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
