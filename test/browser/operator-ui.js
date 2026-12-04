// Test-only preload: runs the browser suites with the Operator in a chosen
// interface, without changing the suites. Loaded by
//   npm run test:browser -- --ui=lushly [--size=1.25]
// (the runner sets NODE_OPTIONS=--require …/operator-ui.js and
// DIVERSE_TEST_OPERATOR_UI). Does nothing without that variable.
//
// Every browser context and page a suite opens starts with the interface
// saved, exactly as the Operator's Settings switch saves it. At exit it
// reports how many Operator pages loaded and how many carried the Lushly
// stylesheet, and fails the suite if any Operator page ran in the other
// interface, so a suite can never pass in Classic by accident.
'use strict';
const UI = process.env.DIVERSE_TEST_OPERATOR_UI;
if (UI === 'lushly' || UI === 'classic') {
  let pw;
  try { pw = require('playwright'); } catch (e) { pw = null; }
  if (pw) {
    const counts = { operator: 0, lushlyCss: 0, sized: 0 };
    const watch = target => target.on('response', r => {
      let u; try { u = new URL(r.url()); } catch (e) { return; }
      if (r.request().resourceType() === 'document' && r.status() === 200 && /^\/operator\/?$/.test(u.pathname)) { counts.operator++; if (process.env.DIVERSE_TEST_UI_DEBUG) console.log('[operator-ui] load', r.status(), r.url()); }
      if (u.pathname === '/design/operator-lushly.css') counts.lushlyCss++;
    });
    // --size=1.25 (Lushly only): the interface size the Appearance panel saves
    const SIZE = process.env.DIVERSE_TEST_OPERATOR_SIZE || '';
    // with --size: count the Operator pages that really ran at that size (a
    // window too small for it uses a smaller one)
    const sizeCheck = page => page.on('load', () => {
      if (!SIZE || !/\/operator\/?(\?|$)/.test(new URL(page.url()).pathname + '?')) return;
      page.evaluate(() => document.documentElement.getAttribute('data-ly-scale') || '1').then(v => { if (v === SIZE) counts.sized++; }).catch(() => {});
    });
    const seed = target => target.addInitScript(([ui, size]) => { try { localStorage.setItem('diverse.operatorUi', ui); if (size) localStorage.setItem('diverse.operatorScale', size); } catch (e) { /* opaque origin */ } }, [UI, SIZE]);
    const launch = pw.chromium.launch.bind(pw.chromium);
    pw.chromium.launch = async (...args) => {
      const browser = await launch(...args);
      const newContext = browser.newContext.bind(browser), newPage = browser.newPage.bind(browser);
      browser.newContext = async (...o) => { const c = await newContext(...o); await seed(c); watch(c); c.on('page', sizeCheck); return c; };
      browser.newPage = async (...o) => { const p = await newPage(...o); await seed(p); watch(p); sizeCheck(p); return p; };
      return browser;
    };
    process.on('exit', code => {
      const want = UI === 'lushly' ? counts.operator : 0;
      const ok = counts.lushlyCss === want;
      console.log('[operator-ui] ' + UI + (SIZE ? ' at interface size ' + SIZE : '') + ': ' + counts.operator + ' Operator page load(s), ' + counts.lushlyCss + ' with the Lushly stylesheet' + (SIZE ? ', ' + counts.sized + ' at that size' : '') + (ok ? '' : ' — MISMATCH'));
      if (!ok && code === 0) process.exitCode = 1;
    });
  }
}
