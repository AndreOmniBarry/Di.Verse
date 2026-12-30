// The Bible database: its health, backups and restoring one (Setup →
// Bible database). Every route is operator-laptop only, reads included,
// because the answers name folders on this computer.
const express = require('express');
const router = express.Router();
const backup = require('../services/dbBackup');
const bibleDb = require('../services/bibleDb');
const dbCheck = require('../services/dbCheck');
const startup = require('../services/startup');

router.use('/db', (req, res, next) => req.app.locals.isOperator(req) ? next()
  : res.status(403).json({ error: 'Operator laptop only' }));

// ?integrity=1 answers after a full integrity check (Setup -> Check again): the
// one already running, or a new one. Everything else goes on meanwhile.
router.get('/db/health', async (req, res) => {
  let failed = null;
  if (req.query.integrity === '1') await dbCheck.run().catch(err => { failed = err.message; });
  const counts = await bibleDb.localCounts().catch(() => null);   // unreadable: health() says why
  const health = backup.health({ counts });
  if (failed) health.checkError = failed;
  res.json(health);
});
router.get('/db/check', (req, res) => res.json(dbCheck.status()));

router.get('/db/backups', (req, res) => res.json({ backups: backup.list() }));

router.post('/db/backups', (req, res) => {
  try { res.json(backup.create('manual')); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// body: { name, confirm } where confirm must equal name
router.post('/db/restore', async (req, res) => {
  const { name, confirm } = req.body || {};
  // the file can't be replaced while the check is reading it: that ends first
  if (dbCheck.status().running) await dbCheck.run().catch(() => {});
  try {
    const r = backup.restore(name, confirm);
    startup.databaseReplaced(backup.lastCheck());
    console.log(`[Database] Restored ${r.restored} (previous database saved as ${r.safetyBackup})`);
    res.json(r);
  } catch (e) {
    res.status(/not confirmed|Unknown backup|not in the backups|can't be used/.test(e.message) ? 400 : 500).json({ error: e.message });
  }
});

module.exports = router;
