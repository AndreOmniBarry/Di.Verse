// Browser check: translations on an Operator page that is already open.
//   1. A translation imported or removed while the page is open shows up /
//      goes away on its own, keeping the selection, without touching the screen.
//   2. A spoken translation change re-shows the verse on screen in the new
//      translation (range kept), reports an unavailable one honestly, and the
//      newest request wins when two overlap.
//
//   node test/browser/translations.js
//
// Starts its own Di.Verse on port 3985 with a throwaway copy of db/bible.db
// (needs ASV, YLT and BBE, which `npm run seed` stores). No API keys, so
// licensed translations (NKJV, TPT, AMP) are unavailable.
const { spawn, execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const PORT = 3985, base = 'http://localhost:' + PORT;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-translations-'));
fs.mkdirSync(path.join(data, 'db')); fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
  OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '' }, stdio: 'ignore' });

let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log('  ✓ ' + label); };

(async () => {
  for (let i = 0; i < 80; i++) { try { await fetch(base + '/api/translations'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
  const b = await chromium.launch();
  const scr = await b.newPage();
  await scr.goto(base + '/projection'); await scr.waitForTimeout(300);
  const screen = async () => { await scr.waitForTimeout(350); return scr.evaluate(() => ({ ref: ltRef.textContent, badge: ltBadge.textContent, text: ltText.textContent })); };

  const op = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = []; op.on('pageerror', e => errs.push(e.message));
  let listCalls = 0;
  await op.route('**/api/translations', r => { listCalls++; r.continue(); });
  // ASV lookups can be slowed down to make requests overlap
  let slowASV = 0;
  await op.route('**/api/verse?*', async r => {
    if (slowASV && /translation=ASV/.test(r.request().url())) await new Promise(x => setTimeout(x, slowASV));
    r.continue();
  });
  await op.goto(base + '/operator'); await op.waitForTimeout(800);
  await op.evaluate(() => setAutoProject(false));   // the operator's override: everything waits in the queue
  const options = () => op.evaluate(() => [...translationSelect.options].filter(o => !o.disabled).map(o => o.value));
  const selected = () => op.evaluate(() => [translationSelect.value, activeTranslation]);
  const focus = () => op.evaluate(() => window.dispatchEvent(new Event('focus')));
  const show = async (book, chapter, verse, verseEnd, tr) => {
    await op.evaluate(async ([book, chapter, verse, verseEnd, tr]) => {
      const d = await (await fetch('/api/verse?book=' + book + '&chapter=' + chapter + '&verse=' + verse + (verseEnd ? '&verseEnd=' + verseEnd : '') + '&translation=' + tr)).json();
      await pushVerse(Object.assign({}, d, { type: 'manual', confidence: 1 }));
    }, [book, chapter, verse, verseEnd, tr]);
    return screen();
  };
  const alerts = () => op.evaluate(() => document.getElementById('alertBox') ? document.getElementById('alertBox').textContent : document.body.innerText);
  // a finished sentence through the real detection route, as listening sends it
  let utt = 100;
  const say = (t) => op.evaluate(([t, u]) => { isListening = true; return detectScripture(t, '', activeTranslation, sessionId, true, { utt: u, via: 'captions' }); }, [t, utt++]);

  console.log('— Open Operator page picks up imported and removed translations —');
  ok(!(await options()).includes('TST'), 'TST not offered before the import');
  await op.evaluate(() => setTranslation('ASV', false));
  const before = await show('John', 3, 16, null, 'KJV');
  const rows = [];
  for (const [book, ch, n] of [['Genesis', 1, 31], ['Genesis', 2, 25], ['Genesis', 3, 24], ['John', 3, 36]]) for (let v = 1; v <= n; v++) rows.push({ book, chapter: ch, verse: v, text: `TST ${book} ${ch}:${v}` });
  const imp = await fetch(base + '/api/library/import?code=TST&name=Test%20Translation&obtained=test%20fixture%20file&filename=t.json&authorized=true', { method: 'POST', body: JSON.stringify(rows) });
  ok(imp.ok, 'imported TST through the existing import route');
  listCalls = 0;
  await focus();
  await op.waitForTimeout(500);
  ok((await options()).includes('TST'), 'TST appears after the page regains focus');
  ok(listCalls === 1, 'one list request per focus (no duplicate listeners)');
  ok((await selected()).join() === 'ASV,ASV', 'selection (ASV) kept');
  ok(JSON.stringify(await screen()) === JSON.stringify(before), 'screen untouched by the refresh');
  await op.evaluate(() => setTranslation('TST', false));
  await fetch(base + '/api/library/TST', { method: 'DELETE' });
  await op.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await op.waitForTimeout(500);
  ok(!(await options()).includes('TST'), 'TST gone after removal (visibility change)');
  ok((await selected()).join() === 'KJV,KJV', 'removed selection falls back to KJV');
  ok(/TST is no longer available/.test(await alerts()), 'operator told why');
  ok(JSON.stringify(await screen()) === JSON.stringify(before), 'screen still untouched');
  const timers = await op.evaluate(() => window.__translationRefresh === true);
  ok(timers, 'refresh registered once');

  // automatic display is off: speech never changes the screen. A spoken edition request (or a
  // reference named with an edition) prepares the real text as the top queue
  // card; the operator then puts it on air. Each case checks both halves.
  const top = () => op.evaluate(() => queue[0] ? { ref: queue[0].reference.replace('–', '-'), badge: queue[0].translation, text: queue[0].text, source: queue[0].source } : null);
  const fromSpeech = () => op.evaluate(() => { const q = queue.find(x => x.source === 'translation'); return q ? { ref: q.reference.replace('–', '-'), badge: q.translation, text: q.text } : null; });
  // wait for the spoken request to finish preparing (or failing) before reading the queue
  const settleSpeech = () => op.waitForFunction(() => !switchingTo, null, { timeout: 4000 }).catch(() => {}).then(() => op.waitForTimeout(150));
  const approve = async () => { await op.evaluate(async () => { selectedIndex = 0; await pushQueuePassage(0); }); return screen(); };
  const clearQ = () => op.evaluate(() => { queue.length = 0; recentlyQueued = {}; cuesDone = {}; renderQueue(); });
  const unchanged = async (was, label) => { const now = await screen(); ok(JSON.stringify(now) === JSON.stringify(was), label + ' — screen unchanged (' + now.ref + ' ' + now.badge + ')'); };

  console.log('— Spoken translation switching —');
  let s = await show('John', 3, 16, null, 'KJV');
  ok(s.badge === 'KJV' && /For God so loved/.test(s.text), 'John 3:16 KJV on screen');
  await clearQ();
  await say('can we have that in the American Standard Version');
  await unchanged(s, '"in the American Standard Version"');
  await settleSpeech(); let c = await fromSpeech();
  ok(c && c.ref === 'John 3:16' && c.badge === 'ASV' && /only begotten Son/.test(c.text) && c.text !== before.text, 'translation-only: same verse prepared in ASV with the real ASV text');
  ok((await selected()).join() === 'ASV,ASV', 'dropdown follows');
  s = await approve();
  ok(s.ref === 'John 3:16' && s.badge === 'ASV', 'operator approves: ASV on screen');
  ok(await op.evaluate(() => currentVerse.translation === 'ASV' && /ASV/.test(nowPlaying.textContent)), 'Now Playing updated');

  s = await show('John', 3, 16, 18, 'KJV'); await clearQ();
  await say("let's read it in Young's Literal");
  await unchanged(s, '"Young\'s Literal"');
  await settleSpeech(); c = await fromSpeech();
  ok(c && /John 3:16-18/.test(c.ref) && c.badge === 'YLT' && /¹⁸/.test(c.text), 'range kept (John 3:16-18) and prepared in YLT');
  s = await approve();
  ok(/John 3:16-18/.test(s.ref) && s.badge === 'YLT', 'operator approves the YLT range');

  const kept = await screen(); await clearQ();
  await say('give us that in the Amplified');
  await op.waitForTimeout(300);
  await unchanged(kept, 'Amplified unavailable');
  ok(!(await fromSpeech()), 'nothing prepared under the AMP name');
  ok((await selected()).join() === 'YLT,YLT', 'selection unchanged');
  ok(/AMP requested, but it is unavailable/.test(await alerts()), 'reported honestly');
  await say("let's read from the Passion Translation");
  ok((await screen()).badge === 'YLT' && !(await fromSpeech()), 'Passion (TPT) unavailable: never prepared or shown as KJV under its name');

  await say('back to the King James');
  await settleSpeech(); c = await fromSpeech();
  ok(c && /John 3:16-18/.test(c.ref) && c.badge === 'KJV', 'back to KJV prepared, range kept');
  s = await approve();
  ok(/John 3:16-18/.test(s.ref) && s.badge === 'KJV', 'operator approves: KJV range on screen');

  console.log('— Reference with a translation —');
  let was = await screen(); await clearQ();
  await say('Genesis 4:3 in the ASV');
  await op.waitForTimeout(300);
  await unchanged(was, '"Genesis 4:3 in the ASV"');
  await settleSpeech(); c = await top();
  ok(c && c.ref === 'Genesis 4:3' && c.badge === 'ASV' && /Jehovah/.test(c.text), 'Genesis 4:3 prepared in ASV');
  ok((await selected()).join() === 'ASV,ASV', 'and ASV carries on');
  s = await approve();
  ok(s.ref === 'Genesis 4:3' && s.badge === 'ASV', 'operator approves Genesis 4:3 ASV');
  await clearQ();
  await say('Genesis 4:4 TPT');
  await op.waitForTimeout(300);
  await settleSpeech(); c = await top();
  ok(!c || c.badge !== 'TPT', 'Genesis 4:4 TPT unavailable: nothing labelled TPT (got ' + (c && c.badge) + ')');
  ok(/TPT not shown/.test(await op.evaluate(() => document.body.innerText)), 'operator told TPT was not shown');
  ok((await screen()).ref === 'Genesis 4:3', 'screen unchanged');

  console.log('— Overlapping requests —');
  await show('Psalms', 23, 1, null, 'KJV'); await clearQ();
  slowASV = 1500;
  const p1 = say('in the American Standard Version');        // slow
  await op.waitForTimeout(150);
  const p2 = say("in Young's Literal");                       // fast, newer
  await Promise.all([p1, p2]);
  await op.waitForTimeout(1800);
  await settleSpeech(); c = await fromSpeech();
  ok(c && c.badge === 'YLT' && !(await op.evaluate(() => queue.some(q => q.source === 'translation' && q.translation === 'ASV'))), 'newer YLT request wins over the slower ASV one (prepared ' + (c && c.badge) + ')');
  ok((await selected()).join() === 'YLT,YLT', 'selection is the newer one');
  ok((await screen()).badge === 'KJV', 'screen unchanged (KJV)');
  slowASV = 1500; await clearQ();
  const p3 = say('in the American Standard Version');
  await op.waitForTimeout(200);
  await show('Psalms', 23, 2, null, 'KJV');                   // the operator moves the screen on meanwhile
  await p3; await op.waitForTimeout(1800);
  s = await screen();
  ok(s.ref === 'Psalms 23:2' && s.badge === 'KJV' && !(await fromSpeech()), 'a late answer for a screen that moved on is neither shown nor prepared');
  slowASV = 0;

  console.log('— Natural requests (examples of how a preacher asks, not fixed commands) —');
  await op.evaluate(() => setTranslation('KJV', false));
  let kjvRange = await show('John', 3, 16, 18, 'KJV'); await clearQ();
  ok(/John 3:16-18/.test(kjvRange.ref) && kjvRange.badge === 'KJV', 'John 3:16-18 KJV on screen');
  await say('Can we have YLT on screen?');
  await unchanged(kjvRange, '"Can we have YLT on screen?"');
  await settleSpeech(); c = await fromSpeech();
  ok(c && /John 3:16-18/.test(c.ref) && c.badge === 'YLT' && /¹⁸/.test(c.text) && c.text !== kjvRange.text, '"Can we have YLT on screen?": same range prepared with YLT text');
  s = await approve();
  ok(/John 3:16-18/.test(s.ref) && s.badge === 'YLT', 'operator approves the YLT range');
  await clearQ();
  await say('Keep this reference, but show it in the American Standard Version.');
  await settleSpeech(); c = await fromSpeech();
  ok(c && /John 3:16-18/.test(c.ref) && c.badge === 'ASV' && /only begotten Son/.test(c.text), '"Keep this reference, but show it in the ASV": range kept, ASV text prepared');
  ok((await selected()).join() === 'ASV,ASV', 'dropdown follows the natural request');
  s = await approve();
  ok(s.badge === 'ASV', 'operator approves ASV');
  await clearQ();
  await say('Can we read this same passage on BBE?');
  await settleSpeech(); c = await fromSpeech();
  ok(c && /John 3:16-18/.test(c.ref) && c.badge === 'BBE', '"Can we read this same passage on BBE?": range kept, BBE prepared');
  s = await approve();
  ok(/John 3:16-18/.test(s.ref) && s.badge === 'BBE', 'operator approves BBE');
  await clearQ();
  was = await screen();
  await say('Read the next verse in the YLT.');
  await op.waitForTimeout(300);
  await unchanged(was, '"Read the next verse in the YLT"');
  await settleSpeech(); c = await top();
  ok(c && c.ref === 'John 3:19' && c.badge === 'YLT', '"Read the next verse in the YLT": John 3:19 prepared in YLT');
  ok((await selected()).join() === 'YLT,YLT', 'and YLT carries on');
  s = await approve();
  ok(s.ref === 'John 3:19' && s.badge === 'YLT', 'operator approves John 3:19 YLT');
  const beforeMissing = await screen(); await clearQ();
  await say('Put the New Living Translation on screen.');
  await say('Can we read this same passage in the Message?');
  s = await screen();
  ok(JSON.stringify(s) === JSON.stringify(beforeMissing), 'NLT and MSG (not installed): screen unchanged, never shown under their names');
  ok(!(await op.evaluate(() => queue.some(q => /NLT|MSG/.test(q.translation)))), 'nothing prepared under NLT or MSG');
  ok(!/NLT|MSG/.test(s.badge) && (await selected()).join() === 'YLT,YLT', 'badge and selection unchanged');
  await say('Read the next verse in the NKJV.');
  s = await screen();
  ok(s.badge !== 'NKJV' && s.ref === beforeMissing.ref && !(await op.evaluate(() => queue.some(q => q.translation === 'NKJV'))), '"Read the next verse in the NKJV" (not installed): nothing prepared or moved under a stand-in label');
  await show('John', 3, 16, 18, 'KJV'); await clearQ();
  slowASV = 1500;
  const n1 = say('Can we have this passage in the American Standard Version?');   // slow
  await op.waitForTimeout(150);
  const n2 = say("Let's change to the YLT.");                                     // newer
  await Promise.all([n1, n2]); await op.waitForTimeout(1800);
  await settleSpeech(); c = await fromSpeech();
  ok(c && c.badge === 'YLT' && /John 3:16-18/.test(c.ref) && !(await op.evaluate(() => queue.some(q => q.source === 'translation' && q.translation === 'ASV'))), 'overlapping natural requests: the newer one (YLT) is prepared, range kept');
  ok((await screen()).badge === 'KJV', 'screen unchanged until the operator approves');
  slowASV = 0;

  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  // The preacher names a reference with an edition, then asks for another
  // edition. Queue-first (the default): the named reference is waiting in the
  // queue while an older verse is still on screen. The new edition belongs to
  // the reference just asked for (Isaiah 59:19), never to the one that happens
  // to be on screen (Isaiah 59:9). Editions here stand in for TPT / GNT.
  console.log('— A translation request follows the reference just asked for —');
  const sayQ = (t) => op.evaluate(([t, u]) => { isListening = true; return detectScripture(t, '', activeTranslation, sessionId, true, { utt: u, via: 'captions' }); }, [t, utt++]);
  const opState = () => op.evaluate(() => ({ active: activeTranslation, top: queue[0] ? queue[0].reference + ' ' + queue[0].translation : null,
    has: queue.map(q => q.reference + ' ' + q.translation), screen: currentVerse ? currentVerse.reference + ' ' + currentVerse.translation : null, sys: [...document.querySelectorAll('#transcriptionFeed .sys')].map(e => e.textContent).slice(-3).join(' | ') }));
  await op.evaluate(() => { setTranslation('KJV', false); queue.length = 0; renderQueue(); });
  const isa9 = await show('Isaiah', 59, 9, null, 'KJV');
  ok(/Isaiah 59:9/.test(isa9.ref) && isa9.badge === 'KJV', 'Isaiah 59:9 KJV on screen');
  await sayQ('Isaiah 59:19 in YLT');
  await op.waitForTimeout(400);
  let st = await opState();
  ok(st.top === 'Isaiah 59:19 YLT' && st.screen === 'Isaiah 59:9 KJV', `"Isaiah 59:19 in YLT" waits in the queue (queue-first); screen still Isaiah 59:9 (${st.top} / ${st.screen})`);
  await sayQ('Can we have that in the American Standard Version?');
  await op.waitForFunction(() => activeTranslation === 'ASV' || /ASV/.test(document.body.innerText), null, { timeout: 4000 }).catch(() => {});
  await op.waitForTimeout(600);
  st = await opState();
  let shown = await screen();
  ok(st.top === 'Isaiah 59:19 ASV', `the ASV request applies to Isaiah 59:19, now at the top of the queue (top: ${st.top}; ${st.sys})`);
  ok(/Isaiah 59:9/.test(shown.ref) && shown.badge === 'KJV' && st.screen === 'Isaiah 59:9 KJV', `the older verse on screen is not switched to ASV behind the preacher's back (screen: ${shown.ref} ${shown.badge})`);
  ok(!st.has.some(h => /^Isaiah 59:9 ASV/.test(h)), 'Isaiah 59:9 ASV was not produced');
  ok(st.active === 'ASV', 'ASV is the active edition from now on');
  // an edition that is not installed: nothing changes, no stand-in
  await sayQ('Can we have that in the NKJV?');
  await op.waitForTimeout(800);
  st = await opState(); shown = await screen();
  ok(st.top === 'Isaiah 59:19 ASV' && st.active === 'ASV' && /Isaiah 59:9/.test(shown.ref) && shown.badge === 'KJV', `NKJV (not installed): queue, edition and screen unchanged (${st.top}, ${st.active}, ${shown.ref} ${shown.badge})`);
  ok(/NKJV/.test(await alerts()), 'the operator is told NKJV is unavailable');
  // once the operator has put Isaiah 59:19 on screen, a translation request
  // prepares it in the new edition; the operator puts that up too
  await op.evaluate(async () => { selectedIndex = 0; await pushSelected(); });
  await op.waitForTimeout(400);
  const isa19 = await screen();
  await sayQ('Can we have that in Basic English?');
  await op.waitForFunction(() => queue.some(q => q.source === 'translation' && q.translation === 'BBE'), null, { timeout: 4000 }).catch(() => {});
  await unchanged(isa19, '"in Basic English"');
  await settleSpeech(); c = await fromSpeech();
  ok(c && /Isaiah 59:19/.test(c.ref) && c.badge === 'BBE', `with Isaiah 59:19 on screen, "in Basic English" prepares it in BBE (${c && c.ref} ${c && c.badge})`);
  await op.evaluate(async () => { const i = queue.findIndex(q => q.source === 'translation' && q.translation === 'BBE'); await pushQueuePassage(i); });
  shown = await screen();
  ok(/Isaiah 59:19/.test(shown.ref) && shown.badge === 'BBE', `operator approves: Isaiah 59:19 BBE on screen (${shown.ref} ${shown.badge})`);

  const switchTiming = await op.evaluate(() => (typeof DiVerseLatencyReport === 'function' ? DiVerseLatencyReport() : {})['translation.switch'] || null);
  console.log('  · translation switch timing (request to done): ' + JSON.stringify(switchTiming));
  console.log(`\n${passed} checks passed`);
  await b.close(); srv.kill(); fs.rmSync(data, { recursive: true, force: true });
})().catch(e => { console.error('FAILED:', e.message); srv.kill(); process.exit(1); });
