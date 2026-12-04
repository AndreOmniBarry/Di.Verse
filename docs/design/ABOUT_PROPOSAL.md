# About page: verified corrections (for approval)

Status: **not applied.** `public/about/index.html` is unchanged. Each fact
below was checked against the code or a primary source on 4 December 2026.
Three items only you can confirm (marked **Owner**). Nothing changes until
you approve.

## Proposed text, card by card

Only the lines marked *changed* differ from the page today.

**Product**

> Di.Verse — Church Media Intelligence **v1.12** *(changed)*
>
> AI-powered scripture and lyric display for live church services.
> Automatic scripture detection, **instant Bible-translation switching**
> *(changed, Owner: wording)*, preacher mobile monitor, and lower-third
> broadcast overlay.

**Technology Stack** (pills)

> **Node.js 22** *(changed)* · **Claude AI (Haiku 4.5)** *(changed)* ·
> **Whisper (Groq or OpenAI)** *(changed)* · **Chrome live captions** *(new)* ·
> **API.Bible** *(new)* · Express · WebSocket · SQLite · Chrome · HTML / CSS / JS

**Compatibility** (pills)

> **macOS 12+ Monterey** *(changed)* · Windows 10+ · Single laptop ·
> Multi-display · Any mixer

**Pilot.** The date has passed, so the card needs new wording from you
(**Owner**). Some options:

- "In live use since 13 July 2026", if the pilot went ahead and Di.Verse is
  now in use;
- "Pilot completed July 2026";
- remove the card.

**Developer.** Unchanged unless you correct the address (**Owner**, see the
evidence table).

**Company, tagline, ©.** Unchanged.

## Evidence

| Fact | Status | Source |
|---|---|---|
| Version 1.12 | Verified | `package.json` `"version": "1.12.0"` on `design/lushly-validation` and on `integration/v1.12.1-rc`; `/api/version` reports the same. The release candidate's branch is called v1.12.1, but its `package.json` still reads 1.12.0. "v1.12" is correct for both. If the release will be published as 1.12.1, the version in `package.json` should be raised in that branch first. |
| Node.js 22 | Verified | The packaged apps bundle the current Node 22 LTS (`scripts/build-apps.js`: `NODE_MAJOR = '22'`, the same on the release candidate). `package.json` allows Node 20 or later when run from source. |
| Claude Haiku 4.5 | Verified | `services/claude.js`: scripture detection uses `claude-haiku-4-5`, with Groq as the fallback when there is no Anthropic key. `services/aiVerse.js` uses the same model. |
| Whisper via Groq or OpenAI | Verified | `routes/transcribe.js`: Groq `whisper-large-v3` when a Groq key is set, otherwise OpenAI `whisper-1` (or as chosen with `TRANSCRIBE_PROVIDER`). |
| Chrome live captions | Verified | The Operator uses Chrome's speech recognition (`webkitSpeechRecognition`) for live captions, with Whisper as the double-check. |
| API.Bible | Verified | `services/apiBible.js`: licensed translations when an API.Bible key is set. |
| Express, WebSocket, SQLite | Verified | `package.json`: `express` 5, `ws` 8. SQLite through Node's built-in `node:sqlite` (`services/sqlite.js`). |
| macOS 12+ | Verified | Node 22 itself runs on macOS 11 or later ([Node.js v22 BUILDING.md](https://github.com/nodejs/node/blob/v22.x/BUILDING.md), Supported platforms). The Operator's live captions, however, need Google Chrome, and Chrome 138 was the last version for macOS 11; from Chrome 139, macOS 12 or later is required ([Chromium announcement](https://groups.google.com/a/chromium.org/g/embedder-dev/c/SiZ-erHY-G0), [MacRumors](https://www.macrumors.com/2025/07/16/google-chrome-138-last-version-support-mac-big-sur/)). On Big Sur, Chrome still runs but no longer gets security updates. |
| Windows 10+ | Verified, with a note | Node 22 supports Windows 10 or later ([BUILDING.md](https://github.com/nodejs/node/blob/v22.x/BUILDING.md)). Chrome still supports Windows 10; Google has committed to October 2028 for enterprises on Microsoft's extended security updates, and no end date is announced for other users ([Chrome Enterprise community](https://support.google.com/chrome/a/thread/332420301/support-for-chrome-and-windows-10-update)). Windows 10 itself left Microsoft's standard support in October 2025. |
| Single laptop, Multi-display, Any mixer | Reasonable | Everything runs on one laptop. The projection page goes full screen on a second display, or into any mixer that takes a browser source or a screen input. The automatic squeeze and camera features are vMix only. Wording unchanged. |
| Pilot, 13 July 2026 | **Owner** | The date has passed. Only you know the outcome. |
| Developer e-mail | **Owner** | Shown as `courageaganwonyi@…`, under the name "Aganmwonyi-Barry" (an extra "m"). It may be correct as it is; please confirm. |
| "real-time translation" | **Owner** | The feature switches Bible translations; the current wording could be read as translating speech. The proposed wording is a suggestion. |

## Not affected

- **Lushly.** It is the approved design-system name. The About page does not
  name the design system, and this proposal adds nothing about it.
- **Component names.** The working names (Nave, Vellum, Glass, Accent,
  Status Aperture) remain internal and pending your approval. They appear in
  no user-facing text.

On approval, the text above is applied to `public/about/index.html` in one
commit, with the `lushly-pages` test updated to check the new version and
Node.js lines.
