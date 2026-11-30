# Session report transcript privacy

The local diagnostics report keeps operational metrics, verse references and
timings. Verbatim wording from finished speech is disabled by default.

In Settings, the operator can explicitly opt in to retaining verbatim phrases.
When enabled, phrases may be saved to the daily local session log and included
in a report export. Disabling the setting stops future wording capture and
hides previously stored wording from reports and exports.

The separate **Remove previously stored sermon wording** action disables
retention and removes the `text`, `said` and `cue` fields from existing
daily session logs. Operational counts, verse references and timing events
remain. This action is irreversible; the UI asks for confirmation.

The diagnostics logger does not record audio. This storage setting governs
local diagnostic logs and exports; it does not change how live speech is
processed by the configured caption or transcription providers.
