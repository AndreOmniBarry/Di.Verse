// Lushly application frame for the Di.Verse supporting pages.
//
// A page opts in with:
//   <html class="lushly-root"> <body class="lushly" data-page="songs" data-title="Songs">
//   <div class="app" id="app"><main class="app-main">…</main></div>
//   <script src="/design/app-frame.js"></script>   (last in <body>)
// Optional: an element with id="pageActions" inside the page is moved into
// the command bar, so page buttons keep their ids and handlers.
//
// The frame adds the sidebar, the command bar (title, server status, actions,
// navigation palette, appearance), and applies the appearance preferences
// stored on this computer. It never touches the page's own logic, ids or API
// calls, and it is not used by the projection page.
(function () {
  'use strict';
  var body = document.body, root = document.documentElement, app = document.getElementById('app');
  if (!app) return;

  // ── Appearance: one set of preferences for every page on this computer ──
  var PREF_KEY = 'diverse.appearance';
  var DEFAULTS = { theme: 'dark', contrast: 'normal', density: 'comfortable', motion: 'system', scale: '1' };
  function readPrefs() {
    var p = {};
    try { p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}') || {}; } catch (e) { p = {}; }
    var out = {};
    Object.keys(DEFAULTS).forEach(function (k) { out[k] = p[k] || DEFAULTS[k]; });
    return out;
  }
  var prefs = readPrefs();
  var systemLight = window.matchMedia ? matchMedia('(prefers-color-scheme: light)') : null;
  function applyPrefs() {
    var theme = prefs.theme === 'system' ? (systemLight && systemLight.matches ? 'light' : 'dark') : prefs.theme;
    if (theme === 'light') body.dataset.theme = 'light'; else delete body.dataset.theme;
    if (prefs.contrast === 'high') body.dataset.contrast = 'high'; else delete body.dataset.contrast;
    if (prefs.density !== 'comfortable') body.dataset.density = prefs.density; else delete body.dataset.density;
    if (prefs.motion === 'reduced') body.dataset.motion = 'reduced'; else delete body.dataset.motion;
    if (prefs.scale !== '1') root.dataset.uiScale = prefs.scale; else delete root.dataset.uiScale;
  }
  function savePrefs() {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) { /* private window: still applies */ }
    applyPrefs();
  }
  applyPrefs();
  if (systemLight && systemLight.addEventListener) systemLight.addEventListener('change', function () { if (prefs.theme === 'system') applyPrefs(); });
  // another page changed the preferences: follow it
  window.addEventListener('storage', function (e) { if (e.key === PREF_KEY) { prefs = readPrefs(); applyPrefs(); syncAppearance(); } });

  // ── Links keep ?token= when the page was opened from another computer ──
  var token = new URLSearchParams(location.search).get('token');
  function href(path) {
    if (!token) return path;
    var hash = '', i = path.indexOf('#');
    if (i >= 0) { hash = path.slice(i); path = path.slice(0, i); }
    return path + (path.indexOf('?') >= 0 ? '&' : '?') + 'token=' + encodeURIComponent(token) + hash;
  }

  // ── Sidebar ──
  var page = body.dataset.page || '';
  function icon(id) {
    var lushly = id.indexOf('l-') === 0;
    return '<svg class="ic" aria-hidden="true"><use href="' + (lushly ? '/design/icons-lushly.svg#' + id : '/assets/icons.svg#' + id) + '"/></svg>';
  }
  var NAV = [
    { key: 'live', path: '/operator', icon: 'i-live', label: 'Live Operator' },
    { group: 'Library' },
    { key: 'bibles', path: '/admin/bibles.html', icon: 'l-library', label: 'Bibles' },
    { key: 'songs', path: '/admin', icon: 'i-music', label: 'Songs' },
    { group: 'System' },
    { key: 'health', path: '/setup/#health', icon: 'l-gauge', label: 'Health & Reports' },
    { key: 'settings', path: '/setup/#settings', icon: 'i-settings', label: 'Settings' },
  ];
  var FOOT = [{ key: 'about', path: '/about', icon: 'l-spark', label: 'About' }];
  function navItem(n) {
    if (n.group) return '<div class="side-group eyebrow">' + n.group + '</div>';
    return '<a class="nav-item" data-key="' + n.key + '" href="' + href(n.path) + '" title="' + n.label + '"' + (n.key === page ? ' aria-current="page"' : '') + '>' +
      icon(n.icon) + '<span class="lbl">' + n.label.replace('&', '&amp;') + '</span></a>';
  }
  // The existing Di.Verse mark (the reticle of /assets/favicon.svg and the
  // About page), drawn in the accent colour so it follows the theme
  var BRAND_MARK = '<svg class="brand-mark" viewBox="0 0 64 64" aria-hidden="true"><g fill="none" stroke="var(--accent)" stroke-linecap="round">' +
    '<circle cx="32" cy="32" r="18" stroke-width="2.4"/><circle cx="32" cy="32" r="12" stroke-width="1" opacity="0.5"/>' +
    '<line x1="32" y1="27" x2="32" y2="12" stroke-width="2"/><line x1="32" y1="37" x2="32" y2="52" stroke-width="1" opacity="0.5"/>' +
    '<line x1="27" y1="32" x2="12" y2="32" stroke-width="1" opacity="0.5"/><line x1="37" y1="32" x2="52" y2="32" stroke-width="1" opacity="0.5"/></g>' +
    '<circle cx="32" cy="32" r="5" fill="var(--accent)"/></svg>';
  var sidebar = '<nav class="sidebar glass" aria-label="Di.Verse">' +
    '<a class="brand" href="' + href('/operator') + '" aria-label="Di.Verse, open the Live Operator">' +
    BRAND_MARK + '<span class="brand-name">Di<i>.</i>Verse</span></a>' +
    NAV.map(navItem).join('') +
    '<div class="side-foot">' + FOOT.map(navItem).join('') +
    '<button class="nav-item" type="button" id="lyFrameCollapse" aria-label="Collapse the sidebar" title="Collapse the sidebar (Ctrl+\\)">' + icon('l-sidebar') + '<span class="lbl">Collapse</span></button>' +
    '</div></nav>';

  // ── Command bar ──
  var mac = /Mac|iPhone|iPad/.test(navigator.platform || '');
  var mod = mac ? '⌘' : 'Ctrl';
  var cmdbar = '<header class="cmdbar glass">' +
    '<h1 class="cmd-title">' + (body.dataset.title || document.title) + '</h1>' +
    '<div class="aperture" role="status" aria-live="polite" aria-label="Di.Verse status" id="lyStatus">' +
    '<span id="lyStatusServer"><span class="pt"></span>Checking</span></div>' +
    '<span class="spacer"></span><div class="cmd-actions" id="lyActions"></div>' +
    '<button class="search-trigger" type="button" id="lyPaletteOpen" aria-label="Go to a page or command" aria-keyshortcuts="' + (mac ? 'Meta+K' : 'Control+K') + '">' +
    icon('i-search') + '<span class="grow">Go to…</span><span class="kbd">' + mod + '</span><span class="kbd">K</span></button>' +
    '<button class="btn quiet icon-only" type="button" id="lyAppearanceOpen" aria-haspopup="dialog" aria-expanded="false" aria-label="Appearance" title="Appearance">' + icon('l-sun') + '</button>' +
    '</header>';

  app.insertAdjacentHTML('afterbegin', sidebar + cmdbar);
  var pageActions = document.getElementById('pageActions');
  if (pageActions) document.getElementById('lyActions').appendChild(pageActions);

  // collapsed state: remembered; narrow windows start collapsed
  var SIDE_KEY = 'diverse.sidebar';
  var side = null; try { side = localStorage.getItem(SIDE_KEY); } catch (e) {}
  if (side === 'collapsed' || (side == null && innerWidth < 1100)) app.dataset.sidebar = 'collapsed';
  function toggleSidebar() {
    var collapsed = app.dataset.sidebar !== 'collapsed';
    if (collapsed) app.dataset.sidebar = 'collapsed'; else delete app.dataset.sidebar;
    try { localStorage.setItem(SIDE_KEY, collapsed ? 'collapsed' : 'open'); } catch (e) {}
    var b = document.getElementById('lyFrameCollapse');
    b.setAttribute('aria-label', collapsed ? 'Expand the sidebar' : 'Collapse the sidebar');
    b.querySelector('.lbl').textContent = collapsed ? 'Expand' : 'Collapse';
  }
  document.getElementById('lyFrameCollapse').addEventListener('click', toggleSidebar);

  // Settings and Health & Reports share the Setup page: the section in view is current
  var sections = [].slice.call(document.querySelectorAll('[data-nav]'));
  var scroller = document.querySelector('.app-main');
  if (sections.length && scroller) {
    var subLinks = [].slice.call(document.querySelectorAll('.subnav a[href^="#"]'));
    var markSection = function () {
      // the last section whose top has passed 35% of the view; the last one at the bottom
      var limit = scroller.getBoundingClientRect().top + scroller.clientHeight * 0.35, cur = sections[0];
      var atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      sections.forEach(function (s) { if (s.getBoundingClientRect().top <= limit) cur = s; });
      if (atEnd && scroller.scrollTop > 0) cur = sections[sections.length - 1];
      [].forEach.call(document.querySelectorAll('.sidebar .nav-item[data-key]'), function (a) {
        if (a.dataset.key === cur.dataset.nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      });
      subLinks.forEach(function (a) { var t = document.getElementById(a.getAttribute('href').slice(1)); var on = t && (t === cur || cur.contains(t)); if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    };
    var queued = false;
    scroller.addEventListener('scroll', function () { if (!queued) { queued = true; requestAnimationFrame(function () { queued = false; markSection(); }); } }, { passive: true });
    window.addEventListener('hashchange', function () { setTimeout(markSection, 50); });
    setTimeout(markSection, 300);
  }

  // ── Server status: from memory on the server, every 10 s while visible ──
  var statusEl = document.getElementById('lyStatus');
  function seg(cls, pt, html, title) { return '<span class="' + cls + '"' + (title ? ' title="' + title + '"' : '') + '><span class="pt ' + pt + '"></span>' + html + '</span>'; }
  var lastStatus = '';
  function showStatus(s) {
    var html;
    if (!s) html = seg('ap-fault', 'ft', '<b>Di.Verse is not answering</b>', 'Start Di.Verse again; this page reconnects by itself');
    else {
      html = seg('', 'ok', '<b>Running</b>&nbsp;v' + s.version) +
        seg('', s.operatorOpen ? 'ok' : 'off', s.operatorOpen ? 'Operator open' : 'Operator closed') +
        (s.staleScreens ? seg('ap-fault', 'ft', '<b>' + s.staleScreens + '</b>&nbsp;screen' + (s.staleScreens === 1 ? '' : 's') + ' need refreshing')
          : seg(s.screens ? '' : 'ap-attn', s.screens ? 'ok' : 'at', '<b class="num">' + s.screens + '</b>&nbsp;screen' + (s.screens === 1 ? '' : 's')));
    }
    if (html !== lastStatus) { statusEl.innerHTML = html; lastStatus = html; }
  }
  var statusTimer = null;
  function pollStatus() {
    clearTimeout(statusTimer);
    fetch('/api/status', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(showStatus, function () { showStatus(null); })
      .then(function () { statusTimer = setTimeout(pollStatus, 10000); });
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) pollStatus(); else clearTimeout(statusTimer); });
  pollStatus();

  // ── Appearance popover ──
  var CHOICES = [
    ['theme', 'Theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'System']]],
    ['contrast', 'Contrast', [['normal', 'Standard'], ['high', 'High']]],
    ['density', 'Density', [['compact', 'Compact'], ['comfortable', 'Comfortable'], ['spacious', 'Spacious']]],
    ['motion', 'Motion', [['system', 'System'], ['reduced', 'Reduced']]],
    ['scale', 'Text size', [['0.9', '90 %'], ['1', '100 %'], ['1.1', '110 %'], ['1.25', '125 %']]],
  ];
  var pop = document.createElement('div');
  pop.className = 'popover glass'; pop.id = 'lyAppearance'; pop.hidden = true;
  pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Appearance');
  pop.innerHTML = '<div class="popover-head">Appearance<span class="muted" title="Saved in this browser profile for this Di.Verse address, not system-wide">this browser</span></div>' + CHOICES.map(function (c) {
    return '<div class="pref-row"><span id="lyPref-' + c[0] + '">' + c[1] + '</span><div class="seg" role="group" aria-labelledby="lyPref-' + c[0] + '">' +
      c[2].map(function (o) { return '<button type="button" data-pref="' + c[0] + '" data-value="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</div></div>';
  }).join('');
  body.appendChild(pop);
  function syncAppearance() {
    [].forEach.call(pop.querySelectorAll('button[data-pref]'), function (b) { b.setAttribute('aria-pressed', String(prefs[b.dataset.pref] === b.dataset.value)); });
  }
  syncAppearance();
  pop.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-pref]'); if (!b) return;
    prefs[b.dataset.pref] = b.dataset.value; savePrefs(); syncAppearance();
  });
  var appearBtn = document.getElementById('lyAppearanceOpen');
  function setAppearance(open) {
    pop.hidden = !open; appearBtn.setAttribute('aria-expanded', String(open));
    if (open) { var r = appearBtn.getBoundingClientRect(); pop.style.top = (r.bottom + 8) + 'px'; pop.style.right = Math.max(8, innerWidth - r.right) + 'px'; var f = pop.querySelector('[aria-pressed="true"]'); if (f) f.focus(); }
  }
  appearBtn.addEventListener('click', function () { setAppearance(pop.hidden); });
  document.addEventListener('mousedown', function (e) { if (!pop.hidden && !pop.contains(e.target) && !appearBtn.contains(e.target)) setAppearance(false); });

  // ── Navigation palette (Ctrl/⌘+K) ──
  var COMMANDS = NAV.filter(function (n) { return !n.group; }).concat(FOOT).map(function (n) { return { label: n.label, hint: 'Page', icon: n.icon, run: function () { location.href = href(n.path); } }; })
    .concat([
      { label: 'Theme: dark', hint: 'Appearance', icon: 'l-moon', run: function () { prefs.theme = 'dark'; savePrefs(); syncAppearance(); } },
      { label: 'Theme: light', hint: 'Appearance', icon: 'l-sun', run: function () { prefs.theme = 'light'; savePrefs(); syncAppearance(); } },
      { label: 'High contrast on / off', hint: 'Appearance', icon: 'l-sun', run: function () { prefs.contrast = prefs.contrast === 'high' ? 'normal' : 'high'; savePrefs(); syncAppearance(); } },
      { label: 'Collapse or expand the sidebar', hint: mod + ' \\', icon: 'l-sidebar', run: toggleSidebar },
    ]);
  var scrim = document.createElement('div'); scrim.className = 'scrim'; scrim.hidden = true;
  var pal = document.createElement('div');
  pal.className = 'palette glass'; pal.hidden = true; pal.setAttribute('role', 'dialog'); pal.setAttribute('aria-label', 'Go to');
  pal.innerHTML = '<label class="palette-input">' + icon('i-search') + '<input id="lyPaletteInput" role="combobox" aria-expanded="true" aria-controls="lyPaletteList" aria-autocomplete="list" placeholder="Go to a page or command" autocomplete="off" spellcheck="false"><span class="kbd">esc</span></label>' +
    '<div class="palette-list" id="lyPaletteList" role="listbox"></div>';
  body.appendChild(scrim); body.appendChild(pal);
  var palInput = pal.querySelector('input'), palList = pal.querySelector('.palette-list'), palIndex = 0, palItems = [], palReturn = null;
  function renderPalette() {
    var q = palInput.value.trim().toLowerCase();
    palItems = COMMANDS.filter(function (c) { return !q || c.label.toLowerCase().indexOf(q) >= 0 || c.hint.toLowerCase().indexOf(q) >= 0; });
    palIndex = Math.min(palIndex, Math.max(0, palItems.length - 1));
    palList.innerHTML = palItems.length ? palItems.map(function (c, i) {
      return '<div class="palette-item" role="option" id="lyPal' + i + '" data-i="' + i + '" aria-selected="' + (i === palIndex) + '">' + icon(c.icon) + '<span class="grow">' + c.label.replace('&', '&amp;') + '</span><span class="hint">' + c.hint + '</span></div>';
    }).join('') : '<div class="empty">Nothing matches</div>';
    palInput.setAttribute('aria-activedescendant', palItems.length ? 'lyPal' + palIndex : '');
  }
  function setPalette(open) {
    pal.hidden = scrim.hidden = !open;
    if (open) { palReturn = document.activeElement; palInput.value = ''; palIndex = 0; renderPalette(); palInput.focus(); }
    else if (palReturn && palReturn.focus) palReturn.focus();
  }
  function runPalette(i) { var c = palItems[i]; setPalette(false); if (c) c.run(); }
  document.getElementById('lyPaletteOpen').addEventListener('click', function () { setPalette(true); });
  scrim.addEventListener('click', function () { setPalette(false); });
  palInput.addEventListener('input', function () { palIndex = 0; renderPalette(); });
  palList.addEventListener('click', function (e) { var it = e.target.closest('.palette-item'); if (it) runPalette(+it.dataset.i); });
  palInput.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); palIndex = (palIndex + (e.key === 'ArrowDown' ? 1 : -1) + palItems.length) % Math.max(1, palItems.length); renderPalette(); }
    else if (e.key === 'Enter') { e.preventDefault(); runPalette(palIndex); }
  });

  document.addEventListener('keydown', function (e) {
    var accel = mac ? e.metaKey : e.ctrlKey;
    if (accel && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); setPalette(pal.hidden); }
    else if (accel && e.key === '\\') { e.preventDefault(); toggleSidebar(); }
    else if (e.key === 'Escape') {
      if (!pal.hidden) { e.preventDefault(); setPalette(false); }
      else if (!pop.hidden) { e.preventDefault(); setAppearance(false); appearBtn.focus(); }
    }
  });

  // ── Toast for pages that want one (transient confirmation, polite) ──
  var toastHost = document.createElement('div');
  toastHost.className = 'toast-host'; toastHost.setAttribute('role', 'status'); toastHost.setAttribute('aria-live', 'polite');
  body.appendChild(toastHost);
  window.lushlyToast = function (message, kind) {
    var t = document.createElement('div');
    t.className = 'toast glass' + (kind === 'error' ? ' ft' : kind === 'ok' ? ' ok' : '');
    t.innerHTML = '<span class="pt ' + (kind === 'error' ? 'ft' : 'ok') + '"></span>';
    t.appendChild(document.createTextNode(message));
    toastHost.appendChild(t);
    setTimeout(function () { t.remove(); }, kind === 'error' ? 6000 : 3200);
  };
})();
