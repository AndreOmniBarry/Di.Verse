// Browser regressions for a delayed edition result after the fast KJV fallback.
// A late exact-edition response may upgrade only the fallback from the same
// lookup, while it still owns the screen and the operator has not changed edition.
//
//   npm run test:browser -- late-edition-upgrade
'use strict';

const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

let chromium;
try {
  chromium = require('playwright').chromium;
} catch (_) {
  chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium;
}

const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(execFileSync(process.execPath, [
  '-e',
  "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"
]).toString());
const BASE = 'http://127.0.0.1:' + PORT;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-late-edition-'));
fs.mkdirSync(path.join(data, 'db'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));

const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
  env: {
    ...process.env,
    PORT: String(PORT),
    DIVERSE_DATA: data,
    DIVERSE_STATE_FILE: path.join(data, 'state.json'),
    DIVERSE_NO_BROWSER: '1',
    NODE_NO_WARNINGS: '1',
    OPENAI_API_KEY: '',
    GROQ_API_KEY: '',
    GEMINI_API_KEY: '',
    ANTHROPIC_API_KEY: '',
    APIBIBLE_KEY: '',
    VMIX_URL: ''
  },
  stdio: 'ignore'
});

(async () => {
  let browser;
  try {
    let up = false;
    for (let i = 0; i < 120 && !up; i++) {
      try {
        up = (await fetch(BASE + '/api/version')).ok;
      } catch (_) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
    assert.ok(up, 'Di.Verse server started');

    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
    const projection = await browser.newPage();
    await projection.goto(BASE + '/projection');
    await projection.waitForTimeout(300);

    const op = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const pageErrors = [];
    op.on('pageerror', error => pageErrors.push(error.message));

    let asvDelay = 0;
    let asvDelayFor = null;
    const requests = [];
    await op.route('**/api/verse?**', async route => {
      const url = decodeURIComponent(route.request().url());
      requests.push(url);
      if (/translation=ASV/.test(url)) {
        const delay = asvDelayFor ? asvDelayFor(url) : asvDelay;
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      }
      try { await route.continue(); } catch (_) {}
    });

    const pushes = [];
    await op.exposeFunction('__recordPush', payload => pushes.push(payload));
    await op.goto(BASE + '/operator');
    await op.waitForFunction(() => typeof quickGo === 'function' && typeof loadTranslations === 'function');
    await op.evaluate(async () => {
      await loadTranslations();
      if (!translations.ASV || !translations.ASV.available) throw new Error('ASV seed edition is not available for this test');
      setTranslation('ASV', false);
      const original = window.broadcast;
      window.broadcast = function(payload) {
        if (payload && payload.action === 'SHOW_VERSE') {
          window.__recordPush({ reference: payload.verse.reference, translation: payload.verse.translation });
        }
        return original.apply(this, arguments);
      };
    });

    const state = () => op.evaluate(() => ({
      reference: currentVerse && currentVerse.reference,
      translation: currentVerse && currentVerse.translation,
      pending: !!(currentVerse && currentVerse.pendingTranslation),
      requested: currentVerse && currentVerse.requestedTranslation,
      active: activeTranslation,
      queue: queue.map(item => item.reference + ' ' + item.translation)
    }));

    // Review-first (v1.12.1+): the slow edition's temporary KJV placeholder is a
    // queue card; the operator authorises it with Full passage. A late edition
    // answer upgrades the queue card only — it never changes air by itself.
    const approvePlaceholder = async ref => {
      await op.waitForFunction(r => queue.some(q => q.reference === r && q.translation === 'KJV' && q.pendingTranslation === true), ref, { timeout: 5000 });
      const i = await op.evaluate(r => queue.findIndex(q => q.reference === r && q.pendingTranslation === true), ref);
      await op.click('#queueContainer .queue-item:nth-child(' + (i + 1) + ') button:has-text("Full passage")');
      await op.waitForFunction(r => currentVerse && currentVerse.reference === r && currentVerse.translation === 'KJV' && currentVerse.pendingTranslation === true, ref, { timeout: 2000 });
    };

    console.log('— The original slow edition upgrades its own queued placeholder —');
    asvDelay = 3300;
    await op.fill('#quickRef', 'John 3:16');
    await op.press('#quickRef', 'Enter');
    await approvePlaceholder('John 3:16');
    let s = await state();
    assert.equal(s.requested, 'ASV', JSON.stringify(s));
    assert.equal(s.active, 'ASV', JSON.stringify(s));

    // The 2.5 s fast fallback must finish and release the normal lookup guard
    // before the deliberately slower 3.3 s ASV response returns. This ensures
    // the regression covers the detached late callback, not an in-flight path.
    await op.waitForFunction(() => !lookupInFlight &&
      !document.querySelector('button[onclick="quickGo()"]').disabled,
      null, { timeout: 1500 });
    s = await state();
    assert.equal(s.reference, 'John 3:16', JSON.stringify(s));
    assert.equal(s.translation, 'KJV', JSON.stringify(s));
    assert.equal(s.pending, true, JSON.stringify(s));
    console.log('  ✓ quick lookup completed and released busy state before ASV answered');

    await op.waitForFunction(() => queue.some(q => q.reference === 'John 3:16' && q.translation === 'ASV' && !q.pendingTranslation),
      null, { timeout: 5000 });
    s = await state();
    assert.equal(s.translation, 'KJV', 'air keeps what the operator authorised: ' + JSON.stringify(s));
    assert.ok(!pushes.some(item => item.reference === 'John 3:16' && item.translation === 'ASV'), JSON.stringify(pushes));
    assert.ok(!(await op.evaluate(() => queue.some(q => q.reference === 'John 3:16' && q.pendingTranslation))), 'placeholder card replaced');
    const asvIdx = await op.evaluate(() => queue.findIndex(q => q.reference === 'John 3:16' && q.translation === 'ASV'));
    await op.click('#queueContainer .queue-item:nth-child(' + (asvIdx + 1) + ') button:has-text("Full passage")');
    await op.waitForFunction(() => currentVerse && currentVerse.reference === 'John 3:16' && currentVerse.translation === 'ASV', null, { timeout: 2000 });
    console.log('  ✓ late ASV text upgraded the John 3:16 card; the operator then put ASV on air');

    console.log('— A newer screen wins over a late edition response —');
    await op.evaluate(() => { queue.length = 0; renderQueue(); setTranslation('ASV', false); });
    requests.length = 0;
    pushes.length = 0;
    asvDelay = 3800;
    await op.fill('#quickRef', 'Romans 8:28');
    await op.press('#quickRef', 'Enter');
    await approvePlaceholder('Romans 8:28');
    await op.evaluate(async () => {
      const verse = await (await fetch('/api/verse?book=Psalms&chapter=23&verse=1&translation=KJV')).json();
      await pushVerse(Object.assign({}, verse, { type: 'manual', confidence: 1 }));
    });
    assert.equal((await state()).reference, 'Psalms 23:1', JSON.stringify(await state()));
    await op.waitForTimeout(2300);
    s = await state();
    assert.equal(s.reference, 'Psalms 23:1', JSON.stringify(s));
    assert.equal(s.translation, 'KJV', JSON.stringify(s));
    assert.ok(!pushes.some(item => item.reference === 'Romans 8:28' && item.translation === 'ASV'),
      'late ASV must not push over Psalms: ' + JSON.stringify(pushes));
    console.log('  ✓ a later Psalm 23:1 push was not overwritten by the delayed Romans 8:28 ASV response');

    console.log('— A newer manual lookup wins over an older late edition response —');
    await op.evaluate(() => { queue.length = 0; renderQueue(); setTranslation('ASV', false); });
    pushes.length = 0;
    asvDelay = 0;
    asvDelayFor = url => /verse=33(?:&|$)/.test(url) ? 3300 :
      /verse=34(?:&|$)/.test(url) ? 5000 : 0;

    await op.fill('#quickRef', 'Matthew 6:33');
    await op.press('#quickRef', 'Enter');
    await approvePlaceholder('Matthew 6:33');
    await op.waitForFunction(() => !lookupInFlight &&
      !document.querySelector('button[onclick="quickGo()"]').disabled,
      null, { timeout: 1500 });

    await op.fill('#quickRef', 'Matthew 6:34');
    await op.press('#quickRef', 'Enter');
    await approvePlaceholder('Matthew 6:34');
    s = await state();
    assert.equal(s.reference, 'Matthew 6:34', JSON.stringify(s));
    assert.equal(s.translation, 'KJV', JSON.stringify(s));

    await op.waitForFunction(() => queue.some(q => q.reference === 'Matthew 6:34' && q.translation === 'ASV' && !q.pendingTranslation),
      null, { timeout: 6500 });
    s = await state();
    assert.equal(s.reference, 'Matthew 6:34', JSON.stringify(s));
    assert.ok(!(await op.evaluate(() => queue.some(q => q.reference === 'Matthew 6:33' && q.translation === 'ASV'))),
      'the older Matthew 6:33 late result must not reach its card: ' + JSON.stringify(s));
    assert.ok(!pushes.some(item => item.translation === 'ASV'),
      'no late result changes air: ' + JSON.stringify(pushes));
    console.log('  ✓ the earlier Matthew 6:33 late result was rejected; the newer Matthew 6:34 card was upgraded');

    console.log('— Switching away and back does not revive an old ASV callback —');
    await op.evaluate(() => { queue.length = 0; renderQueue(); setTranslation('ASV', false); });
    pushes.length = 0;
    asvDelay = 3600;
    asvDelayFor = null;
    await op.fill('#quickRef', 'John 3:18');
    await op.press('#quickRef', 'Enter');
    await approvePlaceholder('John 3:18');
    // Both selections happen while the original ASV lookup is still pending.
    await op.evaluate(() => { setTranslation('YLT', false); setTranslation('ASV', false); });
    await op.waitForTimeout(2300);
    s = await state();
    assert.equal(s.active, 'ASV', JSON.stringify(s));
    assert.equal(s.reference, 'John 3:18', JSON.stringify(s));
    assert.equal(s.translation, 'KJV', JSON.stringify(s));
    assert.ok(!pushes.some(item => item.reference === 'John 3:18' && item.translation === 'ASV'),
      'switching away then back must not revive the old ASV callback: ' + JSON.stringify(pushes));
    console.log('  ✓ ASV → YLT → ASV did not revive a request started before either selection');

    console.log('— An edition change wins over an older delayed lookup —');
    await op.evaluate(() => { queue.length = 0; renderQueue(); setTranslation('ASV', false); });
    pushes.length = 0;
    asvDelay = 3800;
    await op.fill('#quickRef', 'John 3:17');
    await op.press('#quickRef', 'Enter');
    await approvePlaceholder('John 3:17');
    await op.evaluate(() => setTranslation('YLT', false));
    await op.waitForTimeout(2300);
    s = await state();
    assert.equal(s.reference, 'John 3:17', JSON.stringify(s));
    assert.equal(s.translation, 'KJV', JSON.stringify(s));
    assert.equal(s.active, 'YLT', JSON.stringify(s));
    assert.ok(!pushes.some(item => item.reference === 'John 3:17' && item.translation === 'ASV'),
      'ASV callback must not push after YLT was selected: ' + JSON.stringify(pushes));
    console.log('  ✓ the pending ASV callback was ignored after the active edition changed to YLT');

    assert.deepEqual(pageErrors, [], 'Operator page has no uncaught errors');
    console.log('  ✓ no Operator page errors');
    console.log('\nLate-edition callback browser checks passed (3 scenarios).');
  } finally {
    if (browser) await browser.close().catch(() => {});
    srv.kill();
    fs.rmSync(data, { recursive: true, force: true });
  }
})().catch(error => {
  console.error('\nLate-edition callback test failed:', error.stack || error.message);
  process.exitCode = 1;
});
