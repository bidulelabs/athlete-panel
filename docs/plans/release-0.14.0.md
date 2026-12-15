# Release 0.14.0

The [December 15 release notes](../changelog.md#v0140-2026-12-15) cover five changes on main from v0.13.0 through `9ac54ef0`. The [coaching upgrade](../features/adaptive-coaching.md#verification-and-release-details) includes Agent Bridge 2.26.0 and migration 006. Custom web deployments also need the matching [standalone agent files](../features/agent-training.md#standalone-agent-setup). Keep the previous release and its verified backup together for rollback.

## Local verification

- All eight tagged documentation links resolve against the release source. Previous changelog entries are unchanged. The six new setup screenshots show synthetic workspaces and local setup instructions.
- `pnpm check` passed with 2,170 unit tests and lint warnings. All 719 integration tests passed on an isolated PostgreSQL 17 cluster. The production web and worker builds passed. The standalone CLI metadata matches the package version and the SHA-256 of the generated download.
- All 24 targeted private browser checks passed on desktop and phone in both themes. They covered App status, agent setup, decision visibility, preferences, injury progress, workout feedback, training plans and logging.
- All 26 public demo browser checks passed on synthetic data, including approval, rejection, application and disconnection in both themes on desktop and phone.
- The Python release and security suite passed with 151 tests and two skips. The production dependency audit reported no known vulnerabilities.

## Packaging and publication

[ADR 039](../decisions/039-garmin-fit-distribution.md) applies unchanged. The root package, lockfile, installed Garmin FIT SDK and notices agree on 21.221.0. The installed agreement is dated October 12, 2022. Git contains no vendored SDK. Docker was unavailable locally. The [release workflow](../development.md#preparing-a-release-image-and-bundle) checks the image, SDK license, notices and recovery procedures before publishing the digest-pinned bundle and verification report.
