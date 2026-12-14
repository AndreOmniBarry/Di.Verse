// Browser check: the operator learns when a screen has NOT shown a push
// (P1 projection, v1.12.1 reliability programme). Each projection page
// confirms a push once it is painted (RENDER_ACK); once screens confirm in a
// session, a push that no screen confirms within the limit raises an alert
// naming the reference, and a late confirmation is reported with its delay.
// Server and screen phase timings are recorded (durations only).
//
//   node test/browser/projection-confirm.js   (or npm run test:browser)
const { spawn, execSync, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const assert = require('assert');
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require(execSync('npm root -g').toString().trim() + '/playwright').chromium; }
const ROOT = path.join(__dirname, '..', '..');
const PORT = Number(execFileSync(process.execPath, ['-e', "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})"]).toString());
const BASE = 'http://localhost:' + PORT;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-projection-confirm-'));
fs.mkdirSync(path.join(data, 'db')); fs.copyFileSync(path.join(ROOT, 'db', 'bible.db'), path.join(data, 'db', 'bible.db'));
const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(PORT), DIVERSE_DATA: data, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1',
  DIVERSE_STATE_FILE: path.join(data, 'state.json'), OPENAI_API_KEY: '', GROQ_API_KEY: '', GEMINI_API_KEY: '', ANTHROPIC_API_KEY: '', APIBIBLE_KEY: '', VMIX_URL: '' }, stdio: 'ignore' });

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n').join('\n     ')); }
}

(async () => {
  let b;
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(BASE + '/api/version')).ok; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    if (!up) throw new Error('Di.Verse did not start');
    b = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
    const op = await b.newPage({ viewport: { width: 1440, height: 900 } });
    const errs = []; op.on('pageerror', e => errs.push(e.message));
    await op.goto(BASE + '/operator'); await op.waitForTimeout(900);
    await op.evaluate(() => { window.DIVERSE_SCREEN_ACK_MS = 800; });
    const go = async typed => { await op.fill('#quickRef', typed); await op.press('#quickRef', 'Enter'); await op.waitForFunction(() => document.getElementById('quickRef').value === '', null, { timeout: 4000 }); await op.click('#queueContainer .queue-item:first-child button:has-text("Full passage")'); };
    const alerts = () => op.evaluate(() => [...document.querySelectorAll('#alertContainer .a-msg')].map(e => e.textContent));
    const notes = () => op.evaluate(() => [...document.querySelectorAll('#transcriptionFeed .sys')].map(e => e.textContent));
    const clearAlerts = () => op.evaluate(() => { document.getElementById('alertContainer').innerHTML = ''; });

    await check('no screen that confirms yet (vMix only, say): no alarm', async () => {
      await go('jn 3:16'); await op.waitForTimeout(1200);
      assert.ok(!(await alerts()).some(a => /confirmed/i.test(a)), JSON.stringify(await alerts()));
    });

    const scr = await b.newPage();
    await scr.goto(BASE + '/projection'); await scr.waitForTimeout(500);

    await check('a screen that confirms: no alarm', async () => {
      await clearAlerts();
      await go('rom 8 28'); await op.waitForTimeout(1200);
      assert.ok(!(await alerts()).some(a => /confirmed/i.test(a)), JSON.stringify(await alerts()));
    });

    await check('a screen that stops showing pushes: the operator is alerted, naming the reference', async () => {
      await clearAlerts();
      await scr.evaluate(() => { window.__held = []; const ws = sock; const handler = ws.onmessage; ws.onmessage = e => window.__held.push({ handler, e }); });
      await go('exo 14:14'); await op.waitForTimeout(1300);
      const a = await alerts();
      assert.ok(a.some(x => /Exodus 14:14/.test(x) && /confirmed/i.test(x)), JSON.stringify(a));
    });

    await check('a late confirmation is reported with its delay', async () => {
      await scr.evaluate(() => { const held = window.__held; window.__held = []; held.forEach(h => h.handler(h.e)); });
      await op.waitForTimeout(400);
      const n = await notes();
      assert.ok(n.some(x => /showed Exodus 14:14 after \d+(\.\d)? s/.test(x)), JSON.stringify(n.slice(-4)));
    });

    await check('server phase timings are available to the operator computer (durations only)', async () => {
      const r = await op.evaluate(async () => (await fetch('/api/latency')).json());
      for (const phase of ['server.push.route', 'server.broadcast.toSend', 'server.broadcast.state', 'server.broadcast.history', 'server.broadcast.send']) {
        assert.ok(r[phase] && r[phase].count >= 1 && 'maxMs' in r[phase], phase + ' ' + JSON.stringify(r));
      }
      const text = JSON.stringify(r);
      assert.ok(!/Exodus|Romans|John/.test(text), 'no references in timings');
      const rep = await op.evaluate(() => window.DiVerseLatencyReport());
      assert.ok(rep['e2e.pushToPainted'] && rep['e2e.pushToPainted'].failures && rep['e2e.pushToPainted'].failures.unconfirmed >= 1, JSON.stringify(rep['e2e.pushToPainted']));
    });

    await check('no page errors', async () => { assert.deepEqual(errs, []); });
  } catch (e) {
    failed++; console.log('FAIL setup: ' + e.message);
  } finally {
    if (b) await b.close();
    srv.kill();
    fs.rmSync(data, { recursive: true, force: true });
    console.log(failed ? failed + ' failed' : 'all passed');
    process.exit(failed ? 1 : 0);
  }
})();
