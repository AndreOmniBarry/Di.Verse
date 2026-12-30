const paths = require('./services/paths');
require('dotenv').config({ path: paths.ENV_FILE, quiet: true }); // the only place .env is loaded for the app
const startup = require('./services/startup'); // first: it looks for the Bible database before anything opens it
const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');

// A crash must never leave the screen dark for long: log it and exit, and
// the supervisor (npm start → scripts/supervisor.js) restarts the server in a
// second, restoring what was on screen (see screen state below)
process.on('uncaughtException', err => { console.error('[Fatal]', err); process.exit(1); });
process.on('unhandledRejection', err => console.error('[Unhandled promise]', err));

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, maxPayload: 1024 * 1024 });
const AUDIO_BRIDGE_TOKEN = crypto.randomBytes(24).toString('hex');

app.use(express.json({ limit: '5mb' })); // a 12 s audio chunk is ~0.5 MB

// ── Only the operator laptop controls Di.Verse ──
// Projection and preacher pages are read-only for any device on the Wi-Fi;
// pushing, clearing, editing songs and listening need the laptop itself
// (or OPERATOR_TOKEN, for running the operator page from another computer).
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
function isOperator(req) {
  if (LOOPBACK.has(req.socket.remoteAddress)) return true;
  const token = process.env.OPERATOR_TOKEN;
  return Boolean(token) && (req.get('x-diverse-token') === token || req.query.token === token);
}
app.locals.isOperator = isOperator;
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || isOperator(req)) return next();
  res.status(403).json({ error: 'Only the operator laptop can control Di.Verse' });
});
for (const page of ['/operator', '/admin', '/setup', '/welcome']) {
  app.use(page, (req, res, next) => isOperator(req) ? next()
    : res.status(403).send('<p style="font-family:sans-serif">The operator and admin pages only open on the Di.Verse laptop. Use <a href="/projection">/projection</a> or <a href="/preacher">/preacher</a> on this device.</p>'));
}

// A first launch, or one with something wrong, opens on the welcome page
// (services/startup.js), and only then. Ahead of the static files, which
// would otherwise answer first. DIVERSE_SKIP_WELCOME: unattended machines, tests.
app.get(['/operator', '/operator/', '/welcome', '/welcome/'], (req, res, next) => {
  const wanted = !process.env.DIVERSE_SKIP_WELCOME && startup.needsWelcome() ? '/welcome' : '/operator';
  if (req.path.startsWith(wanted)) return next();
  res.setHeader('Cache-Control', 'no-store');
  res.redirect(302, wanted + (req.originalUrl.match(/\?.*/) || [''])[0]);
});

// Pages and scripts are always re-checked, so a browser (or vMix's browser
// input) never keeps running an old copy after an update
app.use(express.static(path.join(__dirname, 'public'), {
  // Never kept in a browser cache (vMix's built-in browser held on to old
  // copies): every load gets the version that is installed
  setHeaders: (res, file) => { if (/\.(html|js|css)$/.test(file)) res.setHeader('Cache-Control', 'no-store'); },
}));

