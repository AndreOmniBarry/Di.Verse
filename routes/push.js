const express = require('express');
const router = express.Router();
const diag = require('../services/diagnostics');
const latency = require('../services/latency');

// Two requests from one Operator page can arrive the wrong way round (a verse
// put up by speech, and the operator's own choice a moment later). The page
// numbers what it sends to the screen; one that comes in after a newer one is
// left out, so the newest always stays.
const newest = new Map(); // page → number
function late(order) {
  if (!order || typeof order.page !== 'string' || order.page.length > 40 || !Number.isInteger(order.n)) return false;
  if (order.n < (newest.get(order.page) || 0)) return true;
  newest.delete(order.page);
  newest.set(order.page, order.n);
  if (newest.size > 50) newest.delete(newest.keys().next().value);
  return false;
}

router.post('/push', (req, res) => {
  const routeStarted = latency.now();
  const { action, verse, lyrics } = req.body;
  const { broadcast } = req.app.locals;
  if (!action) return res.status(400).json({ error: 'action is required' });
  if (late(req.body.order)) return res.json({ ok: true, superseded: true });
  // Forward the whole payload — theme, fontSize and delta ride alongside verse/lyrics
  // why it went up, for the session report — not sent to the screens
  // via / source: which listening path and which reader produced it (short labels, never wording)
  const { why, listening, detected, via, source, order, ...payload } = req.body;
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