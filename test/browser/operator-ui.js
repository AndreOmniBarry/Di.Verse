// Test-only preload: runs the browser suites with the Operator in a chosen
// interface, without changing the suites. Loaded by
//   npm run test:browser -- --ui=lushly [--size=1.25]
// (the runner sets NODE_OPTIONS=--require …/operator-ui.js and
// DIVERSE_TEST_OPERATOR_UI, plus DIVERSE_TEST_OPERATOR_SIZE with --size).
// Does nothing without those variables.
//
// Every browser context and page a suite opens starts with the interface
// (and interface size) saved, exactly as the Operator's Settings switch and
// Appearance panel save them. At exit the suite FAILS if:
//   * any Operator page ran in the other interface, so a suite can never pass
//     in Classic by accident;
//   * with --size: any Operator page did not report its size, or ran at a
//     size other than the one expected for its window. Expected = the
//     requested size if it leaves at least 1024 × 600 CSS px for the Operator;
//     otherwise the largest smaller size that does (worked out here, not read
//     from the page). Each such fallback is asserted explicitly: the page must
//     use exactly that size and mark the requested one as capped.
//   * with --size: a window below 1024 × 600 even at 100 % (a degraded
//     viewport, not a fallback) is not marked data-ly-below-min="W×H", or does
//     not show the operator the "Window too small" notice; or a window that
//     meets the minimum is marked or shows it. Each degraded window is
//     asserted and listed separately from the fallbacks.
'use strict';
const UI = process.env.DIVERSE_TEST_OPERATOR_UI;
const SIZE = process.env.DIVERSE_TEST_OPERATOR_SIZE || '';
const SIZES = ['1', '1.1', '1.25', '1.5', '1.75', '2'];
const MIN_W = 1024, MIN_H = 600;

function expectedSize(w, h) {
  let i = SIZES.indexOf(SIZE);
  while (i > 0 && (w / +SIZES[i] < MIN_W || h / +SIZES[i] < MIN_H)) i--;
  return SIZES[i];
}