// ── Settings: keys and the vMix link, kept in .env (operator laptop only) ──
// Values are never sent back to the browser, only whether each is set.
const SETTINGS = ['GROQ_API_KEY', 'GEMINI_API_KEY', 'APIBIBLE_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'VMIX_URL'];
const mask = v => !v ? null : v.split(',').map(k => k.trim()).filter(Boolean).map(k => k.length > 12 ? '…' + k.slice(-4) : 'set').join(', ');
app.get('/api/setup', (req, res) => {
  if (!isOperator(req)) return res.status(403).json({ error: 'Operator laptop only' });
  res.json({ settings: Object.fromEntries(SETTINGS.map(k => [k, k === 'VMIX_URL' ? (process.env[k] || null) : mask(process.env[k])])),
    dataFolder: paths.DATA, packaged: paths.packaged, supervised: Boolean(process.env.DIVERSE_SUPERVISED) });
});
app.post('/api/setup', (req, res) => {
  const changes = {};
  for (const k of SETTINGS) {
    if (!(k in (req.body || {}))) continue;
    const v = String(req.body[k] == null ? '' : req.body[k]).trim();
    if (/[\r\n]/.test(v) || v.length > 2000) return res.status(400).json({ error: k + ': one line, please' });
    changes[k] = v;
  }
  if (!Object.keys(changes).length) return res.status(400).json({ error: 'Nothing to save' });
  let text = '';
  try { text = fs.readFileSync(paths.ENV_FILE, 'utf8'); } catch (e) {}
  const lines = text.split(/\r?\n/);
  for (const [k, v] of Object.entries(changes)) {
    const i = lines.findIndex(l => new RegExp('^\\s*' + k + '\\s*=').test(l));
    if (i >= 0) lines[i] = k + '=' + v; else lines.push(k + '=' + v);
    process.env[k] = v;
  }
  fs.writeFileSync(paths.ENV_FILE, lines.join('\n').replace(/\n*$/, '\n'));
  console.log('[Setup] Saved ' + Object.keys(changes).join(', '));
  const restart = Boolean(process.env.DIVERSE_SUPERVISED);
  res.json({ saved: Object.keys(changes), restarting: restart });
  // a fresh start picks every setting up everywhere; the pages reconnect
  if (restart) setTimeout(() => process.exit(65), 300);
});
// "Stop Di.Verse" (the packaged app has no Terminal window to close)
app.post('/api/shutdown', (req, res) => {
  console.log('[Di.Verse] Stopped from the Settings page');
  res.json({ stopping: true });
  setTimeout(() => process.exit(process.env.DIVERSE_SUPERVISED ? 64 : 0), 300);
});

// ── System check (Settings page): everything a service depends on, in one
// list, so the Day-of checklist takes ten seconds. Operator laptop only.
// Each check: { name, state: 'ok' | 'warn' | 'fail' | 'off', detail }
const STARTED = Date.now();
app.get('/api/health', async (req, res) => {
  if (!isOperator(req)) return res.status(403).json({ error: 'Operator laptop only' });
  const keys = require('./services/keys');
  const apiBible = require('./services/apiBible');
  const aiVerse = require('./services/aiVerse');
  const { localTranslations } = require('./services/bibleDb');
  const vmix = require('./services/vmix');
  const checks = [];
  const add = (name, state, detail) => checks.push({ name, state, detail });
  const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('no answer in ' + ms / 1000 + ' s')), ms))]);
  const keyState = (env, label) => {
    const all = keys.list(env), ready = keys.available(env);
    if (!all.length) return null;
    return ready.length === all.length ? [label + (all.length > 1 ? ` (${all.length} keys)` : ''), 'ok']
      : ready.length ? [`${label}: ${all.length - ready.length} of ${all.length} keys resting after a limit — the others are covering`, 'warn']
      : [`${label}: every key is resting after a limit (they come back by themselves)`, 'fail'];
  };

  const mins = Math.round((Date.now() - STARTED) / 60000);
  add('Di.Verse', 'ok', `v${VERSION}, running for ${mins < 60 ? mins + ' min' : Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min'}`);

  // any one of these answering means the internet works (one site may be blocked)
  const ping = url => fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => { if (r.status >= 500) throw new Error(); return true; });
  const internet = await within(Promise.any(['https://www.google.com/generate_204', 'https://api.groq.com/', 'https://bible.helloao.org/'].map(ping)), 3500).catch(() => false);
  add('Internet', internet ? 'ok' : 'fail', internet ? 'Connected' : 'Not reachable — local Bibles, manual search and the screens still work; listening and online translations need it');

  async function checkWhisperProvider(env, label, baseUrl, model) {
    const all = keys.list(env);
    if (!all.length) return null;
    const key = keys.available(env)[0] || all[0];
    try {
      const response = await within(fetch(baseUrl + '/models', {
        headers: { Authorization: 'Bearer ' + key },
        signal: AbortSignal.timeout(3000),
      }), 3500);
      if (response.status === 401 || response.status === 403) {
        return { state: 'fail', detail: label + ' key was rejected. Create a new key in Settings.' };
      }
      if (response.status === 429) {
        return { state: 'warn', detail: label + ' model check was rate-limited. The key is saved, but transcription was not verified.' };
      }
      if (!response.ok) {
        return { state: 'warn', detail: label + ' key is saved, but the model check returned HTTP ' + response.status + '.' };
      }
      const payload = await response.json();
      const ids = Array.isArray(payload.data) ? payload.data.map(item => item.id) : [];
      if (ids.length && !ids.includes(model)) {
        return { state: 'fail', detail: label + ' accepted the key but did not list transcription model ' + model + '.' };
      }
      return { state: 'ok', detail: label + ' authenticated; ' + model + ' is available. Start listening and check a real audio sample to verify the microphone path.' };
    } catch (err) {
      return { state: 'warn', detail: label + ' key is saved, but its connection could not be verified (' + err.message + ').' };
    }
  }

  const groqWhisper = await checkWhisperProvider('GROQ_API_KEY', 'Groq', 'https://api.groq.com/openai/v1', process.env.GROQ_TRANSCRIBE_MODEL || 'whisper-large-v3');
  const openaiWhisper = await checkWhisperProvider('OPENAI_API_KEY', 'OpenAI', 'https://api.openai.com/v1', process.env.TRANSCRIBE_MODEL || 'whisper-1');
  const workingWhisper = groqWhisper && groqWhisper.state === 'ok' ? groqWhisper
    : openaiWhisper && openaiWhisper.state === 'ok' ? openaiWhisper
    : groqWhisper || openaiWhisper;
  add('Listening backup (Whisper)', workingWhisper ? workingWhisper.state : 'warn',
    workingWhisper ? workingWhisper.detail + (groqWhisper && groqWhisper.state !== 'ok' && openaiWhisper && openaiWhisper.state === 'ok' ? ' Groq is not ready; OpenAI is available as backup.' : '')
      : 'No key yet. Typing verses works without one. Add a free Groq key below so listening has a backup when a sentence is missed.');

  const detect = keyState('GROQ_API_KEY', 'Groq') || keyState('ANTHROPIC_API_KEY', 'Anthropic');
  add('Finding quoted verses (AI)', detect ? detect[1] : 'warn', detect ? detect[0] : 'No key yet. References and quotations are still found on this computer; a free Groq key finds more of the loosely quoted ones.');

  const ai = aiVerse.status();
  const gem = keyState('GEMINI_API_KEY', 'Gemini');
  add('Online translation lookups', gem ? gem[1] : (ai.available ? 'ok' : 'off'), gem ? gem[0] + (ai.errors.gemini ? ' — last problem: ' + ai.errors.gemini : '') : (ai.available ? 'Using ' + ai.providers.join(', ') : 'Not set up (optional). The Bibles on this computer don\'t need it'));

  if (apiBible.status().configured) {
    try {
      const codes = await within(apiBible.availableCodes(), 5000);
      add('API.Bible', codes.length ? 'ok' : 'warn', codes.length ? `${codes.length} licensed translations: ${codes.slice(0, 12).join(', ')}${codes.length > 12 ? '…' : ''}` : (apiBible.status().error || 'Key accepted but no translations in the plan'));
    } catch (err) { add('API.Bible', 'fail', apiBible.status().error || err.message); }
  } else add('API.Bible', 'off', 'Not set up (optional). Only needed for translations that are licensed online');

  if (vmix.configured()) {
    try {
      const st = await within(vmix.state(), 3000);
      const live = st.inputs.find(i => i.number === st.active);
      add('vMix link', 'ok', `Reachable — live: ${live ? live.number + ' ' + live.title : 'input ' + st.active}${vmix.sceneMode() ? ' (scene mode)' : ' (automatic squeeze)'}`);
    } catch (err) { add('vMix link', 'fail', `Not reachable (${err.message}) — check the vMix PC is on, its Web Controller is enabled, and VMIX_URL`); }
  } else add('vMix link', 'off', 'Not set up (optional). Verses still show in vMix; the camera picture won\'t shrink by itself to make room');

  const screens = connectedScreens(), stale = [...clients].filter(c => c.stale).length;
  add('Screens', stale ? 'fail' : screens.length ? (screens.some(s => s.errors) ? 'warn' : 'ok') : 'warn',
    stale ? `${stale} screen(s) showing an OLD page — refresh them (see the message on the Operator page)`
      : screens.length ? screens.map(s => `${s.where}: ${s.browser}, ${s.size}${s.errors ? `, ${s.errors} problem(s) reported` : ''}`).join(' · ')
      : 'None open yet. In Operator press Open screen, or refresh the Di.Verse input in vMix');

  const bibles = Object.keys(localTranslations());
  add('Bibles on this computer', bibles.length ? 'ok' : 'fail', `${bibles.length} ready to use without the internet${bibles.length <= 12 ? ': ' + bibles.join(', ') : ''}`);

  try { fs.accessSync(paths.DATA, fs.constants.W_OK); add('Data folder', 'ok', paths.DATA); }
  catch (e) { add('Data folder', 'fail', `Can't write to ${paths.DATA} — keys and songs can't be saved`); }

  res.json({ checks, worst: ['fail', 'warn', 'ok'].find(s => checks.some(c => c.state === s)) || 'ok' });
});

