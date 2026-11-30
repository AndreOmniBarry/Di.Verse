# Browser runner process-cleanup QA

This release-workflow run validates the runner cleanup change from PR #23.
The seven browser suites execute sequentially. On timeout, failure, or parent
interrupt, the runner terminates the suite process group on POSIX or the
Windows process tree using taskkill. The suite result summary records timeout
and interruption outcomes.

The full test command is `npm run test:browser`. CI evidence is uploaded as
the browser-test artifact. This is a runtime validation of the runner change,
not just syntax inspection.
