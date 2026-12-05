#!/usr/bin/env node
'use strict';

// Read-only comparison of the current Bible lookup predicate and a book_num
// predicate that can use idx_lookup(translation, book_num, chapter, verse).
// No indexes, schema, Bible text or metadata are changed.
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const sqlite = require('../../services/sqlite');

const root = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
let dbPath = path.join(root, 'db', 'bible.db');
let iterations = 5;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--db') dbPath = args[++i];
  else if (args[i].startsWith('--db=')) dbPath = args[i].slice(5);
  else if (args[i] === '--iterations') iterations = Number(args[++i]);
  else if (args[i] === '--help' || args[i] === '-h') {
    process.stdout.write('Usage: node scripts/qa/reliability-db-benchmark.js [--db PATH] [--iterations N]\nDatabase is opened read-only. Default iterations: 5 (1–50).\n');
    process.exit(0);
  } else throw new Error('Unknown argument: ' + args[i]);
}
if (!Number.isInteger(iterations) || iterations < 1 || iterations > 50) throw new Error('--iterations must be 1–50');
dbPath = path.resolve(dbPath);
if (!fs.existsSync(dbPath)) throw new Error('Database not found: ' + dbPath);

const refs = [['Genesis',1,1],['Exodus',14,14],['Psalms',23,1],['Proverbs',4,7],['John',3,16],['Romans',8,28],['Hebrews',12,7],['Revelation',1,6]];
const select = 'SELECT text, book, book_num, chapter, verse, COALESCE(NULLIF(verse_end,0),verse) AS verse_end, translation, source FROM verses WHERE ';
const tail = " AND chapter=? AND translation=? AND verse<=? AND COALESCE(NULLIF(verse_end,0),verse)>=? AND (substr(source,1,3)='ai_')=0 ORDER BY (COALESCE(NULLIF(verse_end,0),verse)-verse), verse DESC LIMIT 1";
const nameSql = select + 'book=?' + tail;
const numSql = select + 'book_num=?' + tail;
const percentile = (xs,p) => xs.slice().sort((a,b)=>a-b)[Math.min(xs.length-1,Math.ceil(xs.length*p/100)-1)];
const ms = xs => ({n:xs.length,medianMs:+percentile(xs,50).toFixed(3),p95Ms:+percentile(xs,95).toFixed(3),maxMs:+Math.max(...xs).toFixed(3)});

const db = sqlite.open(dbPath, { readonly: true });
try {
  const cols = new Set(db.prepare('PRAGMA table_info(verses)').all().map(r=>r.name));
  for (const c of ['book','book_num','chapter','verse','verse_end','translation','text','source']) if (!cols.has(c)) throw new Error('Missing verses.' + c);
  const books = db.prepare('SELECT book,MIN(book_num) AS n,COUNT(DISTINCT book_num) AS variants FROM verses GROUP BY book').all();
  const bookNums = new Map(books.map(r=>[r.book,Number(r.n)]));
  const badBooks = books.filter(r=>Number(r.variants)!==1).map(r=>r.book);
  const editions = db.prepare("SELECT DISTINCT translation FROM verses WHERE COALESCE(substr(source,1,3),'')!='ai_' ORDER BY translation").all().map(r=>r.translation);
  const preferred = ['KJV','ASV','YLT','BBE','WEB','NKJV','NIV'].filter(t=>editions.includes(t)).slice(0,4);
  if (!preferred.length) throw new Error('No non-AI local translations found.');
  const byName = db.prepare(nameSql), byNum = db.prepare(numSql);
  const samples = [], mismatches = [];
  for (const [book,ch,v] of refs) {
    const num = bookNums.get(book);
    if (!num) continue;
    for (const tr of preferred) {
      const a = [book,ch,tr,v,v], b = [num,ch,tr,v,v];
      const x = byName.get(...a), y = byNum.get(...b);
      if (!x && !y) continue;
      if (!x || !y || x.text!==y.text || x.book!==y.book || x.chapter!==y.chapter || x.verse!==y.verse || x.translation!==y.translation || x.source!==y.source || x.verse_end!==y.verse_end) mismatches.push({book,ch,v,tr});
      else samples.push({a,b});
    }
  }
  if (!samples.length) throw new Error('No comparable reference rows found.');
  const planA = db.prepare('EXPLAIN QUERY PLAN '+nameSql).all(...samples[0].a).map(r=>r.detail);
  const planB = db.prepare('EXPLAIN QUERY PLAN '+numSql).all(...samples[0].b).map(r=>r.detail);
  const timesA=[], timesB=[];
  for (const s of samples) {
    byName.get(...s.a); byNum.get(...s.b);
    for (let i=0;i<iterations;i++) {
      let t=performance.now(); byName.get(...s.a); timesA.push(performance.now()-t);
      t=performance.now(); byNum.get(...s.b); timesB.push(performance.now()-t);
    }
  }
  const result = {
    database: dbPath,
    bytes: fs.statSync(dbPath).size,
    sqliteEngine: sqlite.engine,
    readOnly: true,
    translations: preferred,
    comparedSamples: samples.length,
    indexes: db.prepare('PRAGMA index_list(verses)').all().map(r=>r.name),
    bookNamePlan: planA,
    bookNumberPlan: planB,
    bookNameLatency: ms(timesA),
    bookNumberLatency: ms(timesB),
    medianRatio: +(ms(timesA).medianMs / Math.max(ms(timesB).medianMs,0.000001)).toFixed(2),
    resultMismatches: mismatches,
    inconsistentBooks: badBooks
  };
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
  if (mismatches.length || badBooks.length) process.exitCode=2;
} finally { db.close(); }
