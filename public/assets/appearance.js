// The look of the pages the operator works in. Loaded in <head>, so the chosen
// colours are there before anything is drawn. Kept in this browser, shared by
// every Di.Verse window. It never touches the projection or preacher screens.
(function() {
  var KEY = 'diverse.look';
  var LOOKS = [['studio', 'Studio'], ['daylight', 'Daylight'], ['fern', 'Fern'], ['walnut', 'Walnut'], ['midnight', 'Midnight'], ['contrast', 'High contrast'], ['auto', 'Match computer']];
  var light = window.matchMedia('(prefers-color-scheme: light)');
  function chosen() {
    var k = null; try { k = localStorage.getItem(KEY); } catch (e) { /* private window: the usual one */ }
    return LOOKS.some(function(l) { return l[0] === k; }) ? k : 'studio';
  }
  function show() {
    var k = chosen(); document.documentElement.setAttribute('data-look', k === 'auto' ? light.matches ? 'daylight' : 'studio' : k);
    [].forEach.call(document.querySelectorAll('.looks input'), function(i) { i.checked = i.value === k; });
  }
  show();
  window.addEventListener('storage', function(e) { if (e.key === KEY || e.key === null) show(); });
  if (light.addEventListener) light.addEventListener('change', show);
  // <fieldset class="looks"> in the page becomes the chooser
  document.addEventListener('DOMContentLoaded', function() {
    [].forEach.call(document.querySelectorAll('.looks'), function(set, n) {
      set.insertAdjacentHTML('beforeend', LOOKS.map(function(l) {
        return '<label class="look"><input type="radio" name="look' + n + '" value="' + l[0] + '"><span class="pic' + (l[0] === 'auto' ? ' auto"' : '" data-look="' + l[0] + '"') + ' aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="ring"></span><span class="name-of">' + l[1] + '</span></label>';
      }).join(''));
      set.addEventListener('change', function(e) { try { localStorage.setItem(KEY, e.target.value); } catch (err) { return; } show(); });
    });
    show();
  });
})();
