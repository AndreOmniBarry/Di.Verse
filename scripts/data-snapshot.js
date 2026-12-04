'use strict';

// Read-only snapshot of a Di.Verse data folder, shared by scripts/rehearsal.js
// and scripts/measure-operator-ui.js. Each database (with its -wal and -shm
// files) is byte-copied to a staging folder; a clean copy is made from the
// staged files with SQLite's VACUUM INTO and integrity-checked. The source
// folder is only ever read: opening even a read-only SQLite connection on it
// could touch its -shm file, so the source is never opened.

const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const ROOT = path.resolve(__dirname, '..');
const DBS = ['bible.db', 'songs.db', 'presentation.db'];

// Where the installed app keeps its data (services/paths.js, packaging launchers)
const installedDataFolder = () => process.platform === 'win32'
  ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Di.Verse')
  : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support', 'Di.Verse')
  : path.join(os.homedir(), '.config', 'Di.Verse');

function fingerprint(file) {
  try { const st = fs.statSync(file); return st.size + ':' + st.mtimeMs + ':' + crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
  catch (e) { return 'absent'; }
}
const sourceFiles = from => DBS.flatMap(n => [n, n + '-wal', n + '-shm']).map(n => path.join(from, 'db', n)).concat(path.join(from, '.env'));
const fingerprints = from => sourceFiles(from).map(fingerprint).join('|');

// Copies <from>/db/<name> into <dest>/db/<name>. null when it does not exist.
function snapshotDb(from, name, dest) {
  const sqlite = require(path.join(ROOT, 'services', 'sqlite'));
  const src = path.join(from, 'db', name);
  if (!fs.existsSync(src)) return null;
  fs.mkdirSync(path.join(dest, 'db'), { recursive: true });
  let result = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'diverse-stage-'));
    try {
      for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(src + ext)) fs.copyFileSync(src + ext, path.join(stage, name + ext));
      const out = path.join(dest, 'db', name);
      fs.rmSync(out, { force: true });
      const db = sqlite.open(path.join(stage, name));
      db.exec("VACUUM INTO '" + out.replace(/'/g, "''") + "'");
      db.close();
      const check = sqlite.open(out, { readonly: true });
      result = check.prepare('PRAGMA integrity_check').all().map(r => Object.values(r)[0]).join('; ');
      const tables = check.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'table'").get().c;
      check.close();
      if (result === 'ok') return { tables, bytes: fs.statSync(out).size };
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  }
  throw new Error(name + ': the copy failed its integrity check (' + result + '). Quit Di.Verse on this computer and run this again.');
}

module.exports = { DBS, installedDataFolder, fingerprints, snapshotDb };
