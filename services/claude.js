const Anthropic = require('@anthropic-ai/sdk');

const OpenAI = require('openai');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
// Each provider request is bounded and not retried by the SDK (its defaults
// are 10 minutes and 2 retries): live detection must give up and fail closed
// rather than hold a sentence for minutes. routes/detect.js also bounds the
// whole AI layer.
const AI_REQUEST_MS = 12000;

// Primary detection provider: Groq (OpenAI-compatible). Claude is an optional
// fallback only when Groq is unavailable or its request fails.
const keys = require('./keys');
const groqClients = new Map(); // one per key (backup keys: see services/keys.js)
let groqDetectModel = null;
let groqNoReasoningEffort = false;
function groq(key) {
  if (!groqClients.has(key)) groqClients.set(key, new OpenAI({ apiKey: key, baseURL: process.env.NODE_ENV === 'test' && process.env.GROQ_DETECT_BASE_URL ? process.env.GROQ_DETECT_BASE_URL : 'https://api.groq.com/openai/v1' }));
  return groqClients.get(key);
}
async function pickGroqDetectModel(timeoutMs = AI_REQUEST_MS) {
  if (process.env.GROQ_DETECT_MODEL) return process.env.GROQ_DETECT_MODEL;
  if (groqDetectModel) return groqDetectModel;
  const ids = ((await keys.withKey('GROQ_API_KEY', key => groq(key).models.list({ timeout: Math.max(250, Math.min(AI_REQUEST_MS, timeoutMs)), maxRetries: 0 }))).data || []).map(m => m.id);
  const prefs = ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'];
  groqDetectModel = prefs.find(p => ids.includes(p)) || ids.find(id => !/whisper|guard|tts|embed|compound/i.test(id));
  if (!groqDetectModel) throw new Error('no usable Groq chat model — set GROQ_DETECT_MODEL');
  console.log('[Detect] Groq model:', groqDetectModel);
  return groqDetectModel;
}

// Pull the JSON object out of a reply even if the model wrapped it in prose
function extractJSON(raw) {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON in model reply: ' + raw.slice(0, 120));
  return JSON.parse(raw.slice(start, end + 1));
}

// Operator-facing reason for a failed Claude call (the old code logged it and
// returned "none", so a dead key looked exactly like "no verse spoken")
function describeError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'Anthropic API key is invalid or revoked — update ANTHROPIC_API_KEY in .env';
  if (err instanceof Anthropic.PermissionDeniedError) return 'Anthropic API key lacks permission for this model';
  if (err instanceof Anthropic.RateLimitError) return 'Anthropic rate limit or spend limit reached — check console.anthropic.com billing';
  if (err instanceof Anthropic.APIConnectionError) return 'Cannot reach Anthropic — check internet connection';
  if (err instanceof Anthropic.APIError) return 'Anthropic error ' + err.status + ': ' + err.message;
  return err.message;
}

