# Di.Verse v1.12.2 — Release Notes

**Status:** release candidate. This file supports the versioned release workflow; it does not mean v1.12.2 has been published.

## Reliability and operator-controlled scripture

- Scripture is looked for while the preacher is still speaking: named verses, quotations and Bible events are prepared mid-sentence.
- A verse given to the church to follow ("turn with me to John 3:16", "the Bible says in …") goes on screen by itself, and "next verse", "previous verse" and "verse 8" move it. Quotations, stories, AI finds, corrections and anything less than certain wait in the queue. **Show named verses automatically**, beside Push, turns this off.
- The search box finds quotations (exact, partial, misspelt), paraphrases and Bible events, offline, with the passage range and how well it matched.
- Typed searches and references always wait for the operator to choose Reference · 10s or Full passage.
- Manual lookup and spoken detection share the selected-edition preparation and stale-response protections.
- Next, Previous and direct verse navigation are serialized so rapid requests land in order, while a newer operator action wins over late responses.
- Recently opened verse text is cached by reference and translation with bounded storage; a late translation response cannot relabel or overwrite newer on-screen scripture.
- Edition requests are tied to the reference that was active when the request was spoken.

## Projection, vMix and recovery

- Projection state is replayed on reconnect, including an explicit CLEAR when no passage is saved, preventing stale local content after a disconnect.
- Screen state, operator queue and overlays have browser regression coverage for reconnects and server restarts.
- Projection compatibility remains guarded for the legacy vMix Chromium environment; the static guard does not replace a physical vMix rehearsal.

## Security, data preservation and packaging

- Groq remains the primary transcription/AI provider. No provider replacement or new paid recurring dependency is introduced.
- The packaged app stores its mutable Bible database, imported translations, settings and screen state outside the application bundle; upgrades must preserve the data folder and existing `.env`.
- Mac installers include Intel x64 and Apple Silicon arm64 Node runtimes; Windows installers include x64.
- Stable CI checks clean installation, dependency security, unit/API tests, 18 Playwright browser suites, Mac/Windows package integrity, packaged Intel Mac launch and packaged Windows launch.

## Hosted validation evidence

The exact-head candidate validation before the v1.12.2 metadata correction is [workflow run 50417210474](https://github.com/AndreOmniBarry/Di.Verse/actions/runs/50417210474):
- Browser regression: 15/15 suites passed, 0 failed, 0 not run.
- Automated tests: 295 passed, 0 failed, 5 skipped (the full owner-library 57-edition check is not available in hosted CI).
- Mac and Windows package build/integrity checks passed; packaged Intel Mac and Windows supervisor route probes passed.
- The run produced v1.12.1-named installers because the package metadata on that earlier head still declared 1.12.1. It is evidence for code/test behaviour, not the final v1.12.2 package.

## Required owner-side acceptance before production

1. Run the catalogue and spoken-edition QA against a read-only copy of the owner's complete imported translation library.
2. Validate live Chrome captions, microphone/mixer audio, Groq transcription, Stop/Start, translation switching and a sustained service-length rehearsal on the actual operator Mac.
3. Validate the church Windows audio bridge, actual vMix CEF/browser input, squeeze layouts, projector and broadcast chain.
4. Confirm the final v1.12.2 exact-head GitHub Actions run and its installer artifacts before deployment.

No production install, existing database, imported translation library or `.env` should be overwritten during upgrade.