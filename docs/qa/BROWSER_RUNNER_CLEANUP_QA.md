# Browser runner process-cleanup QA

This QA branch is pinned to the reviewed runner implementation from PR #23,
including preservation of the normal Node warning output in CI logs.

The release workflow validates all seven browser suites sequentially. The
runner uses isolated POSIX process groups and Windows taskkill tree cleanup,
records timeout/interruption outcomes, and exits non-zero for failures or
suites not run. The repository Bible database remains read-only to these tests.

This CI run validates runner behavior on GitHub-hosted runners. It does not
replace the owner's separate 57-edition Mac catalogue check or physical
church-room hardware acceptance.
