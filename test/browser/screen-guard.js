// Browser check: an older listening result must never replace a newer screen.
// Replays the live-test sequence from 18 Nov 2026 (Hebrews 4:15 overwriting
// Genesis) through the Operator page's own code, plus the race cases.
//
//   node test/browser/screen-guard.js      (needs Playwright: npm i -g playwright)
//
// Starts its own Di.Verse on port 3981 with a throwaway data folder.
const { spawn, execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-guard-'));
fs.mkdirSync(path.join(data, 'db')); fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: '3981', DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
  OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' }, stdio: 'ignore' });
const expect = [];
(async () => {
  for (let i = 0; i < 80; i++) { try { await fetch('http://localhost:3981/api/version'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
  const b = await chromium.launch();
  const scr = await b.newPage(); const shown = [];
  await scr.exposeFunction('seen', r => shown.push(r));
  await scr.goto('http://localhost:3981/projection'); await scr.waitForTimeout(300);
  await scr.evaluate(() => { new MutationObserver(() => { ['ltRef','sqRef','fsRef'].forEach(id => { const t = document.getElementById(id).textContent; if (t && t !== window.__l) { window.__l = t; window.seen(t); } }); }).observe(document.body, { subtree: true, childList: true, characterData: true }); });
  const op = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; op.on('pageerror', e => errs.push(e.message));
  await op.goto('http://localhost:3981/operator'); await op.waitForTimeout(800);
  // auto-push is off by default since v1.11.1 (queue first); this check is about auto-push
  if (await op.evaluate(() => autoPush)) throw new Error('auto-push should be off by default');
  await op.evaluate(() => { isListening = true; autoPush = true; });
  // exactly what the page sends: interim = newest 14 words (utt n), final = full sentence with context (utt n)
  const interim = (t, utt) => op.evaluate(([t, utt]) => detectScripture(t.split(/\s+/).slice(-14).join(' '), '', activeTranslation, sessionId, true, { interim: true, utt }), [t, utt]);
  const final = (t, utt) => op.evaluate(([t, utt]) => { appendTranscription(t); transcriptionContext.push(t); if (transcriptionContext.length > 3) transcriptionContext.shift();
    return detectScripture(t, transcriptionContext.slice(0, -1).join(' '), activeTranslation, sessionId, true, { utt, via: 'captions' }); }, [t, utt]);
  const screen = async label => { await op.waitForTimeout(250); const now = shown[shown.length - 1] || '(none)'; console.log(label.padEnd(64), '→ screen:', now); expect.push([label, now]); };
  const heb = 'hallelujah says that for we have not a high priest who is not touched by they are infirmities hips 4:50 which cannot be touched with the feeling of our affirmities both was in all points tempted like as we are yet without saying';

  console.log('— Replay of the screenshot (one long caption sentence) —');
  await interim(heb, 1); await screen('interim: "...high priest...tempted like as we are..."');
  const grow1 = heb + ' and Jacob said I will not let you go unless you bless me';
  await interim(grow1, 1); await screen('interim grows: "...and Jacob said I will not let you go..."');
  const grow2 = grow1 + ' that is seeing the Book of Genesis 32:36';
  await interim(grow2, 1); await screen('interim grows: "...the Book of Genesis 32:36" (doesn\'t exist)');
  await final(grow2, 1); await screen('final of that whole sentence arrives');
  const inQueue = ref => op.evaluate(r => queue.some(q => q.reference === r), ref);
  // since v1.11.1 exact quotes (0.92) wait in the queue: auto-push needs 0.93, which named references reach
  const queuedHeb = await inQueue('Hebrews 4:15');
  await interim('in the Book of Genesis 32:32 it says therefore', 2); await final('in the Book of Genesis 32:32 it says therefore', 2);
  await screen('"in the Book of Genesis 32:32 it says therefore"');
  console.log('   queue top:', await op.evaluate(() => queue.slice(0, 4).map(q => q.reference + (q.type === 'implicit' ? '?' : '')).join(', ')));
  await final('let me go for the day breaketh and he said I will not let thee go except thou bless me', 3);
  await screen('preacher quotes Genesis 32:26 exactly');
  const queuedGen = await inQueue('Genesis 32:26');
  await final('and Jabez prayed that the Lord would enlarge his coast and Hannah cried unto the Lord', 4);
  await screen('"...Jabez...Hannah cried unto the Lord" (suggestions)');
  await final('for we have not an high priest which cannot be touched with the feeling of our infirmities', 5);
  await screen('Hebrews 4:15 quoted again 1 min later (shown recently)');
  console.log('   transcript note:', await op.evaluate(() => [...document.querySelectorAll('#transcriptionFeed .sys')].map(e => e.textContent).filter(t => /Hebrews/.test(t)).pop()));

  console.log('— Race: a late answer about older words —');
  await op.evaluate(async () => {
    const heardAt = Date.now();
    await new Promise(r => setTimeout(r, 50));
    await quickGo.call(null, (document.getElementById('quickRef').value = 'rom 8 28'));   // operator pushes a newer verse
    const d = await fetch('/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'turn to John 3:16', fast: true }) }).then(r => r.json());
    await handleDetection(d, { heardAt });   // John 3:16 was heard BEFORE Romans went up
  });
  await screen('late "John 3:16" result after the operator showed Romans 8:28');

  console.log('— A long sentence\'s final repeats references caught mid-sentence —');
  await interim('turn with me to Philippians 4:13', 9); await screen('interim: Philippians 4:13');
  await interim('turn with me to Philippians 4:13 and then read Isaiah 40:31', 9); await screen('interim grows: ...Isaiah 40:31');
  await final('turn with me to Philippians 4:13 and then read Isaiah 40:31 together', 9); await screen('final of the whole sentence');

  console.log('— Explicitly naming a recent verse again brings it back —');
  await op.evaluate(() => { shownAt['Hebrews 4:15'] = Date.now() - 60000; });
  await final('so again Hebrews 4:15 says', 10); await screen('"so again Hebrews 4:15 says"');

  // Spoken navigation cues have a freshness window (CUE_MAX_AGE_MS in the
  // Operator page). Each case: a known verse on screen, the real /api/detect
  // answer for the cue, handed to handleDetection with a chosen heardAt, so
  // every age is exact. "Screen stable for a minute" = lastScreenChange set
  // 60 s back; pushes are counted at broadcast().
  console.log('— Spoken navigation cues: freshness —');
  const LIMIT = await op.evaluate(() => typeof CUE_MAX_AGE_MS === 'number' ? CUE_MAX_AGE_MS : 12000);
  await op.evaluate(() => { window.__pushes = 0; const real = broadcast; window.broadcast = function(p) { if (p && p.action === 'SHOW_VERSE') window.__pushes++; return real.apply(this, arguments); }; });
  const cueResults = [];
  const cueCheck = (label, ok, note) => { cueResults.push([label, ok]); console.log(`   ${ok ? '✓' : '✗'} ${label}${note ? ' — ' + note : ''}`); };
  let cueUtt = 9000;
  // put ref on screen; stable: the screen last changed a minute ago
  const onAir = (ref, stable = true) => op.evaluate(async ([ref, stable]) => {
    await quickGo.call(null, (document.getElementById('quickRef').value = ref));
    queue.length = 0; renderQueue(); recentlyQueued = {};   // the quick search queued the starting verse: start each case clean
    if (stable) lastScreenChange = Date.now() - 60000;
    window.__pushes = 0;
  }, [ref, stable]);
  // the cue as the detection route answers it, handed over aged ageMs
  const cue = (text, ageMs, utt) => op.evaluate(async ([text, ageMs, utt]) => {
    const cur = { book: currentVerse.book, chapter: currentVerse.chapter, verse: currentVerse.verse, verseEnd: currentVerse.verseEnd, translation: baseTranslation(currentVerse.translation) };
    const d = await fetch('/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, activeTranslation, fast: true, current: cur, cues: true, via: 'captions' }) }).then(r => r.json());
    await handleDetection(d, { utt, heardAt: Date.now() - ageMs });
    return { type: d.type, target: d.verseData && d.verseData.reference };
  }, [text, ageMs, utt]);
  const now = () => op.evaluate(() => ({ screen: currentVerse && currentVerse.reference, pushes: __pushes, queue: queue.map(q => q.reference),
    note: [...document.querySelectorAll('#transcriptionFeed .sys')].map(e => e.textContent).pop() || '' }));
  await op.evaluate(() => { autoPush = true; });

  // 1. fresh cue: moves exactly once
  await onAir('john 3 16');
  let u = cueUtt++, r = await cue('next verse', 1000, u), st = await now();
  cueCheck('fresh "next verse" (1 s old) moves the screen', r.type === 'navigate' && st.screen === 'John 3:17' && st.pushes === 1, `screen ${st.screen}, pushes ${st.pushes}`);
  // 2. duplicate cue in the same sentence (interim then final): not a second step
  await cue('next verse', 900, u); st = await now();
  cueCheck('the same cue again in the same sentence does not step twice', st.screen === 'John 3:17' && st.pushes === 1, `screen ${st.screen}, pushes ${st.pushes}`);
  // 3. just inside the window
  await onAir('romans 8 28');
  r = await cue('next verse', LIMIT - 1000, cueUtt++); st = await now();
  cueCheck(`cue ${(LIMIT - 1000) / 1000} s old (inside the ${LIMIT / 1000} s window) still works`, st.screen === 'Romans 8:29' && st.pushes === 1, `screen ${st.screen}, pushes ${st.pushes}`);
  // 4. expired, screen unchanged since: no step, no queue card, for every cue kind
  for (const [text, start, kind] of [['next verse', 'psalm 23 1', 'next'], ['take it back', 'psalm 23 4', 'previous'], ['go to verse 5', 'psalm 23 1', 'direct verse'], ['read that again', 'psalm 23 2', 'repeat']]) {
    await onAir(start);
    const before = await now();
    r = await cue(text, LIMIT + 1000, cueUtt++); st = await now();
    cueCheck(`expired "${text}" (${kind}, ${(LIMIT + 1000) / 1000} s old, screen unchanged) is ignored`, r.type === 'navigate' && st.pushes === 0 && st.screen === before.screen && !st.queue.includes(r.target) && /ignored/i.test(st.note),
      `screen ${st.screen}, pushes ${st.pushes}, queued ${st.queue.includes(r.target)}, note "${st.note}"`);
  }
  // 5. expired, and the screen changed after it was heard
  await onAir('john 3 16', false);
  r = await cue('next verse', LIMIT + 1000, cueUtt++); st = await now();
  cueCheck('expired cue after a screen change is ignored', st.pushes === 0 && st.screen === 'John 3:16' && !st.queue.includes(r.target), `screen ${st.screen}, pushes ${st.pushes}, queued ${st.queue.includes(r.target)}`);
  // 6. queue-first (auto-push off): a fresh cue is queued once, not pushed
  await op.evaluate(() => { autoPush = false; });
  await onAir('psalm 23 1');
  u = cueUtt++; r = await cue('next verse', 1000, u); await cue('next verse', 900, u); st = await now();
  cueCheck('queue-first: fresh cue goes to the queue once, screen unchanged', st.pushes === 0 && st.screen === 'Psalms 23:1' && st.queue.filter(q => q === r.target).length === 1, `target ${r.target}, queue ${JSON.stringify(st.queue)}, pushes ${st.pushes}`);
  // 7. queue-first: an expired cue is not queued as if fresh
  await onAir('psalm 23 4');
  r = await cue('next verse', LIMIT + 1000, cueUtt++); st = await now();
  cueCheck('queue-first: expired cue is not queued', st.pushes === 0 && !st.queue.includes(r.target), `target ${r.target}, queue ${JSON.stringify(st.queue)}`);
  await op.evaluate(() => { autoPush = true; });

  // The rolling AI window rechecks the last few sentences together. When it
  // holds an older named reference (John 3:16, already shown) and a newer one
  // (Ephesians 2:8, now on screen), its answer must never put the older verse
  // back: rolling-window finds wait in the queue.
  console.log('— Rolling AI window cannot bring back an older verse —');
  await onAir('john 3 16');
  await onAir('ephesians 2 8');
  const aiRes = await op.evaluate(async () => {
    window.__pushes = 0;
    aiBuffer = ['turn with me to John 3:16', 'turn with me to Ephesians 2:8']; aiFresh = aiBuffer.slice(); aiBusy = false; aiLastSent = 0;
    await sendAI(sessionId);
    return { screen: currentVerse && currentVerse.reference, pushes: __pushes, queue: queue.map(q => q.reference) };
  });
  cueCheck('the rolling AI window does not replace the newer verse with an older one', aiRes.screen === 'Ephesians 2:8' && aiRes.pushes === 0,
    `screen ${aiRes.screen}, pushes ${aiRes.pushes}, queue ${JSON.stringify(aiRes.queue)}`);
  await b.close();
  const want = {
    'final of that whole sentence arrives': '(none)',          // the quote waits in the queue (checked below)
    '"in the Book of Genesis 32:32 it says therefore"': 'Genesis 32:32',
    'preacher quotes Genesis 32:26 exactly': 'Genesis 32:32',   // queued, not pushed
    '"...Jabez...Hannah cried unto the Lord" (suggestions)': 'Genesis 32:32',
    'Hebrews 4:15 quoted again 1 min later (shown recently)': 'Genesis 32:32',
    'late "John 3:16" result after the operator showed Romans 8:28': 'Romans 8:28',
    'interim grows: ...Isaiah 40:31': 'Isaiah 40:31',
    'final of the whole sentence': 'Isaiah 40:31',
    '"so again Hebrews 4:15 says"': 'Hebrews 4:15',
  };
  assert.ok(queuedHeb, 'the Hebrews 4:15 quote is waiting in the queue');
  assert.ok(queuedGen, 'the Genesis 32:26 quote is waiting in the queue');
  try {
    assert.deepStrictEqual(errs, [], 'page errors');
    for (const [label, screen] of expect) if (want[label]) assert.strictEqual(screen, want[label], label);
    for (const [label, ok] of cueResults) assert.ok(ok, label);
    console.log('\n✓ screen guard holds');
  } finally { srv.kill(); fs.rmSync(data, { recursive: true, force: true }); }
})().catch(err => { console.error('\n✗ ' + err.message); srv.kill(); process.exit(1); });
