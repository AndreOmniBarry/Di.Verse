# About page: verified corrections (for approval)

Status: **not applied.** `public/about/index.html` is unchanged. Facts about
Di.Verse itself were checked against the code. Platform facts (Chrome,
macOS, Windows, Node.js) were checked on 4–5 December 2026 against the
vendors' own documents where this environment could reach them, and
otherwise against dated reporting of those announcements (see the evidence
table). Apple's and Microsoft's pages could not be opened from here; Apple's
security-content pages are cited by their addresses as found in search
results. Both rows should be re-checked on the vendors' pages before
publishing. Revised on 5 December 2026: the macOS row no longer says macOS 13
and 14 are "no longer patched" (Sonoma received 14.8.9 on 6 August 2026), and
it separates the Chrome compatibility minimum from the recommended baseline.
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

**Compatibility.** *Changed.* The card separates two different things: the
oldest system Di.Verse can technically run on, and the baseline we recommend
for security.

> **Runs on:** macOS 13 Ventura or later · Windows 10 (22H2) or later ·
> Single laptop · Multi-display · Any mixer
>
> **Recommended:** macOS 15 Sequoia or later, or Windows 11: systems in
> their makers' current security-update rounds. Windows 10 only while
> enrolled in Extended Security Updates.

If the card has to stay as single pills, the shortest accurate form is:

> macOS 13+ (15+ recommended) · Windows 11 (Windows 10 with ESU)

*Why two lines.* **macOS 13 is a compatibility minimum**, set by Google
Chrome (the Operator's live captions need it): Chrome 151 and later require
macOS 13. It says nothing about security. **macOS 15 is a recommendation**,
based on which versions appear in Apple's recent security releases. Apple
does not publish end-of-support dates for macOS, so the card claims none.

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
| Runs on macOS 13 or later (compatibility minimum) | Verified (Google, via reporting) | The limit is Chrome, not Di.Verse: Node 22 runs on macOS 11 or later ([Node.js v22 BUILDING.md](https://github.com/nodejs/node/blob/v22.x/BUILDING.md)), but the Operator's live captions need Google Chrome. Chrome 150 was the last version for macOS 12; Chrome 151 (stable 28 July 2026) requires macOS 13 Ventura or later ([PiunikaWeb](https://piunikaweb.com/2026/07/01/chrome-151-rolling-out-end-of-support-macos-monterey/), [iClarified](https://www.iclarified.com/99600/google-chrome-to-end-support-for-macos-12-monterey), [Jetstream](https://jetstream.blog/en/chrome-sunsetting-macos-12-20260728/)). On macOS 12, Chrome 150 still runs but gets no more updates. My earlier "macOS 12+" was based on the Chrome 139 change and is superseded. |
| Recommended: macOS 15 or later (security baseline) | Verified (Apple security releases, partly via reporting) | Apple publishes no end-of-support dates, so this is a recommendation, not a support claim. **What Apple has released:** macOS 15 Sequoia is in every 2026 security round we found, including those after macOS 27 shipped on 14 September 2026: 15.8 (14 September), 15.8.1 (28 September), 15.8.2 (26 October) and 15.8.3 (9 November), alongside macOS 26 Tahoe and macOS 27 ([Apple security releases](https://support.apple.com/en-us/100100); [The IT Guys Fix](https://theitguysfix.com/2026/09/28/apple-macos-27-0-1-tahoe-26-7-1-sequoia-15-8-1-security-update/)). **macOS 14 Sonoma** received security update 14.8.9 on 6 August 2026 ([Apple, About the security content of macOS Sonoma 14.8.9](https://support.apple.com/en-ng/148172); [APPLE-SA-08-06-2026-3](https://seclists.org/fulldisclosure/2026/Aug/36)). It was not included in the 14 September round ([Mac Observer](https://www.macobserver.com/news/macos-sonoma-left-out-apple-september-14-security-updates/)), nor, as far as we found, in the October and November rounds; Apple has not said whether more Sonoma updates will follow. **macOS 13 Ventura**: the most recent security release we found is 13.7.8, on 20 August 2025 ([Apple, 124929](https://support.apple.com/124929)). Apple has also stated that older macOS versions do not receive every security fix, only the latest does ([AppleInsider](https://appleinsider.com/articles/22/10/27/apple-confirms-older-operating-system-patches-arent-as-comprehensive-as-latest-updates)). So: macOS 13 meets the compatibility minimum but has had no security release found for over a year; macOS 14 had one in August 2026 but is absent from the later rounds; macOS 15, 26 and 27 are in the current rounds. **Note for the workstation:** macOS 27 needs Apple silicon, so an Intel Mac's newest macOS is 26 Tahoe, which is in the current rounds. |
| Runs on Windows 10 (22H2) or later | Verified | Node 22 supports Windows 10 or later ([BUILDING.md](https://github.com/nodejs/node/blob/v22.x/BUILDING.md)). Chrome still runs and updates on Windows 10: Google has committed to October 2028 for organisations on Microsoft's Extended Security Updates, with no announced end for others ([Chrome Enterprise community](https://support.google.com/chrome/a/thread/332420301/support-for-chrome-and-windows-10-update)). |
| Windows 10 needs ESU to stay secure | Verified (Microsoft, via reporting) | Windows 10 support ended on 14 October 2025; since then it gets security updates only through Extended Security Updates. Microsoft extended the free consumer ESU from 13 October 2026 to 12 October 2027 ([BleepingComputer, June 2026](https://bleepingcomputer.com/news/microsoft/microsoft-quietly-extends-free-windows-10-esu-support-to-october-2027), [Help Net Security](https://www.helpnetsecurity.com/2026/06/26/microsoft-windows-10-free-security-updates-esu-program/)). Paid commercial ESU runs to 10 October 2028 ([TechRepublic](https://www.techrepublic.com/article/news-windows-10-esu-cheat-sheet/)). A Windows 10 PC not enrolled in ESU is unpatched. |
| Node.js 22 itself | Note, no change proposed | Node 22 is in maintenance LTS, with security fixes until 30 April 2027 ([Node.js release schedule](https://github.com/nodejs/Release/blob/main/schedule.json)). The About line stays correct. Moving the packaged apps to Node 24 or Node 26 is a separate decision, prepared in `docs/engineering/NODE_RUNTIME_DECISION.md`. Either would raise the packaged app's own minimum to macOS 13.5. |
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
