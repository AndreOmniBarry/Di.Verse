// Browser regression checks for the Operator's quick manual-reference path.
// Covers repeated Enter/Show activation while a lookup is pending, visible busy
// state, exactly one verse fetch and push, timing diagnostics, and retry after
// a failed request without losing the operator's input.
//
//   npm run test:browser -- manual-lookup
//
// Starts a disposable server and database; the repository Bible DB is not
// modified. No API keys or live external services are used.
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
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-manual-lookup-'));
const sourceDb = path.join(ROOT, 'db', 'bible.db');
fs.mkdirSync(path.join(data, 'db'), { recursive: true });
fs.copyFileSync(sourceDb, path.join(data, 'db', 'bible.db'));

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
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    if (browser) await browser.close().catch(() => {});
    srv.kill();
    fs.rmSync(data, { recursive: true, force: true });
  };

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

    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    let verseRequests = 0;
    let pushRequests = 0;
    let verseDelayMs = 600;
    let failNextVerse = false;

    await page.route('**/api/verse**', async route => {
      verseRequests++;
      if (failNextVerse) {
        failNextVerse = false;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Synthetic lookup failure for regression test' })
        });
        return;
      }
      // Keep requests deliberately staggered so the stale-result test has
      // a deterministic order: Psalm 23:1 resolves before Exodus 15:1.
      const url = route.request().url();
      const delay = /book=Exodus.*chapter=15/.test(url) ? 1500 : verseDelayMs;
      await new Promise(resolve => setTimeout(resolve, delay));
      await route.continue();
    });

    await page.route('**/api/push', async route => {
      pushRequests++;
      await route.continue();
    });

    await page.goto(BASE + '/operator');
    await page.waitForFunction(() => typeof quickGo === 'function' &&
      document.getElementById('quickGoButton'), null, { timeout: 8000 });

    console.log('— Single-flight quick reference lookup —');
    await page.fill('#quickRef', 'exo 14:14');

    const first = page.evaluate(() => quickGo());
    await page.waitForFunction(() => {
      const button = document.getElementById('quickGoButton');
      const input = document.getElementById('quickRef');
      return quickGoInFlight && button.disabled && button.textContent.includes('Loading') &&
        input.readOnly && input.getAttribute('aria-busy') === 'true';
    }, null, { timeout: 2000 });
    console.log('  ✓ button and input show an immediate, accessible busy state');

    // A second Enter/Show-equivalent call must share the in-flight promise.
    const second = page.evaluate(() => quickGo());
    await Promise.all([first, second]);

    assert.equal(verseRequests, 1, 'only one /api/verse request was sent');
    assert.equal(pushRequests, 1, 'only one projection push was sent');
    console.log('  ✓ repeated activation produced exactly one lookup and one push');

    const completed = await page.evaluate(() => ({
      reference: currentVerse && currentVerse.reference,
      input: document.getElementById('quickRef').value,
      inputReadOnly: document.getElementById('quickRef').readOnly,
      inputBusy: document.getElementById('quickRef').getAttribute('aria-busy'),
      buttonText: document.getElementById('quickGoButton').textContent.trim(),
      buttonDisabled: document.getElementById('quickGoButton').disabled,
      buttonBusy: document.getElementById('quickGoButton').getAttribute('aria-busy'),
      timing: typeof DiVerseLatencyReport === 'function' ? DiVerseLatencyReport() : {}
    }));

    assert.equal(completed.reference, 'Exodus 14:14', JSON.stringify(completed));
    assert.equal(completed.input, '', 'successful lookup clears the submitted reference');
    assert.equal(completed.inputReadOnly, false);
    assert.equal(completed.inputBusy, null);
    assert.ok(completed.buttonText.includes('Show'), completed.buttonText);
    assert.equal(completed.buttonDisabled, false);
    assert.equal(completed.buttonBusy, null);
    assert.ok(completed.timing['manual.quickGo'] && completed.timing['manual.quickGo'].count === 1,
      'quick lookup duration is recorded');
    assert.ok(completed.timing['manual.fetch'] && completed.timing['manual.fetch'].count === 1,
      'verse-fetch duration is recorded');
    assert.ok(completed.timing['manual.push'] && completed.timing['manual.push'].count === 1,
      'projection-push duration is recorded');
    console.log('  ✓ successful result, cleared input, restored controls and phase timings verified');

    console.log('— A slow manual result cannot replace a newer screen —');
    await page.fill('#quickRef', 'Exodus 15:1');
    const pushesBeforeStaleLookup = pushRequests;
    const staleLookup = page.evaluate(() => quickGo());
    await page.waitForFunction(() => !!quickGoInFlight, null, { timeout: 2000 });
    await page.evaluate(async () => {
      const data = await (await fetch('/api/verse?book=Psalms&chapter=23&verse=1&translation=KJV')).json();
      await pushVerse(Object.assign({}, data, { type: 'manual', confidence: 1 }));
    });
    await staleLookup;
    const staleState = await page.evaluate(() => ({
      screen: currentVerse && currentVerse.reference,
      queue: queue.map(item => item.reference),
      count: screenChangeCount
    }));
    assert.equal(staleState.screen, 'Psalms 23:1', JSON.stringify(staleState));
    assert.ok(staleState.queue.includes('Exodus 15:1'), JSON.stringify(staleState));
    assert.equal(pushRequests, pushesBeforeStaleLookup + 1,
      'only the newer operator push was sent; the delayed lookup was held in the queue');
    console.log('  ✓ delayed Exodus 15:1 stayed queued after Psalms 23:1 was put on screen');

    console.log('— Failure and retry readiness —');
    failNextVerse = true;
    await page.fill('#quickRef', 'John 3:16');
    const failed = await page.evaluate(() => quickGo());
    assert.equal(failed, null, 'failed lookup returns without pushing');
    assert.equal(pushRequests, 1, 'failed lookup does not push');
    const afterFailure = await page.evaluate(() => ({
      input: document.getElementById('quickRef').value,
      inputReadOnly: document.getElementById('quickRef').readOnly,
      buttonDisabled: document.getElementById('quickGoButton').disabled,
      buttonText: document.getElementById('quickGoButton').textContent.trim(),
      busy: !!quickGoInFlight
    }));
    assert.equal(afterFailure.input, 'John 3:16', JSON.stringify(afterFailure));
    assert.equal(afterFailure.inputReadOnly, false);
    assert.equal(afterFailure.buttonDisabled, false);
    assert.ok(afterFailure.buttonText.includes('Show'));
    assert.equal(afterFailure.busy, false);
    console.log('  ✓ failed lookup retains the reference and restores a retry-ready control');

    assert.deepEqual(pageErrors, [], 'no Operator page errors');
    console.log('  ✓ no page errors');
    console.log('\nManual lookup browser checks passed (5 assertions groups).');
  } finally {
    await close();
  }
})().catch(error => {
  console.error('\nManual lookup browser test failed:', error.stack || error.message);
  process.exitCode = 1;
});
