# Release 0.18.0

The [December 21 release notes](../changelog.md#v0180-2026-12-21) cover changes since v0.17.0 through [PR #447](https://github.com/bidulelabs/athlete-panel/pull/447) at `ded58bdc`. The [composition](../../instance/composition.json) updates Garmin, Race analysis, Activity records and Agent Bridge. The [upgrade procedure](../development.md#agent-garmin-routes-upgrade) records those versions without a new SQL migration.

## Local verification

- All ten links in the release notes resolve against the release source. Earlier changelog entries are unchanged. No new screenshots or other media were added.
- `pnpm check` passed with 2,405 unit tests and 465 lint warnings. All 861 integration tests passed on a disposable PostgreSQL 17 instance. The production web and worker builds passed. The CLI metadata reports 0.18.0 and matches the SHA-256 of the generated download.
- All 26 targeted browser tests passed on synthetic desktop and phone workspaces. They covered App status, Full coaching permissions and file proposals, race selection, the timeline, and Season planning and logging. Both themes were exercised.
- The Python release and security suite passed 151 tests and skipped two. The production audit still reports one moderate [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) with a fix in 7.8.6. Dependency pins and the lockfile are unchanged.

## Packaging and publication

The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The root package, lockfile, installed Garmin FIT SDK and notices agree on 21.223.0. The installed agreement is dated October 12, 2022. Git contains no vendored SDK. Both build and runtime image checks in the [Full coaching workflow](https://github.com/bidulelabs/athlete-panel/actions/runs/50777523745) found the SDK, license and notices.

The [release workflow](../development.md#preparing-a-release-image-and-bundle) verifies the tagged commit, checks the image and rehearses installation and recovery before publishing the digest-pinned bundle and verification report.
