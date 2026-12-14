# Release 0.13.0

The [December 14 release notes](../changelog.md#v0130-2026-12-14) cover the nine changes on main from v0.12.2 through `7ff0e917`. The [proposal inbox upgrade](../development.md#proposal-inbox-upgrade) pairs Agent Bridge 2.23.0 and Contracts 2.40.0 with migration 005. Rollback requires the previous release and its matching backup.

## Local verification

- Checked all seven tagged documentation links against the release source. Earlier changelog entries are unchanged.
- `pnpm check` passed with 2,145 unit tests and lint warnings. All 704 integration tests passed on a fresh PostgreSQL 17 instance. Both production builds passed.
- All 18 desktop and phone browser checks passed with synthetic data. They covered proposal comparison, supersession and rejection, workout details, plan review, and the version display and workout logging in both themes.
- The Python release and security suite passed with 151 tests and two skips. The production dependency audit found no known vulnerabilities.

## Packaging and publication

[ADR 039](../decisions/039-garmin-fit-distribution.md) applies unchanged. The package pin, lockfile and installed Garmin FIT SDK agree on 21.221.0. The installed agreement is dated October 12, 2022. Git contains no vendored SDK. The [release workflow](../development.md#preparing-a-release-image-and-bundle) checks the license file and notices in the candidate image before publishing the digest-pinned bundle and verification report.
