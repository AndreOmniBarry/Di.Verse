# Windows audio bridge cue timestamps

The audio bridge sends an `AUDIO_CHUNK` metadata frame followed by its PCM
binary frame. Di.Verse now stamps `heardAt` when that metadata frame reaches
the Mac, before the chunk enters the serial Whisper transcription queue.

The timestamp is forwarded unchanged with `AUDIO_TRANSCRIPT`. The Operator's
12-second spoken-cue freshness check therefore includes time spent waiting
for earlier chunks and the provider's transcription request.

The timestamp starts at server receipt; it does not claim to measure network
transit time before the chunk reaches the Mac.

## Regression test

`test/transcribe.test.js` opens the real WebSocket bridge against a test
server, delays the mocked Groq response by 900 ms, and checks that the
delivered transcript's `heardAt` is at least 650 ms old. With the previous
post-transcription timestamp, that assertion would fail.

Run with `npm test`. The release workflow also runs the seven browser suites
and builds the Mac and Windows installer archives.
