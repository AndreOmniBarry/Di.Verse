// Shared by the browser suites: WCAG 2.2 AA text contrast, measured in the
// real page. page.evaluate(contrastScan) checks what is in view;
// page.evaluate(contrastScan, true) checks the whole page.
// Every visible text node's colour against the first opaque background behind
// it. Returns the failures (normal text under 4.5:1, large text under 3:1).
function contrastScan(wholePage) {
  function rgba(s) { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
  function lum(c) { return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]); function ch(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); } }
  function mix(top, bottom) { const a = top[3]; return [0, 1, 2].map(i => top[i] * a + bottom[i] * (1 - a)).concat(1); }
  function bgOf(el) {
    const stack = [];
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage !== 'none' && !/gradient/.test(cs.backgroundImage)) return null; // image: skip
      const c = rgba(cs.backgroundColor);
      if (c && c[3] > 0) { stack.push(c); if (c[3] >= 1) break; }
    }
    let out = [255, 255, 255, 1];
    for (let i = stack.length - 1; i >= 0; i--) out = mix(stack[i], out);
    return out;
  }
  const fails = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent.trim()) continue;
    const el = n.parentElement;
    if (!el || el.closest('[hidden], option, script, style, iframe, [aria-hidden="true"]')) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || (!wholePage && (r.bottom < 0 || r.top > innerHeight))) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0) continue;
    // disabled controls and placeholder-like interim text are exempt (WCAG 1.4.3)
    if (el.closest('[disabled], .interim')) continue;
    let opacity = 1; for (let e = el; e; e = e.parentElement) opacity *= +getComputedStyle(e).opacity;
    const bg = bgOf(el); if (!bg) continue;
    const fgc = rgba(cs.color); const fg = mix([fgc[0], fgc[1], fgc[2], fgc[3] * opacity], bg);
    const [x, y] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    const ratio = (x + 0.05) / (y + 0.05);
    const size = parseFloat(cs.fontSize), bold = +cs.fontWeight >= 700;
    const large = size >= 24 || (bold && size >= 18.66);
    if (ratio < (large ? 3 : 4.5)) fails.push(n.textContent.trim().slice(0, 40) + ' (' + ratio.toFixed(2) + ':1, ' + (el.id ? '#' + el.id : el.className || el.tagName) + ')');
  }
  return fails;
}

module.exports = { contrastScan };
