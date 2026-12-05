# P1: projection latency and confirmation

Branch `claude/critical-reliability-v1.12.1`.

## Instrumentation

The render trace from `claude/projection-quality-v1.12.1` is already in the release-candidate base (`691d653`). It covers the push start, the HTTP response and each screen's receive → paint time (two animation frames), plus the Operator receiving the acknowledgement (`e2e.pushToPainted`, `e2e.screenPaint`).

The server's own share was missing, so I added it. It is held in memory as durations only, and readable from the operator computer at `GET /api/latency`:

| Phase | What it covers |
|---|---|
| `server.push.route` | `POST /api/push` start → response |
| `server.broadcast.toSend` | broadcast start → WebSocket send done |
| `server.broadcast.state` | state-file write (`rememberScreen`) |
| `server.broadcast.history` | presentation-history insert and trim (SQLite) |
| `server.broadcast.send` | send to all screens |

## Measured: does persistence block the display path?

Measured on this container: 100 verse pushes through the real route, with a real projection page connected.

| Phase | Median | p95 | Max |
|---|---|---|---|
| state-file write | 0.42 ms | 0.55 ms | 0.66 ms |
| history insert and trim | 0.71 ms | 0.90 ms | 6.7 ms |
| send to screens | 0.12 ms | 0.16 ms | 0.48 ms |
| route start → send | 1.27 ms | 1.63 ms | 7.6 ms |
| whole push route | 1.67 ms | 2.16 ms | 8.6 ms |
| Operator HTTP round trip | 3.5 ms | 4.4 ms | 19 ms |

The synchronous persistence in front of the send costs about 1 ms (max about 7 ms). That is **not a demonstrated bottleneck**. Moving it after the send would save about a millisecond and open a crash window in which a restart could forget the latest push. Per the spec ("quantify it first and move it only with consistency and recovery behaviour covered"), it is left as it is. vMix work is already asynchronous.

Headless push → painted on this container: median about 16–22 ms. As the spec says, this is synthetic evidence. It does not show the 14-second delay is fixed.

## What could cause a multi-second delay on PC 2

These are where the evidence points; nothing has been demonstrated without the hardware.

- **A Wi-Fi stall on PC 2.** TCP holds the push and delivers it when the link returns, so a 14 s stall looks exactly like a 14 s delay.
- **A dead connection the projection page has not noticed.** The server's 30 s ping removes it on the server side. The page then reconnects (2 s retry) and receives the current screen in `STATE`.
- **A projection tab that is hidden or minimised.** It updates the page at once but paints only when visible.

## Added safeguard: the operator is told when no screen confirms a push

This serves the spec's goal that the operator's displayed reference and the physical output agree.

- Once any screen has confirmed a paint in the session, each later push must be confirmed by a screen within 3 s.
- If none does, an alert names the reference: "No screen has confirmed showing Exodus 14:14 after 3 s. Check PC 2 and the projector…"
- A late confirmation is noted with its real delay: "PC 2 showed Exodus 14:14 after 14.2 s".
- Only the newest push is tracked, so a stalled screen does not produce a stream of alerts.
- Setups where no screen confirms (vMix only, for example) are never alarmed.
- Unconfirmed pushes are counted under `e2e.pushToPainted` failures.

The test is `test/browser/projection-confirm.js`, 6 of 6. It covers: no alarm without confirming screens; no alarm when a screen confirms; an alarm when a screen stops showing pushes; the late-delay note; and server timings that contain no references.

## Not run (needs the workstation)

These are the spec's required physical tests:
- Operator PC and PC 2 on the same LAN or Wi-Fi;
- the projection page full-screen on the physical projector;
- reconnects, tab refreshes and offline/online transitions on real hardware.

To capture a rehearsal, take `DiVerseLatencyReport()` and `DiVerseTraceLog()` in the Operator console, `GET /api/latency` from the operator computer, and `DiVerseRenderLog()` on PC 2.
