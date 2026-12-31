# Workout matching by main sport

An athlete should be able to link a Road running workout to a run recorded as Running, Trail running or Treadmill running without editing either sport. The athlete can then see which session fulfilled the plan and how much training they actually did.

## In scope

On 2026-12-31 the owner selected the matching, ambiguity, import, correction and duplicate policies below and then answered “Yes, implement this plan” after requesting the technical breakdown. That approval covers the local implementation and verification. It does not authorize deployment or edits to the athlete’s records. The review took place in the task conversation. No durable chat link is available.

- **Match by main sport across all sports.** A missing or different subtype qualifies when the workout and the recording share the same main sport. Different main sports remain incompatible.
- **Link automatically only when the match is unique in both directions.** On the same local day, the workout must have one eligible recording and the recording must have one eligible workout.
- **Let the athlete choose when several matches qualify.** Leave the candidates unlinked until the athlete selects a pair. An exact subtype or a closer duration gives no priority.
- **Use manual linking for previous imports.** The upgrade leaves past results and earlier unlink decisions intact. The athlete can open an existing recording and use **Link a workout** without editing its sport.
- **Keep links when a subtype changes.** If the main sport stays the same, preserve the saved link, completion status, measurements, notes and effort without asking the athlete to confirm again.
- **Keep duplicate detection unchanged.** Calendar warnings and checks for separate workout logs must give the same results as before.

| Planned workout | Recording | Eligible in v0.23.0 | Eligible by main sport |
| --- | --- | --- | --- |
| Road running | Road running | Yes | Yes |
| Road running | Running | No | Yes |
| Road running | Trail running | No | Yes |
| Strength training | Yoga | No | Yes |
| Road running | Cycling | No | No |

**Tradeoff across sports.** The [sport catalog](../../packages/contracts/src/garmin-activity-types.json) groups Strength training and Yoga under Gym & fitness. A new Yoga recording could automatically complete a Strength training workout if they are each other’s only match that day. The athlete can review the link and use **Undo** in **Recent changes**.

## How matching works

