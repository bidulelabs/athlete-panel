# Managed integrations — issue #485

## Scope

[Issue #485](https://github.com/bidulelabs/athlete-panel/issues/485) covers activation of reviewed server integrations in the standard image. The [plugin specification](../features/plugins.md#managed-server-integrations) defines owner behavior. [Proposed ADR 064](../decisions/064-managed-plugin-activation.md) describes the release and privilege boundaries. The [operator guide](../development.md#managed-integrations) covers migration, manual operation and rollback.

## Implementation

The standard bundle includes Garmin, Apple Health, COROS and iGPSPORT with all four off on a fresh install. Host migration 006 records the previous effective selection before the host chooses provider SQL. The manager applies the pinned migration plan and refreshes grants before publishing an activation. Disabling closes access, drains in-flight work and retains the journal, provider data and shared activity records.

## Verification

Local checks on 2026-12-23 used synthetic data and separate PostgreSQL databases.

The Activity sources screen groups the owner’s sources above available ones. Each row has one action. The same setup dialog opens from welcome setup and Settings. Compare [desktop in light mode](../images/managed-integrations/desktop-light.png) and [phone in dark mode](../images/managed-integrations/phone-dark.png).

| Check | Observed result |
| --- | --- |
| Quality and build | `pnpm check` passed including both type checks and 2,557 unit tests. `pnpm build` produced web and worker builds. |
| Database | All 1,046 integration tests passed across 57 files, including [managed lifecycle tests](../../tests/integration/managed-plugins.test.ts), failed SQL and grants, stale requests, an outstanding handler, retained checksums, custom provider choices, credentials and paused work. |
| Existing installations | Created databases from `b3344d06` and `df8dc554`. Upgraded each twice. Garmin and Apple Health stayed enabled. COROS and iGPSPORT had no schema or migration entries. |
| Recovery | Restored an encrypted pre-change archive in isolation and repeated the upgrade. Verified readiness, a retained token hash and paused checkpoint. The integration suite also exercised backup and restore with mixed activation states. |
| Same image, different owners | Ran two installations from image ID `aefa9fc9c53d` with restricted web and worker roles. Both began with zero provider migrations. Desktop onboarding created only the six Garmin entries in one database. Phone onboarding created only the four Apple Health entries in the other. Both workers stayed healthy. |
| Manual processing | Stopped the first manager and requested iGPSPORT in the UI. The request stayed queued with zero provider migrations. The operator command applied its one migration. The running web and worker remained ready. |
| Browser | 20 targeted Chromium checks passed across desktop and phone in both themes. They covered onboarding, switching plugins in another tab, bookmark and upload restrictions, duplicate FIT import without an account, planning, logging and reload. |
| Operator scripts | 151 Python tests passed and two Linux checks were skipped on macOS. |
| Guided local install | The [rehearsal](../../scripts/rehearse-local.py) passed with a private temporary directory inside the checkout. The supervised manager activated iGPSPORT alone. The selection survived restart and a forward migration with an authenticated backup. |

Two attempts in the default macOS temporary directory returned HTTP 500 during local development. A diagnostic run showed Next.js could not resolve `@swc/helpers/_/_interop_require_default`, as previously observed in [MVP verification](mvp-execution.md). Both runs under the checkout passed with the same dependencies.

These checks do not cover a live provider account, watch delivery or a private server rollout. The Docker rehearsal used a local development image. Repeat release checks against the final published artifact before deploying.

## Final review on 2026-12-24

The [PR review](https://github.com/bidulelabs/athlete-panel/pull/492) identified two failures reproduced against the previous revision. A restricted `pg_dump` failed between migration and write grants. A 2.1 second workspace response never displayed its successful activation because polling superseded it every 1.5 seconds.

- Restricted backups now include the new provider tables before write grants, after a failed grant and after withdrawal. The provider stays inaccessible at all three checkpoints. The manager also advances another provider while an active import drains.
- The production build, `pnpm check` (2,557 unit tests) and all 1,048 database integration tests passed.
- All 26 targeted Chromium checks passed locally on desktop and phone, including the slow response, cross-tab updates, onboarding and calendar logging. CI traces revealed that the test also delayed and counted a parallel five-week offline calendar read. The regression test now measures only the three-week workspace polls.
- Both adoption models rendered locally with Docker Compose. The external ingress fixture uses a custom manager name. The Python suite passed 152 tests with two Linux-only skips on macOS.

After integrating [race recording measurements](https://github.com/bidulelabs/athlete-panel/pull/490), the production build and `pnpm check` passed again, with 2,567 unit tests. All 1,058 database tests passed, including a stale enrichment request after Garmin was disabled and reuse of a saved route. All 22 desktop and phone browser checks for managed integrations and race matching passed in both themes with retries disabled.

## Shared setup in welcome and Settings

The owner requested the same guided flow during first sign-in and later visits to Settings. The [updated onboarding captures](../features/first-time-onboarding.md#observed-implementation) and Settings captures above use synthetic data. The file import choice uses existing host settings and requires no new database migration.

- The production build and `pnpm check` passed, including 2,587 unit tests. All 1,061 database tests passed before integrating the subsequent cycling pacing changes.
- The first phone run found a clipped sheet in the production CSS. After resetting the dialog centering, 78 browser checks passed without retries. Eight more passed for managing the same Garmin connection from both entry points, planning and logging in both themes.
- A separate fresh owner enabled only iGPSPORT for FIT files in welcome setup and reopened it in Settings. The COROS activity and sleep forms opened independently. No real credentials, external pairing or watch delivery were tested.

## Confirmation for saved connections

The [COROS review](https://github.com/bidulelabs/athlete-panel/pull/492#discussion_r5044871587) reproduced on the preceding build. The guided sleep form disconnected immediately. Both entry points now explain that the saved authorization will be removed and previously sent workouts may remain in COROS. The provider page reloads its workout list when that connection changes.

The [source controls](../../tests/e2e/source-disconnect.spec.ts) and [Apple Health checks](../../tests/e2e/apple-health.spec.ts) use synthetic connections. Canceling keeps the credentials and returns keyboard focus. Confirming sleep disconnection sends just the sleep request and leaves Training Hub available. A separate welcome setup check covered Escape and confirmation at 320px, with 44px confirmation buttons. No live account or physical watch was used.

The production build, `pnpm check` (2,724 unit tests), all 1,097 database tests and 40 local browser checks passed. In [desktop CI](https://github.com/bidulelabs/athlete-panel/actions/runs/51563315744/job/159363642055), the iGPSPORT check could finish while a workspace request was still reading its response. The test now waits for the connection form to return and for pending route handlers to finish. All four disconnection scenarios passed four consecutive runs on both desktop and phone with retries disabled.
