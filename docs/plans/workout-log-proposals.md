# Workout logging through agent proposals

On December 3 an athlete approved a connection whose proposal period missed their December 2 workout. The owner requested date-aware approval and the ability to log the whole session in [issue #198](https://github.com/bidulelabs/athlete-panel/issues/198).

## Implementation

The agent CLI can send a performed date and requested action. The signed-in owner chooses the final permissions. A new workout log can combine completion, recorded exercise sets and weights. Unplanned sessions use the existing create and completion commands in one batch. The proposal and grant use the existing owner review and undo paths. [Feature specification](../features/agent-training.md#workout-log-proposals) · [Upgrade procedure](../development.md#workout-logging-upgrade)

## Verification

| Check | Result |
| --- | --- |
| `pnpm check` | 1,040 unit tests passed, including performed-date bounds, CLI validation and per-exercise corrections. Formatting, lint, generated files, dependency boundaries, strict types and documentation checks passed. |
| `pnpm test:integration` | 430 tests passed against an isolated PostgreSQL 17 instance. Coverage includes legacy weights-only grants, private notes, partial and skipped sessions, imported corrections, same-day matches, atomic creation, retries, stale revisions and undo. |
| Affected Playwright suites | 133 desktop and phone cases passed across 14 suites. Three project-specific cases were skipped on the alternate viewport. The checks cover both themes, the December 2 reconnect, analysis-only access, manual and imported logs, weights alone, and creating an unplanned session. |
| `pnpm build` | Production web and worker builds passed. |

The desktop and phone completion views were also inspected in light and dark themes with synthetic workouts. [Connection tests](../../tests/e2e/agent-connect.spec.ts) · [Workout review and logging](../../tests/e2e/workout-log.spec.ts) · [Integration cases](../../tests/integration/agent-strength-logs.test.ts)

### Review follow-up

A full workout-log grant can correct a skipped workout using a stored exercise UUID. Tests cover a weights-only grant and a grant covering just the scheduled day. A Monday workout logged on Wednesday shows its performed date in the review summary and expanded changes. Separate tests preserve genuine calendar moves and duplicate detection for a recorded session whose plan has no start date.

On the review revision, `pnpm check` passed with 1,214 unit tests, all 453 PostgreSQL integration tests passed, and the web and worker production builds passed. All 48 focused desktop and phone browser cases passed across workout logging, proposal review, weights-only proposals and connections. The different-day logging flow ran in both themes. [Review comments](https://github.com/bidulelabs/athlete-panel/pull/199#pullrequestreview-6174891990)

### Same-day matches and calendar moves

The integration tests now exercise a trail run with a generic Garmin recording, a recording that arrives during review, and matches created, duplicated or moved elsewhere in the proposal. They also cover creating the parent plan and logging its workout together. The review tests cover a plan moving from December 1 to December 3 with a workout performed on either December 3 or December 4. The completion form tests cover missing reps with per-side counting, an explicit unknown count and clearing saved sets.

On this revision, `pnpm check` passed with 1,216 unit tests, all 459 PostgreSQL integration tests passed, and the web and worker production builds passed. All 52 browser cases across connections, proposal review, weights and workout logs passed on desktop and phone. The combined plan move and workout log and the missing-reps error ran in both themes.
