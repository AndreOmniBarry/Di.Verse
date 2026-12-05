#!/usr/bin/env node
'use strict';

// Read-only comparison of the current book-name lookup with an equivalent
// book_num + exact-book lookup. No data, schema, or indexes are changed.
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const sqlite = require('../../services/sqlite');

const root = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
let dbPath = path.join(root, 'db', 'bible.db');
let iterations = 5;
let allTranslations = false;
for (let i=0; i<args.length; i++) {
  const a = args[i];
  if (a === '--db') dbPath = args[++i];
  else if (a.startsWith('--db=')) dbPath = a.slice(5);
  else if (a === '--iterations') iterations = Number(args[++i]);
  else if (a === '--all-translations') allTranslations = true;
  else if (a === '--help' || a === '-h') {
    process.stdout.write('Usage: node scripts/qa/reliability-db-benchmark.js [--db PATH] [--iterations N] [--all-translations]\nDatabase is opened read-only. Default iterations: 5 (1–50).\n');
    process.exit(0);
  } else throw new Error('Unknown argument: ' + a);
}
if (!Number.isInteger(iterations) || iterations < 1 || iterations > 50) throw new Error('--iterations must be 1–50');
dbPath = path.resolve(dbPath);
if (!fs.existsSync(dbPath)) throw new Error('Database not found: ' + dbPath);

const refs = [
  ['Genesis',1,1],['Exodus',14,14],['Psalms',23,1],['Proverbs',4,7],
  ['John',3,16],['Romans',8,28],['Hebrews',12,7],['Revelation',1,6],
  ['Matthew',5,3],['Luke',15,11],['Acts',2,1],['1 Corinthians',13,4],
  ['Galatians',5,22],['Ephesians',2,8],['Philippians',4,13],['Isaiah',53,5],
];
const select = 'SELECT text,book,book_num,chapter,verse,COALESCE(NULLIF(verse_end,0),verse) AS verse_end,translation,source FROM verses WHERE ';
const tail = " AND chapter=? AND translation=? AND verse<=? AND COALESCE(NULLIF(verse_end,0),verse)>=? AND (substr(source,1,3)='ai_')=0 ORDER BY (COALESCE(NULLIF(verse_end,0),verse)-verse),verse DESC LIMIT 1";
const nameSql = select + 'book=?' + tail;
const numberSql = select + 'book_num=? AND book=?' + tail;
const percentile = (xs,p) => xs.slice().sort((a,b)=>a-b)[Math.min(xs.length-1,Math.ceil(xs.length*p/100)-1)];
const stats = xs => ({n:xs.length,medianMs:+percentile(xs,50).toFixed(3),p95Ms:+percentile(xs,95).toFixed(3),maxMs:+Math.max(...xs).toFixed(3)});

const db = sqlite.open(dbPath, { readonly: true });
try {
  const columns = new Set(db.prepare('PRAGMA table_info(verses)').all().map(r=>r.name));
  for (const c of ['book','book_num','chapter','verse','verse_end','translation','text','source']) {
    if (!columns.has(c)) throw new Error('Missing verses.' + c);
  }

  const books = db.prepare('SELECT book,MIN(book_num) AS n,COUNT(DISTINCT book_num) AS variants FROM verses GROUP BY book').all();
  const bookNums = new Map(books.map(r=>[r.book,Number(r.n)]));
  const inconsistentBooks = books.filter(r=>Number(r.variants)!==1).map(r=>r.book);
  const bookNumberAliases = db.prepare(
    'SELECT book_num,GROUP_CONCAT(DISTINCT book) AS labels,COUNT(DISTINCT book) AS label_count FROM verses GROUP BY book_num HAVING COUNT(DISTINCT book)>1 ORDER BY book_num'
  ).all().map(r=>({bookNum:Number(r.book_num),labels:String(r.labels).split(','),count:Number(r.label_count)}));

  const editions = db.prepare("SELECT DISTINCT translation FROM verses WHERE COALESCE(substr(source,1,3),'')!='ai_' ORDER BY translation").all().map(r=>r.translation);
  const selected = allTranslations ? editions : ['KJV','ASV','YLT','BBE','WEB','NKJV','NIV'].filter(t=>editions.includes(t)).slice(0,4);
  if (!selected.length) throw new Error('No non-AI local translations found.');

  const byName = db.prepare(nameSql);
  const byNumber = db.prepare(numberSql);
  const samples = [];
  const mismatches = [];
  for (const [book,ch,v] of refs) {
    const num = bookNums.get(book);
    if (!num) continue;
    for (const tr of selected) {
      const a = [book,ch,tr,v,v];
      const b = [num,book,ch,tr,v,v];
      const x = byName.get(...a);
      const y = byNumber.get(...b);
      if (!x && !y) continue;
      const keys = ['text','book','book_num','chapter','verse','verse_end','translation','source'];
      if (!x || !y || keys.some(k=>x[k]!==y[k])) mismatches.push({book,ch,v,tr});
      else samples.push({a,b});
    }
  }
  if (!samples.length) throw new Error('No comparable reference rows found.');

  const planName = db.prepare('EXPLAIN QUERY PLAN '+nameSql).all(...samples[0].a).map(r=>r.detail);
  const planNumber = db.prepare('EXPLAIN QUERY PLAN '+numberSql).all(...samples[0].b).map(r=>r.detail);
  const timesName = [];
  const timesNumber = [];
  for (const s of samples) {
    byName.get(...s.a);
    byNumber.get(...s.b);
    for (let i=0;i<iterations;i++) {
      let t = performance.now();
      if (i%2===0) {
        byName.get(...s.a); timesName.push(performance.now()-t);
        t=performance.now(); byNumber.get(...s.b); timesNumber.push(performance.now()-t);
      } else {
        byNumber.get(...s.b); timesNumber.push(performance.now()-t);
        t=performance.now(); byName.get(...s.a); timesName.push(performance.now()-t);
      }
    }
  }

  const nameStats = stats(timesName);
  const numberStats = stats(timesNumber);
  const indexDetails = db.prepare('PRAGMA index_list(verses)').all().map(index => ({
    name: index.name,
    unique: Boolean(index.unique),
    columns: db.prepare('PRAGMA index_info(\"' + String(index.name).replace(/\"/g, '\"\"') + '\")').all().map(column => column.name),
  }));
  const report = {
    database:dbPath,
    bytes:fs.statSync(dbPath).size,
    sqliteEngine:sqlite.engine,
    readOnly:true,
    iterationsPerReferenceEdition:iterations,
    translations:selected,
    allTranslations,
    comparedSamples:samples.length,
    indexes:indexDetails,
    bookNamePlan:planName,
    bookNumberPlan:planNumber,
    bookNameLatency:nameStats,
    bookNumberLatency:numberStats,
    medianRatio:+(nameStats.medianMs/Math.max(numberStats.medianMs,0.000001)).toFixed(2),
    resultMismatches:mismatches,
    inconsistentBooks,
    bookNumberAliases,
    notes:[
      'Read-only diagnostic: no Bible rows, indexes, schema or translation metadata were changed.',
      'Synthetic fixture runs validate this tool, not production speed.',
      'The book_num predicate retains the exact book name to prevent alternate-label collisions.',
      'bookNumberAliases reports book_num values stored under multiple labels; aliases are informational and are not silently merged.',
      'Adopt a production lookup change only after result equivalence and real-database latency evidence.',
    ],
  };
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
  if (mismatches.length || inconsistentBooks.length) process.exitCode=2;
} finally {
  db.close();
}