The [matching service](../../plugins/training/activity-matching.ts) counts every eligible recording and workout in the main sport before deciding. The [training workspace specification](../features/training-workspace.md#calendar-state-clarity-and-automatic-garmin-linking) defines the current rule.

| Eligible workouts on the day | Recordings available when matching runs | Expected result for a new import |
| --- | --- | --- |
| Road running | Running | Link automatically. |
| Road running | Road running and Trail running | Let the athlete choose the recording. |
| Road running and Trail running | Running | Let the athlete choose the workout. |

## New and existing imports

Keep the [existing import rule](../decisions/021-automatic-activity-linking.md). A recording qualifies for automatic linking on its first import, even if the athlete performed it earlier. Syncing an existing unlinked recording again leaves it available for manual linking.

An older unlinked recording still counts when the app checks for ambiguity. If a day already has one unlinked run and a second run arrives for one planned run, the athlete chooses between them. When a later batch adds a second run after the first one has already linked, keep the first link. The athlete can still undo it.

## Sport corrections

Linking leaves the planned and recorded labels intact. For example, if the athlete changes a linked recording from Road running to Trail running, the plan can still say Road running. The recording now shows Trail running and still counts once.

The [existing correction flow](../features/activity-summary.md) still applies when the main sports differ. Changing a linked run to Cycling requires **Unlink and save**. Canceling keeps the sport and link unchanged.

## Duplicate detection

The [agent’s check for a separate workout](../features/agent-training.md#workout-log-proposals) and [calendar overlap warnings](../../plugins/training/summary.ts) serve a different purpose from linking. If an athlete logs a separate Trail run after importing a Road run, the two known subtypes still count as distinct for those checks.

Timing matters. If a manual Trail run already exists when a new Road run arrives, the pair can link automatically under the main sport rule. The recording then supplies the actual measurements. Duplicate warnings apply to sessions that remain separate.

Keep each check’s existing handling of missing subtypes. For example, an unplanned Trail run logged through the agent still needs confirmation if there is a generic Running recording on that day.

## Technical plan

The approved steps below describe the change from v0.23.0. See the [execution record](#execution-record) for implementation and verification results.

The [v0.23.0 sport comparison](https://github.com/bidulelabs/athlete-panel/blob/27d2926bc329e571e75f8b182fd9bbfdfb24b2d2/packages/contracts/src/sports.ts#L69-L80) serves both linking and duplicate checks. Separate those decisions before broadening eligibility. Reuse the current matcher, commands and screens. No new endpoint, stored field, database migration or historical matching job is expected.

The checkout used to draft this brief was v0.17.0. Use a current integration branch containing the verified v0.23.0 revision `27d2926bc329e571e75f8b182fd9bbfdfb24b2d2`. Recheck the callers below on that branch. Coordinate the shared contract change with the integration owner. Paths below refer to v0.23.0.

### 1. Protect duplicate checks before changing link eligibility

In `packages/contracts/src/sports.ts`, extract the current comparison into a helper for duplicate checks. When the first argument specifies a subtype, the second must match it. Switch only these callers to the helper.

- In `plugins/training/summary.ts`, keep the manual workout as the first argument in `possibleDuplicateWorkoutIds`.
- In `plugins/agent-bridge/proposal-validation.ts`, preserve both comparison directions for workouts and the existing handling of generic recordings in `checkUnplannedMatches`. Keep the confirmation and recheck of separate sessions.

Leave the independent day and sport counts in `plugins/agent-bridge/history-summary.ts` unchanged. Check the same examples before and after the change in `tests/unit/summary.test.ts` and `tests/integration/agent-strength-logs.test.ts`.

### 2. Compare main sports throughout a workout link

Make `canLinkSport` compare valid main sport keys. Share its validity checks with the duplicate helper. A missing subtype is valid. An invalid sport and subtype combination, an unresolved recording or a legacy catch-all Other remains ineligible. A resolved Other can match only a resolved recording in that group. Never infer a sport from the title.

In `plugins/training/activity-matching.ts`, keep the existing date and uniqueness checks. Use the scheduled day for a pending workout and the performed day for a manual log. Leave rest, skipped, unscheduled and already linked workouts and future recordings out of automatic matching. Manual selection retains its existing date rules.

Check `plugins/training/engine/handlers/completion.ts` and `plugins/training/engine/state.ts` together. An eligible link must save and reload. The recording supplies the actual measurements. Preserve manual status, annotations and strength logs. One recording can fulfill only one workout. Keep the audit, Undo and explicit unlink protections.

**Verify** the eligibility and ambiguity tables in `tests/unit/activity-matching.test.ts` and `sport-planning.test.ts`. Include two different subtypes of resolved Other, invalid selections, opposite input orders and a manual log performed on a different day. For a manual partial result, check the retained status and notes, replacement measurements and restoration of the original log on Undo.

### 3. Align the screens and reviewed choices

- **Manual linking.** Use the same rule in both directions in `plugins/training/editors.tsx`, `link-workout-dialog.tsx` and `plugins/calendar/workout-move.ts`. Update empty states, drag feedback and server errors that ask for the prescribed subgroup. Keep both sport labels visible and the confirmation before replacing manual measurements.
- **Sport corrections.** Check `plugins/activity-records/sport-editor.tsx`, `set-sport.ts` and `plugins/training/recorded-sport.ts`. Remove obsolete subgroup guidance. Keep workout structure validation and the existing refusal of a workout correction that conflicts with the recording’s main sport.
- **Agent Workspace.** In `plugins/training/garmin-matches.ts`, allow eligible recordings without requiring a sport correction. Retain the exact comparison between the reviewed workout and the submitted choice in that file, `workout-link-review.ts` and `plugins/agent-bridge/workout-match-review.ts`. A changed subtype after review still invalidates the choice. Keep grants, supported providers, dates, occupancy, revisions, explicit owner selection and approval intact.

**Verify** with `tests/unit/recorded-sport.test.ts`, `garmin-matches.test.ts`, `atomic-workout-links.test.ts` and `tests/integration/workout-matches.test.ts`. Replace old rejection cases with successful links across subtypes. Retain separate failures for different main sports, stale or forged choices, denied access and competing claims. A failed batch must save nothing.

### 4. Check imports, corrections and recovery

Keep first-import timing in the existing providers. Trace `plugins/garmin/matching.ts`, `apple-health/import.ts`, `coros/service.ts` and `igpsport/import.ts` through [Training’s automatic linking service](../../plugins/training/automatic-linking.ts). Check linked updates in `plugins/training/imported-completion.ts`. Preserve provider conflict handling, Trainer ride pairing, Apple copy detection and race matching.

Extend the existing synthetic suites under `tests/integration/`.

| Suite | Acceptance check |
| --- | --- |
| `garmin.test.ts` | A new generic run completes a Road running workout once. A Road to Gravel cycling correction keeps its link. A genuine cross-sport conflict still rolls back atomically. |
| `apple-health.test.ts`, `coros.test.ts`, `igpsport.test.ts` | A unique eligible first import links. Resends do not relink an explicitly unlinked session. Competing recordings already present on that day block automatic linking. |
| `domain.test.ts`, `recorded-sport.test.ts` | Undo can restore a Gravel workout to an unclaimed Mountain biking recording. A changed main sport or another workout’s claim blocks restoration. Check annotations and totals after reload. |
| `trainer-ride.test.ts` | A possible watch copy held for Trainer review cannot consume another workout. Combined recordings still count once. |

### 5. Verify the athlete’s workflow and document the change

Use the [development guide’s verification workflow](../development.md#verification) with disposable synthetic data. Run the focused tests first, then the full checks, integration suite, build and [isolated browser checks](../development.md#isolated-browser-checks). Run the target branch’s preflight before publication. Record actual results separately.

- Extend `tests/e2e/calendar-activity-link.spec.ts` and `activity-create-workout.spec.ts` for desktop drag, keyboard and phone pickers. Open an existing generic run, choose the planned Road run, save and reload. Verify a single linked session, unchanged labels and one contribution to weekly actuals.
- Exercise `recorded-sport.spec.ts`, `activity-sport.spec.ts` and `garmin-matches.spec.ts` for retained links, true cross-sport conflicts, owner selection and skip. Verify desktop planning and phone review and logging in light and dark themes. Check that empty states explain the main sport requirement.
- Update the [training workspace](../features/training-workspace.md), [sport planning](../features/garmin-sport-planning.md), [activity correction](../features/activity-summary.md) and [agent review](../features/agent-training.md) specifications. Cover drag, Undo, correction, eligibility and unchanged duplicate checks. Add an [Unreleased entry](../changelog.md#unreleased) explaining manual linking for previous imports and the upgrade precautions.
- Use the [ADR template](../templates/ADR-Template.md) to document the change to the exact subtype decision in [ADR 011](../decisions/011-garmin-sport-hierarchy.md). Cross-link the records and retain [ADR 021](../decisions/021-automatic-activity-linking.md) for import timing and uniqueness. Record acceptance only with evidence. Check affected links and generated references.

## Upgrade and rollback

The [operator guide](../development.md#workout-matching-by-main-sport) maintains the upgrade procedure.

Before the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation), allow pending Garmin first-import scans and matching jobs to finish under the old rule. Check this boundary in a synthetic upgrade rehearsal. A paused or queued job can otherwise apply the new rule to a recording already stored. Preserve staging and prior owner decisions.

Upgrade web and worker together with a verified pre-upgrade backup. The old [workspace loader](https://github.com/bidulelabs/athlete-panel/blob/27d2926bc329e571e75f8b182fd9bbfdfb24b2d2/instance/services.ts#L108-L116) validates saved links and can reject a newly valid pair. After such links are saved, a downgrade requires [recovery with the matching backup](../development.md#restore-and-owner-recovery). Restoring that backup can lose later changes.

## Execution record

Implemented locally on 2026-12-31 from `origin/main` at `92470dad`, which includes the v0.23.0 release. The [accepted decision](../decisions/workout-main-sport.md) supersedes the exact subgroup requirement. The [shared sport helpers](../../packages/contracts/src/sports.ts) separate eligibility from duplicate checks. The existing matcher, provider enrollment, correction, transaction and undo paths reuse that decision. Garmin review now offers same-sport candidates while preserving the exact owner choice. Calendar and Training explain the main sport requirement. There is no new endpoint, migration, composition entry, historical sweep or change to installed plugin versions.

### Local verification

Used isolated synthetic data for the following checks. No real workouts or recordings were changed and no release was deployed.

| Check | Result |
| --- | --- |
| Duplicate behavior before and after the change | 39 baseline checks and 111 focused checks passed, including calendar warnings and confirmation for a separate workout log. |
| Provider and domain tests | First focused run passed 444 of 445. The iGPSPORT fixture defaulted to Road biking. Explicitly selecting a generic FIT ride exercised the intended case and passed on rerun. |
| Production build | `pnpm build` passed for web and worker. |
| Browser workflows | 53 matching and review cases passed. The mobile project skipped two desktop drag cases and a viewport matrix already run in the desktop project. Another 46 planning and logging cases passed. The extended manual link, recording correction and weekly totals scenario passed on desktop and phone in both themes. All 16 cases in the activity-to-workout browser file passed again after sharing its upload helper. |
| Upgrade rehearsal | A disposable v0.23.0 instance finished the Garmin scan and matching job for a generic run and a Road running workout. It left the pair unlinked. After upgrade, the pair stayed unlinked until manual selection. Reload retained the link and both labels. |
| Rollback rehearsal | The v0.23.0 workspace reader rejected that new link with `INVALID_STATE`. Restoring a pre-upgrade dump into a fresh test database let the old reader load the original, unlinked pair. |
| `pnpm check` | Passed formatting, lint with warnings, generated registry, contracts, skill adapters, dependency boundaries, both TypeScript checks, all 3,390 unit tests and documentation checks. |
| `pnpm test:integration` | All 1,590 tests passed across 80 files, including all four importers, Trainer, undo, duplicate handling and owner review. |
| Browser smoke suite | All 56 desktop and phone cases passed without retries or skips. |
| `pnpm pr:preflight --base 92470dad --full` | Passed in a disposable clone on the implementation and test snapshot. Only documentation changed after that run. |

### Documentation review

| Topic | Canonical document | Coverage completed | Remaining gaps |
| --- | --- | --- | --- |
| Eligibility and ambiguity | [Training workspace](../features/training-workspace.md#calendar-state-clarity-and-automatic-garmin-linking), [sport planning](../features/garmin-sport-planning.md#classification-and-linking) and [Apple Health](../features/apple-health-import.md#review-and-link-workouts) | Checked the sport comparison, first-import scope, competing recordings, cross-date manual links and undo against tests. | None identified. |
| Edits and approvals | [Activity corrections](../features/activity-summary.md#correct-an-activitys-sport) and [agent training](../features/agent-training.md) | Checked retention on subtype edits, unlink confirmation, exact reviewed choices and separate duplicate rules. | None identified. |
| Shared behavior | [Architecture](../architecture.md#automatic-activity-matching) and [matching decision](../decisions/workout-main-sport.md) | Checked the approval source, reciprocal partial supersession of ADR 011 and retained ADR 021 timing. | None identified. |
| Release | [Unreleased](../changelog.md#unreleased) and [upgrade procedure](../development.md#workout-matching-by-main-sport) | Checked release ordering, outstanding jobs, backup and rollback against the synthetic rehearsal. | Real deployment is outside this task. |
