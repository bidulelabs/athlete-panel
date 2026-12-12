# Release 0.12.0

The release branch started from `a7d2bb0e` on main, 56 commits after v0.11.0. The [December 12 release notes](../changelog.md#v0120-2026-12-12) cover the application changes, the Agent Bridge [race ID migration](../development.md#race-ids-upgrade), [manual backup ownership](../development.md#moving-manual-backups-to-a-non-root-service-account) and rollback with a matched backup. The release uses Training 2.29.0, Activity Records and Garmin 2.7.0, Race analysis 1.26.0, Charts 2.6.0, Agent Bridge 2.22.0 and Contracts 2.39.0.

## Local verification

- Checked all 31 links in the release entry against the local files, headings and expected release URLs. Earlier changelog entries are unchanged.
- `pnpm check` passed on Node 22.22.0 and pnpm 11.28.8, including both TypeScript checks and 2,107 unit tests. The process cancellation test returned `EPERM` once and passed both in isolation and on the full rerun.
- All 686 integration tests passed on a fresh PostgreSQL 17 test database. The first run against a reused test database found ZWO export enabled where the proposal test expected it to be disabled.
- The production web and worker build passed. Ten Playwright checks passed on desktop and mobile with synthetic data in both themes. They covered the application version in Settings and Plugins, training plan review, and creating, editing, logging and reloading a workout.
- The Python security suite passed with 149 tests and two skips. The production dependency audit reported no known vulnerabilities.

## Publication

The [release workflow](../development.md#preparing-a-release-image-and-bundle) runs the full browser matrix, history and image scans, and container rehearsals on the pull request and the tag. The [published verification report](https://github.com/bidulelabs/athlete-panel/releases/download/v0.12.0/verification.json) ties the deployment bundle to the tested commit and image. Private server upgrades remain separate.
