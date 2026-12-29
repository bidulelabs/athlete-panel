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

With the independent verification workflow on main, the maintainer authorized removing `ui-evidence` from `Protect main`. A comparison of both the individual ruleset and all effective main rules confirmed a single context removal. The remaining requirements are `verify`, `publication-security` and `container-installation`, all from GitHub Actions (15368). The approval and update rules are unchanged. On [the first commit of #573](https://github.com/bidulelabs/athlete-panel/actions/runs/52459224830), all three required names passed along with all 19 browser jobs while both workflows were still present. The separate gallery check also passed and was no longer required. The same three contexts appeared on existing PRs, including [a failed route](https://github.com/bidulelabs/athlete-panel/actions/runs/52418713905) with three failing gates. No older branch was rewritten.

The next patch removes the gallery workflow, 153 JSON recipes, generated and canonical screenshot skills, receipt tools and gallery-only tests. The three consumers of shared viewport definitions now use test support. Protected images are unchanged. The five retained skill adapters validate and all seven test lists match the baseline.

## Phase 3 — Retain behavior and diagnostics

Removed routine publication captures. Kept the print and PDF checks, the explicit inbox capture option and Playwright's failure diagnostics. A production build and focused desktop and phone runs covered planning, logging, approval, print, theme and layout behavior. The Garmin key dialog initially measured a moving control. Waiting for the dialog animation kept the 44-pixel assertion intact. All four device and theme combinations passed on rerun. A separate offline iPhone run passed 25 cases without retries.

## Phases 4 and 5 — Compare test selection

The full-history publication job reads the scope policy from the pinned base revision. It reports full verification when that policy is absent, including on the introducing PR. No job consumes its result. The decision uses the complete merge-base diff. Tests exercise unknown paths, file modes, moves, additions, deletions, partial data, ambiguous history, forks and edits.

- All 48 sampled historical PR heads selected full verification. Of 17 individual documentation edits, 15 were prose candidates and two release plans stayed full. Individual commits within a mixed PR are not independent controls.
- The initial documentation-only revision of #573 supplied one matching full run. There were no comparable stylesheet-only PRs. The [trial commands](../development.md#browser-shard-benchmarks) collected the expected five recap and two workout tests per device. All 14 browser cases and seven integration cases passed.
- A deliberately narrow tile in a disposable build clipped the annual totals. Both devices failed the new assertion and produced a PNG and trace. The original build output was restored. The production stylesheet was unchanged.

**Activation remains on hold.** Keep full verification until at least ten eligible PRs or equivalent full replays demonstrate matching coverage, no missed relevant failures, reliable gates and a measured improvement. A stylesheet path alone cannot establish selector isolation. No backend group has been validated.

## Phase 6 — Retire completed experiments

Removed the unused four- and five-way balanced dispatches and the one-off container branch exception. The [remaining schedules](../development.md#browser-shard-benchmarks) collected identical IDs across native four, balanced eight and native eight, including separate checks for demo, omitted plugins and offline iPhone. The offline job also ran with the PR strategy and correctly used native 1/1. All 188 security tests completed with two skips. Actionlint accepted the verification workflow. The release publisher, required gate dependencies, signing and demo deployment configuration are unchanged.

[ADR 075](../decisions/075-ci-verification.md) records the review policy. The final [PR checks](https://github.com/bidulelabs/athlete-panel/pull/573/checks) are the hosted verification record. No release, live deployment or additional ruleset change is part of the follow-up.
