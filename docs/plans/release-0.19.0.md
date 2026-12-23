# Release 0.19.0

The [December 23 release notes](../changelog.md#v0190-2026-12-23) cover changes since v0.18.0 through [PR #484](https://github.com/bidulelabs/athlete-panel/pull/484) at `66b35eaa`. The [composition](../../instance/composition.json) updates Training, Activity Records, Garmin, Race analysis, Charts and Agent Bridge. The [upgrade](../development.md#coordinated-upgrades-and-plugin-activation) applies [Activity Records migration 008](../../plugins/activity-records/migrations/008-automatic-ride-links.sql) for automatic ride linking.

## Local verification

- All 13 tagged documentation links resolve against the release source. Older changelog entries are unchanged. No new media was added.
- `pnpm check` passed with 2,445 unit tests and 515 lint warnings. The production web and worker builds passed. The CLI metadata reports 0.19.0 and matches the SHA-256 of the generated download.
- All 928 integration tests passed on a fresh PostgreSQL 17 cluster. The first run on Docker had four failures involving a timeout, duplicate data, a deadlock and a session timestamp. Both affected files passed on Docker when rerun (161 tests).
- All 54 targeted browser tests passed on synthetic desktop and phone workspaces in both themes. They covered App status, race history, result proposals, race matching, the race overview, ride links and Undo, weekly planning and logging.
- The Python security and release suite passed 151 tests and skipped two. The production audit still reports one moderate [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) for 7.7.3, fixed in 7.8.6. This release preparation leaves the dependency pins and lockfile unchanged.

## Packaging and publication

The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The root package, lockfile, installed Garmin FIT SDK and notices agree on 21.223.0. The installed agreement is dated October 12, 2022. Git contains no vendored SDK. Both image checks in the [main workflow](https://github.com/bidulelabs/athlete-panel/actions/runs/51351858338) verified the SDK, license and notices.

The [release workflow](../development.md#preparing-a-release-image-and-bundle) checks the tagged commit and image, rehearses installation and recovery and publishes the digest-pinned bundle and verification report.
