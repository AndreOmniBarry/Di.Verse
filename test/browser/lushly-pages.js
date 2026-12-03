// Browser check: the supporting pages in the Lushly frame (Songs, Bibles,
// Setup, About), driven through the real pages.
//   Songs: create from pasted lyrics, edit, add and remove slides, delete.
//   Bibles: installed list, guards on the two import forms.
//   Setup: privacy switch round trip.
//   Frame: sidebar destinations, navigation palette, sidebar toggle,
//   appearance kept across pages, server status, skip link, keyboard,
//   no horizontal scrolling at small windows, zoom and high text size.
//
//   node test/browser/lushly-pages.js [screenshot-folder]
//
// Starts its own Di.Verse on a free port with a throwaway copy of
// db/bible.db. Never touches db/bible.db.
const { spawn, execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const assert = require('assert');
const { contrastScan } = require('./contrast');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const shots = process.argv[2];

const freePort = () => new Promise((resolve, reject) => {
  const p = net.createServer(); p.once('error', reject);
  p.listen(0, '127.0.0.1', () => { const port = p.address().port; p.close(() => resolve(port)); });
});
let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log('  ✓ ' + label); };
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const src = path.join(ROOT, 'db', 'bible.db');
  if (!fs.existsSync(src)) throw new Error('db/bible.db not found: run npm run seed first');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-lushly-'));
  fs.mkdirSync(path.join(data, 'db'));
  fs.copyFileSync(src, path.join(data, 'db', 'bible.db'));
  // a synthetic service today (references and timings only, no wording)
  const now = new Date(), dayName = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
  const t0 = new Date(now); t0.setHours(0, 30, 0, 0);
  const at = s => +t0 + s * 1000, ev = [];
  for (let i = 0; i < 12; i++) ev.push({ t: at(i * 60), kind: 'audio', okSec: 58, whisperSec: 2, speechSec: 40, rebuilds: 0, level: 0.3 });
  ev.push({ t: at(100), kind: 'pushed', ref: 'Romans 8:28', why: 'auto', via: 'captions' });
  ev.push({ t: at(200), kind: 'pushed', ref: 'Isaiah 59:19', why: 'auto', via: 'captions' });
  ev.push({ t: at(206), kind: 'pushed', ref: 'Isaiah 59:9', why: 'auto', via: 'whisper' });
  ev.push({ t: at(300), kind: 'pushed', ref: 'John 3:17', why: 'auto', via: 'captions' }, { t: at(303), kind: 'cleared' });
  ev.push({ t: at(400), kind: 'pushed', ref: 'John 3:16', why: 'manual', listening: true });
  ev.push({ t: at(500), kind: 'missed' });
  fs.mkdirSync(path.join(data, 'logs', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(data, 'logs', 'sessions', dayName + '.jsonl'), ev.map(e => JSON.stringify(e)).join('\n') + '\n');
  const PORT = await freePort(), base = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
    OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' }, stdio: 'ignore' });
  const cleanup = () => { srv.kill(); fs.rmSync(data, { recursive: true, force: true }); };
  const b = await chromium.launch();
  try {
    for (let i = 0; i < 150; i++) { try { await fetch(base + '/api/translations'); break; } catch (e) { await wait(100); } }
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const errs = [];
    const open = async url => {
      const p = await ctx.newPage();
      p.on('pageerror', e => errs.push(url + ': ' + e.message));
      p.on('dialog', d => d.accept());
      await p.goto(base + url); await p.waitForTimeout(900);
      return p;
    };
    const songs = async q => (await (await fetch(base + '/api/songs/search?q=' + encodeURIComponent(q || ''))).json());

    console.log('— Songs —');
    let p = await open('/admin');
    ok(/\d+ songs?/.test(await p.textContent('#songCount')), 'song count shown in the command bar');
    ok(await p.$('.cmdbar #songCount') && await p.$('.cmdbar button:has-text("Add Song")'), 'page actions moved into the command bar with their ids');
    await p.click('text=Add Song');
    await p.fill('#fTitle', 'Lushly Test Hymn');
    await p.fill('#fArtist', 'QA');
    await p.fill('#pasteLyrics', '[Verse 1]\nLine one\nLine two\nLine three\n\nChorus:\nSing it\nSing again');
    await p.click('text=Split into slides');
    ok(await p.$$eval('.slide-card', n => n.length) === 3, 'pasted lyrics split into three slides (two lines each)');
    ok(await p.inputValue('#section-2') === 'Chorus', 'section names detected from the paste');
    await p.click('text=+ Add Slide');
    await p.fill('#content-3', 'Extra slide');
    await p.click('#slide-3 button[aria-label="Remove slide"]');
    ok(await p.$$eval('.slide-card', n => n.length) === 3, 'adding then removing a slide keeps the others');
    await p.click('text=Create Song'); await p.waitForTimeout(900);
    ok(/Song created!/.test(await p.textContent('#toast')), 'toast confirms the new song');
    let found = (await songs('Lushly Test Hymn')).find(s => s.title === 'Lushly Test Hymn');
    ok(found, 'song stored through the API');
    const slides = await (await fetch(base + '/api/songs/' + found.id + '/slides')).json();
    ok(slides.length === 3 && slides[2].section === 'Chorus', 'its three slides stored, with sections');
    ok(await p.$('.song-item.active:has-text("Lushly Test Hymn")'), 'the new song is selected in the list');
    await p.fill('#content-0', 'Line one (edited)\nLine two');
    await p.click('text=Save Changes'); await p.waitForTimeout(900);
    ok(/Changes saved!/.test(await p.textContent('#toast')), 'toast confirms the edit');
    const edited = await (await fetch(base + '/api/songs/' + found.id + '/slides')).json();
    ok(edited.length === 3 && /edited/.test(edited[0].content), 'edit replaces the slide (no duplicates)');
    await p.fill('#searchInput', 'Lushly Test'); await p.waitForTimeout(500);
    ok(await p.$$eval('.song-item', n => n.length) >= 1, 'search filters the list');
    await p.focus('.song-item'); await p.keyboard.press('Enter'); await p.waitForTimeout(500);
    ok(await p.inputValue('#fTitle') === 'Lushly Test Hymn', 'a song opens from the keyboard (Enter)');
    await p.click('button:has-text("Delete")'); await p.waitForTimeout(900);
    ok(!(await songs('Lushly Test Hymn')).some(s => s.title === 'Lushly Test Hymn'), 'delete removes it');
    ok(await p.isVisible('.empty-editor'), 'the editor returns to its empty state');
    const iconBox = await p.$eval('.empty-editor .icon', e => e.getBoundingClientRect().bottom);
    const textBox = await p.$eval('.empty-editor p', e => e.getBoundingClientRect().top);
    ok(iconBox <= textBox, 'empty-state icon sits above its text (defect fixed)');
    if (shots) await p.screenshot({ path: path.join(shots, 'songs.png') });
    await p.close();

    console.log('— Bibles —');
    p = await open('/admin/bibles.html');
    ok(/KJV/.test(await p.textContent('#installed')), 'installed translations listed');
    await p.click('#archivePreviewBtn'); await p.waitForTimeout(200);
    ok(/Choose a ZIP archive first/.test(await p.textContent('#msg')), 'archive preview asks for a file first');
    ok(await p.isVisible('#msg'), 'the message is visible without scrolling (sticky)');
    await p.click('#importBtn'); await p.waitForTimeout(200);
    ok(/Choose the file\(s\) first/.test(await p.textContent('#msg')), 'file import asks for a file first');
    ok(await p.isDisabled('#archiveImportBtn'), 'archive import stays disabled until a preview');
    if (shots) await p.screenshot({ path: path.join(shots, 'bibles.png') });
    await p.close();

    console.log('— Setup —');
    p = await open('/setup/');
    await p.click('#storeTranscriptText'); await p.waitForTimeout(800);
    ok(/enabled/.test(await p.textContent('#privacyMsg')), 'privacy switch on (after the confirmation)');
    ok((await (await fetch(base + '/api/diag/report')).json()).privacy.storeTranscriptText === true, 'stored on the server');
    await p.click('#storeTranscriptText'); await p.waitForTimeout(800);
    ok((await (await fetch(base + '/api/diag/report')).json()).privacy.storeTranscriptText === false, 'and off again');
    const box = await p.$eval('#storeTranscriptText', e => { const r = e.getBoundingClientRect(), l = e.closest('label').getBoundingClientRect(); return { w: r.width, gap: r.left - l.left }; });
    ok(box.w < 30 && box.gap < 5, 'privacy checkbox sits beside its label (defect fixed)');
    await p.close();

    console.log('— Health & Reports —');
    p = await open('/setup/'); await p.waitForTimeout(3500);
    ok(await p.$('#health .ready .ring') && /checks ready/.test(await p.textContent('#health .ready')), 'readiness summary with the count of checks ready');
    ok(await p.$$eval('#health .ck', n => n.length) >= 8, 'every check shown as a card');
    ok(/Listening backup/.test(await p.textContent('#health .attn')), 'checks that need attention raised as banners');
    const rep = await p.textContent('#report');
    ok(/false alarms/.test(rep) && /disputed \(two readings\)/.test(rep), 'report shows false alarms and disputed readings');
    ok(await p.$$eval('#report .tl', n => n.length) === 4, 'four items need a look (false alarm, disputed, typed, missed)');
    ok(/Disputed/.test(rep) && /Isaiah 59:19 → Isaiah 59:9/.test(rep), 'the disputed pair is named');
    ok(!/"null"/.test(rep) && /wording not stored/.test(rep), 'missed wording says not stored (was shown as "null")');
    ok(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), 'the window itself never scrolls (the page scrolls inside the frame)');
    if (shots) await p.screenshot({ path: path.join(shots, 'health.png') });
    await p.close();
    p = await open('/setup/#settings'); await p.waitForTimeout(3500);
    const top = await p.$eval('#hKeys', e => e.getBoundingClientRect().top);
    ok(top > 0 && top < 300, 'a link to Settings lands on Keys and links after the page fills in');
    ok(await p.getAttribute('.sidebar a[title="Settings"]', 'aria-current') === 'page', 'and the sidebar marks Settings');
    await p.close();

    console.log('— Frame —');
    p = await open('/about');
    for (const [label, url] of [['Live Operator', '/operator'], ['Bibles', '/admin/bibles.html'], ['Songs', '/admin'], ['Health & Reports', '/setup/#health'], ['Settings', '/setup/#settings'], ['About', '/about']]) {
      ok((await p.getAttribute(`.sidebar a.nav-item[title="${label}"]`, 'href')) === url, `sidebar: ${label} → ${url}`);
    }
    ok(await p.getAttribute('.sidebar a[title="About"]', 'aria-current') === 'page', 'current page marked');
    await p.waitForTimeout(400);
    ok(/Running/.test(await p.textContent('#lyStatus')) && /screens?/.test(await p.textContent('#lyStatus')), 'server status shown from /api/status');
    await p.keyboard.press('Tab');
    ok(await p.evaluate(() => document.activeElement.classList.contains('skip-link')), 'first Tab reaches the skip link');
    await p.keyboard.press('Control+K');
    ok(await p.isVisible('.palette'), 'Ctrl+K opens the navigation palette');
    await p.keyboard.type('songs'); await p.keyboard.press('Enter'); await p.waitForTimeout(900);
    ok(/\/admin\/?$/.test(p.url()), 'palette navigates (Songs)');
    await p.click('#lyAppearanceOpen');
    await p.click('#lyAppearance button[data-pref="theme"][data-value="light"]');
    ok(await p.getAttribute('body', 'data-theme') === 'light', 'appearance: light theme applied');
    await p.click('#lyAppearance button[data-pref="contrast"][data-value="high"]');
    ok(await p.getAttribute('body', 'data-contrast') === 'high', 'appearance: high contrast applied');
    await p.keyboard.press('Escape');
    ok(await p.isHidden('#lyAppearance'), 'Escape closes the appearance menu');
    await p.goto(base + '/admin/bibles.html'); await p.waitForTimeout(600);
    ok(await p.getAttribute('body', 'data-theme') === 'light' && await p.getAttribute('body', 'data-contrast') === 'high', 'appearance kept on the next page');
    await p.keyboard.press('Control+Backslash');
    ok(await p.getAttribute('#app', 'data-sidebar') === 'collapsed', 'Ctrl+\\ collapses the sidebar');
    await p.goto(base + '/setup/'); await p.waitForTimeout(600);
    ok(await p.getAttribute('#app', 'data-sidebar') === 'collapsed', 'collapsed state remembered');
    await p.evaluate(() => localStorage.clear());
    await p.close();

    console.log('— Contrast (WCAG 2.2 AA), whole page, four modes —');
    const bat = await (await fetch(base + '/api/audio-bridge/connector.bat')).text();
    const bridgeToken = (bat.match(/audio-bridge\?token=([a-f0-9]{48})/) || [])[1];
    ok(bridgeToken, 'audio bridge pairing link available');
    const cc = await b.newContext({ viewport: { width: 1440, height: 900 } });
    for (const [theme, contrast] of [['dark', 'normal'], ['light', 'normal'], ['dark', 'high'], ['light', 'high']]) {
      let fails = [];
      for (const url of ['/setup/', '/admin', '/admin/bibles.html', '/about', '/audio-bridge?token=' + bridgeToken]) {
        const q = await cc.newPage(); q.on('pageerror', e => errs.push(url + ': ' + e.message));
        await q.goto(base + url);
        await q.evaluate(([t, c]) => localStorage.setItem('diverse.appearance', JSON.stringify({ theme: t, contrast: c, motion: 'reduced' })), [theme, contrast]);
        await q.reload(); await q.waitForTimeout(900);
        if (url === '/admin' && await q.$('.song-item')) { await q.click('.song-item'); await q.waitForTimeout(400); }
        fails = fails.concat((await q.evaluate(contrastScan, true)).map(f => url.split('?')[0] + ': ' + f));
        await q.close();
      }
      ok(fails.length === 0, theme + (contrast === 'high' ? ' high contrast' : '') + ': all text on the supporting pages meets AA' + (fails.length ? '\n      ' + fails.slice(0, 12).join('\n      ') : ''));
    }
    await cc.close();

    console.log('— Small windows, zoom and text size —');
    for (const [w, h, dpr, extra] of [[1024, 640, 1, ''], [1280, 720, 1.25, ''], [1366, 768, 1.5, ''], [1440, 900, 2, ''], [1280, 800, 1, 'scale']]) {
      const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
      if (extra === 'scale') await c.addInitScript(() => localStorage.setItem('diverse.appearance', JSON.stringify({ scale: '1.25' })));
      for (const url of ['/admin', '/admin/bibles.html', '/setup/', '/about']) {
        const q = await c.newPage(); q.on('pageerror', e => errs.push(url + ': ' + e.message));
        await q.goto(base + url); await q.waitForTimeout(500);
        const over = await q.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        ok(!over, `no sideways scrolling: ${url} at ${w}×${h} @${dpr}x${extra ? ' with 125 % text' : ''}`);
        await q.close();
      }
      await c.close();
    }

    ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    console.log(`\n${passed} checks passed`);
  } finally { await b.close(); cleanup(); }
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
