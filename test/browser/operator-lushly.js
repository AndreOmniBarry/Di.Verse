// Browser check: the Operator's Classic / Lushly interface switch.
//   Classic is the default and loads nothing from Lushly.
//   ?ui=lushly applies for one visit; the Settings switch saves the choice,
//   and never reloads the page while listening.
//   Lushly keeps every Classic element ID and runs the same live shortcuts:
//   / Space R Esc M ← → Alt+1..7 H, plus Ctrl+K (palette) and Ctrl+\ (rail).
//   Esc with the palette open closes it and does not clear the screens.
//   Status Aperture shows the screens the server knows about.
//   Appearance (theme, contrast) is shared with the other Lushly pages.
//   Text contrast (WCAG 2.2 AA, 4.5:1) in dark, light and both high-contrast
//   modes; no sideways scrolling from 1024 px to 2560 px at 100–150 %.
//
//   node test/browser/operator-lushly.js [screenshot-folder]
//
// Starts its own Di.Verse on a free port with a throwaway copy of
// db/bible.db. Never touches db/bible.db.
const { spawn, execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const assert = require('assert');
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

// Every visible text node's colour against the first opaque background behind
// it. Returns the failures (normal text under 4.5:1, large text under 3:1).
function contrastScan() {
  function rgba(s) { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
  function lum(c) { return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]); function ch(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); } }
  function mix(top, bottom) { const a = top[3]; return [0, 1, 2].map(i => top[i] * a + bottom[i] * (1 - a)).concat(1); }
  function bgOf(el) {
    const stack = [];
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage !== 'none' && !/gradient/.test(cs.backgroundImage)) return null; // image: skip
      const c = rgba(cs.backgroundColor);
      if (c && c[3] > 0) { stack.push(c); if (c[3] >= 1) break; }
    }
    let out = [255, 255, 255, 1];
    for (let i = stack.length - 1; i >= 0; i--) out = mix(stack[i], out);
    return out;
  }
  const fails = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent.trim()) continue;
    const el = n.parentElement;
    if (!el || el.closest('[hidden], option, script, style, iframe, [aria-hidden="true"]')) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
    // disabled controls and placeholder-like interim text are exempt (WCAG 1.4.3)
    if (el.closest('[disabled], .interim')) continue;
    let opacity = 1; for (let e = el; e; e = e.parentElement) opacity *= +getComputedStyle(e).opacity;
    const bg = bgOf(el); if (!bg) continue;
    const fgc = rgba(cs.color); const fg = mix([fgc[0], fgc[1], fgc[2], fgc[3] * opacity], bg);
    const [x, y] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    const ratio = (x + 0.05) / (y + 0.05);
    const size = parseFloat(cs.fontSize), bold = +cs.fontWeight >= 700;
    const large = size >= 24 || (bold && size >= 18.66);
    if (ratio < (large ? 3 : 4.5)) fails.push(n.textContent.trim().slice(0, 40) + ' (' + ratio.toFixed(2) + ':1, ' + (el.id ? '#' + el.id : el.className || el.tagName) + ')');
  }
  return fails;
}

