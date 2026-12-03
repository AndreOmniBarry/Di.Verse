// Shared application frame for the Lushly prototypes: the same sidebar and
// command bar on every screen. Prototype only (sample data, no API calls).
(function () {
  var page = document.body.dataset.page;
  var I = function (sprite, id) { return '<svg class="ic"><use href="' + (sprite === 'a' ? '/assets/icons.svg#i-' : '/design/icons-lushly.svg#l-') + id + '"/></svg>'; };
  var item = function (key, href, icon, label, count) {
    return '<a class="nav-item" href="' + href + '"' + (page === key ? ' aria-current="page"' : '') + '>' + icon + '<span class="lbl">' + label + '</span>' + (count ? '<span class="count">' + count + '</span>' : '') + '</a>';
  };
  var side = '<nav class="sidebar glass" aria-label="Sections">' +
    '<div class="brand"><svg class="brand-mark"><use href="/design/icons-lushly.svg#l-mark"/></svg><span class="brand-name">Di<i>.</i>Verse</span></div>' +
    item('live', 'operator.html', I('a', 'live'), 'Live') + item('scripture', '#', I('a', 'book'), 'Scripture') + item('notes', '#', I('a', 'notes'), 'Sermon Notes', 3) +
    item('songs', '#', I('a', 'music'), 'Songs') + item('vset', '#', I('a', 'layers'), 'Virtual Set') + item('history', '#', I('a', 'history'), 'History') +
    '<div class="side-group eyebrow">Library</div>' + item('library', 'library.html', I('l', 'library'), 'Bibles', 6) + item('screens', '#', I('l', 'cast'), 'Screens', 2) +
    '<div class="side-foot">' + item('health', 'diagnostics.html', I('l', 'gauge'), 'Health &amp; Reports') + item('settings', '#', I('a', 'settings'), 'Settings') +
    '<button class="nav-item" id="sideToggle" title="Collapse sidebar (⌘\\)">' + I('l', 'sidebar') + '<span class="lbl">Collapse</span></button></div></nav>';
  var bar = '<header class="cmdbar glass"><div class="page-title" style="color:var(--tx-1);font-weight:600;white-space:nowrap;">' + (document.body.dataset.title || '') + '</div>' +
    '<div class="aperture" role="group" aria-label="Service state"><button><span class="pt ok breathe"></span><b>Listening</b></button><button>' + I('l', 'captions') + 'Captions</button><button><span class="pt standby"></span>Whisper standby</button><button>' + I('l', 'cast') + '<b class="num">2</b> screens</button></div>' +
    '<div class="spacer" style="flex:1"></div>' + (document.body.dataset.actions || '') +
    '<button class="search-trigger" style="width:min(26rem,28vw)">' + I('a', 'search') + '<span class="grow">Search scripture, songs, commands</span><span class="kbd">⌘</span><span class="kbd">K</span></button></header>';
  var app = document.getElementById('app');
  app.insertAdjacentHTML('afterbegin', side + bar);
  var params = new URLSearchParams(location.search);
  ['theme', 'contrast', 'density', 'motion'].forEach(function (k) { if (params.get(k)) document.body.dataset[k] = params.get(k); });
  if (params.get('sidebar')) app.dataset.sidebar = params.get('sidebar'); else if (innerWidth < 1700) app.dataset.sidebar = 'collapsed';
  document.getElementById('sideToggle').onclick = function () { app.dataset.sidebar = app.dataset.sidebar === 'collapsed' ? '' : 'collapsed'; };
})();