// Which version is running — shown on the Operator page
const VERSION = require('./package.json').version;
app.get('/api/version', (req, res) => res.json({ version: VERSION }));

// ── Routes ──
app.use('/api', require('./routes/bible'));
app.use('/api', require('./routes/library'));
app.use('/api', require('./routes/diag'));
app.use('/api', require('./routes/database'));
app.use('/api', require('./routes/sermon'));
app.use('/api', require('./routes/presentation'));
app.use('/api', require('./routes/songs'));
app.use('/api', require('./routes/transcribe'));
app.use('/api', require('./routes/detect'));
app.use('/api', require('./routes/push'));

// vMix link check (SETUP.md): is it reachable, and what inputs does it have?
app.get('/api/vmix', async (req, res) => {
  const v = vmixService();
  const screens = connectedScreens();
  if (!v.configured()) return res.json({ configured: false, help: 'Set VMIX_URL=http://<vmix-pc-ip>:8088 in .env', screens });
  try {
    const st = await v.state();
    const want = process.env.VMIX_SQUEEZE_INPUT;
    const live = st.inputs.find(i => i.number === st.active);
    res.json({ configured: true, reachable: true, mode: v.sceneMode() ? 'scene' : 'automatic',
      live: live ? live.number + ' ' + live.title : st.active, inputs: st.inputs,
      ...(want ? { squeezeInputFound: st.inputs.some(i => i.title === want || i.number === want) } : {}), screens });
  } catch (err) {
    res.json({ configured: true, reachable: false, error: err.message, screens });
  }
});
function vmixService() { return require('./services/vmix'); }

