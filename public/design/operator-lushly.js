// Operator, Lushly interface (preview). Loaded on every Operator visit; it
// does nothing unless the interface switch chose Lushly (see the <head> of
// operator/index.html). It only adds controls around the Classic page: it
// never replaces a Classic element, handler or shortcut.
//
// Adds: the brand mark, a Screens segment in the Status Aperture (from
// /api/status, the server's in-memory view) and the Appearance popover.
(function () {
  'use strict';
  var root = document.documentElement;
  if (root.getAttribute('data-ui') !== 'lushly') return;
  var body = document.body;
  var mac = /Mac|iPhone|iPad/.test(navigator.platform);
  var mod = mac ? '⌘' : 'Ctrl';
  function $(id) { return document.getElementById(id); }
  function icon(id) {
    var src = id.indexOf('l-') === 0 ? '/design/icons-lushly.svg#' : '/assets/icons.svg#';
    return '<svg class="ic icon" aria-hidden="true"><use href="' + src + id + '"/></svg>';
  }
  var token = new URLSearchParams(location.search).get('token');
  function href(path) {
    if (!token) return path;
    var hash = '', i = path.indexOf('#');
    if (i >= 0) { hash = path.slice(i); path = path.slice(0, i); }
    return path + (path.indexOf('?') >= 0 ? '&' : '?') + 'token=' + encodeURIComponent(token) + hash;
  }

  // ── overlays live in a .lushly host so they use the system's components ──
  var host = document.createElement('div');
  host.id = 'lyOverlay'; host.className = 'lushly';
  body.appendChild(host);

  // ── appearance: the same preferences as every other Lushly page ──
  var PREF_KEY = 'diverse.appearance';
  var DEFAULTS = { theme: 'dark', contrast: 'normal', motion: 'system' };
  function readPrefs() {
    var p = {};
    try { p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch (e) { p = {}; }
    return { theme: p.theme || DEFAULTS.theme, contrast: p.contrast || DEFAULTS.contrast, motion: p.motion || DEFAULTS.motion, _all: p };
  }
  var prefs = readPrefs();
  var systemLight = window.matchMedia ? matchMedia('(prefers-color-scheme: light)') : null;
  function setAttr(el, name, on, value) { if (on) el.setAttribute(name, value); else el.removeAttribute(name); }
  function applyPrefs() {
    var theme = prefs.theme === 'system' ? (systemLight && systemLight.matches ? 'light' : 'dark') : prefs.theme;
    [root, host].forEach(function (el) {
      setAttr(el, 'data-theme', theme === 'light', 'light');
      setAttr(el, 'data-contrast', prefs.contrast === 'high', 'high');
      setAttr(el, 'data-motion', prefs.motion === 'reduced', 'reduced');
    });
  }
  function savePrefs() {
    // keep the settings this page does not offer (density, text size) as they are
    var all = Object.assign({}, prefs._all, { theme: prefs.theme, contrast: prefs.contrast, motion: prefs.motion });
    try { localStorage.setItem(PREF_KEY, JSON.stringify(all)); } catch (e) { /* private window: still applies */ }
    prefs._all = all; applyPrefs(); syncAppearance();
  }
  applyPrefs();
  if (systemLight && systemLight.addEventListener) systemLight.addEventListener('change', function () { if (prefs.theme === 'system') applyPrefs(); });
  window.addEventListener('storage', function (e) { if (e.key === PREF_KEY) { prefs = readPrefs(); applyPrefs(); syncAppearance(); } });

  // ── command bar: brand mark and tools ──
  var h1 = document.querySelector('header h1');
  if (h1) h1.insertAdjacentHTML('afterbegin', '<svg class="ly-mark" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="var(--vellum-sunk)"/><circle cx="32" cy="32" r="18" fill="none" stroke="var(--accent)" stroke-width="2.5"/><circle cx="32" cy="32" r="5.5" fill="var(--accent)"/><line x1="32" y1="26" x2="32" y2="13" stroke="var(--accent)" stroke-width="2" stroke-linecap="round"/></svg>');
  var controls = document.querySelector('header .top-controls');
  var tools = document.createElement('span');
  tools.style.display = 'contents';
  tools.innerHTML =
    '<button type="button" class="ly-tool" id="lyAppearanceOpen" title="Appearance" aria-haspopup="dialog" aria-expanded="false" aria-label="Appearance">' + icon('l-sun') + '</button>';
  if (controls) controls.appendChild(tools);

  // ── Status Aperture: add what the server knows about the screens ──
  var status = document.querySelector('.top-status');
  var screens = document.createElement('span');
  screens.id = 'lyScreens'; screens.textContent = 'Screens …'; screens.title = 'Projection screens connected to this laptop';
  if (status) status.appendChild(screens);
  function pollStatus() {
    if (document.hidden) return;
    fetch('/api/status', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (s) {
      if (!s) return;
      var stale = s.staleScreens || 0;
      screens.textContent = 'Screens ' + s.screens + (stale ? ' · ' + stale + ' not answering' : '');
      screens.className = (s.screens === 0 || stale) ? 'at' : '';
      screens.title = s.screens === 0 ? 'No projection screen is connected' : s.screens + ' projection screen' + (s.screens === 1 ? '' : 's') + ' connected' + (stale ? ', ' + stale + ' not answering' : '');
    }).catch(function () { /* the WS / API segments already say the server is down */ });
  }
  pollStatus();
  setInterval(pollStatus, 10000);
  document.addEventListener('visibilitychange', pollStatus);

  // ── Appearance popover ──
  var CHOICES = [
    ['theme', 'Theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']]],
    ['contrast', 'Contrast', [['normal', 'Standard'], ['high', 'High']]],
    ['motion', 'Motion', [['system', 'System'], ['reduced', 'Reduced']]],
  ];
  var pop = document.createElement('div');
  pop.className = 'popover glass'; pop.id = 'lyAppearance'; pop.hidden = true;
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Appearance');
  pop.innerHTML = '<div class="popover-head">Appearance<span class="muted">this computer</span></div>' + CHOICES.map(function (c) {
    return '<div class="pref-row"><span id="lyPref-' + c[0] + '">' + c[1] + '</span><div class="seg" role="group" aria-labelledby="lyPref-' + c[0] + '">' +
      c[2].map(function (o) { return '<button type="button" data-pref="' + c[0] + '" data-value="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</div></div>';
  }).join('') +
    '<div class="pref-row"><span>Interface</span><button type="button" class="btn quiet" id="lyBackToClassic">Back to Classic</button></div>';
  host.appendChild(pop);
  function syncAppearance() {
    [].forEach.call(pop.querySelectorAll('button[data-pref]'), function (b) { b.setAttribute('aria-pressed', String(prefs[b.dataset.pref] === b.dataset.value)); });
  }
  syncAppearance();
  var appearBtn = $('lyAppearanceOpen');
  function setAppearance(open) {
    pop.hidden = !open; appearBtn.setAttribute('aria-expanded', String(open));
    if (open) { var f = pop.querySelector('[aria-pressed="true"]'); if (f) f.focus(); }
  }
  pop.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-pref]'); if (!b) return;
    prefs[b.dataset.pref] = b.dataset.value; savePrefs();
  });
  appearBtn.addEventListener('click', function () { setAppearance(pop.hidden); });
  document.addEventListener('mousedown', function (e) { if (!pop.hidden && !pop.contains(e.target) && !appearBtn.contains(e.target)) setAppearance(false); });
  $('lyBackToClassic').addEventListener('click', function () { setInterface('classic'); });

  // the Classic switch in Settings, so leaving Lushly works the same way from both places
  function setInterface(v) {
    var sel = $('uiSelect');
    if (sel) { sel.value = v; sel.dispatchEvent(new Event('change')); }
  }

  // Capture phase, ahead of the Classic handlers: Esc closes Appearance and
  // must not also clear the screens.
  window.addEventListener('keydown', function (e) {
    if (!pop.hidden && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); setAppearance(false); appearBtn.focus(); }
  }, true);
})();
