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

## Phase 7.0 — Full verification baseline

On 29 December 2026 the implementation base and live main both matched [d4b56a07](https://github.com/bidulelabs/athlete-panel/commit/d4b56a07e7074803176c97f69887cfde342ed16a). Its tree matches the tested head of #573. Effective protection still requires `verify`, `publication-security` and `container-installation` from GitHub Actions (15368). The separate approval and update rules remain in force.

| Attempt 1, base `7cd37b81` | Head → tested revision | Browser / containers | Elapsed | Active job seconds | Longest browser queue | First failure |
| --- | --- | --- | ---: | ---: | ---: | --- |
| [#573 push to open PR](https://github.com/bidulelabs/athlete-panel/actions/runs/52462151793) | `6531a6ca` → `e2eb2a8b` | Full / deferred | 10m 36s | 9,939 | 4s | None |
| [Main push](https://github.com/bidulelabs/athlete-panel/actions/runs/52464193188) | `d4b56a07` → `d4b56a07` | Full / five rehearsals | 13m 11s | 12,106 | 3s | [Mobile Running dialog](https://github.com/bidulelabs/athlete-panel/actions/runs/52464193188/job/162300139331) at 3m 57s, passed on retry |

Each run had 19 browser jobs and 21 timing reports. The independent [collection check](../development.md#browser-shard-benchmarks) passed locally on native four and eight and balanced eight. A fresh discovery matched all seven archived lists byte for byte. Each device had 923 default, 14 public-demo and 42 omitted-plugin entries, plus 25 separate offline iPhone entries. Across 125 specs this gives 1,871 distinct project IDs and 1,983 entries keyed by project, composition and ID. Both runs ended with 1,858 passes and 125 configured skips. Preserve first attempts separately. The production build passed locally and the security suite ran 188 tests with two skips. This phase reused the two hosted runs above.

Use the 31 comparable successful PR runs as the reference (median 10m 57s and 165.9 active runner-minutes, p90 11m 26s). Record event action, base, head, tested merge, run attempt, route, first actionable failure, queue, elapsed, summed active job time, retries and skips separately. Include failures and cancellations when measuring cost per landed change. Investigate uncertain race uploads, Garmin rate-limit recovery and the Running dialog as pre-existing failures. Keep timing artifacts, the offline review worksheet and raw traces out of Git.

Aim for 25–50 runner-minutes and 6–8 minutes elapsed on ordinary PRs. The longer integration group alone took a median 376 seconds. Reassess the 3–5 minute goal after profiling it. Browser counts are planning estimates. Protect desktop planning, phone logging and reload, both themes, weekly charts, owner decisions, stale or revoked proposals, uncertain uploads and offline recovery.

**Rollback.** Keep the full route authoritative until matched controls prove the smaller one. Restore full verification on a missed regression, unexpected skip or gate failure. Revert the affected change and restore its previous assertions, then rerun the affected revision. The reference is the workflow and browser harness at `d4b56a07`. Preserve the existing release gates and [ADR 075](../decisions/075-ci-verification.md).

Across ten main runs the container gate finished last every time, a median 161.5 seconds after verify. In the [hosted rehearsal](https://github.com/bidulelabs/athlete-panel/actions/runs/52464193188/job/162301276953), installation took 72 seconds including 18 for HTTPS and service readiness. The restore test took 26 seconds. The interrupted upgrade and resume took 135 seconds. Recovery took 146 seconds with a matched-source rebuild (90 seconds to prepare its image) and 66 seconds on an empty replacement cluster. Final teardown took about three seconds. These exercises have different failure conditions. Keep all five rehearsals.

## Phase 7.1 — Coverage review

Reviewed the 1,983 baseline entries by project, composition and test ID in an offline worksheet. Independent review reconciled every row with discovery. Keep 54 critical entries in both smoke and full, 1,627 in full only and all 294 undecided entries in full. Move four entries to component tests and combine four into existing browser journeys. The 25 offline iPhone, 28 public demo and 84 omitted-plugin entries keep their original projects and conditions.

The largest files cover different interactions even when the titles match across devices. Preserve race outcomes and recovery, inspector focus and pending writes, scenario editing, navigation and chart geometry. Do not remove coverage to reach the exploratory 200–400 entry range. The worksheet has no runtime role.

## Phase 7.2 — Browser reliability and setup

- **Weekly review.** The original mobile shard reproduced the missing Running dialog after Charts had loaded. A second workspace read replaced the sport breakdown after the click. Forcing that refresh while renaming a synthetic session failed on both devices in both themes. The [training view](../../plugins/training/sport-review.tsx) now keeps the same week's rows mounted and reads the selected sport by identity. The [regression test](../../tests/e2e/multisport.spec.ts) checks the refreshed recording and focus return. All 40 repetitions passed without retries on the fixed build.
- **Race recovery.** The first isolated run passed all 18 cases. The tests now check the underlying upload result and single attempt, isolate repeated race dates, verify the expected recording and confirm the selected provider state after a rate limit. All 180 first attempts passed over ten repeats of nine cases on both devices. These included the original navigation example before the refresh regression was added. The historical race failures did not recur in that sample.
- **Late completion.** The [old workout test](https://github.com/bidulelabs/athlete-panel/blob/d4b56a07/tests/e2e/workout-inspector.spec.ts#L1029) waited for a disabled Cancel button through a 15-second request timeout, then accepted a 30-second background poll. It passed even with the disconnected-form guard removed. Simulate a lost reply, confirm the editor locks, reopen it and refresh the full calendar. Verify the updated title, the new 45-minute draft and the empty receipt. A forced editor remount on revision change failed both device checks. This case covers a late refresh after a lost reply.
- **Charts.** Exercise the two singular messages through [the actual components](../../tests/unit/chart-figures.test.ts) with the original summary fixtures. Check both empty headings on the same initial page as the volume assertions in both themes. Deliberately changing the singular forms and each heading failed the original and replacement checks in a disposable copy. The eight retired entries accounted for 21.8 seconds on the reference PR. Discovery changed only those eight IDs, leaving 919 default entries per device and 1,975 total.
- **Race setup.** [Seed a new course](../../tests/e2e/race-helpers.ts) through a signed-in multipart request for the review and scenario fixtures. Reuse the same helper for agent planning. An invalid initial revision failed the setup on both devices. Keep the actual browser upload, replacement, recovery, plan and review assertions.
- **Read-only setup.** Compare fresh UI sign-in and direct API sign-in on the same rebuilt app and 50 Charts entries. Both produced 49 passes and one configured skip. Summed case durations from the local list reporter fell from about 106.5 to 82.3 seconds (23%). Keep the fresh per-test session, the normal login flow in workspace coverage and the same chart assertions. No shared credentials, storage state files or session cache were added.

The local full control combines 21 project and composition results. The first mobile run reproduced the dialog failure and flagged the source digest of an older build. Replayed both affected shards on the rebuilt application with 99 passes and three configured skips on one, 102 passes on the other. The combined control had 1,848 first passes, two recovered attempts and 125 configured skips. All 1,975 entries and the exact skips matched discovery and the approved delta. Two calendar-opening timeouts in edit review and the inspector recovered on retry and passed a separate 14-case replay without retries. Reviewed synthetic desktop and phone workout logging and weekly details in both themes. The focused chart and multisport unit run passed 133 tests.

## Phase 7.3 — Critical browser coverage

Mark the existing cases with `@smoke`. Keep both calendar navigation themes together, adding two entries to the 54 initially selected. Both isolated projects passed 28 cases without skips or retries in about 1.3 minutes each. The private login case now signs out and checks the session cookie is gone. Full discovery matched all seven lists byte for byte after tagging. The check compares tag membership and selection on each device. The default CI reporter rejects a skipped smoke case.

In an isolated copy, a lost sign-out effect failed once and recovered on retry. A false success after grant revocation, changed saved duration and broken Charts link failed on both attempts. The seven failed attempts retained traces, including the recovered one. The first overflow check missed a stretched mobile viewport. Comparing document width with the configured viewport caught 760 pixels at 320 pixels. The corrected test passed both themes and devices. An injected smoke skip exited unsuccessfully and recorded the skipped ID.

## Phases 7.4 and 7.5 — Fast path decision

**Keep full verification on every PR.** The smoke subset is for local feedback. The proposed second route failed its eligibility and defect checks.

- Screened 100 first-parent changes through `d4b56a07`. Require existing files, one plugin and related tests or feature notes, excluding imports, shared code and uncertain dependencies. Eighty had additions, removals or other uncertain changes, 18 were shared or outside the narrow set and one involved sensitive or optional behavior. Only [#415](https://github.com/bidulelabs/athlete-panel/pull/415) reached manual review. Its race-season and preparation checks would be missing from smoke. No hosted exemptions were tested or granted.
- Replayed membership against ten archived full PR runs with 21 reports each. All 56 selected entries existed and passed their first attempt on every run. The two recovered first attempts outside the subset were race upload and agent connection. In the wider sample of 20 retry examples only two IDs were covered by smoke. These include intermittent failures as well as regressions.
- Median selected test time was 239 seconds summed across devices. Replacing browser seconds with these durations and two 109-second setup estimates projects about 25 active minutes versus 166.3 in that sample. This excludes routing and follow-up checks. These are projections on historical full runs. There were no ten qualifying matched fast runs, measured elapsed improvement or hosted p90 comparison. The projected saving cannot justify activation.
- Preserve fresh verification on edits, all three required names, explicit container opt-in, main and tag rehearsals and release dependencies. Keep both integration groups serial with independent databases. Four backup refusal cases timed out during the first local run alongside browser shards. The entire operations group passed in isolation with unchanged deadlines.

Both isolated groups passed, including 27 operations tests in 87 seconds and 1,498 other integration tests in 267 seconds. Comparing file and full test name with multiplicity accounted for all 1,525 tests across 80 files. Local timings invert the hosted bottleneck. Retain the current split until a hosted comparison supports a move.

## Phase 7.6 — Remove unused CI work

- Removed the advisory prose and recap scope classifier, publication step, dedicated tests and recap-only comparison. Preserve full Git history for publication scans and test forks, incomplete metadata, edits, invalid routing and required gate failure.
- Dropped the browser token, extra permission and 19 per-run lookups. Keep the version 1 timing shape with unknown queue time and first-step setup timing. The container job still uses its own timing permission. Keep full attempt JSON and links, with only failures and retries listed in summaries. Successful jobs require an artifact and a matching report for every expected composition.
- Refreshed file weights using passing attempts for retained IDs from the [canary](https://github.com/bidulelabs/athlete-panel/actions/runs/52459224830), final PR and main runs above. Median demo step times were 55 and 66 seconds for desktop and mobile. On eight other archived runs, the projected median longest browser workload was 499 seconds with the older weights, 478 native and 443 with refreshed weights. These estimates omit setup and use only matching tests. Keep eight balanced shards and the native fallback. Release tags keep native four. No new build sharing, caches or branches in the workflow.
- Collection passed for native four and eight, balanced eight and every special composition. Workflow lint passed. The security run reported 186 tests with two skips. All 12 scheduling and reporting unit tests passed.

## Phase 7.7 — Contributor workflow and follow-up

Use [focused checks](../development.md#isolated-browser-checks) while editing and [preflight](../development.md#local-pr-preflight) before publishing. The existing PR verification section is sufficient. [ADR 075](../decisions/075-ci-verification.md) still governs the required checks and fresh verification on edits. No new receipts or screenshot attachments are required.

After publication, compare 30 landed PRs and ten main runs against the baseline. Include cancelled jobs in active minutes per landed PR. Separate repeated heads, edits, retries, fallbacks and container opt-ins. Report median and p90 elapsed and active time, queue, first actionable failure, first-attempt and recovered failures, skips, coverage changes and escaped defects. Check that the refreshed schedule keeps membership and latency stable. Restore previous weights on a regression. Reconsider edit handling only if at least three avoidable full edits occur or they account for at least 5% of active time. Keep fresh checks until any alternative proves the correct revision still controls all gates.
