# Latest session-report privacy patch QA

This push includes the final redaction error-handling change: a missing
session-log directory is treated as an empty history, while an unreadable
directory or daily log causes the redaction endpoint to report failure rather
than a partial-success message.
