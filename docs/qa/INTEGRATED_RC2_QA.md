# v1.12.0 integrated release-candidate validation

This isolated candidate combines the reviewed changes from:
- browser regression runner process-tree cleanup (PR #23)
- Windows audio bridge cue-age timestamp preservation (PR #24)
- session-report wording retention privacy controls (PR #25)

All three changes were based on the same release-gate commit and touch
non-overlapping source files. This branch exists only to test their combined
behavior. It is not main, is not a release branch, and is not approved for
installation or publication.

Automated validation uses CI-seeded public-domain test editions and disposable
test databases. The owner's 57-edition library validation and physical
church-room test remain separate acceptance requirements.