// Any route error answers in JSON instead of hanging the request
app.use('/api', (err, req, res, next) => {
  console.error('[API Error]', req.method, req.path, err.message);
  res.status(err.status || 500).json({ error: err.message });
});

// ── Views ──
app.get('/', (req, res) => res.redirect('/operator'));
function page(res, name) {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'public', name, 'index.html'));
}
app.get('/operator', (req, res) => page(res, 'operator'));
app.get('/api/startup', (req, res) => {
  if (!isOperator(req)) return res.status(403).json({ error: 'Operator laptop only' });
  res.setHeader('Cache-Control', 'no-store');
  res.json(startup.status());
});
// Try again, after a problem: a deliberate full check. Joins a run under way.
app.post('/api/startup/retry', (req, res) => { startup.retry(); res.json(startup.status()); });
app.post('/api/startup/enter', (req, res) => { startup.enter(); res.json(startup.status()); });
app.get('/projection', (req, res) => page(res, 'projection'));
app.get('/preacher', (req, res) => page(res, 'preacher'));
app.get('/admin', (req, res) => page(res, 'admin'));
app.get('/admin/bibles', (req, res) => res.redirect('/admin/bibles.html'));   // as Operator linked to it before 1.12.3
app.get('/about', (req, res) => page(res, 'about'));

// ── Screen state ──
// What is on screen right now (verse/lyrics, theme, background, font size).
// Sent to every screen that (re)connects, so a projector, phone or OBS source
// that drops out — or a server restart — comes straight back to the same
// picture. Saved to disk; a saved verse older than 30 minutes isn't restored
// at startup (so next week doesn't open on last week's verse).
const STATE_FILE = paths.STATE_FILE;
let screenState = {};
app.locals.screen = () => screenState.screen; // what's on screen now (routes/detect.js: the preacher's cues)
try {
  screenState = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  // after a long break (e.g. the next day) nothing comes back on its own: not the verse, and not a sermon note
  if (!screenState.savedAt || Date.now() - screenState.savedAt > 30 * 60000) { delete screenState.screen; delete screenState.note; }
} catch (e) { screenState = {}; }

const latency = require('./services/latency');
function rememberScreen(payload) {
  switch (payload.action) {
    // the trace id belongs to that one push: a screen that reconnects later must not acknowledge it again
    // New scripture or lyrics end any timed reference overlay (the projection hides it too)
    case 'SHOW_VERSE': case 'SHOW_LYRICS': { const { trace, ...shown } = payload; screenState.screen = shown; delete screenState.overlay; break; }
    // A timed reference is a temporary graphic over the program picture.
    // Keep the underlying verse/lyrics as the real screen state so navigation,
    // reconnects and preacher cues continue from the passage beneath it; the
    // overlay is kept separately with its expiry so every Operator page (and a
    // reconnecting one) shows it only for the time it is really on air.
    case 'SHOW_REFERENCE': {
      if (!(Number(payload.durationMs) > 0)) { const { trace, ...shown } = payload; screenState.screen = shown; delete screenState.overlay; }
      else {
        const { trace, ...shown } = payload;
        screenState.overlay = { ...shown, durationMs: Number(payload.durationMs), shownAt: Date.now() };
      }
      break;
    }
    case 'CLEAR': delete screenState.screen; delete screenState.note; delete screenState.overlay; break;
    case 'APPLY_THEME': screenState.theme = payload; break;
    case 'APPLY_BACKGROUND': screenState.background = payload; break;
    case 'FONT_SIZE': screenState.font = payload; break;
    // sermon notes are their own layer: showing or hiding one never touches the scripture or lyrics
    case 'SHOW_NOTE': screenState.note = { ...payload, shownAt: Date.now() }; break;
    case 'HIDE_NOTE': delete screenState.note; break;
    case 'APPLY_PROFILE': screenState.profile = payload; break;
    default: return;
  }
  screenState.savedAt = Date.now();
  // Written straight away (it's tiny) so even a crash right after a push
  // comes back showing that push
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(screenState)); }
  catch (err) { console.error('[State] save failed:', err.message); }
}

// What the Operator pages show as "note on air": the server's own state, so a
// reloaded or second Operator page agrees with the projection
function noteState() {
  const n = screenState.note;
  if (!n) return null;
  const left = n.durationMs > 0 ? n.durationMs - (Date.now() - n.shownAt) : 0;
  if (n.durationMs > 0 && left <= 500) return null;
  return { note: n.note, durationMs: n.durationMs > 0 ? left : 0 };
}

// The timed reference overlay still on air, with the time it has left (null
// once it has expired). Operator pages use it for "On Screen Now".
function overlayState() {
  const o = screenState.overlay;
  if (!o) return null;
  const left = o.durationMs - (Date.now() - o.shownAt);
  if (left <= 250) return null;
  return { reference: o.reference, title: o.title || '', remainingMs: Math.round(left) };
}

