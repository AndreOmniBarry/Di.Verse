// Browser check: what every page the operator works in must hold to, measured
// in the real pages: names, contrast, sizes, no sideways scrolling, at three
// window widths; the keyboard; reduced motion; and that none of it can put
// scripture on screen by accident.
//
//   node test/browser/ui-quality.js [folder for screenshots]
const { spawn, execFileSync, execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), assert = require('assert');
let chromium; try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const audit = require('../helpers/pageAudit');
const ROOT = path.join(__dirname, '..', '..'), shots = process.argv[2];
let passed = 0; const failed = [];
const ok = (c, label) => { if (c) { passed++; console.log('  ✓ ' + label); } else { failed.push(label); console.log('  ✗ ' + label); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-ui-'));

(async () => {
  fs.mkdirSync(path.join(data, 'db'));
  execFileSync('sqlite3', [path.join(ROOT, 'db', 'bible.db'), `.backup '${path.join(data, 'db', 'bible.db')}'`]);
  const port = await new Promise(done => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
  const base = 'http://localhost:' + port;
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js')], { stdio: 'ignore', env: { ...process.env, PORT: String(port), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', DIVERSE_SKIP_WELCOME: '1',
    NODE_NO_WARNINGS: '1', GROQ_API_KEY: '', OPENAI_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' } });
  let b;
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(base + '/api/version'); break; } catch (e) { await sleep(100); } }
    const send = (method, url, body) => fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    const song = { title: 'Amazing Grace', artist: 'John Newton', language: 'English', slides: [{ section: 'Verse 1', content: 'Amazing grace, how sweet the sound' }, { section: 'Verse 2', content: 'Twas grace that taught my heart to fear' }] };
    await send('PUT', '/api/songs/' + (await send('POST', '/api/songs', song)).id, song);
    await send('POST', '/api/sermon/notes', { kind: 'point', number: 1, text: 'Faith comes by hearing', original: 'Faith comes by hearing' }).catch(() => {});
    b = await chromium.launch();
    const errors = [];
    const open = async (url, options) => { const p = await b.newPage(options); p.on('pageerror', e => errors.push(e.message)); await p.goto(base + url); await sleep(500); return p; };
    const clean = async (p, where) => { const bad = await audit(p); ok(!bad.length, where + (bad.length ? '\n      ' + bad.join('\n      ') : '')); };
    const onScreen = p => p.evaluate(() => onScreen && onScreen.type || null);
    if (shots) fs.mkdirSync(shots, { recursive: true });

    for (const [width, height] of [[1440, 860], [1024, 700], [640, 800]]) {
      console.log('— ' + width + ' wide —');
      const p = await open('/operator', { viewport: { width, height } });
      await p.fill('#quickRef', 'romans 8 28'); await p.press('#quickRef', 'Enter'); await p.waitForSelector('.queue-item');
      await p.evaluate(() => { showAlert('Example of a problem'); showAlert('Example of a note', 'Note'); });
      for (const v of ['live', 'scripture', 'sermon', 'songs', 'vset', 'history', 'settings']) {
        await p.click(`.rail-btn[data-view=${v}]`); await sleep(260);
        await clean(p, 'Operator, ' + v);
        if (shots) await p.screenshot({ path: path.join(shots, v + '-' + width + '.png') });
      }
      for (const [name, url] of [['Settings', '/setup/'], ['Bibles', '/admin/bibles.html'], ['Songs', '/admin']]) {
        await p.goto(base + url); await sleep(700);
        if (name === 'Songs') { await p.click('.song-item'); await p.waitForSelector('.slide-card', { timeout: 5000 }); }
        await clean(p, name);
        if (shots) await p.screenshot({ path: path.join(shots, 'page-' + name + '-' + width + '.png') });
      }
      await p.close();
    }

    console.log('— Every look —');
    const v = await open('/operator', { viewport: { width: 1440, height: 860 } });
    await v.fill('#quickRef', 'romans 8 28'); await v.press('#quickRef', 'Enter'); await v.waitForSelector('.queue-item');
    await v.evaluate(() => { showAlert('Example of a problem'); showAlert('Example of a note', 'Note'); });
    await v.click('.rail-btn[data-view=settings]');
    const looks = await v.$$eval('.looks input', a => a.map(i => i.value));
    ok(looks.length === 7, 'Settings offers seven looks');
    for (const look of looks.filter(l => l !== 'auto')) {
      await v.goto(base + '/operator'); await sleep(400); await v.click('.rail-btn[data-view=live]');
      await v.fill('#quickRef', 'romans 8 28'); await v.press('#quickRef', 'Enter'); await v.waitForSelector('.queue-item');
      await v.evaluate(() => { showAlert('Example of a problem'); showAlert('Example of a note', 'Note'); });
      await v.click('.rail-btn[data-view=settings]'); await v.click(`.look:has(input[value=${look}])`);
      const bad = [];
      for (const w of ['live', 'scripture', 'sermon', 'songs', 'vset', 'history', 'settings']) { await v.click(`.rail-btn[data-view=${w}]`); await sleep(230); bad.push(...(await audit(v)).map(t => w + ': ' + t)); }
      for (const url of ['/setup/', '/admin/bibles.html', '/admin']) { await v.goto(base + url); await sleep(500); if (url === '/admin') { await v.click('.song-item'); await v.waitForSelector('.slide-card'); await sleep(250); } bad.push(...(await audit(v)).map(t => url + ': ' + t)); }
      ok(!bad.length, look + ': every page readable' + (bad.length ? '\n      ' + [...new Set(bad)].join('\n      ') : ''));
    }
    await v.evaluate(() => localStorage.setItem('diverse.look', 'auto')); const now = () => v.evaluate(() => document.documentElement.dataset.look);
    await v.emulateMedia({ colorScheme: 'light' }); await v.reload(); const day = await now(); await v.emulateMedia({ colorScheme: 'dark' }); await sleep(100);
    ok(day === 'daylight' && await now() === 'studio', 'Match computer follows it, also while open');
    await v.evaluate(() => localStorage.removeItem('diverse.look')); await v.close();

    console.log('— Keyboard —');
    const p = await open('/operator', { viewport: { width: 1440, height: 860 } });
    await p.fill('#quickRef', 'john 3 16'); await p.press('#quickRef', 'Enter'); await p.waitForSelector('.queue-item');
    await p.evaluate(() => document.activeElement.blur());
    let reached = false;
    for (let i = 0; i < 60 && !reached; i++) { await p.keyboard.press('Tab'); reached = await p.evaluate(() => document.activeElement.closest('.queue-item') && /Review/.test(document.activeElement.textContent)); }
    ok(reached, 'every card button can be reached with Tab');
    ok(await p.evaluate(() => parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2), 'and shows a clear focus ring');
    await p.keyboard.press('Space'); await sleep(300);
    ok(await onScreen(p) === null && await p.evaluate(() => /Hide review/.test(document.querySelector('.queue-item').textContent)), 'Space presses the button in focus and puts nothing on screen');
    ok(await p.evaluate(() => Boolean(document.activeElement.closest('.queue-item'))), 'the place is kept when the list is redrawn');
    await p.click('.queue-item .q-ref'); await p.click('.quick-row .btn-accent'); await sleep(400);
    await p.evaluate(() => document.activeElement.blur()); await p.keyboard.press('Space'); await p.waitForFunction(() => onScreen && onScreen.type === 'verse');
    ok(true, 'Space still pushes the selected verse');
    await p.keyboard.press('ArrowRight'); await p.waitForFunction(() => /3:17/.test(document.getElementById('nowPlaying').textContent));
    ok(true, 'the arrow keys still move through the passage');
    await p.click('.nav-row .nav-main >> nth=0'); await p.waitForFunction(() => /3:16/.test(document.getElementById('nowPlaying').textContent));
    await p.keyboard.press('Escape'); await p.waitForFunction(() => !onScreen);
    await p.keyboard.press('Space'); await p.waitForFunction(() => onScreen && onScreen.type === 'verse');
    ok(true, 'after a mouse click Space still means push, as before');
    await p.keyboard.press('Escape'); await p.waitForFunction(() => !onScreen);
    await p.click('.rail-btn[data-view=songs]'); await p.focus('#songSearch'); await p.waitForSelector('#songList [role=button]', { timeout: 3000 }).catch(() => {});
    await p.keyboard.press('Tab'); await p.keyboard.press('Tab');
    await p.keyboard.press('Enter'); await p.waitForSelector('#slideList [role=button]');
    ok(await onScreen(p) === null, 'a song opens from the keyboard without showing anything');
    await p.close();

    console.log('— Narrow and short windows —');
    for (const [width, height] of [[768, 1024], [720, 450], [390, 844]]) {
      const w = await open('/operator', { viewport: { width, height } }), at = width + 'x' + height;
      await w.evaluate(() => { queue.length = 0; renderQueue(); }); await w.click('.rail-btn[data-view=live]');
      const inside = sel => w.$eval(sel, el => { const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.top >= 0 && r.bottom <= innerHeight && el.contains(hit); });
      ok(await inside('#quickRef'), at + ': finding a verse is in view');
      if (height > 560) ok(await inside('.push'), at + ': Push is in reach');
      await w.fill('#quickRef', 'jhon 3 16'); await w.press('#quickRef', 'Enter'); await w.waitForSelector('.a-do button'); await sleep(100);
      ok(await inside('.a-do button'), at + ': the offered book can be seen and pressed');
      await w.click('.a-do button'); await w.waitForSelector('.queue-item'); await sleep(100);
      ok(await inside('.queue-item button'), at + ': the verse that was found is in view');
      ok(await w.evaluate(() => getComputedStyle(document.querySelector('.bottom')).backgroundColor !== 'rgba(0, 0, 0, 0)'), at + ': nothing shows through the Push bar');
      await w.close();
    }
    console.log('— A first-time user —');
    const n = await open('/operator', { viewport: { width: 1440, height: 860 } });
    await n.evaluate(() => { queue.length = 0; renderQueue(); }); await n.click('.rail-btn[data-view=live]');
    await n.click('.push'); ok(/Find a verse first/.test(await n.textContent('#alertContainer')) && await onScreen(n) === null, 'Push with nothing waiting says what to do');
    ok(await n.isVisible('#noScreen'), 'says so when no audience screen is open');
    await n.fill('#quickRef', 'jhon 3 16'); await n.press('#quickRef', 'Enter'); await n.waitForSelector('.a-do button');
    ok(await n.textContent('.a-do button') === 'John 3:16' && await n.evaluate(() => !queue.length && !onScreen), 'a misspelt book is offered, not guessed');
    await n.click('.a-do button'); await n.waitForSelector('.queue-item');
    ok(await onScreen(n) === null && /John 3:16/.test(await n.textContent('.queue-item')), 'choosing it queues the verse and shows nothing');
    await n.click('.push'); await n.waitForFunction(() => onScreen);
    ok(!(await n.evaluate(() => document.getElementById('onAirTag').classList.contains('on'))), 'the live light stays off while no screen can show it');
    const [screen] = await Promise.all([n.waitForEvent('popup'), n.click('#noScreen button')]);
    await n.waitForFunction(() => screenCount === 1); await screen.waitForFunction(() => /God so loved/.test(document.body.innerText));
    ok(!(await n.isVisible('#noScreen')) && await n.evaluate(() => document.getElementById('onAirTag').classList.contains('on')), 'Open screen shows the verse there and lights the live light');
    for (const q of ['romans 8 28', 'psalm 23 1', 'isaiah 40 31', 'genesis 1 1', 'mark 9 23']) { await n.fill('#quickRef', q); await n.press('#quickRef', 'Enter'); await n.waitForFunction(() => document.getElementById('quickRef').value === ''); }
    await n.evaluate(() => { document.getElementById('alertContainer').innerHTML = ''; showAlert('Example of a problem'); });
    ok(await n.evaluate(() => { const r = document.querySelector('.alert-box').getBoundingClientRect(); const e = document.elementFromPoint(r.x + 20, r.bottom - 6); return r.height > 30 && Boolean(e && e.closest('.alert-box')); }), 'a warning is in full view although the queue is long');
    const had = await n.evaluate(() => queue.map(q => q.reference));
    await n.click('.q-drop >> nth=1');
    ok(JSON.stringify(await n.evaluate(() => queue.map(q => q.reference))) === JSON.stringify(had.filter((x, i) => i !== 1)) && await onScreen(n) === 'verse', 'a card can be taken out of the queue; the screen is untouched');
    ok(/King James Version/.test(await n.evaluate(() => translationSelect.selectedOptions[0].textContent)), 'the Bible list gives names, not only codes');
    await n.click('.rail-btn[data-view=sermon]'); await n.click('text=New sermon'); await n.waitForSelector('dialog.ask'); await sleep(400);
    await clean(n, 'a question in the page is readable and named');
    await n.keyboard.press('Escape'); await n.waitForSelector('dialog.ask', { state: 'detached' });
    ok(await onScreen(n) === 'verse', 'Escape closes a question without clearing the screen');
    await screen.close(); await n.waitForFunction(() => screenCount === 0); ok(await n.isVisible('#noScreen'), 'closing the screen is noticed at once');
    await n.goto(base + '/admin/bibles.html'); await n.fill('#filter', 'young'); await sleep(100);
    ok(await n.$$eval('#installed tr:not([hidden])', a => a.length) === 1, 'a translation can be found in a long list');
    await n.evaluate(() => { scrollTo(0, 0); say('Example answer', true); });
    ok(await n.evaluate(() => { const r = document.getElementById('msg').getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0; }), 'the answer to a button is always in view');
    await n.close();

    console.log('— Reduced motion —');
    for (const url of ['/operator', '/setup/']) {
      const r = await open(url, { reducedMotion: 'reduce' });
      const moving = await r.evaluate(() => { if (window.showView) showView('scripture'); return document.getAnimations().length; });
      ok(moving === 0, url + ' has nothing moving'); await r.close();
    }
    ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
    console.log(`\n${passed} checks passed`);
    if (failed.length) throw new Error(failed.length + ' failed');
  } finally { if (b) await b.close(); server.kill(); await sleep(200); fs.rmSync(data, { recursive: true, force: true }); }
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
