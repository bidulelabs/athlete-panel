# Release 0.16.0

The [December 19 release notes](../changelog.md#v0160-2026-12-19) cover the eight changes merged after v0.15.0 through `c222f412`. The upgrade applies [Training migration 004](../../plugins/training/migrations/004-workout-files.sql) and [Activity Records migration 007](../../plugins/activity-records/migrations/007-trainer.sql) even when Trainer is disabled. The workout file guides now name Agent Bridge 2.33.0, the version in the [release composition](../../instance/composition.json).

## Local verification

- All nine links in the release notes resolve against the release source. Earlier entries are unchanged. The four new [workout file screenshots](workout-files.md#screenshots) show synthetic examples.
- `pnpm check` passed with 2,337 unit tests and lint warnings. All 805 integration tests passed on an isolated PostgreSQL 17 test database. The web and worker production builds passed. The downloadable CLI reports v0.16.0 and matches its SHA-256 metadata.
- All 36 targeted browser tests passed on synthetic data. Desktop and phone checks covered the displayed version, planning, logging, Activities, Trainer and workout files in both themes. The offline attachment checks also passed in emulated iPhone WebKit.
- The Python release and security suite passed with 151 tests and two skips. The production dependency audit reported one moderate [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6). The audit lists 7.8.6 as the fix. This release keeps the dependency versions from main.

## Packaging and publication

The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The package pin, lockfile, installed Garmin FIT SDK and notices agree on 21.223.0. The installed agreement is dated October 12, 2022. Git contains no vendored SDK. The [release workflow](../development.md#preparing-a-release-image-and-bundle) checks the runtime image and rehearses installation and recovery before publishing the bundle and verification report.
