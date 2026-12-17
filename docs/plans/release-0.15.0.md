# Release 0.15.0

The [December 17 release notes](../changelog.md#v0150-2026-12-17) cover the 21 commits on main after v0.14.0 through `cade59b8`. The usual migration step records the updated plugin composition. No new SQL migrations were added. Update the CLI and training skills alongside the app for [open-ended planning](../development.md#open-ended-agent-dates) and [past effort proposals](../development.md#agent-past-efforts-upgrade).

## Local verification

- All ten tagged documentation links resolve against the release source. Previous releases are unchanged in the changelog. The four new screenshots show synthetic agent approval screens.
- `pnpm check` passed with 2,272 unit tests and lint warnings. All 772 integration tests passed on an isolated PostgreSQL 17 cluster. The production web and worker builds passed. The downloadable CLI reports 0.15.0 and matches its published SHA-256 metadata.
- All 34 targeted desktop and phone browser tests passed on synthetic data. Coverage included the displayed version, agent approval, equipment, road races, trainer startup, planning and workout logging, with light and dark themes.
- The Python release and security suite passed with 151 tests and two skips. The production dependency audit reported one moderate [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) affecting 7.7.3 directly and 7.8.5 through Sharp. The audit lists 7.8.6 as the fix. This release keeps the dependency versions from main.

## Packaging and publication

[ADR 039](../decisions/039-garmin-fit-distribution.md) still applies under the [FIT packaging review](../release-readiness.md#fit-redistribution-decision). The package pin, lockfile, installed Garmin FIT SDK and notices agree on 21.223.0. The installed agreement is dated October 12, 2022. Git contains no vendored SDK. Docker was unavailable locally. The [release workflow](../development.md#preparing-a-release-image-and-bundle) checks the runtime license and notices, scans the repository and image, and rehearses installation and recovery before publishing the digest-pinned bundle and verification report.
