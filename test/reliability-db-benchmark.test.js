'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const sqlite = require('../services/sqlite');

const root = path.resolve(__dirname, '..');
const script = path.join(root, 'scripts', 'qa', 'reliability-db-benchmark.js');

test('read-only Bible lookup benchmark verifies equivalent indexed lookup', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-readonly-bench-'));
  const dbPath = path.join(dir, 'bible.db');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const db = sqlite.open(dbPath);
  db.exec('CREATE TABLE verses (id INTEGER PRIMARY KEY, translation TEXT NOT NULL, book TEXT NOT NULL, book_num INTEGER NOT NULL, chapter INTEGER NOT NULL, verse INTEGER NOT NULL, verse_end INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL, source TEXT DEFAULT "seed")');
  db.exec('CREATE INDEX idx_lookup ON verses(translation, book_num, chapter, verse)');
  const insert = db.prepare('INSERT INTO verses(translation,book,book_num,chapter,verse,verse_end,text,source) VALUES(?,?,?,?,?,?,?,?)');
  const refs = [
    ['Genesis',1,1,1],['Exodus',2,14,14],['Psalms',19,23,1],['Proverbs',20,4,7],
    ['John',43,3,16],['Romans',45,8,28],['Hebrews',58,12,7],['Revelation',66,1,6],
    ['Matthew',40,5,3],['Luke',42,15,11],['Acts',44,2,1],['1 Corinthians',46,13,4],
    ['Galatians',48,5,22],['Ephesians',49,2,8],['Philippians',50,4,13],['Isaiah',23,53,5],
  ];
  const editions = ['KJV','ASV','YLT','BBE'];
  db.transaction(() => {
    for (const [book,num,ch,v] of refs) {
      for (const edition of editions) {
        // Leave canonical Psalms 23:1 absent in KJV to prove that an
        // alternate label with book_num 19 cannot satisfy a Psalms query.
        if (book === 'Psalms' && edition === 'KJV') continue;
        insert.run(edition,book,num,ch,v,0,edition+' '+book+' '+ch+':'+v,'seed');
      }
    }
    insert.run('KJV','Psalm',19,23,1,0,'KJV alternate Psalm label','seed');
  })();
  db.close();

  const before = crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');
  const run = spawnSync(process.execPath,[script,'--db',dbPath,'--iterations','2','--all-translations'],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr || run.stdout);
  const report = JSON.parse(run.stdout);
  assert.equal(report.readOnly,true);
  assert.equal(report.comparedSamples,refs.length*editions.length-1);
  assert.deepEqual(report.resultMismatches,[]);
  assert.deepEqual(report.inconsistentBooks,[]);
  assert.deepEqual(report.indexes.find(index=>index.name==='idx_lookup').columns,['translation','book_num','chapter','verse']);
  assert.ok(report.bookNumberAliases.some(row=>row.bookNum===19 && row.labels.includes('Psalms') && row.labels.includes('Psalm')), 'alternate labels are reported for review');
  assert.ok(report.bookNumberPlan.some(line=>/idx_lookup.*book_num.*chapter/.test(line)),'book_num candidate uses the composite lookup index');
  assert.ok(report.bookNamePlan.some(line=>/idx_lookup/.test(line)),'current query reports its existing index plan');
  assert.equal(report.bookNameLatency.n,report.bookNumberLatency.n);
  const after = crypto.createHash('sha256').update(fs.readFileSync(dbPath)).digest('hex');
  assert.equal(after,before,'benchmark must not modify the database file');
});

test('benchmark help does not require a database', () => {
  const run = spawnSync(process.execPath,[script,'--help'],{cwd:root,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.match(run.stdout,/read-only/i);
});
