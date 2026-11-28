# Di.Verse v1.12.0 acceptance record

**Candidate branch:** `integration/v1.12.0-rc1`  
**Scope:** v1.11.1 release-candidate baseline plus v1.12 Sermon Notes, Operator redesign, Virtual Set, vMix enhancements and spoken-navigation integration.

This record separates automated checks from owner-only validation. A passing automated suite does not replace a live microphone, real Bible catalogue or physical vMix rehearsal.

## Code and integration

| Check | Evidence | Status |
|---|---|---|
| PR #21 v1.11.1 baseline preserved | Integration branch is descended from `feature/v1.11.1-integration-20261127` | Confirmed by branch comparison |
| Claude v1.12 implementation retained | Sermon Intelligence, presentation database, operator redesign, Virtual Set and vMix changes remain in branch | Review required |
| ChatGPT navigation work ported selectively | Commit `11eb3a691cbf167ccb1f6dae99b7835557a47620` | Reported complete; review required |
| Application version | package.json and package-lock.json set to 1.12.0 | Updated on candidate branch |
| Release workflow | Installer verification and artifact names follow package version; v1.12.0 publish metadata | Updated on candidate branch |
| Main branch | No v1.12 merge performed | Confirmed not merged |

## Automated test report

The integration report supplied for commit `11eb3a691cbf167ccb1f6dae99b7835557a47620` states:

- `npm test`: 221 tests, 218 passed, 0 failed, 3 skipped.
- Browser checks: six scripts reported passing.
- The modern-wording test passed when run with BSB and WEB retained in a disposable database copy.
- Browser/operator checks covered next, previous, repeat, chapter navigation and ordinary-sermon false-positive handling.

**Important:** These are the implementer's reported results. Re-run the suite from this exact candidate checkout before release and retain the CI log.

## Skipped tests and catalogue

| Check | Current explanation | Owner action |
|---|---|---|
| Full 57-edition catalogue QA | Requires the owner's full local library; test environment has only six editions | Run `scripts/qa-full-catalogue.js` against the real library |
| Spoken catalogue QA | Requires the full 57-edition library and licensed editions | Run the per-edition voice checklist |
| Modern wording regression | Test runner's disposable copy removes BSB and WEB | Already reported passing on a copy retaining both; preserve that evidence |

The catalogue tool must read a copy of the library. Do not import, seed, rewrite, restore or otherwise mutate the installed Bible database during QA.

## Required owner acceptance

| Area | Required evidence | Status |
|---|---|---|
| 57+ translation integrity and counts | Catalogue manifest | Not tested |
| Per-edition live voice switching | Completed voice-test list | Not tested |
| Navigation with real preacher/microphone | Results for C13–C16 in `VOICE_AND_HARDWARE_TEST_PLAN_V1_12.md` | Not tested |
| Sermon Notes live behaviour | Steps 5–13 in `V1_12_CHURCH_ROOM_TEST.md` | Not tested |
| Virtual Set and vMix | Steps 14–19 at 1080p and supported 4K | Not tested |
| Mac installer | Built v1.12.0 package and native launch check | Not tested |
| Windows installer/audio bridge | Native install and Focusrite/Windows link test | Not tested |
| Long-service stability | At least one rehearsal/service observation | Not tested |

## Release decision

Do not merge or publish until:

1. The full automated suite is re-run on this exact branch with no unexplained failures.
2. The real catalogue QA passes and every installed edition is accounted for.
3. The owner completes the live microphone and church-room checks.
4. Both installers are built from package version 1.12.0 and tested natively.
5. Any failing or not-tested item is explicitly accepted by the owner or resolved.

**Current decision: NOT YET ACCEPTED FOR RELEASE.**
