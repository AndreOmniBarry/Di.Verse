// Auto-push was removed completely in v1.12.2. These checks read the shipped
// code itself so it cannot come back unnoticed:
//  · the Operator page has no auto-push control, state, gate or preference
//    (only the line that wipes the setting older builds stored);
//  · the functions speech results flow through never call a projection
//    action (pushVerse, pushReference, pushSelected, broadcast, /api/push);
//  · the detection route never computes or sends an auto-push flag.
// The browser suites (live-workflow, scripture-arbitration, screen-guard)
// prove the same behaviour end to end through the real page and server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const operator = fs.readFileSync(path.join(ROOT, 'public', 'operator', 'index.html'), 'utf8');
const detectRoute = fs.readFileSync(path.join(ROOT, 'routes', 'detect.js'), 'utf8');
const stripComments = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');

// The body of a named function in the page (brace matching on code without comments/strings).
function body(src, name) {
  const start = src.search(new RegExp('(async\\s+)?function\\s+' + name + '\\s*\\('));
  assert.ok(start >= 0, name + ' not found');
  let i = src.indexOf('{', start), depth = 0, quote = null;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    if (quote) { if (c === '\\') j++; else if (c === quote) quote = null; continue; }
    if (c === "'" || c === '"' || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return src.slice(i, j + 1);
  }
  throw new Error('unbalanced ' + name);
}

const PROJECT = /\b(pushVerse|pushReference|pushReferenceItem|pushSelected|pushQueuePassage|openPassage|broadcast)\s*\(|\/api\/push\b/;

test('the Operator page has no auto-push control, state, gate or preference', () => {
  const code = stripComments(operator);
  assert.ok(!/id="autoPushToggle"/.test(operator), 'no auto-push checkbox');
  assert.ok(!/Auto-push/i.test(operator.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\/.*$/gm, '')), 'no auto-push wording in the UI');
  assert.ok(!/\bvar\s+autoPush\b|\bautoPush\s*=|\bmayAutoPush\b|AUTO_PUSH_MIN_CONFIDENCE|autoPushEligible/.test(code), 'no auto-push state or gate');
  assert.ok(!/loadPref\(\s*'autoPush'\s*\)|savePref\(\s*'autoPush'/.test(code), 'the old preference is never read or written');
  assert.ok(/localStorage\.removeItem\('diverse\.autoPush'\)/.test(code), 'the setting older builds stored is wiped on load');
});

test('speech-result paths never call a projection action', () => {
  const code = stripComments(operator);
  for (const name of ['handleDetection', 'detectScripture', 'sendAI', 'switchTranslation', 'switchPendingTranslation', 'retractSpoken', 'prefetchStoryPreview']) {
    const fn = body(code, name);
    const hit = fn.match(PROJECT);
    assert.ok(!hit, name + ' must only prepare queue cards, but calls ' + (hit && hit[0]));
  }
});

test('the detection route never computes or sends an auto-push flag', () => {
  assert.ok(!/autoPushEligible/.test(stripComments(detectRoute)), 'no autoPushEligible in routes/detect.js');
});
