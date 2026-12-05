// Browser check: the migrated application on the displays the church may use.
//
// The real pages (the Operator in Classic and in Lushly, Health, Settings,
// Songs, Bibles, About) at 1920×1080, 2560×1440, 3840×2160 (at 100 %, 150 %
// and 200 % system scaling), 3440×1440 ultrawide, a high-DPI laptop
// (1440×900 @2) and Chrome zoom at 125 %, 150 % and 200 % on 1920×1080.
// System scaling and browser zoom both change the CSS viewport and the
// device pixel ratio together, which is what is emulated here.
//
// On every page: no sideways scrolling and no control cut off at the right.
// On the Operator, with three verses queued and one on screen: the page
// itself does not scroll, Push, the On Screen card and the transport are
// fully in view, and the queue starts in view (it scrolls in its own panel).
// Lushly: the root type size follows the display (15 px, 17 px from
// 2200×1300, 22 px from 3000×1900) and no visible text is smaller than 9 CSS
// px. Every page also runs with no page errors.
//
// The Lushly Operator's interface size (Appearance, 100–200 %) is checked on
// the same displays: each size must give exactly the layout Chrome zoom gives
// at that factor (same band, same type size, the main controls in the same
// place), and a size too large for the window falls back to one that fits.
//
//   node test/browser/lushly-displays.js [--shots=<folder>]
//
// Starts its own Di.Verse on a free port with a throwaway copy of
// db/bible.db. Never touches db/bible.db.
const { spawn, execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const shotsArg = process.argv.find(a => a.startsWith('--shots='));
const SHOTS = shotsArg ? path.resolve(shotsArg.slice(8)) : '';

const DISPLAYS = [
  { name: '1920x1080', w: 1920, h: 1080, dpr: 1 },
  { name: '2560x1440', w: 2560, h: 1440, dpr: 1 },
  { name: '3840x2160', w: 3840, h: 2160, dpr: 1 },
  { name: '3840x2160 at 150 % scaling', w: 2560, h: 1440, dpr: 1.5 },
  { name: '3840x2160 at 200 % scaling', w: 1920, h: 1080, dpr: 2 },
  { name: '3440x1440 ultrawide', w: 3440, h: 1440, dpr: 1 },
  { name: '1440x900 high-DPI laptop', w: 1440, h: 900, dpr: 2 },
  { name: '1920x1080, Chrome zoom 125 %', w: 1536, h: 864, dpr: 1.25 },
  { name: '1920x1080, Chrome zoom 150 %', w: 1280, h: 720, dpr: 1.5 },
  { name: '1920x1080, Chrome zoom 200 %', w: 960, h: 540, dpr: 2 },
];
const PAGES = [
  { id: 'operator-classic', url: '/operator', ui: 'classic' },
  { id: 'operator-lushly', url: '/operator', ui: 'lushly' },
  { id: 'health', url: '/setup/' },
  { id: 'settings', url: '/setup/#settings' },
  { id: 'songs', url: '/admin' },
  { id: 'bibles', url: '/admin/bibles.html' },
  { id: 'about', url: '/about' },
];
// The Lushly Operator at an interface size (Appearance). `uses`: the size
// actually applied when the chosen one would leave less than 1024 × 600.
const SIZED = [
  { name: '3840x2160 at 100 %, interface 150 %', w: 3840, h: 2160, size: '1.5', shot: '3840x2160-size150' },
  { name: '3840x2160 at 100 %, interface 175 %', w: 3840, h: 2160, size: '1.75' },
  { name: '3840x2160 at 100 %, interface 200 %', w: 3840, h: 2160, size: '2', shot: '3840x2160-size200' },
  { name: '3440x1440 ultrawide, interface 125 %', w: 3440, h: 1440, size: '1.25', shot: '3440x1440-size125' },
  { name: '2560x1440, interface 125 %', w: 2560, h: 1440, size: '1.25' },
  { name: '1920x1080, interface 110 %', w: 1920, h: 1080, size: '1.1' },
  { name: '1920x1080, interface 125 %', w: 1920, h: 1080, size: '1.25', shot: '1920x1080-size125' },
  { name: '1920x1080, interface 150 %', w: 1920, h: 1080, size: '1.5' },
  { name: '1920x1080, interface 200 % (too large: 175 % used)', w: 1920, h: 1080, size: '2', uses: '1.75' },
  { name: '1440x900, interface 150 % (too large: 125 % used)', w: 1440, h: 900, size: '1.5', uses: '1.25' },
];
// The Operator is designed for a laptop or desktop screen; below 1024×600 CSS
// px (200 % zoom on 1080p) it may scroll, but must still not cut anything off
const OPERATOR_FITS = d => d.w >= 1024 && d.h >= 600;

const freePort = () => new Promise((resolve, reject) => {
  const p = net.createServer(); p.once('error', reject);
  p.listen(0, '127.0.0.1', () => { const port = p.address().port; p.close(() => resolve(port)); });
});
let passed = 0;
const failures = [];
const check = (cond, label) => { if (cond) passed++; else failures.push(label); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const rootPx = d => (d.w >= 3000 && d.h >= 1900) ? 22 : (d.w >= 2200 && d.h >= 1300) ? 17 : 15;

async function prepareOperator(p) {
  await p.evaluate(() => showView('live'));
  for (const q of ['heb 11 1', 'rom 10 17', 'jn 3 16']) { await p.fill('#quickRef', q); await p.press('#quickRef', 'Enter'); await p.waitForTimeout(450); }
  await p.evaluate(() => { for (const r of ['Romans 8:28', 'Psalm 23:1', 'Isaiah 40:31']) addToQueue({ reference: r, text: '', translation: 'KJV' }); document.activeElement.blur(); }).catch(() => {});
  await p.waitForTimeout(300);
}

// what the checks look at, in the page's own (viewport) coordinates
function measure(p, operator) {
  return p.evaluate(({ operator }) => {
    const W = innerWidth, H = innerHeight;
    const visible = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity !== 0; };
    // interactive things that end beyond the right edge (only those in the page flow)
    const cut = [...document.querySelectorAll('button, a[href], input, select, textarea, [role="button"]')]
      .filter(visible).filter(e => !e.closest('[aria-hidden="true"], .sr-only, dialog:not([open])'))
      .filter(e => e.getBoundingClientRect().right > W + 1).map(e => (e.id ? '#' + e.id : e.className || e.tagName).toString().slice(0, 40));
    const inView = sel => { const e = document.querySelector(sel); if (!e || !visible(e)) return false; const r = e.getBoundingClientRect(); return r.left >= -1 && r.top >= -1 && r.right <= W + 1 && r.bottom <= H + 1; };
    let minFont = 99;
    for (const e of document.querySelectorAll('body *')) {
      if (!e.childNodes.length || ![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
      if (!visible(e) || e.closest('[aria-hidden="true"], .sr-only, #lyOverlay')) continue;
      const r = e.getBoundingClientRect(); if (r.bottom < 0 || r.top > H || r.right < 0 || r.left > W) continue;
      minFont = Math.min(minFont, parseFloat(getComputedStyle(e).fontSize));
    }
    return {
      ui: document.documentElement.getAttribute('data-ui') || 'classic',
      overflowX: document.documentElement.scrollWidth > W + 1, cut,
      pageScrolls: document.scrollingElement.scrollHeight > H + 1,
      push: operator ? inView('button.push') : null,
      onScreen: operator ? inView('#nowPlaying') : null,
      transport: operator ? inView('[onclick*="stepVerse"]') : null,
      queue: operator ? (e => { if (!e || !visible(e)) return false; const r = e.getBoundingClientRect(); return r.top >= -1 && r.top < H - 40 && r.left >= -1 && r.right <= W + 1; })(document.querySelector('#queueContainer')) : null,
      rootPx: parseFloat(getComputedStyle(document.documentElement).fontSize), minFont,
      band: document.documentElement.getAttribute('data-ly-w'),
      scale: document.documentElement.getAttribute('data-ly-scale') || '1',
      capped: document.documentElement.getAttribute('data-ly-size-capped'),
      rects: operator ? Object.fromEntries(['button.push', '#nowPlaying', '#queueContainer', 'nav.rail', 'header', '#quickRef'].map(sel => {
        const e = document.querySelector(sel), r = e && e.getBoundingClientRect();
        return [sel, r ? [r.left, r.top, r.right, r.bottom] : null];
      })) : null,
    };
  }, { operator });
}

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-displays-'));
  fs.mkdirSync(path.join(data, 'db'));
  fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
  const PORT = await freePort(), base = 'http://localhost:' + PORT;
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
    DIVERSE_STATE_FILE: path.join(data, 'state.json'), VMIX_URL: '', OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' }, stdio: 'ignore' });
  const b = await chromium.launch();
  const rows = [];
  try {
    for (let i = 0; i < 150; i++) { try { await fetch(base + '/api/version'); break; } catch (e) { await wait(100); } }
    const J = { 'Content-Type': 'application/json' };
    for (const t of ['Amazing Grace', 'Great Is Thy Faithfulness', 'It Is Well']) {
      const { id } = await (await fetch(base + '/api/songs', { method: 'POST', headers: J, body: JSON.stringify({ title: t, artist: 'Hymn' }) })).json();
      await fetch(base + '/api/songs/' + id, { method: 'PUT', headers: J, body: JSON.stringify({ title: t, artist: 'Hymn', slides: [{ section: 'Verse 1', content: 'Line one\nLine two' }] }) });
    }
    if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

    for (const d of DISPLAYS) {
      for (const pg of PAGES) {
        const ctx = await b.newContext({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.dpr });
        await ctx.addInitScript(ui => { try { if (ui) localStorage.setItem('diverse.operatorUi', ui); localStorage.setItem('diverse.appearance', JSON.stringify({ motion: 'reduced' })); } catch (e) { /* ignore */ } }, pg.ui || '');
        const p = await ctx.newPage(); const errs = [];
        p.on('pageerror', e => errs.push(e.message));
        await p.goto(base + pg.url); await p.waitForTimeout(900);
        const operator = pg.url === '/operator';
        if (operator) await prepareOperator(p);
        const m = await measure(p, operator);
        const tag = d.name + ' · ' + pg.id;
        const lushly = pg.id !== 'operator-classic';
        check(!m.overflowX && !m.cut.length, tag + ': no sideways scrolling or cut-off control' + (m.cut.length ? ' (' + m.cut.join(', ') + ')' : ''));
        check(errs.length === 0, tag + ': no page errors ' + errs.join(' | '));
        if (pg.ui) check(m.ui === pg.ui, tag + ': runs in ' + pg.ui + ' (got ' + m.ui + ')');
        if (operator) {
          if (OPERATOR_FITS(d)) {
            check(!m.pageScrolls, tag + ': the Operator page itself does not scroll');
            check(m.push && m.onScreen && m.transport, tag + ': Push, On Screen and transport fully in view ' + JSON.stringify({ push: m.push, onScreen: m.onScreen, transport: m.transport }));
            check(m.queue, tag + ': queue starts in view (it scrolls in its own panel)');
          } else check(m.push !== null, tag + ': rendered');
          if (pg.ui === 'lushly') {
            // degraded viewport: below 1024 × 600 even at 100 %, the Operator
            // says so in view (and only then)
            const v = await p.evaluate(() => { const n = document.getElementById('lyViewport'), r = n && !n.hidden ? n.getBoundingClientRect() : null;
              return { mark: document.documentElement.getAttribute('data-ly-below-min'), shown: !!r && r.width > 0, inView: !!r && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, text: n ? n.textContent : '' }; });
            if (OPERATOR_FITS(d)) check(!v.mark && !v.shown, tag + ': meets the 1024 × 600 minimum, no "Window too small" notice');
            else check(v.mark === d.w + '×' + d.h && v.shown && v.inView && /Window too small/.test(v.text), tag + ': below the minimum, marked degraded and the "Window too small" notice is in view ' + JSON.stringify(v));
          }
        }
        if (lushly) {
          check(m.rootPx === rootPx(d), tag + ': root type ' + m.rootPx + ' px (expected ' + rootPx(d) + ')');
          check(m.minFont >= 9, tag + ': smallest visible text ' + m.minFont + ' CSS px');
        }
        rows.push({ display: d.name, viewport: d.w + 'x' + d.h + '@' + d.dpr, page: pg.id, ...m, cut: m.cut.length });
        if (SHOTS && (operator || ['1920x1080', '3840x2160', '3440x1440 ultrawide', '1920x1080, Chrome zoom 150 %'].includes(d.name))) {
          const slug = d.name.replace(/ at (\d+) % scaling/, '@$1').replace(/, Chrome zoom (\d+) %/, '-zoom$1').replace(/ (ultrawide|high-DPI laptop)/, '').replace(/\s+/g, '');
          await p.screenshot({ path: path.join(SHOTS, pg.id + '-' + slug + '.jpg'), type: 'jpeg', quality: 72 });
        }
        await ctx.close();
      }
    }

    // ── the Operator's own interface size (Lushly Appearance) ──
    // Each size must lay the Operator out exactly as Chrome zoom at the same
    // factor does (viewport W/s × H/s at device pixel ratio s): the same
    // layout band and type size, and Push, On Screen, the queue, the rail,
    // the command bar and the search field in the same place, scaled.
    for (const z of SIZED) {
      const open = async (w, h, dpr, size) => {
        const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
        await ctx.addInitScript(s => { try { localStorage.setItem('diverse.operatorUi', 'lushly'); localStorage.setItem('diverse.appearance', JSON.stringify({ motion: 'reduced' })); localStorage.setItem('diverse.operatorScale', s); } catch (e) { /* ignore */ } }, size);
        const p = await ctx.newPage(); const errs = [];
        p.on('pageerror', e => errs.push(e.message));
        await p.goto(base + '/operator'); await p.waitForTimeout(900);
        await prepareOperator(p);
        return { ctx, p, errs, m: await measure(p, true) };
      };
      const A = await open(z.w, z.h, 1, z.size);
      const used = +(z.uses || z.size), eff = { w: z.w / used, h: z.h / used };
      const B = await open(Math.round(eff.w), Math.round(eff.h), used, '1');
      const tag = z.name, m = A.m;
      check(m.scale === String(z.uses || z.size) && (z.uses ? m.capped === z.size : !m.capped), tag + ': interface size ' + m.scale + (z.uses ? ' (capped from ' + z.size + ')' : '') + ' (got ' + m.scale + ', capped ' + m.capped + ')');
      check(!m.overflowX && !m.cut.length && !m.pageScrolls, tag + ': no scrolling, nothing cut off' + (m.cut.length ? ' (' + m.cut.join(', ') + ')' : ''));
      check(m.push && m.onScreen && m.transport && m.queue, tag + ': Push, On Screen, transport and queue in view');
      check(A.errs.length === 0, tag + ': no page errors ' + A.errs.join(' | '));
      check(m.band === B.m.band && m.rootPx === B.m.rootPx && m.rootPx === rootPx(eff), tag + ': layout band ' + m.band + ', type ' + m.rootPx + ' px, as Chrome zoom (' + B.m.band + ', ' + B.m.rootPx + ' px)');
      check(m.minFont * used >= 9, tag + ': smallest visible text ' + (m.minFont * used).toFixed(1) + ' px on screen');
      // the queue's height follows its text, which can wrap a word differently at a
      // fractional size: compare its left, top and right edges
      const off = Object.keys(m.rects).map(k => [k, Math.max(...m.rects[k].map((v, i) => k === '#queueContainer' && i === 3 ? 0 : Math.abs(v - B.m.rects[k][i] * used)))]).filter(x => x[1] > 3);
      check(!off.length, tag + ': same layout as Chrome zoom ' + Math.round(used * 100) + ' % (within 3 px)' + (off.length ? ' — off: ' + off.map(x => x[0] + ' ' + x[1].toFixed(1) + ' px').join(', ') : ''));
      rows.push({ display: tag, viewport: z.w + 'x' + z.h + '@1', page: 'operator-lushly, size ' + m.scale, ...m, minFont: +(m.minFont * used).toFixed(2), cut: m.cut.length, rects: undefined });
      if (SHOTS && z.shot) await A.p.screenshot({ path: path.join(SHOTS, 'operator-lushly-' + z.shot + '.jpg'), type: 'jpeg', quality: 72 });
      await A.ctx.close(); await B.ctx.close();
    }
  } finally { await b.close(); srv.kill(); fs.rmSync(data, { recursive: true, force: true }); }
  const table = ['| Display | Viewport | Page | Root px | Smallest text | Page scrolls | Push in view |', '|---|---|---|---:|---:|---|---|']
    .concat(rows.filter(r => r.page.startsWith('operator')).map(r => `| ${r.display} | ${r.viewport} | ${r.page} | ${r.rootPx} | ${r.minFont} | ${r.pageScrolls ? 'yes' : 'no'} | ${r.push ? 'yes' : 'no'} |`)).join('\n');
  console.log(table);
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'results.json'), JSON.stringify({ passed, failures, rows }, null, 2) + '\n');
  console.log('\nDisplays: ' + passed + ' checks passed, ' + failures.length + ' failed, ' + DISPLAYS.length + ' displays × ' + PAGES.length + ' pages, ' + SIZED.length + ' interface sizes');
  for (const f of failures) console.log('  ✗ ' + f);
  assert.strictEqual(failures.length, 0, failures.length + ' display check(s) failed');
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
