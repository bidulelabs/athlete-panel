# Release 0.21.2

The [December 27 release notes](../changelog.md#v0212-2026-12-27) cover [PR #567](https://github.com/bidulelabs/athlete-panel/pull/567) at `cd22d898`, the only change on main since v0.21.1. The updated [Apple Health importer](../features/apple-health-import.md#strava-copies) checks older sessions on a history resend. There is no new SQL migration or plugin composition change.

## Local verification

- The [import rehearsal](apple-health-workout-import.md#long-stops-shorter-exports-and-repeated-runs) used synthetic recordings. Agent history, planning context and activity comparison choices returned the same 13 originals and 13 independent Strava sessions after matching and a reverse-order resend. All three returned the 30 Strava sessions after withdrawal of the originals.
- `pnpm check` passed with 3,240 unit tests. The production web and worker builds passed. The setup guide and CLI metadata identify v0.21.2 and the CLI matches its recorded SHA-256. All four links in the new changelog entry were checked against the release paths and heading anchors. Earlier entries and tracked media are unchanged.
- Eight Chromium checks passed using a restricted database role on an isolated instance. Desktop and mobile checks covered the version in Settings and Plugins, a separate Strava workout, Undo and replay in both themes.
- The Python release and security suite passed 187 tests and skipped two. The production audit reported one moderate [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) and no high or critical findings. Dependencies and the lockfile are unchanged.
- The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The package pin, lockfile, installed Garmin FIT SDK and notices agree on 21.223.0. The installed license is dated October 12, 2022. Git contains no vendored SDK. Image packaging and deployment bundle generation are unchanged.

The [tag workflow](../development.md#preparing-a-release-image-and-bundle) verifies the merged release commit and publishes the tested image, deployment bundle and verification evidence. A private instance requires a separate upgrade.
