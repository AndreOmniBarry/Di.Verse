// The newest thing an Operator page puts on screen stays there, whatever order
// its requests arrive in.
const test = require('node:test');
const assert = require('node:assert');
const express = require('express');

test('a push that arrives after a newer one from the same page is left out', async () => {
  const shown = [];
  const app = express();
  app.use(express.json());
  app.locals.broadcast = p => shown.push(p);
  app.use('/api', require('../routes/push'));
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const push = body => fetch('http://127.0.0.1:' + server.address().port + '/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
  const verse = reference => ({ action: 'SHOW_VERSE', verse: { reference } });
  try {
    await push({ ...verse('John 3:16'), order: { page: 'a', n: 1 } });
    await push({ ...verse('Romans 8:28'), order: { page: 'a', n: 3 } });
    assert.deepStrictEqual(await push({ ...verse('Mark 1:1'), order: { page: 'a', n: 2 } }), { ok: true, superseded: true });
    await push({ ...verse('Luke 1:1'), order: { page: 'b', n: 1 } });      // another page: its own numbers
    await push(verse('Acts 1:1'));                                          // none: as before
    await push({ action: 'CLEAR', order: { page: 'a', n: 4 } });
    await push({ ...verse('Mark 1:1'), order: { page: 'a', n: 2 } });      // nothing comes back over a clear
    assert.deepStrictEqual(shown.map(p => p.verse ? p.verse.reference : p.action), ['John 3:16', 'Romans 8:28', 'Luke 1:1', 'Acts 1:1', 'CLEAR']);
    assert.ok(shown.every(p => !('order' in p)), 'the numbers are not sent to the screens');
  } finally { server.close(); }
});