function replayScreen(ws) {
  for (const key of ['profile', 'background', 'theme', 'font']) {
    if (screenState[key]) ws.send(JSON.stringify(screenState[key]));
  }
  // A reconnecting projection must receive an explicit empty state too.
  // Otherwise its browser may retain the last verse locally after another
  // Operator cleared the screen while this connection was away.
  if (screenState.screen) ws.send(JSON.stringify(screenState.screen));
  else ws.send(JSON.stringify({ action: 'CLEAR' }));
  // a note still within its display time comes back for the time it has left
  const n = screenState.note;
  if (n) {
    const left = n.durationMs > 0 ? n.durationMs - (Date.now() - n.shownAt) : 0;
    if (!(n.durationMs > 0) || left > 500) ws.send(JSON.stringify({ action: 'SHOW_NOTE', note: n.note, durationMs: n.durationMs > 0 ? left : 0 }));
  }
  // a reference overlay still on air comes back over the passage for the time it has left
  const o = screenState.overlay, ov = overlayState();
  if (o && ov && ov.remainingMs >= 1000) ws.send(JSON.stringify({ ...o, shownAt: undefined, durationMs: ov.remainingMs }));
}

// ── WebSocket ──
const clients = new Set();

async function handleAudioBridgeMessage(ws, data, isBinary) {
  if (isBinary) {
    const meta = ws.pendingAudioMeta;
    ws.pendingAudioMeta = null;
    if (!meta || !Number.isSafeInteger(meta.sequence) || meta.sampleRate !== 16000) return;
    if (data.length < 1000 || data.length > 640000 || data.length % 2) {
      alertOperator({ action: 'AUDIO_BRIDGE_ERROR', message: 'Audio bridge sent an invalid PCM chunk. Check the selected input and restart the bridge.' });
      return;
    }
    if ((ws.audioQueueDepth || 0) >= 3) {
      alertOperator({ action: 'AUDIO_BRIDGE_ERROR', message: 'The Windows audio link is falling behind transcription. Check the network connection.' });
      return;
    }

    const pcm = Buffer.from(data);
    ws.audioQueueDepth = (ws.audioQueueDepth || 0) + 1;
    ws.audioQueue = (ws.audioQueue || Promise.resolve()).then(async () => {
      if (ws.readyState !== 1) return;
      const result = await require('./routes/transcribe').transcribePcmBuffer(pcm, 16000);
      if (ws.readyState !== 1) return;
      if (result.status !== 200) {
        alertOperator({ action: 'AUDIO_BRIDGE_ERROR', message: result.body.error || 'Remote audio transcription failed.' });
        return;
      }
      if (!result.body.text) return;
      alertOperator({
        action: 'AUDIO_TRANSCRIPT', text: result.body.text,
        provider: result.body.provider, model: result.body.model, language: result.body.language,
        elapsedMs: result.body.elapsedMs, audioDuration: result.body.audioDuration, warning: result.body.warning,
        sequence: meta.sequence, heardAt: meta.heardAt, inputLabel: ws.audioInputLabel || 'Windows audio input',
      });
    }).catch(err => {
      console.error('[Audio Bridge] Transcription queue failed:', err.message);
      alertOperator({ action: 'AUDIO_BRIDGE_ERROR', message: 'Audio bridge transcription failed: ' + err.message });
    }).finally(() => { ws.audioQueueDepth = Math.max(0, (ws.audioQueueDepth || 1) - 1); });
    return;
  }

  if (data.length > 4000) return;
  let msg;
  try { msg = JSON.parse(data); } catch (_) { return; }
  if (msg.action === 'AUDIO_BRIDGE_INFO') {
    ws.audioInputLabel = typeof msg.inputLabel === 'string' ? msg.inputLabel.slice(0, 160) : 'Windows audio input';
    ws.audioSampleRate = Number(msg.sampleRate) || null;
    console.log('[Audio Bridge] Connected:', ws.audioInputLabel, ws.audioSampleRate ? ws.audioSampleRate + ' Hz' : '');
    alertOperator({ action: 'AUDIO_BRIDGE_STATUS', connected: true, inputLabel: ws.audioInputLabel, sampleRate: ws.audioSampleRate });
  } else if (msg.action === 'AUDIO_CHUNK') {
    if (!Number.isSafeInteger(msg.sequence) || msg.sampleRate !== 16000) return;
    // Stamp the chunk as it reaches the Mac, before it waits for Whisper.
    // The operator's stale-cue guard needs queue + provider time included.
    ws.pendingAudioMeta = { sequence: msg.sequence, sampleRate: msg.sampleRate, heardAt: Date.now() };
  } else if (msg.action === 'AUDIO_BRIDGE_STOP') {
    alertOperator({ action: 'AUDIO_BRIDGE_STATUS', connected: false, inputLabel: ws.audioInputLabel || 'Windows audio input' });
    ws.pendingAudioMeta = null;
  }
}

