// Session report: success must reflect what stood on screen. Replays the
// shape of the 2 December report (references and timings only, no wording):
// before v1.12.1 it read 100 % success and 0 false alarms although wrong
// verses went up on their own.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-report-outcomes-'));
process.env.DIVERSE_DATA = dataDir;
const paths = require('../services/paths');
const diag = require('../services/diagnostics');

const DAY = '2026-12-02';
const T0 = new Date(DAY + 'T10:00:00').getTime();
const at = s => T0 + s * 1000;
const push = (s, ref, why, extra = {}) => ({ t: at(s), kind: 'pushed', ref, why, listening: true, detected: why !== 'manual', ...extra });

function writeDay(events) {
  const dir = path.join(paths.LOG_DIR, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, DAY + '.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n');
}

test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

test('2 December: wrong automatic verses no longer read as 100 % success and 0 false alarms', () => {
  const found = (s, ref, source) => ({ t: at(s), kind: 'found', ref, source });
  writeDay([
    push(0, 'Hebrews 12:7', 'auto', { via: 'captions', source: 'parser' }),
    push(4, '1 Timothy 2:7', 'auto', { via: 'gap', source: 'parser' }),            // replaced within 10 s by another reading
    push(120, 'Isaiah 59:19', 'auto', { via: 'captions', source: 'parser' }),
    push(123, 'Isaiah 59:9', 'auto', { via: 'check', source: 'parser' }),          // replaced, then corrected by the operator
    push(135, 'Isaiah 59:19', 'queue'),
    push(400, 'Romans 8:28', 'auto', { via: 'captions', source: 'parser' }),       // stood
    push(460, 'Romans 8:29', 'cue', { via: 'captions', source: 'cue' }),           // a voice cue: stood
    found(600, 'Luke 9:56', 'quote'), found(700, 'Luke 9:56', 'quote'), found(800, 'Luke 9:56', 'finder'), found(900, 'Luke 9:56', 'quote'),
  ]);
  const r = diag.report(DAY);
  assert.equal(r.numbers.fromSpeech, 7, 'auto, cue and detected queue pushes');
  // each wrong verse is counted once: Isaiah 59:9 replaced 59:19 and was then
  // corrected, so it counts as corrected (operator evidence wins)
  assert.equal(r.numbers.replacedQuickly, 1, 'Hebrews 12:7 -> 1 Timothy 2:7');
  assert.equal(r.numbers.correctedByOperator, 1, 'Isaiah 59:9 corrected to 59:19 from the queue');
  assert.equal(r.numbers.falseAlarms, 1);
  // 7 from speech, 2 did not stand (59:9 counted once although replaced and corrected)
  assert.equal(r.numbers.successRate, 71);
  assert.notEqual(r.numbers.successRate, 100);
  assert.deepEqual(r.examples.replaced.map(x => x.replaced + ' -> ' + x.ref), ['Hebrews 12:7 -> 1 Timothy 2:7']);
  assert.deepEqual(r.examples.falseAlarms.map(x => [x.ref, x.outcome, x.correctedTo, x.via]), [['Isaiah 59:9', 'corrected', 'Isaiah 59:19', 'check']]);
  assert.deepEqual(r.examples.repeated, [{ ref: 'Luke 9:56', times: 4 }]);
  assert.ok(r.advice.some(a => /Hebrews 12:7 → 1 Timothy 2:7/.test(a)), r.advice.join(' | '));
  assert.ok(r.advice.some(a => /Luke 9:56 \(4×\)/.test(a)));
  const txt = diag.exportText(DAY);
  assert.match(txt, /on screen: 1 Timothy 2:7 \(auto, gap, parser\)/);
});

test('outcomes: what counts as a wrong verse, and what does not', () => {
  const o = diag.speechOutcomes([
    push(0, 'John 3:16', 'auto'), { t: at(3), kind: 'cleared' },                    // cleared within 5 s
    push(60, 'Psalms 23:1', 'auto'), push(65, 'Psalms 23:2', 'step'),               // the operator reading on: stood
    push(120, 'Romans 8:28', 'auto'), push(140, 'John 1:1', 'manual'),              // a different passage by hand: not a correction
    push(200, 'Mark 9:9', 'auto'), push(205, 'Luke 2:1', 'cue'),                    // a voice cue after it: neither replaced
    push(300, 'Acts 2:1', 'auto'), push(320, 'Acts 2:4', 'auto'),                   // 20 s later: a new reference, not disputed
    push(400, 'Genesis 1:1', 'auto'), { t: at(410), kind: 'cleared' },              // cleared after 10 s: the end of a reading
    push(500, 'Hebrews 11:1', 'manual'), push(510, 'James 1:2', 'auto'), push(530, 'Hebrews 11:1', 'manual'), // back to the verse before it
  ]);
  const by = Object.fromEntries(o.map(x => [x.ref, x.outcome]));
  assert.deepEqual(by, { 'John 3:16': 'cleared', 'Psalms 23:1': 'ok', 'Romans 8:28': 'ok', 'Mark 9:9': 'ok', 'Luke 2:1': 'ok',
    'Acts 2:1': 'ok', 'Acts 2:4': 'ok', 'Genesis 1:1': 'ok', 'James 1:2': 'corrected' });
});

test('the 2 December shape under the pre-v1.12.1 rule read 100 % / 0 false alarms', () => {
  // the old rule: success = speech / (speech + typed); false alarm = cleared < 5 s after an auto push
  const ev = [push(0, 'Hebrews 12:7', 'auto'), push(4, '1 Timothy 2:7', 'auto'), push(120, 'Isaiah 59:19', 'auto'), push(123, 'Isaiah 59:9', 'auto')];
  const speech = ev.filter(p => ['auto', 'cue'].includes(p.why)).length;
  assert.equal(Math.round(speech / speech * 100), 100);
  assert.equal(diag.speechOutcomes(ev).filter(x => x.outcome !== 'ok').length, 2, 'the new rule finds both');
});

test('push origin labels are short and never wording', () => {
  writeDay([push(0, 'John 3:16', 'auto', { via: 'captions', source: 'parser' })]);
  const raw = fs.readFileSync(path.join(paths.LOG_DIR, 'sessions', DAY + '.jsonl'), 'utf8');
  assert.doesNotMatch(raw, /"text"|"said"|"cue"/);
});
