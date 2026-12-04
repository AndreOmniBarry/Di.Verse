// Test-only preload: runs the browser suites with the Operator in a chosen
// interface, without changing the suites. Loaded by
//   npm run test:browser -- --ui=lushly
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
    const counts = { operator: 0, lushlyCss: 0 };
    const watch = target => target.on('response', r => {
      let u; try { u = new URL(r.url()); } catch (e) { return; }
      if (r.request().resourceType() === 'document' && r.status() === 200 && /^\/operator\/?$/.test(u.pathname)) { counts.operator++; if (process.env.DIVERSE_TEST_UI_DEBUG) console.log('[operator-ui] load', r.status(), r.url()); }
      if (u.pathname === '/design/operator-lushly.css') counts.lushlyCss++;
    });
    const seed = target => target.addInitScript(ui => { try { localStorage.setItem('diverse.operatorUi', ui); } catch (e) { /* opaque origin */ } }, UI);
    const launch = pw.chromium.launch.bind(pw.chromium);
    pw.chromium.launch = async (...args) => {
      const browser = await launch(...args);
      const newContext = browser.newContext.bind(browser), newPage = browser.newPage.bind(browser);
      browser.newContext = async (...o) => { const c = await newContext(...o); await seed(c); watch(c); return c; };
      browser.newPage = async (...o) => { const p = await newPage(...o); await seed(p); watch(p); return p; };
      return browser;
    };
    process.on('exit', code => {
      const want = UI === 'lushly' ? counts.operator : 0;
      const ok = counts.lushlyCss === want;
      console.log('[operator-ui] ' + UI + ': ' + counts.operator + ' Operator page load(s), ' + counts.lushlyCss + ' with the Lushly stylesheet' + (ok ? '' : ' — MISMATCH'));
      if (!ok && code === 0) process.exitCode = 1;
    });
  }
}
