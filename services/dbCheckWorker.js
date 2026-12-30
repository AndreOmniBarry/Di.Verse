// Runs SQLite's full integrity check in a process of its own (dbCheck.js), so
// Di.Verse goes on answering while a large library is read from end to end.
// The database is opened read-only: nothing here can change it.
const sqlite = require('./sqlite');

const tell = message => process.send ? process.send(message, () => process.exit(0)) : process.exit(0);
let db;
try {
  db = sqlite.open(process.argv[2], { readonly: true });
  const lines = db.prepare('PRAGMA integrity_check').all().map(r => r.integrity_check != null ? r.integrity_check : Object.values(r)[0]);
  tell({ result: lines.length === 1 && lines[0] === 'ok' ? 'ok' : lines.slice(0, 5).join('; ') });
} catch (err) {
  // damage SQLite can't read past is a result; anything else (no memory, a
  // locked file) says nothing about the library
  tell(/malformed|not a database|corrupt/i.test(err.message) ? { result: err.message } : { error: err.message });
} finally {
  try { db && db.close(); } catch (e) {}
}