if (UI === 'lushly' || UI === 'classic') {
  let pw;
  try { pw = require('playwright'); } catch (e) { pw = null; }
  if (SIZE && (UI !== 'lushly' || !SIZES.includes(SIZE))) throw new Error('DIVERSE_TEST_OPERATOR_SIZE needs the Lushly interface and one of ' + SIZES.join(', '));
  if (pw) {
    const counts = { operator: 0, lushlyCss: 0 };
    const reports = [], failures = [], fallbacks = [], degraded = [];
    const watch = target => target.on('response', r => {
      let u; try { u = new URL(r.url()); } catch (e) { return; }
      if (r.request().resourceType() === 'document' && r.status() === 200 && /^\/operator\/?$/.test(u.pathname)) { counts.operator++; if (process.env.DIVERSE_TEST_UI_DEBUG) console.log('[operator-ui] load', r.status(), r.url()); }
      if (u.pathname === '/design/operator-lushly.css') counts.lushlyCss++;
    });

    // each Operator page reports the size it actually runs at, from inside
    // the page, once its head script has applied it
    const BINDING = '__diverseOperatorSizeReport';
    const onReport = (source, r) => {
      reports.push(r);
      const want = expectedSize(r.w, r.h);
      const where = r.w + '×' + r.h + ' window';
      if (r.ui !== 'lushly') failures.push(where + ': Operator not in Lushly (' + r.ui + ')');
      else if (r.applied !== want) failures.push(where + ': ran at ' + r.applied + ', expected ' + want + (want === SIZE ? '' : ' (fallback from ' + SIZE + ')'));
      else if (r.zoom !== (want === '1' ? '' : want) || r.z !== want) failures.push(where + ': size ' + want + ' marked but not applied (zoom "' + r.zoom + '", --ly-z "' + r.z + '")');
      else if (want !== SIZE && r.capped !== SIZE) failures.push(where + ': fell back to ' + want + ' but did not mark ' + SIZE + ' as capped (got ' + r.capped + ')');
      else if (want === SIZE && r.capped) failures.push(where + ': ran at the requested ' + SIZE + ' but is marked capped (' + r.capped + ')');
      else if (want !== SIZE) fallbacks.push(where + ': ' + SIZE + ' does not fit, ' + want + ' used, as expected');
      // degraded viewport: even 100 % leaves less than the minimum
      const below = r.w < MIN_W || r.h < MIN_H;
      if (r.ui !== 'lushly') return;
      if (below && r.belowMin !== r.w + '×' + r.h) failures.push(where + ': below the ' + MIN_W + ' × ' + MIN_H + ' minimum even at 100 %, but not marked as degraded (data-ly-below-min "' + r.belowMin + '")');
      else if (below && !r.notice) failures.push(where + ': below the minimum even at 100 %, but the operator is not told ("Window too small" notice not shown)');
      else if (!below && (r.belowMin || r.notice)) failures.push(where + ': meets the minimum, but is marked degraded (' + r.belowMin + ')' + (r.notice ? ' and shows the notice' : ''));
      else if (below) degraded.push(where + ': below the ' + MIN_W + ' × ' + MIN_H + ' minimum even at 100 %, marked degraded and the operator told, as expected');
    };
    const bind = async target => { if (SIZE) await target.exposeBinding(BINDING, onReport); };

    const seed = target => target.addInitScript(([ui, size, binding]) => {
      try { localStorage.setItem('diverse.operatorUi', ui); if (size) localStorage.setItem('diverse.operatorScale', size); } catch (e) { /* opaque origin */ }
      if (!size || !/^\/operator\/?$/.test(location.pathname)) return;
      document.addEventListener('DOMContentLoaded', () => {
        const html = document.documentElement;
        window[binding]({
          w: window.innerWidth, h: window.innerHeight, ui: html.getAttribute('data-ui') || 'classic',
          applied: html.getAttribute('data-ly-scale') || '1', capped: html.getAttribute('data-ly-size-capped'),
          zoom: html.style.zoom || '', z: html.style.getPropertyValue('--ly-z').trim(),
          belowMin: html.getAttribute('data-ly-below-min'),
          notice: (n => !!n && !n.hidden && /Window too small/.test(n.textContent) && n.getClientRects().length > 0)(document.getElementById('lyViewport')),
        });
      });
    }, [UI, SIZE, BINDING]);

    const launch = pw.chromium.launch.bind(pw.chromium);
    pw.chromium.launch = async (...args) => {
      const browser = await launch(...args);
      const newContext = browser.newContext.bind(browser), newPage = browser.newPage.bind(browser);
      // browser.newPage() opens its own context, through newContext above in
      // some Playwright versions: set each context up once only
      const ready = new WeakSet();
      browser.newContext = async (...o) => { const c = await newContext(...o); if (!ready.has(c)) { ready.add(c); await bind(c); await seed(c); watch(c); } return c; };
      browser.newPage = async (...o) => { const p = await newPage(...o); const c = p.context(); if (!ready.has(c)) { ready.add(c); await bind(c); await seed(c); watch(c); } return p; };
      return browser;
    };

    process.on('exit', code => {
      const want = UI === 'lushly' ? counts.operator : 0;
      let ok = counts.lushlyCss === want;
      let line = '[operator-ui] ' + UI + (SIZE ? ' at interface size ' + SIZE : '') + ': ' + counts.operator + ' Operator page load(s), ' + counts.lushlyCss + ' with the Lushly stylesheet' + (ok ? '' : ' — MISMATCH');
      if (SIZE) {
        if (reports.length !== counts.operator) failures.push(counts.operator + ' Operator page load(s) but ' + reports.length + ' size report(s): some pages were not verified');
        const atSize = reports.filter(r => r.applied === SIZE).length;
        line += '; ' + atSize + ' at ' + SIZE + ', ' + fallbacks.length + ' expected fallback(s), ' + degraded.length + ' degraded viewport(s), ' + failures.length + ' size failure(s)';
        ok = ok && failures.length === 0;
      }
      console.log(line);
      for (const f of fallbacks) console.log('[operator-ui]   fallback ✓ ' + f);
      for (const f of degraded) console.log('[operator-ui]   degraded ✓ ' + f);
      for (const f of failures) console.log('[operator-ui]   SIZE FAILURE ✗ ' + f);
      if (!ok && code === 0) process.exitCode = 1;
    });
  }
}
