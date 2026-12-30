// One question in a Di.Verse window, in place of the browser's own grey box.
//   dvAsk({ title, text, ok, danger })          -> true or false
//   dvAsk({ title, text, ok, field: 'Label' })  -> what was typed, or null
// Escape and Cancel always mean "change nothing". A key pressed here never
// reaches the page behind, where Escape clears the screens and Space pushes.
function dvAsk(q) {
  return new Promise(function(done) {
    var from = document.activeElement, d = document.createElement('dialog');
    d.className = 'ask'; d.setAttribute('aria-labelledby', 'askTitle'); if (q.text) d.setAttribute('aria-describedby', 'askText');
    d.innerHTML = '<form method="dialog"><h2 id="askTitle"></h2><p id="askText"></p><label hidden><span></span><input type="text" autocomplete="off"></label>' +
      '<div class="ask-row"><button type="button" class="btn btn-dim">Cancel</button><button type="submit" class="btn" value="ok"></button></div></form>';
    var el = function(s) { return d.querySelector(s); }, no = el('[type=button]'), yes = el('[type=submit]'), box = el('input');
    el('h2').textContent = q.title; el('p').textContent = q.text || ''; el('p').hidden = !q.text;
    yes.textContent = q.ok || 'OK'; yes.className = 'btn ' + (q.danger ? 'btn-stop' : 'btn-accent');
    if (q.field) { el('label').hidden = false; el('label span').textContent = q.field; } else box.remove();
    no.onclick = function() { d.close(''); };
    ['keydown', 'keyup'].forEach(function(k) { d.addEventListener(k, function(e) { e.stopPropagation(); }); });
    d.addEventListener('close', function() {
      var yesSaid = d.returnValue === 'ok', typed = box.value;
      d.remove(); if (from && from.isConnected) from.focus();
      done(q.field ? (yesSaid ? typed : null) : yesSaid);
    });
    document.body.appendChild(d); d.showModal();
    (q.field ? box : q.danger ? no : yes).focus();
  });
}
