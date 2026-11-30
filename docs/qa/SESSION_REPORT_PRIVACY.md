# Session report transcript privacy

Di.Verse stores local session diagnostics so operators can review listening
reliability after a service. The report can retain operational counts,
references and timings without keeping verbatim sermon phrases.

## Default behavior

Verbatim wording in diagnostic events is **off by default**. The daily local
JSONL files keep metadata such as the listening path, word count, reference,
provider-related state and operational timings, but do not persist the
`text`, `said` or `cue` phrase fields.

## Explicit opt-in

Settings → Session report contains a checkbox to enable verbatim wording
retention. Enabling it requires confirmation. While enabled, finished speech
phrases can be kept in the local session logs and included in report exports.
Turning it off stops future wording capture and hides existing wording from
reports and exports.

## Redaction

The separate **Remove previously stored sermon wording** action:
- turns wording retention off;
- removes `text`, `said` and `cue` fields from all readable daily session logs;
- keeps operational counts, timestamps, verse references and audio-health
  measurements.

The action is confirmation-protected and irreversible. A redaction failure
is reported instead of being presented as complete.

## Scope

The diagnostics logger does not record audio. This setting controls local
diagnostic logs and their exports; it does not change live captioning or the
transcription-provider processing needed for Di.Verse to recognize speech.
