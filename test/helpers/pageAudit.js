// What anyone should be able to rely on in a page, measured in the page itself:
// every control has a name, text stands out from what is behind it (WCAG AA),
// nothing is smaller than 11px, nothing sticks out sideways, controls are big
// enough to hit (24px, WCAG 2.2). Returns a list of problems; empty is good.
module.exports = page => page.evaluate(() => {
  const problems = [], seen = new Set();
  const say = (what, el) => { const t = what + ': ' + (el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + String(el.className.baseVal ?? el.className).trim().replace(/\s+/g, '.')) + ' "' + (el.textContent || el.placeholder || '').trim().slice(0, 40) + '"'; if (!seen.has(t)) { seen.add(t); problems.push(t); } };
  const rgb = s => { const m = (s.match(/[\d.]+/g) || []).map(Number); return m.length >= 3 ? { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 } : null; };
  const over = (t, u) => ({ r: t.r * t.a + u.r * (1 - t.a), g: t.g * t.a + u.g * (1 - t.a), b: t.b * t.a + u.b * (1 - t.a), a: 1 });
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const behind = el => { const layers = []; for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c && c.a) { layers.push(c); if (c.a === 1) break; } } let base = { r: 11, g: 20, b: 36, a: 1 }; for (const c of layers.reverse()) base = over(c, base); return base; };
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.closest('.sr-only'); };
  for (const el of document.body.querySelectorAll('*')) {
    if (!shown(el) || el.closest('svg, iframe, script, style')) continue;
    const st = getComputedStyle(el), own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    const off = el.closest(':disabled') || el.tagName === 'OPTION';
    if (own && !off) {
      const size = parseFloat(st.fontSize), large = size >= 24 || (size >= 18.66 && Number(st.fontWeight) >= 700);
      if (size < 11) say('text of ' + size.toFixed(1) + 'px', el);
      let faded = 1; for (let e = el; e; e = e.parentElement) faded *= Number(getComputedStyle(e).opacity);
      const bg = behind(el), ink = rgb(st.color), r = ratio(over({ ...ink, a: ink.a * faded }, bg), bg);
      if (r < (large ? 3 : 4.5)) say('contrast ' + r.toFixed(2), el);
    }
    if (el.matches('button, a[href], input, select, textarea, [role="button"]') && el.type !== 'hidden') {
      const labelled = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => id && document.getElementById(id)).filter(Boolean).map(e => e.textContent).join('');
      const words = [...el.querySelectorAll('*')].concat(el).some(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && !e.closest('[aria-hidden="true"]'));
      const name = el.getAttribute('aria-label') || labelled || [...(el.labels || [])].map(l => l.textContent).join('').trim() || (/^(BUTTON|A)$/.test(el.tagName) || el.getAttribute('role') === 'button') && words;
      if (!name) say('no name (a placeholder or tooltip is not one)', el);
      const box = el.getBoundingClientRect(), hit = el.labels && el.labels[0] ? el.labels[0].getBoundingClientRect() : box;
      if ((Math.max(box.height, hit.height) < 24 || Math.max(box.width, hit.width) < 24) && !(el.tagName === 'A' && st.display === 'inline')) say('too small to hit, ' + Math.round(box.width) + 'x' + Math.round(box.height), el);
    }
  }
  if (document.documentElement.scrollWidth > innerWidth + 1) problems.push('page is ' + (document.documentElement.scrollWidth - innerWidth) + 'px wider than the window');
  return problems;
});
