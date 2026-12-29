# CI cleanup execution

Scope covers [PR verification](../../.github/workflows/verify.yml), the contributor review process and test selection. Application behavior, database schemas and release publishing are unchanged. See [development and operations](../development.md#verification) for the commands.

## Phase 0 — Baseline

On 28 December 2026 the checkout matched [PR #569](https://github.com/bidulelabs/athlete-panel/pull/569) at `a2fa8e17`. The PR was open against `94d1225e`. The separate CI change targets main directly and leaves the pending release signing changes on the PR branch.

- The active `Protect main` ruleset (25944146) requires `verify`, `publication-security`, `container-installation` and `ui-evidence` from GitHub Actions (15368). All four passed. A private copy of the active ruleset and effective branch rules is saved with the local baseline. The repository maintainer owns recovery.
- [Full verification](https://github.com/bidulelabs/athlete-panel/actions/runs/52373446042) took 11m 02s, with 33 job records, 19 active browser jobs and 20 artifacts. Across ten successful full PR runs, median elapsed time was 11m 05s. Browser jobs accounted for 89.8% of the summed job durations. This sample excludes failed and cancelled runs.
- The checkout contained 224 unit files, 80 integration files and 125 browser specs. Playwright listed 923 default tests, 42 omitted-plugin tests and 14 public-demo tests per desktop and mobile project, plus 25 offline iPhone tests. The seven lists contain 1,983 project and composition entries, including intentional overlap. Separate ID lists and synthetic edit fixtures are saved locally under ignored `.runtime/ci-baseline/`.
- The gallery inventory covers 166 candidate files and 5,925 gross lines including tests to transfer. Three browser specs import its helper. There are also 179 explicit screenshot calls in 68 browser files to review by consumer.
- Baseline verification passed 3,241 unit tests, type, lint, formatting, generated file and documentation checks. The security suite ran 192 tests with two skips and no failures. Actionlint 1.7.12 accepted both PR workflows. It does not recognize the existing `queue` field in the unrelated demo deployment workflow.

## Phase 1 — Independent verification

The verification workflow no longer reads branch rules, PR bodies or previous runs to decide whether to test. The first change retained the independent screenshot requirement. Every PR event gets fresh results under all three code check names. Only an explicit pull request deferral can skip both container jobs.

[PR #523](https://github.com/bidulelabs/athlete-panel/pull/523) recorded a blocked merge when the latest edit lacked the three required names. Until a hosted test proves a lighter method, full checks cover all edits. This avoids waiting for another run but can increase runner time per edit. New edits supersede older edits independently of pushes.

On the audited checkout, all 3,241 unit tests, validation of 287 documents and the production build passed. The security suite ran 185 tests with two skips and no failures. The first run exposed obsolete assertions about polling and duplicate gallery verification. The updated tests cover the independent review workflow and require a successful result from each expected job. Missing or malformed label data fails routing. The seven browser lists matched the baseline byte for byte. Both PR workflows passed actionlint. A temporary index confirmed that the phase 1 changes apply independently to `94d1225e`.

### Isolated rehearsal for phase 2

A separate checkout exercised the removal patch without changing the live workflow or repository settings. Removing only `ui-evidence` from the saved copy of the ruleset and restoring it reproduced the original settings. The rehearsal preserved the protected images and all 1,983 browser entries. The production build, five generated skill adapters, 3,194 remaining unit tests and 24 desktop and mobile cases covering the three affected specs passed. The security suite ran 184 tests with two skips. This evidence covers the local patch only. Recheck it against the actual merged base before using it.

### Hosted rehearsal and rollback

1. On a disposable PR, check the four required names and their source. Edit during an active code run, then edit again. The code run must continue. The newest edit must run its own verification. Retarget the base and verify the new merge revision runs.
2. Check failed, cancelled and successful revisions. A metadata edit must never turn a failed revision green by skipping tests. Exercise container deferral and a labelled push. Confirm successful checks satisfy the merge rules, including after draft transitions.
3. Before retiring the gallery, land the decoupled verification workflow on main. Save the current rules again, remove only the screenshot requirement, then verify the effective three checks on a fresh revision before removing its workflow. Keep every other rule and the checks' GitHub Actions source intact.
4. If verification regresses, restore the previous workflow with its matching tests. If the gallery must return later, restore the workflow and all its dependencies first. Verify a successful fresh run before restoring the required context.

## Phase 2 — Transition the required checks

[PR #570](https://github.com/bidulelabs/athlete-panel/pull/570) merged on 29 December 2026 at `7cd37b81` after [all 19 browser jobs and the three verification gates passed](https://github.com/bidulelabs/athlete-panel/actions/runs/52394024550). An edit started a separate run without cancelling the original. Two cases on the earlier revision found multiple synthetic recordings sharing a name. The new test selects the fixture by its ID and still checks the accessible name. The next push superseded the previous code run. The merge tree matched the local rehearsal including the signing changes from #569.

With the independent verification workflow on main, the maintainer authorized removing `ui-evidence` from `Protect main`. A comparison of both the individual ruleset and all effective main rules confirmed a single context removal. The remaining requirements are `verify`, `publication-security` and `container-installation`, all from GitHub Actions (15368). The approval and update rules are unchanged. Keep both workflows for the first check on a new PR head, then retire the gallery once GitHub recognizes the three remaining requirements.
