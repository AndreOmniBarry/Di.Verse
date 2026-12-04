#!/usr/bin/env node
'use strict';

// Rehearsal copy of Di.Verse: runs this checkout against a disposable snapshot
// of the installed app's data, on its own port, so Classic and Lushly can be
// rehearsed on the church workstation without touching the installed app.
//
//   node scripts/rehearsal.js                    snapshot the installed data, start on port 3100
//   node scripts/rehearsal.js --from=<folder>    snapshot another data folder (a backup copy)
//   options:  --port=3100   --with-keys (copy .env, so captions double-check
//             and AI detection work; the keys are never printed)
//             --with-vmix (keep VMIX_URL from .env; off by default so the
//             rehearsal cannot drive the live vMix)   --keep (keep the
//             snapshot folder after Ctrl+C)   --snapshot-only
//
// What it does, and does not do:
//   * reads the installed data folder (Mac: ~/Library/Application Support/Di.Verse,
//     Windows: %APPDATA%\Di.Verse) and never writes to it: each database
//     (with its -wal and -shm files) is byte-copied to a staging folder and a
//     clean copy is made from the staged files with SQLite's VACUUM INTO, then
//     integrity-checked. The installed files are compared before and after.
//   * starts the server from this checkout with DIVERSE_DATA pointing at the
//     snapshot. Nothing is seeded or imported. Screen state starts empty.
//   * refuses to run if the port is in use, or if the snapshot folder would be
//     the installed folder.
//   * on Ctrl+C stops the server and deletes the snapshot (unless --keep).

const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { DBS, installedDataFolder, fingerprints, snapshotDb } = require('./data-snapshot');

const ROOT = path.resolve(__dirname, '..');
const arg = (name, def) => { const a = process.argv.find(x => x.startsWith('--' + name + '=')); return a ? a.slice(name.length + 3) : def; };
const flag = name => process.argv.includes('--' + name);
const PORT = +arg('port', 3100);
const FROM = path.resolve(arg('from', installedDataFolder()));

const fail = msg => { console.error('\n  ✗ ' + msg + '\n'); process.exit(1); };
const portFree = port => new Promise(resolve => {
  const s = net.createServer(); s.once('error', () => resolve(false));
  s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
});
(async () => {
  if (!fs.existsSync(path.join(FROM, 'db', 'bible.db'))) fail('No Di.Verse data at ' + FROM + ' (expected db/bible.db there). Use --from=<data folder>.');
  if (!(await portFree(PORT))) fail('Port ' + PORT + ' is in use. Choose another with --port=3101 (the installed app normally uses 3000).');
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-rehearsal-'));
  if (path.resolve(dest) === FROM || FROM.startsWith(path.resolve(dest) + path.sep)) fail('The snapshot folder would be the installed folder.');
  fs.mkdirSync(path.join(dest, 'db'));

  console.log('\n  Di.Verse rehearsal copy');
  console.log('  Installed data (read only): ' + FROM);
  console.log('  Snapshot (deleted on exit):  ' + dest + '\n');
  const before = fingerprints(FROM);
  for (const n of DBS) {
    const r = snapshotDb(FROM, n, dest);
    console.log('  ' + (r ? '✓ ' + n.padEnd(16) + (r.bytes / 1048576).toFixed(1) + ' MB, ' + r.tables + ' tables, integrity ok' : '· ' + n.padEnd(16) + 'not present, starts empty'));
  }
  if (flag('with-keys') && fs.existsSync(path.join(FROM, '.env'))) { fs.copyFileSync(path.join(FROM, '.env'), path.join(dest, '.env')); console.log('  ✓ keys copied (.env, not shown)'); }
  else console.log('  · keys not copied: Chrome captions and typed lookups work; Whisper and AI detection need --with-keys');
  const after = fingerprints(FROM);
  if (before !== after) fail('The installed files changed while the snapshot was taken (Di.Verse is probably running and writing). Nothing was changed by this script; quit Di.Verse and run it again.');
  console.log('  ✓ installed files unchanged (size, time and SHA-256 compared)');
  if (flag('snapshot-only')) { console.log('\n  Snapshot kept at ' + dest + '\n'); return; }

  const env = { ...process.env, PORT: String(PORT), DIVERSE_DATA: dest, DIVERSE_NO_BROWSER: '1', NODE_NO_WARNINGS: '1' };
  delete env.DIVERSE_STATE_FILE; delete env.DIVERSE_SUPERVISED; delete env.DIVERSE_BUNDLED_DB;
  if (!flag('with-vmix')) env.VMIX_URL = '';   // set and empty: .env cannot switch vMix on
  const srv = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = fs.createWriteStream(path.join(dest, 'rehearsal-server.log'));
  srv.stdout.pipe(log); srv.stderr.pipe(log);
  let up = false;
  for (let i = 0; i < 200 && !up; i++) { try { up = (await fetch('http://localhost:' + PORT + '/api/version')).ok; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
  if (!up) { srv.kill(); fail('The rehearsal server did not start. Its log: ' + path.join(dest, 'rehearsal-server.log')); }
  const v = await (await fetch('http://localhost:' + PORT + '/api/version')).json().catch(() => ({}));
  const u = 'http://localhost:' + PORT;
  console.log('\n  Running Di.Verse ' + (v.version || '') + ' from ' + ROOT + (flag('with-vmix') ? '  (vMix ON)' : '  (vMix off)'));
  console.log('\n    Operator, Classic   ' + u + '/operator?ui=classic');
  console.log('    Operator, Lushly    ' + u + '/operator?ui=lushly');
  console.log('    Projection          ' + u + '/projection     (open in a second window, or as a vMix Web Browser input)');
  console.log('    Preacher monitor    ' + u + '/preacher');
  console.log('    Health & Reports    ' + u + '/setup/#health');
  console.log('\n  Ctrl+C stops it' + (flag('keep') ? ' (the snapshot is kept).' : ' and deletes the snapshot.') + '\n');

  let stopping = false;
  const stop = () => {
    if (stopping) return; stopping = true;
    srv.kill();
    setTimeout(() => {
      if (!flag('keep')) { try { fs.rmSync(dest, { recursive: true, force: true }); console.log('\n  Snapshot deleted.'); } catch (e) { console.log('\n  Could not delete ' + dest + ': ' + e.message); } }
      console.log(fingerprints(FROM) === after ? '  Installed files unchanged.\n' : '  Note: the installed files changed during the rehearsal: the installed Di.Verse was running. This script never writes to them.\n');
      process.exit(0);
    }, 800);
  };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  srv.on('exit', code => { if (!stopping) { console.log('  The rehearsal server stopped (code ' + code + '). Log: ' + path.join(dest, 'rehearsal-server.log')); stop(); } });
})().catch(e => fail(e.message));