wss.on('connection', (ws, req) => {
  const params = new URL(req.url, 'http://localhost').searchParams;
  const type = params.get('type') || 'unknown';
  if (type === 'audio-bridge' && params.get('token') !== AUDIO_BRIDGE_TOKEN) {
    ws.close(1008, 'Invalid Di.Verse audio bridge token');
    return;
  }
  ws.clientType = type;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  clients.add(ws);
  console.log(`[WS] Client connected: ${type} (total: ${clients.size})`);
  if (type === 'operator') {
    // noteState: the note on the screens as the Operator page should show it (remaining time included)
    ws.send(JSON.stringify({ action: 'STATE', state: screenState, noteState: noteState(), overlayState: overlayState() }));
    ws.send(JSON.stringify({ action: 'SCREENS', count: connectedScreens().length }));
    for (const c of clients) if (c.stale) ws.send(JSON.stringify({ action: 'NOTICE', message: staleMessage(c) }));
    const bridge = [...clients].find(c => c.clientType === 'audio-bridge' && c.readyState === 1 && c.audioInputLabel);
    if (bridge) ws.send(JSON.stringify({ action: 'AUDIO_BRIDGE_STATUS', connected: true, inputLabel: bridge.audioInputLabel, sampleRate: bridge.audioSampleRate }));
  } else if (type === 'audio-bridge') {
    ws.audioQueue = Promise.resolve();
    ws.audioQueueDepth = 0;
    ws.pendingAudioMeta = null;
  } else replayScreen(ws);
  // Every current projection page introduces itself straight away. One that
  // doesn't is an old copy still open (e.g. in vMix): say so, and if vMix is
  // linked, have vMix reload it
  if (type === 'projection') {
    ws.ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    setTimeout(() => {
      if (ws.info || ws.readyState !== 1) return;
      ws.stale = true;
      console.warn(`[Screen] ${ws.ip} is showing an OLD Di.Verse page — refresh it (in vMix: change the input's URL to http://${IP}:${PORT}/projection?overlay=1&v=${VERSION})`);
      alertOperator({ action: 'NOTICE', message: staleMessage(ws) });
      reloadVmixScreens('an old page was found');
    }, parseInt(process.env.DIVERSE_STALE_MS) || 6000).unref();
  }

  // Projection pages (the projector, vMix's Web Browser input) say which
  // browser they run in and report their own errors, so a problem inside
  // vMix shows up in this Terminal and on the Operator page
  ws.on('message', (data, isBinary) => {
    if (type === 'audio-bridge') {
      handleAudioBridgeMessage(ws, data, isBinary);
      return;
    }
    if (type !== 'projection' || isBinary || data.length > 4000) return;
    let msg;
    try { msg = JSON.parse(data); } catch (e) { return; }
    if (msg.action === 'CLIENT_INFO') {
      ws.info = describeScreen(msg, req);
      tellScreens();
      console.log(`[Screen] ${ws.info.where}: ${ws.info.browser}, ${ws.info.size}${ws.info.overlay ? ', overlay' : ''}${ws.info.webgl ? '' : ', no WebGL'}`);
    } else if (msg.action === 'RENDER_ACK' && typeof msg.id === 'string' && msg.id.length <= 40 && Number.isFinite(Number(msg.renderMs))) {
      // end-to-end trace: this screen painted the traced update (id and duration only)
      alertOperator({ action: 'RENDER_ACK', id: msg.id, renderMs: Math.max(0, Math.min(60000, Number(msg.renderMs))), screen: ws.info ? ws.info.where : 'screen' });
    } else if (msg.action === 'CLIENT_ERROR' && typeof msg.message === 'string') {
      const where = ws.info ? `${ws.info.where} (${ws.info.browser})` : 'projection page';
      console.error(`[Screen] Error on ${where}: ${msg.message}`);
      ws.errors = (ws.errors || 0) + 1;
      if (ws.errors <= 3) alertOperator({ action: 'NOTICE', message: `Screen problem on ${where}: ${msg.message.slice(0, 160)}` });
    }
  });

  ws.on('close', () => {
    clients.delete(ws);
    if (type === 'projection') tellScreens();
    if (type === 'audio-bridge') {
      console.log('[Audio Bridge] Disconnected');
      alertOperator({ action: 'AUDIO_BRIDGE_STATUS', connected: false, inputLabel: ws.audioInputLabel || 'Windows audio input' });
    }
    console.log(`[WS] Client disconnected: ${type} (total: ${clients.size})`);
  });

  ws.on('error', (err) => {
    console.error(`[WS] Error on ${type}:`, err.message);
  });
});

// Connections that vanished without closing (Wi-Fi drop, sleeping phone)
// are found and removed every 30 s instead of piling up over a long service
setInterval(() => {
  clients.forEach(ws => {
    if (!ws.isAlive) { clients.delete(ws); return ws.terminate(); }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) {}
  });
}, 30000).unref();

