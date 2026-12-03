// Lushly design system guarantees: every text token stays legible on the
// surfaces it is used on, in each theme and contrast mode, and the projection
// canvas never loads the Operator design system (vMix renders it in an old
// Chrome, and the audience must never see Operator chrome).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'public/design/lushly.css'), 'utf8');

function block(selector) {
  // the rule may list other selectors after it (.lushly, .lushly-tokens { … })
  const m = new RegExp('^' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=\\s*[,{])', 'm').exec(css);
  assert.ok(m, 'lushly.css is missing ' + selector);
  const at = m.index;
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
  const out = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const dark = block('.lushly');
const light = { ...dark, ...block('.lushly[data-theme="light"]') };
const darkHigh = { ...dark, ...block('.lushly[data-contrast="high"]') };
const lightHigh = { ...light, ...block('.lushly[data-contrast="high"]'), ...block('.lushly[data-theme="light"][data-contrast="high"]') };
const MODES = { dark, light, 'dark high contrast': darkHigh, 'light high contrast': lightHigh };

function resolve(tokens, value, depth = 0) {
  const v = value.match(/^var\((--[\w-]+)\)$/);
  if (!v) return value;
  assert.ok(depth < 8 && tokens[v[1]], 'unresolved ' + value);
  return resolve(tokens, tokens[v[1]], depth + 1);
}
function rgba(value) {
  let m = value.match(/^#([0-9a-f]{6})$/i);
  if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)).concat(1);
  m = value.match(/^rgba?\(([^)]+)\)$/);
  assert.ok(m, 'not a colour: ' + value);
  const p = m[1].split(',').map(Number);
  return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
}
function over(top, bottom) {
  const a = top[3];
  return [0, 1, 2].map(i => top[i] * a + bottom[i] * (1 - a)).concat(1);
}
function luminance(c) {
  const [r, g, b] = c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
const colour = (t, name, base) => { const c = rgba(resolve(t, t[name])); return base ? over(c, base) : c; };

// Body text and the labels an operator reads mid-service: WCAG AA (4.5:1).
const TEXT = ['--tx-1', '--tx-2', '--tx-3', '--accent-text', '--ok', '--at', '--ft', '--in'];
const SURFACES = ['--ink-1', '--vellum', '--vellum-sunk', '--vellum-raised', '--ink-4'];

for (const [mode, t] of Object.entries(MODES)) {
  test(`${mode}: text tokens meet 4.5:1 on every opaque surface`, () => {
    for (const s of SURFACES) for (const fg of TEXT) {
      const r = contrast(colour(t, fg), colour(t, s));
      assert.ok(r >= 4.5, `${fg} on ${s} is ${r.toFixed(2)}:1`);
    }
  });

  test(`${mode}: status chips stay legible on their tinted backgrounds`, () => {
    const page = colour(t, '--vellum');
    for (const k of ['ok', 'at', 'ft', 'in', 'accent']) {
      const bg = colour(t, `--${k}-soft`, page);
      const fg = colour(t, k === 'accent' ? '--accent-text' : `--${k}`);
      const r = contrast(fg, bg);
      assert.ok(r >= 4.5, `--${k} chip is ${r.toFixed(2)}:1`);
    }
  });

  test(`${mode}: the Lushly action button label meets 4.5:1`, () => {
    const r = contrast(colour(t, '--tx-on-accent'), colour(t, '--accent'));
    assert.ok(r >= 4.5, `--tx-on-accent on --accent is ${r.toFixed(2)}:1`);
  });

  test(`${mode}: hint text (placeholders, timestamps) meets 3:1`, () => {
    for (const s of ['--vellum', '--vellum-sunk', '--ink-1']) {
      const r = contrast(colour(t, '--tx-4'), colour(t, s));
      assert.ok(r >= 3, `--tx-4 on ${s} is ${r.toFixed(2)}:1`);
    }
  });
}

test('high contrast never lowers secondary text contrast', () => {
  for (const [base, high] of [[dark, darkHigh], [light, lightHigh]]) {
    for (const fg of ['--tx-2', '--tx-3', '--accent-text']) {
      assert.ok(contrast(colour(high, fg), colour(high, '--vellum')) >= contrast(colour(base, fg), colour(base, '--vellum')), fg);
    }
  }
});

test('reduced motion zeroes every motion duration', () => {
  const reduced = block('.lushly[data-motion="reduced"]');
  for (const k of ['--m-press', '--m-quick', '--m-panel', '--m-sheet']) assert.strictEqual(reduced[k], '0ms', k);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.lushly(?:,\s*\.lushly-tokens)?\s*\{[^}]*--m-panel:\s*0ms/);
});

test('glass always has an opaque fallback when backdrop-filter is unsupported', () => {
  assert.match(css, /\.lushly \.glass \{ background: var\(--glass-solid\)/);
  assert.match(css, /@supports \([^)]*backdrop-filter/);
});

test('the projection canvas never loads the Operator design system', () => {
  for (const f of ['public/projection/index.html', 'public/projection/backgrounds.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.doesNotMatch(src, /\/design\/|lushly\.css|icons-lushly/i, f);
  }
});

test('Lushly styles are scoped so existing pages are unaffected', () => {
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@[^{]+\{/g, '').split('}');
  for (const r of rules) {
    const sel = r.split('{')[0].trim();
    if (!sel || sel.startsWith('--') || !r.includes('{')) continue;
    for (const part of sel.split(',')) {
      const p = part.trim();
      if (/^(from|to|\d+%)$/.test(p)) continue; // keyframe steps
      assert.ok(/\.lushly|lushly-root|body\.lushly/.test(p), 'unscoped selector: ' + p);
    }
  }
});
