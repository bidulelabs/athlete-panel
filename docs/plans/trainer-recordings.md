# Trainer live metrics and recording

## Scope and authority

On 2026-12-18 the owner approved the Trainer implementation plan in Codex. The owner selected metrics first, adjustable automatic FTP zones, compatible computers and Android, automatic recording with duplicate review, Trainer priority, automatic partial status for interrupted workouts, and temporary device storage if saving fails. The change concerns the self-hosted application. No private deployment was requested.

## Implementation

- [Trainer](../features/trainer-control.md) uses the existing prescription expansion, FTMS transport and session engine. A separate Bluetooth subscription supplies optional heart rate.
- [Recording decision](../decisions/048-trainer-recordings.md) and [activity review](../features/activity-summary.md#trainer-and-watch-recordings) cover owner-only saving, retry, the new projection and explicit matching. The private ride table is installed through Activity Records migration 007.
- [Upgrade notes](../changelog.md#unreleased) apply to the coordinated release. No shared visual conventions changed.

## Verification

Local checks use synthetic data on an isolated PostgreSQL instance. The browser fixture simulates FTMS and Bluetooth heart-rate notifications and includes an ascending warm-up, an effort, recovery, a watt band and a descending cool-down. The server failure scenario reopens the authenticated workspace and checks the idempotency key and removal from IndexedDB.

| Check | Result on 2026-12-18 |
| --- | --- |
| Quality and contracts | `pnpm check` passed, including type checks, dependency boundaries, generated contracts, 2,276 unit tests and documentation checks. ESLint reported warnings and no errors. |
| Database | `pnpm test:integration` passed 777 tests across 48 files. The [Trainer integration suite](../../tests/integration/trainer-ride.test.ts) passed all six cases after adding an Apple Health replay and stale-review scenario. |
| Upgrade | The historical migration test builds its fixture before the new SQL view exists and verifies the migrated snapshot with the current reader. |
| Production bundle | `pnpm build` passed for web and worker. Browser verification used the standalone web server with a separate synthetic database. |
| Browser | The [Trainer suite](../../tests/e2e/trainer-control.spec.ts) and desktop and phone [planning and logging scenarios](../../tests/e2e/workspace.spec.ts) passed 38 checks in Chromium. Light and dark reviews covered desktop, tablet and phone layouts. |
| Visual checks | Restored the pause and load release messages on phones. Verified metric placement below the fixed header and the direct sensor value when a relayed reading arrived in the same second. |

Hardware pairing, physical resistance and Android radio behaviour remain unverified. No production data was used and no deployment was performed.

## Hybrid B implementation and verification

The owner selected Hybrid B for implementation after reviewing the interactive prototype. The [ride screen](../features/trainer-control.md#changing-the-ride) uses the installed Trainer plugin, real FTMS commands, heart-rate subscription and existing recording service. Simulation controls remain in the prototype and browser fixtures. The ride summary uses Activity Records to review watch matches for the saved activity. The interface adds no new database migration or composition change.

- The [ride engine tests](../../tests/unit/trainer-hybrid.test.ts) cover extension and early completion, time accounting, edit isolation, control limits, stale signals and gaps in power samples. The repository checks passed with 2,284 unit tests. ESLint reported warnings and no errors. The isolated integration suite passed 778 tests.
- The production build passed. The [Trainer browser suite](../../tests/e2e/trainer-control.spec.ts) and light and dark [planning and logging checks](../../tests/e2e/workspace.spec.ts) passed 44 checks across desktop and phone Chromium. The mock trainer confirmed start on new positive power, direct resistance writes, bounded HR+ feedback, missing-signal hold, manual override and retry after a rejected target. A 720-second ride with 30 seconds of extensions saved a complete 750-second activity.
- Full-screen checks at 1024 × 768, 844 × 390, 390 × 844 and 360 × 740 verified the visible transport, clock control and editor fields above the footer. The expanded landscape phone form temporarily takes the graph's space. The separate synthetic preview loaded both a three-minute test and a 54-minute structured workout.
- Physical Bluetooth behaviour, load response, HR+ tuning and actual Android display and radio operation still require a device check. No deployment was performed.

## Review follow-up for [PR #427](https://github.com/bidulelabs/athlete-panel/pull/427)

On 2026-12-18, the previous build lost the live controls after the scheduled workout was deleted in another tab. Synthetic database checks also reproduced the missed midnight matches and a completion retaining 4,300 m after its watch recording changed to 4,900 m.

- The [browser regressions](../../tests/e2e/trainer-control.spec.ts) verify the original workout revision, power, heart samples and partial duration after a refresh while waiting for power, riding or paused. All 12 repeated checks passed on desktop and phone. The production build passed and all 50 selected Trainer, planning and logging checks passed in Chromium, including light and dark scenarios.
- The full integration run passed 784 tests. The final [Trainer](../../tests/integration/trainer-ride.test.ts), [Garmin](../../tests/integration/garmin.test.ts) and [Apple Health](../../tests/integration/apple-health.test.ts) suites passed 108 tests, including source exclusion and restoration, sport corrections, linked distance changes, midnight candidates and recovery from a declined link.
- The quality gate passed with 2,285 unit tests and lint warnings only. The generated contracts matched. Migration 007 is the first definition of the activity view and remains unchanged. Importers now invalidate incompatible combinations in the same transaction as the correction.

These checks used synthetic data. No hardware test or deployment was performed.

### Import regression checks

The [Apple Health cases](../../tests/integration/trainer-ride.test.ts) use the importer to correct a combined ride, reclassify it as running and withdraw the watch activity. The run appears separately until withdrawal. The linked Trainer workout keeps its partial status and loses the watch distance as soon as the sport changes.

All four cases passed with both reconciliation calls in place. In a temporary copy, removing only the withdrawal call failed two cases, including a completion that retained 4,900 m. Removing only the update call failed all four, including a correction that left 4,300 m instead of 4,900 m. The [Garmin test](../../tests/integration/garmin.test.ts) covers a correction that removes the distance while retaining the watch activity.

### Verification with workout files and the Activities log

The combined build passed the quality checks, 2,304 unit tests and 793 integration tests. A mobile [Trainer test](../../tests/e2e/trainer-control.spec.ts) shortened the five-second cadence expiry to 25 ms while simulating Bluetooth reconnection. The test now accelerates only the reconnect delays after the telemetry checks. Eight consecutive runs on each of desktop and mobile Chromium passed. The device timers are unchanged.

The HR+ test waits for each simulated second to appear before sending the next sample. Ten runs on each layout verified a single adjustment from 100 W to 106 W and a steady target when heart rate dropped out. All 68 selected browser checks passed together, including Trainer, [Activities](../../tests/e2e/activities-log-complete.spec.ts), planning and logging in both themes.

### Resuming on power

The owner requested the [same power requirement on Resume](../features/trainer-control.md#starting-the-ride) as on Start, a single trainer connection button like the heart-rate control, and **Finish** beside the flag. The [engine test](../../tests/unit/trainer-control.test.ts) reproduced immediate timing after a pause before the fix. The [browser regression](../../tests/e2e/trainer-control.spec.ts) rode 12 seconds at 180 W and eight seconds at 220 W, then finished while waiting to resume. The saved request retained the original start, both heart-rate samples, 20 active seconds and 200 W average power.

The web and worker builds passed. Local checks passed with 2,377 unit tests and 830 PostgreSQL integration tests. All 52 selected desktop and phone Chromium cases passed, including [planning and logging](../../tests/e2e/workspace.spec.ts) in both themes. These checks used synthetic data and simulated Bluetooth. Physical hardware and private deployment remain unverified.

### Duplicate ride review

The [Trainer integration test](../../tests/integration/trainer-ride.test.ts) now sends a Garmin match through the same response validation as the web route. Before the fix, both review cases failed with `invalid_response` because [Activity Records](../../plugins/activity-records/trainer.ts) returned full activities. It now returns only the six fields in the [candidate contract](../../packages/contracts/src/trainer.ts) for each recording. Matching rules and stored records are unchanged.

Local checks passed with 2,381 unit tests, 842 PostgreSQL integration tests and both production builds. A process shutdown test passed in isolation and on the full rerun after an initial permission error. In Chromium, 18 existing Activities and workout checks passed. Four additional synthetic checks exercised [ride review](../features/activity-summary.md#trainer-and-watch-recordings) on desktop and phone in both themes. Combining counted one session, retained the Trainer link and filled in the watch distance. Keeping both preserved the totals. Each decision survived reload. No personal data or deployment was involved.
