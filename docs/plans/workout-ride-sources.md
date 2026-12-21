# Workout ride recordings

[Issue #458](https://github.com/bidulelabs/athlete-panel/issues/458) · [PR #459](https://github.com/bidulelabs/athlete-panel/pull/459) · [Specification](../features/activity-summary.md#workout-ride-recordings)

- Implemented private comparison, date selection and manual linking or separation of Garmin and Trainer recordings.
- Added [automatic linking and Undo](../features/activity-summary.md#automatic-linking-and-undo) in both arrival orders. Activity Records migration 008 tracks the original link and pending notice. Upgrade the web app and worker together.
- `pnpm check` passed, including type checks, 2,422 unit tests and documentation validation. The linter reported 479 warnings and no errors.
- `pnpm test:integration` passed all 884 tests. A follow-up run passed all 106 cases across [matching](../../tests/unit/ride-matching.test.ts), [Garmin](../../tests/integration/garmin.test.ts) and [Trainer rides](../../tests/integration/trainer-ride.test.ts). These cover threshold boundaries, competing rides, duplicate imports, conflicts, stale actions and preservation of log edits after Undo.
- `pnpm build` passed. All eight Playwright cases in [ride-sources.spec.ts](../../tests/e2e/ride-sources.spec.ts) passed on desktop and phone in light and dark themes. They exercise manual correction, Undo from the notification and Undo from the workout after dismissal.
- After merging the race-recording changes, verified that a second tab must reread **Keep separate**, an explicit separation permits ordinary matching on a different workout, and a later Apple Health recording cannot prevent Garmin-first Undo. The background notice check tracks the current notice without repeating the initial read.
- Used synthetic recordings and isolated databases. No live Garmin sync, physical trainer or production deployment was involved.
