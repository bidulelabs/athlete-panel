# Release 0.24.0

The [December 31 release notes](../changelog.md#v0240-2026-12-31) cover the five changes since v0.23.0 through [PR #590](https://github.com/bidulelabs/athlete-panel/pull/590) at `f9b69a3c`. Operators should [finish pending Garmin scans and matching jobs](../development.md#workout-matching-by-main-sport) before stopping the worker. Activity Records 2.29 and Apple Health 1.9 require a composition refresh. Enabled Apple Health installations also need [migrations 005 and 006](../development.md#apple-heart-rate-matching). Rollback requires the verified pre-upgrade backup and matching build.

## Local verification

- `pnpm check` passed with 3,405 unit tests. The Python security suite ran 186 tests, including the [release tag checks](../../tests/security/test_release_tags.py), with two skips and no failures. All eight release links match the intended tag, paths and headings. Earlier changelog entries are unchanged.
- The production web and worker builds passed. The setup guide, CLI and agent inventory identify v0.24.0. The CLI checksum and all 28 inventory file sizes and checksums match.
- All 24 selected Chromium checks passed without retries on synthetic data. Desktop and phone checks covered the version in Settings and Plugins, recording links, Strava copies, heart-rate sensor review and workout logging in both themes. They also checked chart availability for single-day and multi-day proposals.
- The production audit reported one moderate [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) and no high or critical findings. Dependencies and the lockfile are unchanged.
- The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The package pin, lockfile, installed Garmin FIT SDK and notices agree on 21.223.0. The installed license is dated October 12, 2022. Git contains no vendored SDK. Image packaging and deployment bundle generation are unchanged.

The [release workflow](../development.md#preparing-a-release-image-and-bundle) verifies the tagged commit before publishing the image, signed agent tools, deployment bundle and reports. Operators upgrade private servers separately.
