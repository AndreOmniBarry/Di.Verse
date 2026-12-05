const express = require('express');
const router = express.Router();
const diag = require('../services/diagnostics');
const latency = require('../services/latency');

router.post('/push', (req, res) => {
  const routeStarted = latency.now();
  const { action, verse, lyrics } = req.body;
  const { broadcast } = req.app.locals;
  if (!action) return res.status(400).json({ error: 'action is required' });
  // Forward the whole payload — theme, fontSize and delta ride alongside verse/lyrics
  // why it went up, for the session report — not sent to the screens
  // via / source: which listening path and which reader produced it (short labels, never wording)
  const { why, listening, detected, via, source, ...payload } = req.body;
  broadcast(payload);
  const label = x => (typeof x === 'string' && /^[a-z]{1,16}$/.test(x) ? x : undefined);
  if (action === 'SHOW_VERSE' && verse && why && !['mode', 'upgrade'].includes(why)) diag.record('pushed', { ref: verse.reference, why, listening: Boolean(listening), detected: Boolean(detected), via: label(via), source: label(source) });
  if (action === 'CLEAR') diag.record('cleared');
  console.log(`[PUSH] ${action}`, verse?.reference || lyrics?.songTitle || '');
  res.json({ ok: true });
  if (action === 'SHOW_VERSE') latency.record('server.push.route', latency.now() - routeStarted);
});

router.post('/clear', (req, res) => {
  const { broadcast } = req.app.locals;
  broadcast({ action: 'CLEAR' });
  console.log('[PUSH] CLEAR');
  res.json({ ok: true });
});

module.exports = router;