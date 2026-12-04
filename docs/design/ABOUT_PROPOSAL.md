# About page: proposed corrections (for approval)

Status: **proposal only. `public/about/index.html` has not been changed.**
Each line below shows the current text, the proposed text, and the evidence
in the code. Approve, change or reject each line, and the approved text will
be applied in one commit.

## Corrections

| # | Where | Current | Proposed | Evidence |
|---|---|---|---|---|
| 1 | Product, version | v1.0 | **v1.12** | `package.json` version 1.12.0; the integration release candidate is v1.12.1 |
| 2 | Technology stack | Node.js v20 | **Node.js 22** | The Mac and Windows apps bundle Node 22 LTS (`scripts/build-apps.js`, `NODE_MAJOR = '22'`) |
| 3 | Technology stack | Claude AI (Haiku) | **Claude AI (Haiku 4.5)** | `services/claude.js` and `services/aiVerse.js`: `claude-haiku-4-5` |
| 4 | Technology stack | Whisper (OpenAI) | **Whisper (Groq or OpenAI)** | `routes/transcribe.js`: Groq `whisper-large-v3`, or OpenAI `whisper-1` |
| 5 | Technology stack | *(not listed)* | Add **Chrome live captions** | Captions come from Chrome's speech recognition, with Whisper as the double-check |
| 6 | Technology stack | *(not listed)* | Add **API.Bible** (licensed translations) | `services/apiBible.js` |

Two further options:

- **Groq and Gemini.** Both are also used: Groq as the free fallback for
  scripture detection, and Gemini in the beta cross-check for translations
  without licensed text. I suggest leaving them off the About page, since that
  path is marked beta. Your call.
- **A version that cannot go stale.** Instead of typing "v1.12", the page
  could show the running version from `/api/version`, as the Operator's
  command bar already does. That is a small code change, so it needs your
  approval separately.

## Lines that need your decision

| # | Current text | Why it is flagged | Suggestion |
|---|---|---|---|
| 7 | Pilot: **July 13, 2026**, "Live service pilot. Running alongside Bible Show as fallback." | The date has passed. | Replace it with the current status (for example "In live use since July 2026"), or remove the Pilot card. Wording is yours. |
| 8 | "…real-time translation…" in the product description | Could be read as translating speech into another language. The feature switches between Bible translations. | "instant Bible-translation switching" |
| 9 | Compatibility: **macOS 11+ Big Sur** | Node 22 supports macOS 11. As far as I know, current Google Chrome no longer updates on macOS 11 (Chrome 138 was the last version), and the Operator relies on Chrome for captions. **I have not confirmed this**: please check it before the line changes. | "macOS 12+ (Monterey)", once confirmed |
| 10 | Developer e-mail **courageaganwonyi@…** under the name **Aganmwonyi-Barry** | The spelling differs ("aganwonyi" against "Aganmwonyi"). This may be the real address. | Confirm the address. Unchanged until you do. |

## Not changed

- **Lushly.** It is the approved design-system name. The About page does not
  name the design system, and nothing here adds it.
- **Component names.** The working names (Nave, Vellum, Glass, Accent,
  Status Aperture) stay internal and pending your approval. They do not
  appear in any user-facing text.
- **Unchanged text.** The Company card, the tagline "The Word, on cue." and
  the © line.
