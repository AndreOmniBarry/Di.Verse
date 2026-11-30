# Session report transcript privacy — release QA copy

This branch exercises the default-off transcript-retention controls and the
redaction regression test. The storage setting applies to local diagnostic
logs and exported session reports; it does not store audio or alter live
speech processing by caption or transcription providers.

The QA test creates an isolated temporary data directory. It checks that
verbatim wording is not written by default, is retained only after explicit
opt-in, is hidden from reports and exports after opt-out, and is removed from
existing daily session files by the redaction action while diagnostic
metadata remains.