// ── System prompt for scripture detection ──
const DETECTION_SYSTEM = `You are Di.Verse, a scripture detection engine inside a live church service.
Analyse sermon transcription text and detect ONLY these things:

1. Explicit scripture references — book + chapter + verse clearly stated in any natural form:
   "John 3:16", "John chapter 3 verse 16", "John 3 and 16", "Romans 8 verse 28".
   Confidence must be 0.9 or higher ONLY if the book, chapter, and verse are all unambiguous.

2. Implicit references — the preacher quotes, paraphrases or clearly alludes to a SPECIFIC verse
   or passage without naming it: "the Lord is my shepherd", "God so loved the world", "I can do
   all things through Christ", "when Peter walked on the water", "the woman with the issue of
   blood", "they that wait upon the Lord shall renew their strength". Wording from any translation
   or in the preacher's own words counts, and so does a well-known story told in summary (give
   its key verse). Return up to 3 candidates ranked by confidence (0.5–0.95); they are shown to
   the operator as suggestions to confirm, never displayed automatically. Do NOT suggest from
   generic religious vocabulary alone (grace, faith, love, blessing): there must be a specific
   verse or event you can name.

3. Translation requests — preacher asks for a specific Bible translation by name
   ("in the Amplified", "Message Bible", "Passion Translation", "King James").

SUPPORTED TRANSLATIONS: KJV (default), NKJV, AMP, AMPC, TPT, MSG, GNT, TLB, NIV, ESV, NLT,
NASB, CSB, CEV, NCV, HCSB, ASV, WEB and all others. Default to KJV when no translation is mentioned.

SPEECH-TO-TEXT MISHEARS BIBLE WORDS. Read through it: "sold" / "souled" may be "sowed", "wasp" /
"wast" may be "waxed", "yeah" may be "yea" or "ye", "thy" may come out as "thigh", "hath" as "half",
"begat" as "begged", names get respelled (Isaac as "Isaach", Elijah as "a lie Jah"). Preachers also
repeat phrases while they preach ("Isaac sowed in that land, Isaac sowed in that land") — repetition
is normal sermon speech, not garbage.

CRITICAL — TEXT QUALITY GATE:
- The transcription you receive may contain transcription errors, repeated words, fragments,
  or garbled noise from imperfect speech-to-text. If the text is incoherent, repetitive nonsense,
  a counting sequence, or does not form a real spoken sentence, return { "type": "none" } immediately.
  Do NOT attempt to extract a scripture reference from garbled or repetitive text.
- Never increase confidence above 0.6 if the surrounding sentence context is unclear or broken.

RULES — NO EXCEPTIONS:
- Return ONLY valid JSON. No prose. No markdown. No explanation.
- NEVER invent or fabricate a scripture reference.
- If uncertain whether scripture is being cited, return { "type": "none" }.
- Report ONLY scripture in NEW TRANSCRIPTION. RECENT CONTEXT is earlier speech that was already
  handled — use it to understand what is being said, never report a verse that is only in the context.
- A missed verse is always better than a wrong one. A hallucinated verse is the worst possible
  outcome and must never happen.
- For implicit matches: return at most 3 ranked candidates with confidence of at least 0.5,
  and set type "implicit". Never auto-select.
- Detection must work in English, Yoruba, and Nigerian Pidgin.
- Whisper speech-to-text may mishear numbers. "ten" may mean "sixteen", "to" may mean "two",
  "for" may mean "four". Use biblical context to correct obvious number errors, but only when
  the rest of the sentence is coherent enough to trust.
- Common mishearing: "John 3 ten" likely means "John 3:16" if context is otherwise clean.
  Do not apply this correction to garbled or fragmentary text.

JSON SCHEMA — always return exactly this structure:
{
  "type": "explicit" | "implicit" | "translation_change" | "none",
  "reference": { "book": string, "chapter": number, "verse": number, "verse_end": number (only for a range like "verses 28 to 30", else omit), "translation": string },
  "candidates": [ { "book": string, "chapter": number, "verse": number, "confidence": number, "snippet": string } ],
  "new_translation": string,
  "confidence": number,
  "raw_quote": string
}`;

