// Browser check: the search box, long passages and the reading buttons
// (v1.12.2), through the real Operator page and server, with no AI key and no
// connection to anything but this computer.
//
//   node test/browser/search-and-read.js   (or npm run test:browser)
const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(execFileSync(process.execPath, ['-e', "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString());
const BASE = 'http://localhost:' + PORT;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-search-read-'));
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
    const outside = [];
    await ctx.route(u => u.hostname !== 'localhost', r => { outside.push(r.request().url()); r.abort(); });
    const scr = await ctx.newPage(); await scr.goto(BASE + '/projection');
    const op = await ctx.newPage();
    const errs = []; op.on('pageerror', e => errs.push(e.message));
    await op.goto(BASE + '/operator');
    await op.waitForFunction(() => translations.KJV && translations.KJV.available && translations.ASV);
    const reset = async code => { await op.evaluate(async c => { queue.length = 0; recentlyQueued = {}; storyPreviewCache = {}; document.getElementById('alertContainer').innerHTML = ''; setTranslation(c, false); await clearScreen(); renderQueue(); }, code || 'KJV'); await op.waitForTimeout(100); };
    // types, presses Enter, and times until its card is in the queue
    const look = async text => {
      await op.fill('#quickRef', text);
      const t0 = Date.now();
      await op.press('#quickRef', 'Enter');
      await op.waitForFunction(() => document.getElementById('quickRef').value === '' || document.querySelector('#alertContainer .a-msg'), null, { timeout: 9000, polling: 10 });
      return Date.now() - t0;
    };
    const top = () => op.evaluate(() => queue[0] && { ref: queue[0].reference, text: queue[0].text, note: queue[0].note || '', translation: queue[0].translation, type: queue[0].type });
    const screen = () => op.evaluate(() => currentVerse ? currentVerse.reference + ' ' + currentVerse.translation : null);
    const alerts = () => op.evaluate(() => [...document.querySelectorAll('#alertContainer .a-msg')].map(e => e.textContent));
    const card = name => op.locator('#queueContainer .queue-item').first().locator(`button:has-text("${name}")`);

    await check('the owner\'s search: "I must do the works of him that sent me while it is day." finds John 9:4', async () => {
      await reset();
      timings['first phrase search after opening the page (ms)'] = await look('I must do the works of him that sent me while it is day.');
      const c = await top();
      assert.equal(c.ref, 'John 9:4'); assert.equal(c.translation, 'KJV');
      assert.match(c.text, /^I must work the works of him that sent me/);
      assert.match(c.note, /\d+% match/);
      assert.equal(await screen(), null, 'typed searches wait for the operator');
      await card('Full passage').click();
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'John 9:4');
      await scr.waitForFunction(() => /John 9:4/.test(document.getElementById('ltRef').textContent));
    });

    await check('the same words with another edition selected give that edition\'s own text', async () => {
      await reset('ASV');
      await look('I must do the works of him that sent me while it is day.');
      const c = await top();
      assert.equal(c.ref + ' ' + c.translation, 'John 9:4 ASV'); assert.match(c.text, /^We must work/);
    });

    await check('misspelt words, part of a verse, a paraphrase and an exact reference', async () => {
      const t = [];
      for (const [q, ref] of [['all things work togther for good', 'Romans 8:28'], ['works of him that sent me', 'John 9:4'], ['god loved the world so much he gave his son', 'John 3:16'],
        ['Ephesians 3:4', 'Ephesians 3:4'], ['jn 3:16', 'John 3:16'], ['the lord is my shepherd i shall not want he maketh me to lie down in green pastures', 'Psalms 23:1-2']]) {
        await reset(); t.push(await look(q));
        assert.equal((await top()).ref, ref, q);
      }
      timings['searches and references, typed to card (ms)'] = t;
      assert.ok(Math.max(...t) < 1000, JSON.stringify(t));
    });

    await check('a Bible event typed in plain words: its passage, its parallels, opened from its first verse', async () => {
      await reset();
      await look('feeding of the five thousand');
      assert.equal((await top()).ref, 'John 6:1–14');
      await op.waitForFunction(() => queue[0].previewText);
      assert.match(await op.locator('#queueContainer .queue-item').first().innerText(), /also told in Matthew 14:13–21/);
      await card('Open from start').click();
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'John 6:1');
    });

    await check('words that are in no verse: said so, nothing queued', async () => {
      await reset(); await look('kelechi bought tomatoes from the market');
      assert.match((await alerts()).join(), /No verse found/);
      assert.equal(await top(), undefined);
    });

    // ── reading ──
    await check('a long range is one card with its whole text; reading it never changes the screen', async () => {
      await reset();
      timings['25 verses, typed to readable card (ms)'] = await look('Numbers 11:10-34');
      assert.equal((await top()).ref, 'Numbers 11:10–34');
      const t0 = Date.now();
      await card('Review').click();
      const text = await op.locator('#queueContainer .queue-item').first().innerText();
      timings['Review pressed to full text shown (ms)'] = Date.now() - t0;
      assert.match(text, /Moses heard the people weep/i); assert.match(text, /buried the people that lusted/i);
      assert.equal(await screen(), null);
      await card('Open from start').click();
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'Numbers 11:10');
      await op.click('button:has-text("Next verse")');
      await op.waitForFunction(() => currentVerse.reference === 'Numbers 11:11');
    });

    await check('the longest chapter opens for reading in under a second (176 verses)', async () => {
      await reset();
      const ms = await look('Psalms 119:1-176');
      await card('Review').click();
      assert.match(await op.locator('#queueContainer .queue-item').first().innerText(), /gone astray like a lost sheep/);
      timings['Psalm 119 (176 verses), typed to readable card (ms)'] = ms;
      assert.ok(ms < 1000, ms + ' ms');
    });

    await check('a passage that cannot be loaded says so on its card, and Review tries again', async () => {
      await reset();
      let fail = true;
      await op.route('**/api/story/passage?**', r => fail ? r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'the edition is being imported' }) }) : r.continue());
      await op.evaluate(() => setTranslation('KJV', false));
      await look('the prodigal son');
      await op.waitForFunction(() => queue[0] && queue[0].previewError);
      const item = op.locator('#queueContainer .queue-item').first();
      assert.match(await item.innerText(), /Preview unavailable in KJV: the edition is being imported/);
      fail = false;
      await card('Review').click();
      await op.waitForFunction(() => queue[0].previewText);
      assert.match(await item.innerText(), /certain man had two sons/i);
      await op.unroute('**/api/story/passage?**');
    });

    await check('two pushes that cross on the way: the later one stays, on screen and on this page', async () => {
      await reset();
      let first = true;
      await op.route('**/api/push', async r => { if (first) { first = false; await new Promise(ok => setTimeout(ok, 500)); } await r.continue(); });
      const verse = (reference, n) => ({ reference, translation: 'KJV', text: 'x', book: 'John', chapter: 3, verse: n, type: 'manual' });
      await op.evaluate(async ([a, b]) => { await Promise.all([pushVerse(a), pushVerse(b)]); }, [verse('John 3:1', 1), verse('John 3:2', 2)]);
      assert.equal(await op.evaluate(() => currentVerse.reference), 'John 3:2');
      assert.match(await screen(), /John 3:2/);
      await op.unroute('**/api/push');
    });

    await check('a Clear that fails is reported, and the page still says what is on screen', async () => {
      await op.route('**/api/push', r => r.fulfill({ status: 500, body: '{}' }));
      await op.keyboard.press('Escape');
      await op.waitForFunction(() => /NOT cleared/.test(document.body.innerText));
      assert.equal(await op.evaluate(() => currentVerse.reference), 'John 3:2');
      await op.unroute('**/api/push');
      await op.keyboard.press('Escape');
      await op.waitForFunction(() => currentVerse === null);
      assert.equal(await screen(), null);
    });

    await check('while a passage is being put up its buttons rest; a server that never answers is reported', async () => {
      await reset(); await look('John 3:16');
      let sent = 0;
      await op.evaluate(() => { PUSH_TIMEOUT_MS = 900; });
      await op.route('**/api/push', () => { sent++; });   // never answered
      await card('Full passage').click();
      const busy = op.locator('#queueContainer .queue-item').first().locator('button[aria-busy="true"]');
      assert.ok(await busy.count() > 0, 'busy state');
      assert.equal(await op.locator('#quickRef').isEnabled(), true, 'the rest of the page is usable');
      await op.waitForFunction(() => /Push failed/.test(document.getElementById('alertContainer').textContent), null, { timeout: 4000 });
      assert.equal(await busy.count(), 0, 'and can be pressed again');
      assert.equal(sent, 1);
      await op.unroute('**/api/push'); await op.evaluate(() => { PUSH_TIMEOUT_MS = 8000; });
      await card('Full passage').click();
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'John 3:16');
    });

    // ── editions ──
    await check('"Show in ASV": the verse on screen in the edition chosen, at once, in its own words', async () => {
      await reset(); await look('John 3:16'); await card('Full passage').click();
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'John 3:16');
      await op.selectOption('#translationSelect', 'ASV');
      await op.waitForSelector('#showInEdition');
      assert.equal(await screen(), 'John 3:16 KJV', 'choosing an edition alone does not change the screen');
      const t0 = Date.now();
      await op.click('#showInEdition');
      await scr.waitForFunction(() => /ASV/.test(document.body.innerText) && /eternal life/.test(document.getElementById('ltText').textContent), null, { polling: 10 });
      timings['Show in ASV: click to projection (ms)'] = Date.now() - t0;
      await op.waitForFunction(() => currentVerse.translation === 'ASV');
      assert.equal(await op.locator('#showInEdition').count(), 0);
    });

    await check('an edition chosen later wins over the slow answer of an earlier one', async () => {
      await reset(); await look('Romans 8:28'); await card('Full passage').click();
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'Romans 8:28');
      await op.evaluate(() => { verseResponseCache.clear(); });
      await op.route(u => u.pathname === '/api/verse' && u.searchParams.get('translation') === 'YLT', async r => { await new Promise(f => setTimeout(f, 900)); await r.continue().catch(() => {}); });
      await op.evaluate(() => { setTranslation('YLT', false); showInEdition(); });
      await op.waitForTimeout(100);
      await op.evaluate(async () => { setTranslation('ASV', false); await showInEdition(); });
      await op.waitForTimeout(1500);
      assert.equal(await screen(), 'Romans 8:28 ASV');
      await op.unrouteAll({ behavior: 'ignoreErrors' });
    });

    await check('an edition without the verse: the screen stays, and the operator is told', async () => {
      await reset(); await look('John 3:16'); await card('Full passage').click();
      await op.waitForFunction(() => currentVerse && currentVerse.reference === 'John 3:16');
      await op.route(u => u.pathname === '/api/verse' && u.searchParams.get('translation') === 'BBE', async r => { const v = await (await fetch(BASE + '/api/verse?book=John&chapter=3&verse=16&translation=KJV')).json(); r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...v, fallback: true, requestedTranslation: 'BBE', fallbackReason: 'this edition has no John' }) }); });
      await op.evaluate(async () => { verseResponseCache.clear(); setTranslation('BBE', false); await showInEdition(); });
      assert.equal(await screen(), 'John 3:16 KJV');
      assert.match((await alerts()).join(), /BBE could not give John 3:16.*screen is unchanged/);
    });

    await check('nothing left this computer, and no page errors', async () => { assert.deepEqual(outside, []); assert.deepEqual(errs, []); });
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