function describeScreen(msg, req) {
  const ua = String(msg.ua || '');
  const chrome = (ua.match(/Chrome\/(\d+)/) || [])[1];
  const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const local = ip === '127.0.0.1' || ip === '::1';
  return {
    where: (/vMix/i.test(ua) ? 'vMix' : msg.overlay ? 'overlay' : 'projector') + (local ? ' on this Mac' : ` at ${ip}`),
    browser: chrome ? `Chrome ${chrome}` : (ua.slice(0, 60) || 'unknown browser'),
    size: `${parseInt(msg.width) || 0}×${parseInt(msg.height) || 0}`,
    overlay: Boolean(msg.overlay),
    webgl: Boolean(msg.webgl),
    chrome: chrome ? parseInt(chrome) : null,
  };
}

function staleMessage(ws) {
  const local = ws.ip === '127.0.0.1' || ws.ip === '::1';
  return `A screen ${local ? 'on this Mac' : 'at ' + ws.ip} is still showing an OLD Di.Verse page (old layouts, "1/6" pages). ` +
    (local ? 'Press Cmd + R in that tab.' : `In vMix, open the Di.Verse input's settings and set its URL to http://${IP}:${PORT}/projection?overlay=1&v=${VERSION}`);
}

// Tell vMix to reload its Di.Verse Web Browser inputs (needs VMIX_URL).
// At most once a minute.
let lastVmixReload = 0;
function reloadVmixScreens(why) {
  const v = require('./services/vmix');
  if (!v.configured() || Date.now() - lastVmixReload < 60000) return;
  lastVmixReload = Date.now();
  v.reloadBrowsers([IP, `:${PORT}`, '/projection']).then(done => {
    if (done.length) console.log(`[vMix] Reloaded ${done.join(', ')} (${why})`);
  }).catch(err => console.error('[vMix] reload failed:', err.message));
}

// The Operator page shows how many screens the audience can see
function tellScreens() { alertOperator({ action: 'SCREENS', count: connectedScreens().length }); }
function connectedScreens() {
  return [...clients].filter(c => c.clientType === 'projection' && c.info).map(c => ({ ...c.info, errors: c.errors || 0 }));
}

const vmix = require('./services/vmix');

// Presentation history (Operator -> History): what went on screen, kept in
// presentation.db; the same verse re-sent for a mode change counts once
let lastHistory = { label: null, at: 0 };
function recordPresentation(p) {
  const label = p.action === 'SHOW_VERSE' && p.verse ? `${p.verse.reference} ${p.verse.translation || ''}`.trim()
    : p.action === 'SHOW_LYRICS' && p.lyrics ? `${p.lyrics.songTitle}${p.lyrics.section ? ' · ' + p.lyrics.section : ''}`
    : p.action === 'SHOW_REFERENCE' ? String(p.reference || '')
    : p.action === 'SHOW_NOTE' && p.note ? `${p.note.kind === 'point' ? (p.note.number ? 'Point ' + p.note.number : 'Point') : p.note.kind === 'title' ? 'Title' : 'Highlight'}: ${p.note.text}`
    : null;
  if (!label || (label === lastHistory.label && Date.now() - lastHistory.at < 5000)) return;
  lastHistory = { label, at: Date.now() };
  const kind = { SHOW_VERSE: 'scripture', SHOW_LYRICS: 'lyrics', SHOW_REFERENCE: 'reference', SHOW_NOTE: 'note' }[p.action];
  const detail = p.action === 'SHOW_VERSE' ? { book: p.verse.book, chapter: p.verse.chapter, verse: p.verse.verse, verseEnd: p.verse.verseEnd, translation: p.verse.translation, displayMode: p.verse.displayMode }
    : p.action === 'SHOW_LYRICS' ? { section: p.lyrics.section, displayMode: p.lyrics.displayMode } : p.action === 'SHOW_NOTE' ? { noteId: p.note.id } : p.action === 'SHOW_REFERENCE' ? { reference: p.reference } : {};
  try { require('./services/presentationDb').recordHistory(kind, label, detail); } catch (e) { console.error('[History]', e.message); }
}

function broadcast(payload) {
  const started = latency.now();
  latency.time('server.broadcast.state', () => rememberScreen(payload));
  if (payload.action === 'SHOW_NOTE' || payload.action === 'HIDE_NOTE' || payload.action === 'CLEAR') alertOperator({ action: 'NOTE_STATE', state: noteState() });
  latency.time('server.broadcast.history', () => recordPresentation(payload));
  vmix.onScreen(payload, message => alertOperator({ action: 'NOTICE', message }), () => screenState);
  const message = JSON.stringify(payload);
  latency.time('server.broadcast.send', () => clients.forEach(client => {
    if (client.readyState === 1 && client.clientType !== 'operator') {
      client.send(message);
    }
  }));
  if (payload.action === 'SHOW_VERSE') latency.record('server.broadcast.toSend', latency.now() - started);
  // Every operator page learns what's on screen, whichever page put it there,
  // so Next / Previous on the Mac continue from a verse PC 2 pushed (and back)
  // Timed reference graphics are overlays, not a change of the underlying
  // passage. Do not reset operator navigation or the preacher's current verse.
  if (['SHOW_VERSE', 'SHOW_LYRICS', 'CLEAR'].includes(payload.action) ||
      (payload.action === 'SHOW_REFERENCE' && !(Number(payload.durationMs) > 0))) {
    alertOperator({ action: 'ON_SCREEN', screen: payload.action === 'CLEAR' ? null : { action: payload.action, verse: payload.verse, lyrics: payload.lyrics, reference: payload.reference } });
  }
  // A timed reference: every Operator page shows it over the passage until it expires
  if (payload.action === 'SHOW_REFERENCE' && Number(payload.durationMs) > 0) alertOperator({ action: 'REFERENCE_OVERLAY', overlay: overlayState() });
}

