# Release 0.23.0

The [December 29 release notes](../changelog.md#v0230-2026-12-29) cover the five changes since v0.22.0 through [PR #579](https://github.com/bidulelabs/athlete-panel/pull/579) at `aa95f772`. Owners who disabled [Agent workspace](../features/plugins.md#contracts-and-constraints) must re-enable it on the previous release before upgrading. The new plugin versions require a composition refresh. There are no new SQL migrations.

## Local verification

- All 10 [release tag tests](../../tests/security/test_release_tags.py) and 24 unit tests for the web version, release metadata and feedback passed. The ten release links match the tagged paths and headings. Earlier changelog entries are unchanged.
- The production web and worker builds passed. The setup guide, CLI and agent inventory identify v0.23.0. The CLI checksum and all 28 inventory file sizes and checksums match.
- The production audit reported one moderate [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) and no high or critical findings. Dependencies and the lockfile are unchanged.
- The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The package pin, lockfile, installed Garmin FIT SDK and notices agree on 21.223.0. The installed license is dated October 12, 2022. Git contains no vendored SDK. The image packaging and digest-pinned bundle code are unchanged.

The [release workflow](../development.md#preparing-a-release-image-and-bundle) verifies the tagged commit before publishing the image, signed agent tools, deployment bundle and reports. Private server upgrades remain a separate operator action.
