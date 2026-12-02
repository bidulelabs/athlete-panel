# Activity sport correction

## Authority and implementation

On 2026-12-01 the owner requested implementation of the ski-touring plan. They chose to confirm an incompatible unlink and save both changes together, then offer manual linking to a compatible workout. [Issue #182](https://github.com/bidulelabs/athlete-panel/issues/182) · [Feature specification](../features/activity-summary.md#correct-an-activitys-sport) · [Storage and ownership decision](../decisions/028-imported-activity-sport.md)

The shared selector supports Garmin and Apple Health imports. The operation retains provider facts and runs under the same lock as import and workout writes. The normal coordinated migration step records the updated composition before the matching web and worker builds restart. Existing rows need no backfill or new SQL migration. [Upgrade procedure](../development.md#coordinated-upgrades-and-plugin-activation)

## Verification

Local verification on 2026-12-01 used synthetic data. Docker was offline, so the database checks ran against an isolated PostgreSQL 17.7 cluster.

| Check | Result |
| --- | --- |
| `pnpm check` | Passed, including type checks, plugin and contract checks, documentation and 1,022 unit tests. ESLint reported warnings and zero errors. |
| `pnpm test:integration` | All 400 tests passed. A two-hour Apple hike moved into Winter sports in both weekly totals and the chart, with the original activity ID and GPX route. Garmin reimports, delayed matching, reset and undo also passed. |
| `pnpm build` | The production web and worker builds passed. |
| Browser checks | All 22 selected Playwright cases passed on the production web build. Coverage included Activities and Calendar, stale edits, unlink confirmation and manual relinking. The sport selector was also checked at 320 pixels in both themes. |

The provider, legacy record and browser scenarios are available in the test suite. [Apple Health](../../tests/integration/apple-health.test.ts) · [Garmin](../../tests/integration/garmin.test.ts) · [Sport classification](../../tests/unit/sport-planning.test.ts) · [Activity editor](../../tests/e2e/activity-sport.spec.ts)

Screenshots from the synthetic browser scenarios show the sport picker and the corrected activity. [Desktop picker in light mode](../images/activity-sport-correction/desktop-light-editor.png) · [Corrected activity in dark mode](../images/activity-sport-correction/desktop-dark-activity.png) · [320 px phone in light mode](../images/activity-sport-correction/phone-light-editor.png) · [320 px phone in dark mode](../images/activity-sport-correction/phone-dark-editor.png)

GitHub Actions stopped the full mobile suite at its 20-minute job limit twice, after 263 and 278 of 283 test cases. Browser setup took 3m22s and 5m24s respectively. The full desktop and mobile jobs now allow 30 minutes for setup and execution. [First mobile run](https://github.com/bidulelabs/athlete-panel/actions/runs/46723407255/job/142914661951) · [Mobile retry](https://github.com/bidulelabs/athlete-panel/actions/runs/46723407255/job/142945266875)

## Review follow-up on 2026-12-02

The Apple and Garmin regression tests reproduced the correction remaining active after an athlete picked the imported sport. A separate history test reproduced the missing “unresolved” label for a legacy Other recording. Saving the exact resolved group and subgroup now resumes provider updates and records a reset. The tests also cover both directions of an Apple run/hike correction, explicit resolution of Other, fresh requests that leave the audit and revision intact, and rejection of an unknown sport group. [Review discussions](https://github.com/bidulelabs/athlete-panel/pull/183/files)

Local verification passed with 1,024 unit tests, 405 PostgreSQL integration tests, the production web and worker builds, and 24 desktop and phone browser cases. Both themes exercised correction and unlink confirmation. The light theme restored Hiking through the picker and the dark theme through **Use imported sport**.

After integrating the shared imported-activity viewer from main, the sport editor was also verified through **View imported activity** in Calendar and Training plans. The merged branch passed the same unit and integration suites and the production builds. Of 60 selected browser cases, 59 passed and one desktop-only viewport test was skipped in the mobile project. [Linked workout browser checks](../../tests/e2e/calendar-state.spec.ts)
