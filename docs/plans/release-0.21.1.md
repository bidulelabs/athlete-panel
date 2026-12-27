# Release 0.21.1

The [December 27 release notes](../changelog.md#v0211-2026-12-27) cover [PR #565](https://github.com/bidulelabs/athlete-panel/pull/565) at `25a62c87`, the only change on main since v0.21.0. All installations need the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation) for Training 2.66 and contracts 2.91. The [upgrade check](apple-health-workout-import.md#pr-565-review) verified the composition refresh on a disposable v0.21.0 installation without adding a SQL migration.

## Local verification

- Checked all four release links, including the tagged documentation anchors. Earlier changelog entries and the tracked media are unchanged.
- `pnpm check` passed with 3,180 unit tests and no lint errors. Production web and worker builds passed. The setup guide and CLI metadata identify v0.21.1. The CLI file matches the recorded SHA-256.
- Eight Chromium checks passed using a restricted database role. On desktop and phone in both themes, Settings and Plugins showed the running version. Apple Health kept an independent Strava session, and the owner could restore a match on the second history page.
- The Python security and release suite passed 187 tests and skipped two. The production audit still reports one moderate [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) and no high or critical findings. Dependency pins and the lockfile are unchanged.
- The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The package pin, lockfile, installed Garmin FIT SDK and notices agree on 21.223.0. The installed agreement is dated October 12, 2022. Git has no vendored SDK. The image packaging and digest-pinned bundle code are unchanged.

The [release workflow](../development.md#preparing-a-release-image-and-bundle) verifies the tagged main commit and runs the container installation, upgrade and recovery checks before publication.