function alertOperator(payload) {
  const message = JSON.stringify(payload);
  clients.forEach(client => {
    if (client.readyState === 1 && client.clientType === 'operator') {
      client.send(message);
    }
  });
}

// AI translation wording confirmed after the live answer: offer it in the queue
require('./services/bibleDb').events.on('lateVerse', verse => alertOperator({ action: 'LATE_VERSE', verse }));

app.locals.broadcast = broadcast;
// Server phase timings (durations only, in memory), for the operator computer
app.get('/api/latency', (req, res) => {
  if (!isOperator(req)) return res.status(403).json({ error: 'Operator computer only' });
  res.setHeader('Cache-Control', 'no-store');
  res.json(latency.report());
});
app.locals.alertOperator = alertOperator;
app.locals.clients = clients;

// ── Get local IP ──
function getLocalIP() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return 'localhost';
}

// ── Start ──
const PORT = process.env.PORT || 3000;
const IP = getLocalIP();

// Windows Chrome grants microphone access on localhost. This connector uses
// Windows' built-in loopback-only TCP port forwarding to reach the Mac app;
// no separate audio driver or desktop audio utility is required.
app.get('/audio-bridge', (req, res) => {
  if (req.query.token !== AUDIO_BRIDGE_TOKEN) return res.status(403).send('Invalid or expired Di.Verse audio bridge link. Download a fresh connector from the Operator page.');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'views', 'audio-bridge.html'));
});

app.get('/api/audio-bridge/connector.bat', (req, res) => {
  if (!isOperator(req)) return res.status(403).send('Operator laptop only');
  if (!IP || IP === 'localhost') return res.status(503).send('Di.Verse cannot identify its LAN address. Connect the Mac to the church network and restart Di.Verse.');
  const localPort = 49371;
  const bridgeUrl = `http://127.0.0.1:${localPort}/audio-bridge?token=${AUDIO_BRIDGE_TOKEN}`;
  const script = [
    '@echo off',
    'setlocal',
    'title Di.Verse Windows Audio Bridge',
    'echo Setting up a loopback-only link to Di.Verse on the Mac...',
    `netsh interface portproxy delete v4tov4 listenaddress=127.0.0.1 listenport=${localPort} >nul 2>&1`,
    `netsh interface portproxy add v4tov4 listenaddress=127.0.0.1 listenport=${localPort} connectaddress=${IP} connectport=${PORT}`,
    'if errorlevel 1 (',
    '  echo.',
    '  echo Could not create the local link. Run this file again using Run as administrator.',
    '  pause',
    '  exit /b 1',
    ')',
    'echo Link ready. Opening the Di.Verse audio input page...',
    `start "" "${bridgeUrl}"`,
    'echo Keep the browser tab open while the service is running.',
    'endlocal',
    '',
  ].join('\r\n');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="DiVerse-Windows-Audio-Bridge.bat"');
  res.send(script);
});

// The operator may have gone on before the check ended: they hear of a problem there
startup.begin().then(s => { if (s.problem) alertOperator({ action: 'NOTICE', message: s.problem.message + ' Open Settings, then Setup and diagnostics, to check it or restore a backup.' }); });

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n========================================');
  console.log('  Di.Verse — The Word, on cue.   v' + VERSION);
  console.log('========================================\n');
  console.log(`  Operator:   http://localhost:${PORT}/operator`);
  console.log(`  Projection: http://${IP}:${PORT}/projection`);
  console.log(`  Preacher:   http://${IP}:${PORT}/preacher`);
  console.log(`  Admin:      http://localhost:${PORT}/admin`);
  console.log('\n  Share Projection + Preacher URLs with other devices.');
  console.log('========================================\n');

  // Tests and headless runs set DIVERSE_NO_BROWSER so no Chrome tabs pop up
  if (process.env.DIVERSE_NO_BROWSER) return;
  // An Operator tab still open from before reconnects (and reloads itself
  // to this version) within a few seconds; open a new one only if none does
  setTimeout(() => {
    if ([...clients].some(c => c.clientType === 'operator' && c.readyState === 1)) {
      console.log('  Operator page already open in Chrome — it has reconnected.\n');
      return;
    }
    const { exec } = require('child_process');
    const cmd = process.platform === 'darwin'
      ? `open -a "Google Chrome" http://localhost:${PORT}/operator`
      : `start chrome http://localhost:${PORT}/operator`;
    exec(cmd);
  }, 4000);
});