# About page: verified corrections (for approval)

Status: **not applied.** `public/about/index.html` is unchanged. Facts about
Di.Verse itself were checked against the code. Platform facts (Chrome,
macOS, Windows, Node.js) were checked on 4 December 2026 against the vendors'
own documents where this environment could reach them, and otherwise against
dated reporting of those announcements (see the evidence table).
Apple's and Microsoft's support pages were not reachable from here, so those
two rows should be re-checked on the vendors' pages before publishing.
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

**Compatibility.** *Changed.* The card is split into what runs and what is
recommended.

> **Runs on:** macOS 13 Ventura or later · Windows 10 (22H2) or later ·
> Single laptop · Multi-display · Any mixer
>
> **Recommended:** a system that still gets security updates: macOS 15
> Sequoia or later (the latest macOS gets every fix), or Windows 11.
> Windows 10 only while enrolled in Extended Security Updates.

If the card has to stay as single pills, the shortest accurate form is:

> macOS 13+ (15+ recommended) · Windows 11 (Windows 10 with ESU)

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
| Runs on macOS 13 or later | Verified (Google, via reporting) | The limit is Chrome, not Di.Verse: Node 22 runs on macOS 11 or later ([Node.js v22 BUILDING.md](https://github.com/nodejs/node/blob/v22.x/BUILDING.md)), but the Operator's live captions need Google Chrome. Chrome 150 was the last version for macOS 12; Chrome 151 (stable 28 July 2026) requires macOS 13 Ventura or later ([PiunikaWeb](https://piunikaweb.com/2026/07/01/chrome-151-rolling-out-end-of-support-macos-monterey/), [iClarified](https://www.iclarified.com/99600/google-chrome-to-end-support-for-macos-12-monterey), [Jetstream](https://jetstream.blog/en/chrome-sunsetting-macos-12-20260728/)). On macOS 12, Chrome 150 still runs but gets no more updates. My earlier "macOS 12+" was based on the Chrome 139 change and is superseded. |
| Recommended: macOS 15 or later | Verified (Apple releases, via reporting) | Apple publishes no end-of-support dates. Its security releases in 2026 cover macOS 27, Tahoe 26 and Sequoia 15 ([9to5Mac, Aug 2026](https://9to5mac.com/2026/08/06/apple-releases-security-updates-to-macos-tahoe-sequoia-and-sonoma/), [Eclectic Light, May 2026](https://eclecticlight.co/2026/05/11/apple-has-released-macos-tahoe-26-5-and-security-updates-15-7-6-and-14-8-6/), [Apple security releases](https://support.apple.com/en-us/100100)). Sonoma 14's last update was 14.8.9 on 6 August 2026, before macOS 27 shipped on 14 September 2026 ([Macworld](https://www.macworld.com/article/3139330/macos-27-mac-features-siri-apple-intelligence-release-date-compatibility.html)). Ventura 13's last was 13.7.8 in August 2025. Apple has stated that not every known security issue is fixed in older macOS versions, only in the latest ([AppleInsider](https://appleinsider.com/articles/22/10/27/apple-confirms-older-operating-system-patches-arent-as-comprehensive-as-latest-updates)). So macOS 13 and 14 run Di.Verse but are no longer patched; macOS 15 and 26 are patched; macOS 27 gets every fix. **Note for the workstation:** macOS 27 needs Apple silicon, so an Intel Mac stops at Tahoe 26, which is still patched for now. |
| Runs on Windows 10 (22H2) or later | Verified | Node 22 supports Windows 10 or later ([BUILDING.md](https://github.com/nodejs/node/blob/v22.x/BUILDING.md)). Chrome still runs and updates on Windows 10: Google has committed to October 2028 for organisations on Microsoft's Extended Security Updates, with no announced end for others ([Chrome Enterprise community](https://support.google.com/chrome/a/thread/332420301/support-for-chrome-and-windows-10-update)). |
| Windows 10 needs ESU to stay secure | Verified (Microsoft, via reporting) | Windows 10 support ended on 14 October 2025; since then it gets security updates only through Extended Security Updates. Microsoft extended the free consumer ESU from 13 October 2026 to 12 October 2027 ([BleepingComputer, June 2026](https://bleepingcomputer.com/news/microsoft/microsoft-quietly-extends-free-windows-10-esu-support-to-october-2027), [Help Net Security](https://www.helpnetsecurity.com/2026/06/26/microsoft-windows-10-free-security-updates-esu-program/)). Paid commercial ESU runs to 10 October 2028 ([TechRepublic](https://www.techrepublic.com/article/news-windows-10-esu-cheat-sheet/)). A Windows 10 PC not enrolled in ESU is unpatched. |
| Node.js 22 itself | Note, no change proposed | Node 22 is in maintenance LTS, with security fixes until 30 April 2027 ([Node.js release schedule](https://github.com/nodejs/Release/blob/main/schedule.json): v22 end 2027-04-30, v24 end 2028-04-30). The About line stays correct, but the packaged apps should move to Node 24 LTS before then. That is a separate engineering decision, not part of this proposal. |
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
