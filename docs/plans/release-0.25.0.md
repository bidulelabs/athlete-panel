# Release 0.25.0

The [January 2 release notes](../changelog.md#v0250-2027-01-02) cover [PR #592](https://github.com/bidulelabs/athlete-panel/pull/592) at `2adcbf15`, the only change on main since v0.24.0. The release updates [workout details](../features/training-workspace.md#calendar-and-workout-design-refinements), [recording links](../features/activity-summary.md#activity-details) and [strength logging](../features/strength-history.md#intended-behavior). The plugin composition and SQL migrations are unchanged.

## Local verification

- All 10 [release tag tests](../../tests/security/test_release_tags.py) and 42 unit tests covering the web version, release metadata, feedback and workout prescriptions passed. The four release links match the tagged paths and headings. Earlier changelog entries are unchanged.
- Production web and worker builds passed. The public setup guide, CLI and agent inventory identify v0.25.0. The CLI checksum and all 28 inventory file sizes and checksums match.
- The production audit reported one moderate [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) and no high or critical findings. Dependencies and the lockfile are unchanged.
- The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The package pin, lockfile, installed Garmin FIT SDK and notices agree on 21.223.0. The installed license is dated October 12, 2022. Git contains no vendored SDK. Image packaging and deployment bundle generation are unchanged.

The [release workflow](../development.md#preparing-a-release-image-and-bundle) verifies the tagged commit before publishing the image, signed agent tools, deployment bundle and reports. Operators upgrade private servers separately.