(async () => {
  const src = path.join(ROOT, 'db', 'bible.db');
  if (!fs.existsSync(src)) throw new Error('db/bible.db not found: run npm run seed first');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-oply-'));
  fs.mkdirSync(path.join(data, 'db'));
  fs.copyFileSync(src, path.join(data, 'db', 'bible.db'));
  const PORT = await freePort(), base = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
    OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' }, stdio: 'ignore' });
  const cleanup = () => { srv.kill(); fs.rmSync(data, { recursive: true, force: true }); };
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const errs = [];
  try {
    for (let i = 0; i < 150; i++) { try { await fetch(base + '/api/translations'); break; } catch (e) { await wait(100); } }
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    const open = async (url, c) => {
      const p = await (c || ctx).newPage();
      p.on('pageerror', e => errs.push(url + ': ' + e.message));
      p.on('dialog', d => d.accept());
      await p.goto(base + url); await p.waitForTimeout(1200);
      return p;
    };
    const ui = p => p.evaluate(() => document.documentElement.getAttribute('data-ui'));
    const bg = (p, sel) => p.$eval(sel, e => getComputedStyle(e).backgroundColor);
    const sheets = p => p.evaluate(() => [...document.styleSheets].map(s => s.href || '').filter(h => /\/design\//.test(h)));
    const ids = p => p.evaluate(() => [...document.querySelectorAll('[id]')].map(e => e.id).filter(id => !/^ly/.test(id)).sort());

    console.log('— Classic stays the default —');
    let p = await open('/operator');
    ok(await ui(p) === null, 'no interface chosen: Classic');
    ok((await sheets(p)).length === 0, 'Classic loads no Lushly stylesheet');
    ok(!(await p.$('#lyOverlay')) && !(await p.$('#lyScreens')), 'Classic gets no Lushly controls');
    ok(await bg(p, 'body') === 'rgb(11, 20, 36)' && await bg(p, 'aside.program') === 'rgb(7, 13, 24)', 'Classic colours unchanged (navy 900 page, navy 950 program column)');
    ok(await p.inputValue('#uiSelect') === 'classic', 'Settings shows Classic');
    const classicIds = await ids(p);
    await p.close();

    console.log('— ?ui=lushly: one visit, not saved —');
    p = await open('/operator?ui=lushly');
    ok(await ui(p) === 'lushly', '?ui=lushly turns Lushly on');
    ok((await sheets(p)).length === 2, 'lushly.css and operator-lushly.css loaded');
    ok(await bg(p, 'body') === 'rgb(9, 14, 23)', 'page uses the Lushly ink');
    const lushlyIds = await ids(p);
    const missing = classicIds.filter(id => !lushlyIds.includes(id));
    ok(missing.length === 0, 'all ' + classicIds.length + ' Classic element IDs present in Lushly' + (missing.length ? ' (missing ' + missing.join(', ') + ')' : ''));
    ok(await p.evaluate(() => { try { return localStorage.getItem('diverse.operatorUi'); } catch (e) { return 'x'; } }) === null, '?ui= did not save a choice');
    await p.goto(base + '/operator'); await p.waitForTimeout(800);
    ok(await ui(p) === null, 'next visit without ?ui= is Classic again');
    await p.close();

    console.log('— Settings switch —');
    p = await open('/operator');
    await p.evaluate(() => showView('settings'));
    await Promise.all([p.waitForNavigation(), p.selectOption('#uiSelect', 'lushly')]);
    await p.waitForTimeout(800);
    ok(await ui(p) === 'lushly', 'choosing Lushly reloads into Lushly');
    ok(await p.evaluate(() => localStorage.getItem('diverse.operatorUi')) === 'lushly', 'choice saved on this laptop');
    await p.evaluate(() => { isListening = true; showView('settings'); });
    await p.selectOption('#uiSelect', 'classic'); await p.waitForTimeout(600);
    ok(await ui(p) === 'lushly' && /next time the Operator opens/.test(await p.textContent('#alertContainer')), 'while listening the switch saves but does not reload');
    ok(await p.evaluate(() => localStorage.getItem('diverse.operatorUi')) === 'classic', 'Classic saved for the next visit');
    await p.evaluate(() => { isListening = false; localStorage.setItem('diverse.operatorUi', 'lushly'); });
    await p.close();

    console.log('— Live shortcuts in Lushly —');
    p = await open('/operator');
    ok(await ui(p) === 'lushly', 'saved choice opens Lushly');
    await p.evaluate(() => showView('live')); // the page reopens on the last section (Settings, above)
    await p.keyboard.press('/');
    ok(await p.evaluate(() => document.activeElement.id) === 'quickRef', '/ jumps to quick search');
    await p.keyboard.type('jn 3 16'); await p.keyboard.press('Enter');
    await p.waitForSelector('#nowPlaying .verse-card', { timeout: 8000 });
    ok(/John 3:16/.test(await p.textContent('#nowPlaying .ref')), 'Enter shows John 3:16 on screen');
    ok(await p.$eval('#onAirTag', e => getComputedStyle(e).color) !== await p.$eval('.label', e => getComputedStyle(e).color), 'On Screen header lights while something is displayed');
    await p.evaluate(() => document.activeElement.blur());
    await p.keyboard.press('ArrowRight'); await p.waitForTimeout(900);
    ok(/John 3:17/.test(await p.textContent('#nowPlaying .ref')), '→ steps to the next verse');
    await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(900);
    ok(/John 3:16/.test(await p.textContent('#nowPlaying .ref')), '← steps back');
    const mode0 = await p.textContent('#modeBtn');
    await p.keyboard.press('m'); await p.waitForTimeout(300);
    ok(await p.textContent('#modeBtn') !== mode0, 'M changes the display mode');
    await p.keyboard.press('m'); await p.keyboard.press('m'); await p.keyboard.press('m'); await p.keyboard.press('m');
    await p.keyboard.press('Alt+2'); await p.waitForTimeout(200);
    ok(await p.$eval('#view-scripture', e => e.classList.contains('active')), 'Alt+2 opens Scripture');
    await p.keyboard.press('Alt+1'); await p.waitForTimeout(200);
    await p.keyboard.press('Escape'); await p.waitForTimeout(800);
    ok(!(await p.$('#nowPlaying .verse-card')), 'Esc clears the screens');
    await p.keyboard.press('Space'); await p.waitForTimeout(900);
    ok(await p.$('#nowPlaying .verse-card'), 'Space pushes the selected queue item');

    console.log('— Command palette —');
    await p.keyboard.press('Control+k');
    ok(await p.isVisible('#lyPalette') && await p.evaluate(() => document.activeElement.id) === 'lyPaletteInput', 'Ctrl+K opens the palette with focus in it');
    await p.keyboard.press('Escape'); await p.waitForTimeout(500);
    ok(!(await p.isVisible('#lyPalette')) && await p.$('#nowPlaying .verse-card'), 'Esc closes the palette and the verse stays on screen');
    await p.keyboard.press('Control+k'); await p.keyboard.type('sermon'); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
    ok(await p.$eval('#view-sermon', e => e.classList.contains('active')), 'palette runs a section command');
    await p.keyboard.press('Control+k'); await p.keyboard.type('clear the'); await p.keyboard.press('Enter'); await p.waitForTimeout(800);
    ok(!(await p.$('#nowPlaying .verse-card')), 'palette "Clear the screens" clears');
    await p.click('#lyPaletteOpen');
    await p.click('#lyPalette .palette-item:has-text("Live Control")'); await p.waitForTimeout(200);
    ok(await p.$eval('#view-live', e => e.classList.contains('active')) && !(await p.isVisible('#lyPalette')), 'palette works with the mouse');

    console.log('— Rail, aperture, appearance —');
    await p.keyboard.press('Control+Backslash'); await p.waitForTimeout(200);
    ok(await p.evaluate(() => document.documentElement.getAttribute('data-rail')) === 'compact', 'Ctrl+\\ folds the rail');
    ok(await p.$eval('.rail-btn[data-view="songs"]', e => e.getBoundingClientRect().width) < 60 && await p.$eval('.rail-btn[data-view="songs"] span', e => e.textContent) === 'Songs', 'folded rail keeps the section names for assistive tech');
    await p.keyboard.press('Control+Backslash');
    ok(/Screens 0/.test(await p.textContent('#lyScreens')), 'aperture: no screens connected');
    const proj = await open('/projection');
    await p.reload(); await p.waitForTimeout(1500);
    ok(/Screens 1/.test(await p.textContent('#lyScreens')), 'aperture: the projection page counts as a screen');
    await proj.close();
    for (const id of ['wsStatus', 'apiStatus', 'dot', 'listenLabel']) ok(await p.$('.top-status #' + id), 'aperture keeps #' + id);
    await p.click('#lyAppearanceOpen');
    await p.click('#lyAppearance button[data-pref="theme"][data-value="light"]');
    ok(await p.evaluate(() => document.documentElement.dataset.theme) === 'light' && await bg(p, 'body') === 'rgb(243, 241, 237)', 'light theme applies');
    const other = await open('/about');
    ok(await other.evaluate(() => document.body.dataset.theme) === 'light', 'the other Lushly pages follow the Operator\'s theme');
    await other.close();
    await p.keyboard.press('Escape');
    ok(!(await p.isVisible('#lyAppearance')), 'Esc closes Appearance');

    console.log('— Contrast (WCAG 2.2 AA) —');
    const seedVerse = async () => { await p.fill('#quickRef', 'rom 8 28'); await p.press('#quickRef', 'Enter'); await p.waitForSelector('#nowPlaying .verse-card'); };
    await seedVerse();
    for (const [theme, contrast] of [['dark', 'normal'], ['light', 'normal'], ['dark', 'high'], ['light', 'high']]) {
      await p.evaluate(([t, c]) => localStorage.setItem('diverse.appearance', JSON.stringify({ theme: t, contrast: c })), [theme, contrast]);
      await p.reload(); await p.waitForTimeout(900);
      let fails = [];
      for (const v of ['live', 'scripture', 'sermon', 'songs', 'history', 'settings']) {
        await p.evaluate(x => showView(x), v); await p.waitForTimeout(250);
        fails = fails.concat((await p.evaluate(contrastScan)).map(f => v + ': ' + f));
      }
      fails = [...new Set(fails)];
      ok(fails.length === 0, theme + (contrast === 'high' ? ' high contrast' : '') + ': all visible text meets AA' + (fails.length ? '\n      ' + fails.slice(0, 12).join('\n      ') : ''));
    }
    await p.evaluate(() => { localStorage.setItem('diverse.appearance', '{}'); showView('live'); });
    await p.close();

    console.log('— Sizes, scaling and the wide layout —');
    for (const [w, h, dpr, zoomText] of [[1024, 640, 1], [1280, 720, 1.25], [1366, 768, 1], [1440, 900, 2], [1920, 1080, 1], [2560, 1440, 1.5], [1280, 800, 1, 1.25]]) {
      const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
      await c.addInitScript(() => localStorage.setItem('diverse.operatorUi', 'lushly'));
      const q = await open('/operator', c);
      if (zoomText) await q.evaluate(z => { document.documentElement.style.fontSize = (15 * z) + 'px'; }, zoomText);
      await q.waitForTimeout(200);
      const m = await q.evaluate(() => {
        const r = s => document.querySelector(s).getBoundingClientRect();
        const push = r('.push-row .push');
        return { x: document.documentElement.scrollWidth > innerWidth + 1, y: document.documentElement.scrollHeight > innerHeight + 1, pushVisible: push.bottom <= innerHeight && push.height >= 24,
          queueBeside: r('.queue-panel').right <= r('.now-playing').left + 1 };
      });
      const label = w + '×' + h + (dpr !== 1 ? ' @' + dpr + 'x' : '') + (zoomText ? ' text ' + zoomText * 100 + '%' : '');
      ok(!m.x && !m.y && m.pushVisible, label + ': no page scrolling, Push in view and at least 24 px tall');
      if (w >= 1800) ok(m.queueBeside, label + ': queue gets its own column beside On Screen');
      if (shots) { fs.mkdirSync(shots, { recursive: true }); await q.screenshot({ path: path.join(shots, 'operator-lushly-' + w + 'x' + h + '.png') }); }
      await c.close();
    }

    ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    console.log('\nOperator Lushly: ' + passed + ' checks passed');
  } finally { await b.close(); cleanup(); }
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
