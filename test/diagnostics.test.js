// Transcript privacy defaults and redaction for the local session report.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Never point this test at the developer's real logs directory.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-diag-privacy-'));
process.env.DIVERSE_DATA = dataDir;
const paths = require('../services/paths');
const diag = require('../services/diagnostics');

test('session diagnostics default to metadata-only and can redact prior wording', t => {
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

  assert.equal(diag.transcriptTextEnabled(), false, 'verbatim wording must be off by default');

  const marker = 'PRIVATE SERMON PHRASE DO NOT RETAIN';
  const cueMarker = 'PRIVATE NEXT VERSE PHRASE';
  diag.record('heard', { text: marker, via: 'captions', words: 6 });
  diag.record('missed', { text: marker, words: 6 });
  diag.record('nearest', { said: marker });
  diag.record('cue', { cue: cueMarker, ref: 'John 3:17' });
  diag.record('found', { ref: 'John 3:16', source: 'parser' });
  diag.record('stale', { via: 'whisper' });
  diag.record('audio', { okSec: 60, whisperSec: 0, speechSec: 20, rebuilds: 0, level: 0.3 });

  const day = diag.report().day;
  const logFile = path.join(paths.LOG_DIR, 'sessions', day + '.jsonl');
  let raw = fs.readFileSync(logFile, 'utf8');
  assert.equal(raw.includes(marker), false);
  assert.equal(raw.includes(cueMarker), false);
  const events = raw.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(events.find(event => event.kind === 'heard').words, 6);
  assert.equal(events.find(event => event.kind === 'heard').via, 'captions');
  assert.equal(events.find(event => event.kind === 'found').ref, 'John 3:16');

  let report = diag.report(day);
  assert.equal(report.privacy.storeTranscriptText, false);
  assert.equal(report.examples.missed[0].text, null);
  assert.equal(report.numbers.staleResults, 1);
  assert.equal(report.examples.nearest[0].said, null);
  let exported = diag.exportText(day);
  assert.equal(exported.includes(marker), false);
  assert.match(exported, /wording not stored/);

  // A failed settings write must not silently change the live capture policy.
  const settingsPath = path.join(paths.LOG_DIR, 'sessions', 'settings.json');
  fs.mkdirSync(settingsPath);
  assert.throws(() => diag.setStoreTranscriptText(true));
  assert.equal(diag.transcriptTextEnabled(), false);
  assert.equal(fs.existsSync(settingsPath + '.tmp-' + process.pid), false);
  fs.rmdirSync(settingsPath);

  diag.setStoreTranscriptText(true);
  assert.equal(diag.transcriptTextEnabled(), true);
  diag.record('heard', { text: marker, via: 'whisper', words: 6 });
  diag.record('missed', { text: marker, words: 6 });
  raw = fs.readFileSync(logFile, 'utf8');
  assert.equal(raw.includes(marker), true, 'explicit opt-in should retain wording');

  diag.setStoreTranscriptText(false);
  report = diag.report(day);
  assert.equal(report.privacy.storeTranscriptText, false);
  assert.equal(report.examples.missed.every(item => item.text === null), true, 'reports hide historic wording while storage is off');
  exported = diag.exportText(day);
  assert.equal(exported.includes(marker), false, 'exports hide historic wording while storage is off');
  assert.match(exported, /wording not stored/);

  const result = diag.redactStoredText();
  assert.equal(diag.transcriptTextEnabled(), false, 'redaction must disable future wording capture');
  assert.ok(result.files >= 1);
  assert.ok(result.records >= 2);
  raw = fs.readFileSync(logFile, 'utf8');
  assert.equal(raw.includes(marker), false, 'redaction must remove earlier wording');
  assert.equal(raw.includes(cueMarker), false);
  assert.match(raw, /John 3:16/, 'non-sensitive verse metadata should remain');

  diag.record('heard', { text: marker, via: 'captions', words: 6 });
  assert.equal(fs.readFileSync(logFile, 'utf8').includes(marker), false, 'future wording remains off after redaction');
  exported = diag.exportText(day);
  assert.equal(exported.includes(marker), false);
  report = diag.report(day);
  assert.equal(report.privacy.storeTranscriptText, false);
});
