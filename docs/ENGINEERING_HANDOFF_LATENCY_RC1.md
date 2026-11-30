# Di.Verse v1.12.0 RC1 — parallel engineering handoff

Base: `integration/v1.12.0-rc1`. Work in focused branches; no merge to main, no independent merge/close of PR #21, no installer release, and no modification/deployment of the live v1.11.1 installation.

## Track A — ChatGPT latency instrumentation and focused fix
Profile the startup and caption-to-projection paths in both the live v1.11.1 reference code and RC1 candidate, but implement only on a dedicated branch based on RC1. Use monotonic timing and log durations/phase labels only. Do not log audio, transcripts, scripture/reference strings, device labels, API keys, or raw payloads. Avoid persistent telemetry unless separately approved; initially local console/in-memory summaries only.

Measure: Start click→getUserMedia resolved; stream→AudioContext created; config fetch; worklet module ready; AudioWorkletNode graph connected; first worklet heartbeat; SpeechRecognition onstart; first caption event; detect HTTP round trip; detection-handler duration; push HTTP round trip; projection render/ack if a reliable existing acknowledgement can be instrumented. Report repeated-run median/p95. Distinguish caption path from Whisper path and do not use Whisper timing as a proxy for caption-path latency.

Likely setup serialization: current RC1 candidate operator code serializes getUserMedia, device enumeration, AudioContext, worklet module and /api/transcribe/config. Parallelize independent work (config fetch with stream/worklet setup; background device refresh) and avoid unnecessary waits, while retaining clear readiness state and safe cleanup. Treat these as hypotheses until timings establish the dominant stage.

Acceptance: no regressions in reference parsing/validation, queue/duplicate suppression, confidence threshold/auto-push, screen-change holdback, translation provenance/licensing or projection safety. The operator must distinguish stream acquired, capture graph active and caption engine readiness. No tests should require actual API credentials.

## Track B — Claude Code: operator workflow and hardware validation
Inspect:
- public/operator/index.html (startListening/stopListening, SpeechRecognition startup/restart, Whisper second-listen path, detectScripture, handleDetection, pushVerse)
- public/worklets/pcm-processor.js (chunking, silence/minimum chunk thresholds and event timing)
- services/routes and handlers for /api/detect, /api/transcribe/config, /api/transcribe, /api/push and projection WebSocket/render state
- tests and browser harness around listening lifecycle, second Whisper listen, captions and push
- issue #22 and the open RC1 PR/review notes

Hardware validation (real Mac, Chrome, actual mic/USB interface or mixer line input, and a projection/browser surface): cold and warm Start; repeated Stop/Start; system-default mic; custom audio-input path; Chrome captions healthy/unavailable; Whisper primary fallback; Whisper double-check/focus second-listen; permission denial; device unplug; input switching; slow network; projected verse under operator push; prolonged listening/watchdog recovery. Record timing distributions and outcome codes only; do not retain sermon content or audio.

Acceptance: repeated starts are stable and explainable; caption-path scripture auto-push latency is measured separately and is not blocked by queued Whisper work; second-listen requests execute exactly once and safely; delayed detection cannot overwrite a newer screen; no duplicate scripture; no unverified or low-confidence auto-push; authorized translation text only; projection remains responsive; no key or transcript leaks in logs.

## Listening browser test — unresolved
Do not declare fixed without the latest test output. Reproduce and isolate the second-Whisper-listen/focus path: trigger listenAgain while the recent chunk is unsent, enqueue it through transcribeChain, verify session cancellation/stale-session guards, ensure a single focused detect invocation and that duplicate/cue guards remain intact. Preserve the test's existing accuracy expectations. If diagnostics are not available, request them rather than guess or weakening the test.

## Explicit no-touch boundaries
- Do not alter db/bible.db, packaged/user Bible databases, or translation-import/archive/library files.
- Do not rewrite licensed-translation guards or relabel AI output as publisher translation.
- Do not change auto-push confidence threshold, duplicate/holdback guards, scripture validation or queue-first behavior merely to improve timing.
- Do not touch installed v1.11.1, main, PR #21's merge/close state, release workflows/installers, or release tags.
- Keep changes limited to latency instrumentation, the demonstrated bottleneck fix, tests and this handoff.