// ── Detect scripture from transcription ──
async function detectScripture(transcriptionChunk, recentContext = '', activeTranslation = 'KJV', hints = [], options = {}) {
  // Pre-filter: skip Claude call entirely on obviously garbled input — saves time and avoids false positives
  if (isGarbledText(transcriptionChunk)) {
    return { type: 'none' };
  }

  const userMessage = `ACTIVE TRANSLATION: ${activeTranslation}
RECENT CONTEXT: ${recentContext}
NEW TRANSCRIPTION: ${transcriptionChunk}
${hints.length ? `\nLOCAL WORD SEARCH — KJV verses sharing the most telling words with what was said (a hint, not an answer; use one only if it really is what the preacher is quoting, paraphrasing or describing):\n${hints.join('\n')}\n` : ''}
Analyse and return JSON only.`;

  const hasClaude = Boolean(process.env.ANTHROPIC_API_KEY);
  const hasGroq = Boolean(process.env.GROQ_API_KEY);
  if (!hasClaude && !hasGroq) return { type: 'none' }; // parser-only mode; explicit references still work

  // Share the route's total AI deadline between providers. If both keys are
  // configured, Groq gets the first half and Claude gets only the remaining
  // budget; a 12-second Groq timeout must not leave the fallback with 3 seconds
  // before the route's 15-second fail-closed deadline.
  const requestedBudget = Number(options.timeoutMs);
  const budgetMs = Number.isFinite(requestedBudget) && requestedBudget > 0
    ? Math.max(500, Math.min(AI_REQUEST_MS, requestedBudget))
    : AI_REQUEST_MS;
  const overallDeadline = Date.now() + budgetMs;
  // Reserve up to 2.5 seconds for the fallback. Groq remains first, but
  // model discovery and the primary completion must not consume Claude's
  // entire opportunity to recover before the route's fail-closed deadline.
  const groqDeadline = hasClaude && hasGroq
    ? Date.now() + Math.max(500, budgetMs - 2500)
    : overallDeadline;
  const remaining = deadline => Math.max(0, Math.min(AI_REQUEST_MS, deadline - Date.now()));
  const assertBudget = (ms, provider) => {
    if (ms < 250) throw new Error(provider + ' detection budget exhausted');
    return ms;
  };

  // Groq is the primary detection provider. Claude is retained as an
  // optional fallback only when Groq is unavailable or its request fails.
  let groqError = null;
  if (hasGroq) {
    try {
      // Model discovery is part of Groq's allocated time, but may not consume
      // the whole allocation before the actual chat completion is attempted.
      const model = await pickGroqDetectModel(Math.min(3000, assertBudget(remaining(groqDeadline), 'Groq')));
      // gpt-oss / qwen models "think" before answering: give them room, and ask
      // gpt-oss for brief thinking so detection stays quick
      const request = {
        model,
        temperature: 0,
        max_tokens: 2048,
        messages: [{ role: 'system', content: DETECTION_SYSTEM }, { role: 'user', content: userMessage }],
        ...(/gpt-oss/.test(model) && !groqNoReasoningEffort ? { reasoning_effort: 'low' } : {}),
      };
      let res;
      try {
        res = await keys.withKey('GROQ_API_KEY', key => groq(key).chat.completions.create(request, { maxRetries: 0, timeout: assertBudget(remaining(groqDeadline), 'Groq') }));
      } catch (err) {
        if (err.status !== 400 || !request.reasoning_effort) throw err;
        groqNoReasoningEffort = true; // this model doesn't take the setting
        delete request.reasoning_effort;
        res = await keys.withKey('GROQ_API_KEY', key => groq(key).chat.completions.create(request, { maxRetries: 0, timeout: assertBudget(remaining(groqDeadline), 'Groq retry') }));
      }
      const content = (res.choices[0].message.content || '').trim();
      // An empty or prose reply means "nothing to report", not an outage.
      // Do not ask a second model to reinterpret an otherwise successful
      // primary response: that would make normal detection less predictable.
      let parsed;
      try { parsed = extractJSON(content); } catch (e) {
        console.log('[Groq Detection] no JSON in reply, treating as none:', content.slice(0, 120));
        parsed = { type: 'none' };
      }
      return screen(parsed);
    } catch (err) {
      console.error('[Groq Detection Error]', err.status || '', err.message);
      groqError = err.status === 429
        ? 'Groq free-tier limit reached for detection'
        : (err.status === 401 || err.status === 403)
          ? 'Groq API key is invalid or lacks permission'
          : 'Groq detection failed: ' + err.message;
      if (!hasClaude) return { type: 'none', error: groqError };
    }
  }

  // Claude is a compatibility fallback, not the first-choice AI path.
  if (hasClaude) {
    try {
      const response = await client.messages.create({
        model: 'claude-haiku-4-5',
        max_tokens: 512,
        system: DETECTION_SYSTEM,
        messages: [{ role: 'user', content: userMessage }]
      }, { timeout: assertBudget(remaining(overallDeadline), 'Claude fallback'), maxRetries: 0 });
      const result = screen(extractJSON(response.content[0].text));
      return groqError
        ? { ...result, warning: groqError + ' — using Claude as the detection fallback' }
        : result;
    } catch (err) {
      console.error('[Claude Detection Error]', err.message);
      const claudeError = describeError(err);
      return { type: 'none', error: groqError ? groqError + '; Claude fallback failed: ' + claudeError : claudeError };
    }
  }

  return { type: 'none', error: groqError || undefined };
}

// Safety net: discard explicit detections with suspiciously low confidence
function screen(parsed) {
  if (parsed.type === 'explicit' && (parsed.confidence || 0) < 0.7) return { type: 'none' };
  return parsed;
}

// Quick heuristic check before even calling Claude — catches counting loops, repeated words
function isGarbledText(text) {
  if (!text || text.trim().length < 3) return true;

  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return false; // too short to judge, let Claude decide

  // Counting sequence detection (e.g. "1, 2, 3, 4, 5...")
  const numberCount = words.filter(w => /^\d+[,.]?$/.test(w)).length;
  if (numberCount > words.length * 0.5) return true;

  // The same word over and over (not a preacher repeating a phrase, which is normal)
  const uniqueRatio = new Set(words.map(w => w.toLowerCase())).size / words.length;
  if (words.length > 10 && uniqueRatio < 0.2) return true;

  return false;
}

module.exports = { detectScripture };
