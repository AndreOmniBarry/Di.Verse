// Browser check: with automatic display off (the operator's override), speech
// never changes the screen (auto-screen-guard.js: with it on). Every listening result — named references, quotes, AI finds,
// spoken cues, Whisper re-hearings — is prepared in the queue, and only the
// operator projects. Replays the live-test sequence from 18 Nov 2026 (Hebrews
// 4:15 overwriting Genesis) and the race cases through the page's own code.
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
  await op.evaluate(() => setAutoProject(false));   // the operator's override: everything waits in the queue
  if (await op.evaluate(() => typeof autoPush !== 'undefined' || !!document.getElementById('autoPushToggle'))) throw new Error('auto-push must not exist');
  await op.evaluate(() => { isListening = true; });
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
  const queuedGen32 = await inQueue('Genesis 32:32');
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
    await quickGo.call(null, (document.getElementById('quickRef').value = 'rom 8 28'));   // operator prepares a newer verse
    await pushQueuePassage(0);                                                                 // and authorises it
    const d = await fetch('/api/detect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'turn to John 3:16', fast: true }) }).then(r => r.json());
    await handleDetection(d, { heardAt });   // John 3:16 was heard BEFORE Romans went up
  });
  await screen('late "John 3:16" result after the operator showed Romans 8:28');

  console.log('— A long sentence\'s final repeats references caught mid-sentence —');
  await interim('turn with me to Philippians 4:13', 9); await screen('interim: Philippians 4:13');
  await interim('turn with me to Philippians 4:13 and then read Isaiah 40:31', 9); await screen('interim grows: ...Isaiah 40:31');
  await final('turn with me to Philippians 4:13 and then read Isaiah 40:31 together', 9); await screen('final of the whole sentence');
  // P0 (v1.12.1 reliability programme): interim captions never auto-push, and
  // two references in one breath wait for the operator, in spoken order
  const twoRefs = await op.evaluate(() => queue.map(q => q.reference));

  console.log('— Explicitly naming a recent verse again brings it back —');
  await op.evaluate(() => { shownAt['Hebrews 4:15'] = Date.now() - 60000; });
  await final('so again Hebrews 4:15 says', 10); await screen('"so again Hebrews 4:15 says"');
  const queuedHebAgain = await inQueue('Hebrews 4:15');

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
    await pushQueuePassage(0);   // review-first: the operator authorises the prepared card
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

  // 1. fresh cue: prepared once in the queue, the screen untouched
  await onAir('john 3 16');
  let u = cueUtt++, r = await cue('next verse', 1000, u), st = await now();
  cueCheck('fresh "next verse" (1 s old) prepares John 3:17, screen unchanged', r.type === 'navigate' && st.screen === 'John 3:16' && st.pushes === 0 && st.queue.filter(q => q === 'John 3:17').length === 1, `screen ${st.screen}, pushes ${st.pushes}, queue ${JSON.stringify(st.queue)}`);
  // 2. duplicate cue in the same sentence (interim then final): not a second step
  await cue('next verse', 900, u); st = await now();
  cueCheck('the same cue again in the same sentence is not prepared twice', st.screen === 'John 3:16' && st.pushes === 0 && st.queue.filter(q => q === 'John 3:17').length === 1, `screen ${st.screen}, pushes ${st.pushes}, queue ${JSON.stringify(st.queue)}`);
  // 3. just inside the window
  await onAir('romans 8 28');
  r = await cue('next verse', LIMIT - 1000, cueUtt++); st = await now();
  cueCheck(`cue ${(LIMIT - 1000) / 1000} s old (inside the ${LIMIT / 1000} s window) is still prepared`, st.screen === 'Romans 8:28' && st.pushes === 0 && st.queue.includes('Romans 8:29'), `screen ${st.screen}, pushes ${st.pushes}, queue ${JSON.stringify(st.queue)}`);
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
  // 6. a fresh cue heard by captions and Whisper: queued once, not pushed
  await onAir('psalm 23 1');
  u = cueUtt++; r = await cue('next verse', 1000, u); await cue('next verse', 900, u); st = await now();
  cueCheck('queue-first: fresh cue goes to the queue once, screen unchanged', st.pushes === 0 && st.screen === 'Psalms 23:1' && st.queue.filter(q => q === r.target).length === 1, `target ${r.target}, queue ${JSON.stringify(st.queue)}, pushes ${st.pushes}`);
  // 7. queue-first: an expired cue is not queued as if fresh
  await onAir('psalm 23 4');
  r = await cue('next verse', LIMIT + 1000, cueUtt++); st = await now();
  cueCheck('queue-first: expired cue is not queued', st.pushes === 0 && !st.queue.includes(r.target), `target ${r.target}, queue ${JSON.stringify(st.queue)}`);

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

  // A second listen (Whisper re-hearing the sentence the captions garbled) is
  // the same spoken sentence: it may correct it on screen. Audio from an older
  // sentence, or an answer that arrives after a newer sentence, must never
  // replace newer scripture. Whisper is simulated; every request carries the
  // page's own heardAt to the real /api/detect.
  console.log('— Second listen: corrects its own sentence, never a newer one —');
  let whisperText = '', whisperDelay = 0, whisperCalls = 0;
  await op.route('**/api/transcribe', async route => { whisperCalls++; if (whisperDelay) await new Promise(r => setTimeout(r, whisperDelay));
    route.fulfill({ contentType: 'application/json', body: JSON.stringify({ text: whisperText, provider: 'groq' }) }); });
  // a caption final as onCaptionFinal sends it: its sentence began at saidFrom
  const caption = (t, saidFrom) => op.evaluate(([t, u, from]) => { appendTranscription(t); transcriptionContext.push(t); if (transcriptionContext.length > 3) transcriptionContext.shift();
    return detectScripture(t, transcriptionContext.slice(0, -1).join(' '), activeTranslation, sessionId, true, { utt: u, via: 'captions', saidFrom: from }); }, [t, cueUtt++, saidFrom]);
  const focusState = () => op.evaluate(() => ({ screen: currentVerse && currentVerse.reference, queue: queue.map(q => q.reference),
    again: [...document.querySelectorAll('#transcriptionFeed .sys')].filter(e => /listened again/.test(e.textContent)).length }));
  const resetFocus = () => op.evaluate(() => { whisperReady = true; focusUntil = 0; lastChunk = null; shownAt = {}; readingUntil = 0; recentlyQueued = {}; queue.length = 0; renderQueue(); });

  // 1. The same sentence: its audio ended after it began (and before its caption final)
  await onAir('ephesians 2 8'); await resetFocus();
  whisperText = 'turn with me to Romans 8:28'; whisperDelay = 0; whisperCalls = 0;
  let before = (await focusState()).again;
  let saidFrom = await op.evaluate(() => { var from = Date.now() - 2000; lastChunk = { pcm: new Int16Array(16000), rate: 16000, at: Date.now() - 300, sent: false }; return from; });
  await caption('turn with me to Romans ate twenty ate', saidFrom);
  await op.waitForFunction(() => queue.some(q => q.reference === 'Romans 8:28'), null, { timeout: 5000 }).catch(() => {});
  let fs2 = await focusState();
  cueCheck('second listen of the same sentence prepares the corrected verse; screen unchanged', fs2.screen === 'Ephesians 2:8' && fs2.queue.includes('Romans 8:28') && fs2.again === before + 1 && whisperCalls === 1,
    `screen ${fs2.screen}, queue ${JSON.stringify(fs2.queue)}, second listens ${fs2.again - before}, Whisper calls ${whisperCalls}`);

  // 2. The last chunk is an older sentence (it ended before the garbled one
  //    began); newer scripture went up in between. It keeps its own time.
  await onAir('ephesians 2 8'); await resetFocus();
  whisperText = 'turn with me to Isaiah 59:19'; whisperCalls = 0;
  before = (await focusState()).again;
  await op.evaluate(() => { lastChunk = { pcm: new Int16Array(16000), rate: 16000, at: Date.now() - 50, sent: false }; });
  await op.waitForTimeout(150);
  saidFrom = await op.evaluate(() => Date.now());
  await caption('turn with me to Philippians 4:13', saidFrom - 20);   // newer scripture, said after that chunk
  await op.waitForFunction(() => queue.some(q => q.reference === 'Philippians 4:13'), null, { timeout: 3000 }).catch(() => {});
  await op.evaluate(() => { lastChunk.sent = false; });                 // still unsent: the next garbled sentence would pick it up
  await caption('and Romans ate twenty ate', saidFrom + 50);
  await op.waitForFunction(n => [...document.querySelectorAll('#transcriptionFeed .sys')].filter(e => /listened again/.test(e.textContent)).length > n, before, { timeout: 5000 }).catch(() => {});
  await op.waitForTimeout(500);
  fs2 = await focusState();
  cueCheck('second listen of an older sentence never changes the screen', fs2.screen === 'Ephesians 2:8' && fs2.queue.includes('Philippians 4:13') && fs2.again === before + 1 && whisperCalls === 1,
    `screen ${fs2.screen}, second listens ${fs2.again - before}, queue ${JSON.stringify(fs2.queue)}`);

  // 3. The same sentence, but its second listen answers after a newer
  //    sentence put other scripture up: the newer one stays.
  await onAir('ephesians 2 8'); await resetFocus();
  whisperText = 'turn with me to Romans 8:28'; whisperDelay = 1200; whisperCalls = 0;
  before = (await focusState()).again;
  saidFrom = await op.evaluate(() => { var from = Date.now() - 2000; lastChunk = { pcm: new Int16Array(16000), rate: 16000, at: Date.now() - 300, sent: false }; return from; });
  await caption('turn with me to Romans ate twenty ate', saidFrom);
  await op.waitForTimeout(200);
  await op.evaluate(() => { focusUntil = 0; });                         // the next sentence is the captions' alone
  await caption('now turn with me to Philippians 4:13', await op.evaluate(() => Date.now() - 1000));
  await op.waitForFunction(n => [...document.querySelectorAll('#transcriptionFeed .sys')].filter(e => /listened again/.test(e.textContent)).length > n, before, { timeout: 5000 }).catch(() => {});
  await op.waitForTimeout(500);
  fs2 = await focusState();
  cueCheck('a late second listen never changes the screen', fs2.screen === 'Ephesians 2:8' && fs2.queue.includes('Philippians 4:13') && fs2.again === before + 1,
    `screen ${fs2.screen}, second listens ${fs2.again - before}, queue ${JSON.stringify(fs2.queue)}`);
  whisperDelay = 0;

  // 2 December: a verse the captions had put up was replaced automatically by
  // a different reading of the same words (Isaiah 59:19 -> 59:9, Hebrews 12:7
  // -> 1 Timothy 2:7). Whisper re-hearing audio the captions already wrote
  // (double-check, caption-gap check, listening harder) is a second opinion on
  // the same sentence: when it disagrees with what the captions just showed,
  // that is ambiguous, so it waits in the queue. What the captions missed
  // entirely still goes up.
  console.log('— Whisper re-hearing the same words cannot replace the captions\' verse —');
  // the audio of the sentence the captions just wrote, sent to Whisper as the page sends it
  const rehear = (kind, endedAgoMs) => op.evaluate(([kind, ago]) => { var at = Date.now() - ago, pcm = new Int16Array(16000 * 3);
    whisperEnqueue({ pcm: pcm, rate: 16000, session: sessionId, primary: false, heardAt: at, focus: kind === 'focus', gap: kind === 'gap', redundant: true });
    return transcribeChain; }, [kind, endedAgoMs]);
  const disagreements = [
    ['double-check', 'turn with me to Isaiah 59:19', 'Isaiah 59:19', 'turn with me to Isaiah 59 verse 9', 'Isaiah 59:9'],
    ['gap', 'turn with me to Hebrews 12:7', 'Hebrews 12:7', 'turn with me to first Timothy 2:7', '1 Timothy 2:7'],
    ['focus', 'turn with me to Isaiah 59:19', 'Isaiah 59:19', 'Isaiah 59 verse 9', 'Isaiah 59:9'],
  ];
  for (const [kind, said, ref, misheard, wrong] of disagreements) {
    await onAir('psalm 23 1'); await resetFocus(); whisperText = misheard; whisperCalls = 0;
    await caption(said, await op.evaluate(() => Date.now() - 2500));
    await op.waitForFunction(r => queue.some(q => q.reference === r), ref, { timeout: 3000 }).catch(() => {});
    await op.waitForTimeout(100);
    await rehear(kind, 0);                                  // its audio ended just after the caption final
    await op.waitForTimeout(400);
    fs2 = await focusState();
    cueCheck(`${kind}: the captions' ${ref} and Whisper's "${wrong}" both wait for the operator`, fs2.screen === 'Psalms 23:1' && fs2.queue.includes(ref) && fs2.queue.includes(wrong) && whisperCalls === 1,
      `screen ${fs2.screen}, queue ${JSON.stringify(fs2.queue)}, Whisper calls ${whisperCalls}`);
  }
  // after such a disagreement, "in the ASV" is about the verse on screen, not Whisper's queued reading
  const asv = await op.evaluate(() => translations.ASV && translations.ASV.available);
  if (asv) {
    await onAir('psalm 23 1'); await resetFocus(); whisperText = 'turn with me to Isaiah 59 verse 9';
    await caption('turn with me to Isaiah 59:19', await op.evaluate(() => Date.now() - 2500));
    await op.waitForFunction(() => queue.some(q => q.reference === 'Isaiah 59:19'), null, { timeout: 3000 }).catch(() => {});
    await op.evaluate(() => pushQueuePassage(queue.findIndex(q => q.reference === 'Isaiah 59:19')));   // the operator projects it
    await op.waitForTimeout(100); await rehear('double-check', 0); await op.waitForTimeout(300);
    await caption('can we have that in the American Standard Version', await op.evaluate(() => Date.now() - 1500));
    await op.waitForFunction(() => queue.some(q => q.reference === 'Isaiah 59:19' && q.source === 'translation' && q.translation === 'ASV'), null, { timeout: 3000 }).catch(() => {});
    await op.waitForFunction(() => (queue.find(q => q.reference === 'Isaiah 59:9') || {}).translation === 'ASV', null, { timeout: 3000 }).catch(() => {});
    const tr = await op.evaluate(() => ({ screen: currentVerse && currentVerse.reference, translation: currentVerse && currentVerse.translation,
      prepared: !!queue.find(q => q.reference === 'Isaiah 59:19' && q.source === 'translation' && q.translation === 'ASV'),
      card: (queue.find(q => q.reference === 'Isaiah 59:9') || {}).translation }));
    // "in the ASV" is about the verse on screen (59:19), not Whisper's queued
    // 59:9: the ASV wording of 59:19 is prepared; the screen keeps the KJV the
    // operator put up until they choose Full passage.
    cueCheck('after a disagreement, an edition request prepares the on-screen verse in ASV; screen unchanged', tr.screen === 'Isaiah 59:19' && tr.translation === 'KJV' && tr.prepared && tr.card === 'ASV',
      `screen ${tr.screen} ${tr.translation}, prepared ASV ${tr.prepared}, queued 59:9 in ${tr.card}`);
    await op.evaluate(() => setTranslation('KJV', false));
  } else cueCheck('ASV is installed for the edition check', false, 'ASV missing from the test database');

  // the captions found nothing in the sentence: Whisper's reference still goes up
  await onAir('psalm 23 1'); await resetFocus(); whisperText = 'turn with me to Isaiah 59:19'; whisperCalls = 0;
  await caption('and when the enemy shall come in', await op.evaluate(() => Date.now() - 2500));
  await op.waitForTimeout(200);
  await rehear('double-check', 0);
  await op.waitForFunction(() => queue.some(q => q.reference === 'Isaiah 59:19'), null, { timeout: 3000 }).catch(() => {});
  fs2 = await focusState();
  cueCheck('a reference only Whisper heard is prepared, not projected', fs2.screen === 'Psalms 23:1' && fs2.queue.includes('Isaiah 59:19'), `screen ${fs2.screen}, queue ${JSON.stringify(fs2.queue)}`);
  // agreeing with the captions changes nothing
  await onAir('psalm 23 1'); await resetFocus(); whisperText = 'turn with me to Isaiah 59:19'; whisperCalls = 0;
  await caption('turn with me to Isaiah 59:19', await op.evaluate(() => Date.now() - 2500));
  await op.waitForFunction(() => queue.some(q => q.reference === 'Isaiah 59:19'), null, { timeout: 3000 }).catch(() => {});
  const pushesBefore = await op.evaluate(() => { window.__pushes = 0; return 0; });
  await rehear('double-check', 0); await op.waitForTimeout(400);
  fs2 = await focusState();
  const agreePushes = await op.evaluate(() => window.__pushes);
  // Luke 9:56 came up again and again: the preacher's own repeated wording
  // ("not come to destroy men's lives, but to save them") matches it. A quote
  // waits in the queue (0.92 < 0.93), one card however often it is said.
  await onAir('psalm 23 1'); await resetFocus();
  await op.evaluate(() => { window.__pushes = 0; });
  for (const t of ["for the Son of man is not come to destroy men's lives but to save them", 'church hear me the Son of man is not come to destroy mens lives but to save them',
    "he is not come to destroy men's lives but to save them"]) { await caption(t, await op.evaluate(() => Date.now() - 2000)); await op.waitForTimeout(150); }
  const luke = await op.evaluate(() => ({ screen: currentVerse && currentVerse.reference, pushes: window.__pushes, cards: queue.filter(q => q.reference === 'Luke 9:56').length }));
  cueCheck('a repeated quotation (Luke 9:56) is queued once and never pushed on its own', luke.screen === 'Psalms 23:1' && luke.pushes === 0 && luke.cards === 1,
    `screen ${luke.screen}, pushes ${luke.pushes}, Luke 9:56 cards ${luke.cards}`);
  cueCheck('Whisper agreeing with the captions pushes nothing and adds no second card', fs2.screen === 'Psalms 23:1' && agreePushes === pushesBefore && fs2.queue.filter(q => q === 'Isaiah 59:19').length === 1, `screen ${fs2.screen}, pushes ${agreePushes}`);
  await b.close();
  // the projection never changes because of speech: only the operator's own
  // Romans 8:28 (pushed through its queue card) ever reaches it in the replay
  const want = {
    'final of that whole sentence arrives': '(none)',
    '"in the Book of Genesis 32:32 it says therefore"': '(none)',
    'preacher quotes Genesis 32:26 exactly': '(none)',
    '"...Jabez...Hannah cried unto the Lord" (suggestions)': '(none)',
    'Hebrews 4:15 quoted again 1 min later (shown recently)': '(none)',
    'late "John 3:16" result after the operator showed Romans 8:28': 'Romans 8:28',
    'interim: Philippians 4:13': 'Romans 8:28',
    'interim grows: ...Isaiah 40:31': 'Romans 8:28',
    'final of the whole sentence': 'Romans 8:28',
    '"so again Hebrews 4:15 says"': 'Romans 8:28',
  };

  assert.ok(queuedHeb, 'the Hebrews 4:15 quote is waiting in the queue');
  assert.ok(queuedGen, 'the Genesis 32:26 quote is waiting in the queue');
  assert.ok(queuedGen32, 'the named Genesis 32:32 is waiting in the queue');
  assert.ok(queuedHebAgain, 'naming Hebrews 4:15 again prepares it in the queue');
  assert.deepStrictEqual(twoRefs.slice(0, 2), ['Philippians 4:13', 'Isaiah 40:31'], 'both references said in one breath are queued, first said on top: ' + JSON.stringify(twoRefs));
  try {
    assert.deepStrictEqual(errs, [], 'page errors');
    for (const [label, screen] of expect) if (want[label]) assert.strictEqual(screen, want[label], label);
    for (const [label, ok] of cueResults) assert.ok(ok, label);
    console.log('\n✓ screen guard holds');
  } finally { srv.kill(); fs.rmSync(data, { recursive: true, force: true }); }
})().catch(err => { console.error('\n✗ ' + err.message); srv.kill(); process.exit(1); });
