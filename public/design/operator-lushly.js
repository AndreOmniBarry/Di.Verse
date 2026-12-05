// Operator, Lushly interface (preview). Loaded on every Operator visit; it
// does nothing unless the interface switch chose Lushly (see the <head> of
// operator/index.html). It only adds controls around the Classic page: it
// never replaces a Classic element, handler or shortcut.
//
// Adds: the brand mark, a Screens segment in the Status Aperture (from
// /api/status, the server's in-memory view), the Appearance popover, the
// command palette (Ctrl/⌘+K) and the rail fold (Ctrl/⌘+\).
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
    '<button type="button" class="ly-tool" id="lyPaletteOpen" title="Commands and sections (' + mod + '+K)" aria-haspopup="dialog">' + icon('l-command') + '<span class="ly-kbd">' + mod + ' K</span><span class="sr-only" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">Open the command palette</span></button>' +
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
  // a window below the Operator's 1024 × 600 minimum even at 100 %: say so,
  // next to Screens; the button opens Appearance, which explains it in full
  var small = document.createElement('button');
  small.type = 'button'; small.id = 'lyViewport'; small.className = 'at'; small.hidden = true;
  if (status) status.appendChild(small);
  function belowMin() { return root.getAttribute('data-ly-below-min'); }
  function belowMinText(full) {
    var w = window.innerWidth, h = window.innerHeight, need = [];
    if (w < 1024) need.push('width ' + w + ' of 1024'); if (h < 600) need.push('height ' + h + ' of 600');
    return full
      ? 'This window is ' + w + '\u00a0×\u00a0' + h + ', smaller than the 1024\u00a0×\u00a0600 the Operator is designed for, even at 100 % (' + need.join(', ') + '). Some controls may be cramped, cut off or need scrolling. Make the window larger, use full screen, or lower the display scaling in the system settings.'
      : 'Window too small';
  }
  function syncViewport() {
    var b = belowMin();
    small.hidden = !b;
    if (b) { small.textContent = belowMinText(false) + (window.innerWidth >= 1100 ? ' · ' + window.innerWidth + '×' + window.innerHeight : ''); small.title = belowMinText(true); small.setAttribute('aria-label', belowMinText(true)); }
  }
  syncViewport();
  window.addEventListener('resize', syncViewport);
  pollStatus();
  setInterval(pollStatus, 10000);
  document.addEventListener('visibilitychange', pollStatus);

  // ── interface size: the head script applies it (zoom and layout bands) ──
  var SIZE_KEY = 'diverse.operatorScale';
  var SIZES = ['1', '1.1', '1.25', '1.5', '1.75', '2'];
  function setSize(v) {
    if (SIZES.indexOf(v) < 0 || (+v > 1 && !fits(v))) return;
    try { localStorage.setItem(SIZE_KEY, v); } catch (e) { /* private window: not kept */ }
    if (typeof window.__lushlyLayout === 'function') window.__lushlyLayout();
    syncAppearance();
  }
  function stepSize(d) { var i = SIZES.indexOf(root.getAttribute('data-ly-scale') || '1') + d; if (i >= 0 && i < SIZES.length) setSize(SIZES[i]); }
  window.addEventListener('storage', function (e) { if (e.key === SIZE_KEY) { if (typeof window.__lushlyLayout === 'function') window.__lushlyLayout(); syncAppearance(); } });

  // ── Appearance popover ──
  var CHOICES = [
    ['theme', 'Theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']]],
    ['contrast', 'Contrast', [['normal', 'Standard'], ['high', 'High']]],
    ['motion', 'Motion', [['system', 'System'], ['reduced', 'Reduced']]],
  ];
  var pop = document.createElement('div');
  pop.className = 'popover glass'; pop.id = 'lyAppearance'; pop.hidden = true;
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Appearance');
  pop.innerHTML = '<div class="popover-head">Appearance<span class="muted" title="Saved in this browser profile for this Di.Verse address, not system-wide">this browser</span></div>' + CHOICES.map(function (c) {
    return '<div class="pref-row"><span id="lyPref-' + c[0] + '">' + c[1] + '</span><div class="seg" role="group" aria-labelledby="lyPref-' + c[0] + '">' +
      c[2].map(function (o) { return '<button type="button" data-pref="' + c[0] + '" data-value="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</div></div>';
  }).join('') +
    '<div class="pref-row pref-size"><span id="lyPref-size">Interface size</span><div class="seg" role="group" aria-labelledby="lyPref-size">' +
      SIZES.map(function (v) { return '<button type="button" data-size="' + v + '" aria-label="' + Math.round(v * 100) + ' percent">' + Math.round(v * 100) + '</button>'; }).join('') + '</div></div>' +
    '<p class="pref-note" id="lySizeNote" aria-live="polite"></p>' +
    '<div class="pref-row"><span>Interface</span><button type="button" class="btn quiet" id="lyBackToClassic">Back to Classic</button></div>';
  host.appendChild(pop);
  function syncAppearance() {
    [].forEach.call(pop.querySelectorAll('button[data-pref]'), function (b) { b.setAttribute('aria-pressed', String(prefs[b.dataset.pref] === b.dataset.value)); });
    var used = root.getAttribute('data-ly-scale') || '1', capped = root.getAttribute('data-ly-size-capped');
    [].forEach.call(pop.querySelectorAll('button[data-size]'), function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.size === used));
      var tooBig = +b.dataset.size > 1 && !fits(b.dataset.size);
      b.disabled = tooBig; b.title = tooBig ? 'Too large for this window' : '';
    });
    var note = $('lySizeNote');
    if (note && belowMin()) note.textContent = belowMinText(true);
    else if (note) note.textContent = capped ? Math.round(capped * 100) + ' % is chosen, but it does not fit this window: ' + Math.round(used * 100) + ' % is used until the window is larger.'
      : 'Saved in this browser profile for ' + location.origin + ' only, not system-wide: another browser, browser profile or address (scheme, host and port) keeps its own size. On a 4K screen at 100 % system scaling, 150 % reads like a 1440p screen.';
  }
  function fits(v) { return window.innerWidth / +v >= 1024 && window.innerHeight / +v >= 600; }
  window.addEventListener('resize', function () { if (!pop.hidden) syncAppearance(); });
  syncAppearance();
  var appearBtn = $('lyAppearanceOpen');
  function setAppearance(open) {
    pop.hidden = !open; appearBtn.setAttribute('aria-expanded', String(open));
    if (open) { var f = pop.querySelector('[aria-pressed="true"]'); if (f) f.focus(); }
  }
  pop.addEventListener('click', function (e) {
    var z = e.target.closest('button[data-size]'); if (z) { setSize(z.dataset.size); return; }
    var b = e.target.closest('button[data-pref]'); if (!b) return;
    prefs[b.dataset.pref] = b.dataset.value; savePrefs();
  });
  appearBtn.addEventListener('click', function () { setAppearance(pop.hidden); });
  small.addEventListener('click', function () { setAppearance(true); });
  document.addEventListener('mousedown', function (e) { if (!pop.hidden && !pop.contains(e.target) && !appearBtn.contains(e.target)) setAppearance(false); });
  $('lyBackToClassic').addEventListener('click', function () { setInterface('classic'); });

  // the Classic switch in Settings, so leaving Lushly works the same way from both places
  function setInterface(v) {
    var sel = $('uiSelect');
    if (sel) { sel.value = v; sel.dispatchEvent(new Event('change')); }
  }

  // ── rail fold (Ctrl/⌘+\) ──
  var RAIL_KEY = 'diverse.operatorRail';
  function readRail() { try { return localStorage.getItem(RAIL_KEY) === 'compact'; } catch (e) { return false; } }
  function applyRail(compact) { setAttr(root, 'data-rail', compact, 'compact'); }
  applyRail(readRail());
  function toggleRail() {
    var compact = root.getAttribute('data-rail') !== 'compact';
    applyRail(compact);
    try { localStorage.setItem(RAIL_KEY, compact ? 'compact' : 'full'); } catch (e) { /* still applies */ }
  }

  // ── command palette (Ctrl/⌘+K) ──
  // Each command calls the Classic function its button or key calls.
  function call(name) { var args = [].slice.call(arguments, 1); return function () { if (typeof window[name] === 'function') window[name].apply(null, args); }; }
  function openTab(path) { return function () { window.open(href(path), '_blank', 'noopener'); }; }
  var SECTIONS = [['live', 'Live Control'], ['scripture', 'Scripture'], ['sermon', 'Sermon Notes'], ['songs', 'Songs'], ['vset', 'Virtual Set'], ['history', 'History'], ['settings', 'Settings']];
  var SECTION_ICON = { live: 'i-live', scripture: 'i-book', sermon: 'i-notes', songs: 'i-music', vset: 'i-layers', history: 'i-history', settings: 'i-settings' };
  var COMMANDS = [
    { label: 'Push the selected verse', hint: 'Space', icon: 'i-play', run: call('pushSelected') },
    { label: 'Show the reference only', hint: 'R', icon: 'i-book', run: function () { if (typeof window.pushReference === 'function') window.pushReference(window.selectedIndex); } },
    { label: 'Clear the screens', hint: 'Esc', icon: 'i-x', run: call('clearScreen') },
    { label: 'Next verse', hint: '→', icon: 'i-next', run: call('stepVerse', 'next', 'verse') },
    { label: 'Previous verse', hint: '←', icon: 'i-prev', run: call('stepVerse', 'prev', 'verse') },
    { label: 'Change the display mode', hint: 'M', icon: 'l-layout', run: call('toggleMode') },
    { label: 'Hide the sermon note', hint: 'H', icon: 'i-hide', run: call('hideNote') },
    { label: 'Start or stop listening', hint: 'Listening', icon: 'i-mic', run: call('toggleListening') },
    { label: 'Quick search', hint: '/', icon: 'i-search', run: function () { var q = $('quickRef'); if (window.showView) window.showView('live'); if (q) q.focus(); } },
  ].concat(SECTIONS.map(function (s, i) {
    return { label: s[1], hint: 'Alt+' + (i + 1), icon: SECTION_ICON[s[0]], run: function () { window.showView(s[0]); } };
  })).concat([
    // other pages open in a new tab: leaving the Operator would stop listening
    { label: 'Bibles', hint: 'New tab', icon: 'l-library', run: openTab('/admin/bibles.html') },
    { label: 'Songs library', hint: 'New tab', icon: 'i-music', run: openTab('/admin') },
    { label: 'Health & Reports', hint: 'New tab', icon: 'l-gauge', run: openTab('/setup/#health') },
    { label: 'Keys, links and settings', hint: 'New tab', icon: 'i-settings', run: openTab('/setup/#settings') },
    { label: 'Preacher monitor', hint: 'New tab', icon: 'l-screen', run: openTab('/preacher') },
    { label: 'Projection', hint: 'New tab', icon: 'l-cast', run: openTab('/projection') },
    { label: 'About', hint: 'New tab', icon: 'l-spark', run: openTab('/about') },
    { label: 'Theme: dark', hint: 'Appearance', icon: 'l-moon', run: function () { prefs.theme = 'dark'; savePrefs(); } },
    { label: 'Theme: light', hint: 'Appearance', icon: 'l-sun', run: function () { prefs.theme = 'light'; savePrefs(); } },
    { label: 'High contrast on / off', hint: 'Appearance', icon: 'l-sun', run: function () { prefs.contrast = prefs.contrast === 'high' ? 'normal' : 'high'; savePrefs(); } },
    { label: 'Larger interface', hint: 'Interface size', icon: 'l-sun', run: function () { stepSize(1); } },
    { label: 'Smaller interface', hint: 'Interface size', icon: 'l-sun', run: function () { stepSize(-1); } },
    { label: 'Interface size: 100 %', hint: 'Interface size', icon: 'l-sun', run: function () { setSize('1'); } },
    { label: 'Fold or unfold the section rail', hint: mod + ' \\', icon: 'l-sidebar', run: toggleRail },
    { label: 'Back to the Classic interface', hint: 'Interface', icon: 'l-return', run: function () { setInterface('classic'); } },
  ]);
  var scrim = document.createElement('div'); scrim.className = 'scrim'; scrim.hidden = true;
  var pal = document.createElement('div');
  pal.className = 'palette glass'; pal.id = 'lyPalette'; pal.hidden = true; pal.setAttribute('role', 'dialog'); pal.setAttribute('aria-label', 'Commands');
  pal.innerHTML = '<label class="palette-input">' + icon('i-search') + '<input id="lyPaletteInput" role="combobox" aria-expanded="true" aria-controls="lyPaletteList" aria-autocomplete="list" aria-label="Command or section" placeholder="A command or a section" autocomplete="off" spellcheck="false"><span class="kbd">esc</span></label>' +
    '<div class="palette-list" id="lyPaletteList" role="listbox" aria-label="Commands"></div>';
  host.appendChild(scrim); host.appendChild(pal);
  var palInput = $('lyPaletteInput'), palList = $('lyPaletteList'), palIndex = 0, palItems = [], palReturn = null;
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  function renderPalette() {
    var q = palInput.value.trim().toLowerCase();
    // best first: the name starts with it, then a word in the name does, then anywhere, then the key hint
    function rank(c) {
      var l = c.label.toLowerCase(), i = l.indexOf(q);
      if (i === 0) return 0;
      if (i > 0 && l.charAt(i - 1) === ' ') return 1;
      if (i > 0) return 2;
      return c.hint.toLowerCase().indexOf(q) >= 0 ? 3 : -1;
    }
    palItems = !q ? COMMANDS.slice() : COMMANDS.map(function (c, n) { return { c: c, r: rank(c), n: n }; })
      .filter(function (x) { return x.r >= 0; })
      .sort(function (a, b) { return a.r - b.r || a.n - b.n; })
      .map(function (x) { return x.c; });
    palIndex = Math.min(palIndex, Math.max(0, palItems.length - 1));
    palList.innerHTML = palItems.length ? palItems.map(function (c, i) {
      return '<div class="palette-item" role="option" id="lyPal' + i + '" data-i="' + i + '" aria-selected="' + (i === palIndex) + '">' + icon(c.icon) + '<span class="grow">' + esc(c.label) + '</span><span class="hint">' + esc(c.hint) + '</span></div>';
    }).join('') : '<div class="empty">Nothing matches</div>';
    palInput.setAttribute('aria-activedescendant', palItems.length ? 'lyPal' + palIndex : '');
    var sel = $('lyPal' + palIndex); if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest' });
  }
  function paletteOpen() { return !pal.hidden; }
  function setPalette(open) {
    pal.hidden = scrim.hidden = !open;
    if (open) { setAppearance(false); palReturn = document.activeElement; palInput.value = ''; palIndex = 0; renderPalette(); palInput.focus(); }
    else if (palReturn && palReturn.focus && palReturn !== body) palReturn.focus(); else palInput.blur();
  }
  function runPalette(i) { var c = palItems[i]; setPalette(false); if (c) c.run(); }
  $('lyPaletteOpen').addEventListener('click', function () { setPalette(true); });
  scrim.addEventListener('click', function () { setPalette(false); });
  palInput.addEventListener('input', function () { palIndex = 0; renderPalette(); });
  // mousedown, not click: keeps focus in the input, so no Classic key handler sees the next key
  palList.addEventListener('mousedown', function (e) { e.preventDefault(); var it = e.target.closest('.palette-item'); if (it) runPalette(+it.dataset.i); });
  palInput.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); palIndex = (palIndex + (e.key === 'ArrowDown' ? 1 : -1) + palItems.length) % Math.max(1, palItems.length); renderPalette(); }
    else if (e.key === 'Enter') { e.preventDefault(); runPalette(palIndex); }
  });

  // Capture phase, ahead of the Classic handlers: while an overlay is open,
  // Esc closes it (it must not also clear the screens), and no other key
  // reaches the live shortcuts by accident.
  window.addEventListener('keydown', function (e) {
    var accel = mac ? e.metaKey : e.ctrlKey;
    if (accel && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); e.stopImmediatePropagation(); setPalette(!paletteOpen()); return; }
    if (accel && !e.altKey && e.key === '\\') { e.preventDefault(); e.stopImmediatePropagation(); toggleRail(); return; }
    if (paletteOpen()) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); setPalette(false); return; }
      if (e.target !== palInput) { e.stopImmediatePropagation(); palInput.focus(); }
      return;
    }
    if (!pop.hidden && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); setAppearance(false); appearBtn.focus(); }
  }, true);
})();
