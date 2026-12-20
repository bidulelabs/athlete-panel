# Release 0.17.0

The [December 20 release notes](../changelog.md#v0170-2026-12-20) cover nine changes merged after v0.16.0 through `d1c32140`. The [composition](../../instance/composition.json) updates eight plugins. The only new SQL migration is [Agent Bridge 007](../../plugins/agent-bridge/migrations/007-proposal-files.sql), which stores pending proposal files when Agent Bridge is enabled.

## Local verification

- All eight links in the release notes resolve against the release source. Earlier releases are unchanged. The new [navigation comparisons](https://github.com/bidulelabs/athlete-panel/blob/v0.17.0/docs/design/astra-v2/README.md), [completion examples](workout-completion.md#screenshots) and [attachment previews](workout-files.md#screenshots) use synthetic records.
- `pnpm check` passed with 2,381 unit tests and lint warnings. All 842 integration tests passed on a separate PostgreSQL 17 test instance. The production web and worker builds passed. The generated CLI metadata identifies version 0.17.0 and its SHA-256 matches the download.
- All 36 targeted browser tests passed on synthetic desktop and phone workspaces. Both themes covered the displayed version, planning, workout completion and review of race and workout log proposals. Other checks covered navigation, heart-rate sources and Trainer resume.
- The Python release and security suite passed 151 tests and skipped two. The production dependency audit reported one moderate [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) and identified 7.8.6 as the fix. The dependency pins and lockfile are unchanged.

## Packaging and publication

The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The root package, lockfile, installed Garmin FIT SDK and notices agree on 21.223.0. The installed agreement is dated October 12, 2022. Git contains no vendored SDK. The [release workflow](../development.md#preparing-a-release-image-and-bundle) verifies the tagged commit and runtime image and rehearses installation and recovery before publishing the bundle and reports.
