# Session report privacy API QA

This branch runs the session transcript retention service tests and Settings
API integration tests. It verifies the default-off state, explicit boolean
opt-in, opt-out, historical report/export suppression and redaction of prior
daily log wording, while retaining operational diagnostic metadata.

All tests use a disposable temporary data directory. No installed app data,
user Bible database or existing church session log is part of the test.
