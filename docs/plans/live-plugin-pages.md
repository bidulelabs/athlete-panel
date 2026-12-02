# Live activation of installed plugin pages

The owner requested implementation of [issue #184](https://github.com/bidulelabs/athlete-panel/issues/184) on 2026-12-01. The [activation decision](../decisions/029-live-plugin-pages.md) defines the pilot and [Printable week](../features/printable-training-week.md) describes the owner workflow.

## Implementation

Host API 1.7 and Contracts 2.16 distinguish installed plugin code, the active choice, a deployment request and its staged copy. Printable week 1.1 uses live activation. Garmin 2.5 supplies a link to its existing import controls. A release records the bundled code and its fresh-install default for startup and matched backups. The owner’s live setting is stored separately in PostgreSQL.

## Local verification

- The repository checks passed, including generated artifacts, import boundaries, both TypeScript configurations, 1,023 unit tests and documentation validation. ESLint reported 243 warnings and zero errors.
- The [lifecycle suite](../../tests/integration/lifecycle.test.ts) exercises both legacy activation states, outstanding requests, applying or withdrawing them, concurrent changes, staging and revising a candidate. All 399 integration tests passed, including matched backup and restore and detection of a changed release default.
- Production web and worker builds passed for the standard release and for a separate checkout with the Printable week composition entry and source directory removed. Local builds reported a Next.js advisory for the pinned framework version and completed on retry.
- The standard build passed 44 Chromium tests across the Printable week, Garmin, shared UI and workspace suites. They covered same-build toggles, an already-open second tab, bookmarks, legacy request review, Garmin’s pause link, desktop planning and phone logging. Reviewed synthetic Plugins screenshots in light and dark themes. The omitted-source build passed both desktop and phone checks for the unavailable page and owner API rejection.
- A separate process check enabled the page through the owner API, stopped the web server, reran migrations and started a new server. The first authenticated workspace response reported the saved enabled state. The test then restored the switch to off.

Verification used a private loopback PostgreSQL 17 cluster because the local Docker daemon was unavailable. The [deployment procedure](../development.md#coordinated-upgrades-and-plugin-activation) applies to installation on a private server.

## PR #185 review follow-up

### Returning to the workspace on another device

The workspace checks the server when its tab becomes visible. The [browser test](../../tests/e2e/printable-week.spec.ts) signs into two separate browser sessions, changes the switch in one, and simulates hiding and showing the open bookmark in the other. The original build kept showing the unavailable page after activation. On the updated build the page and its menu entry followed both switches on desktop and phone.

### Upgrading an old settings snapshot

The [lifecycle test](../../tests/integration/lifecycle.test.ts) upgrades a full snapshot with Garmin off in the old release and on in the new one. Only the owner's actual request to turn off Apple Health survives. Removing the check against the old state in a disposable copy made the test fail with a spurious request to disable Garmin.

### Deploying a staged change

A second lifecycle test stages Garmin and Apple Health off, then requests Apple Health back on before deployment. It generates the candidate registry and runs that candidate’s migration. Both plugins are deployed off, the staging records clear, and only the newer Apple Health request remains. Disabling the cleanup in the disposable copy made the stored-record assertion fail.

After merging the current main branch on 2026-12-02, repository checks passed with 1,023 unit tests, 244 lint warnings and zero errors. All 401 PostgreSQL integration tests passed. The web and worker builds passed for both the standard release and a copy with the Printable week source removed. Chromium passed 48 checks on the standard build, including desktop planning, phone logging in both themes and the workout inspector callback added on main. Both desktop and phone passed the omitted-source check.

After integrating the Calendar range and activity sport-correction changes on December 2, the project checks passed with 1,028 unit tests and all 415 PostgreSQL integration tests. Both production targets built. On desktop and phone, 57 Chromium cases passed with nine device-specific skips. They covered switching Printable week across tabs and sessions, moving a workout between Calendar and Training plans, correcting an imported activity's sport, and planning and logging in both themes. [Live activation](../../tests/e2e/printable-week.spec.ts) · [Calendar moves](../../tests/e2e/calendar-workout-drag.spec.ts) · [Sport corrections](../../tests/e2e/activity-sport.spec.ts)
