# Release 0.21.0

The [December 27 release notes](../changelog.md#v0210-2026-12-27) cover changes since v0.20.0 through [PR #563](https://github.com/bidulelabs/athlete-panel/pull/563) at `b414014b`. The [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation) applies host migration 007, Activity Records 012, Agent Bridge 009 and Race analysis 004 and 005. The [agent update](../development.md#troubleshooting-an-installed-build) includes the optional troubleshooting skill.

## Local verification

- Checked all 27 tagged documentation links against the source. Earlier changelog entries and all 42 tracked media files in the publication inventory are unchanged.
- `pnpm check` passed with 3,154 unit tests and 268 documentation files. Lint reported 817 warnings and no errors.
- Production web and worker builds passed. The setup guide and CLI metadata identify v0.21.0 and match the SHA-256 of the generated download.
- The [desktop GPS test](https://github.com/bidulelabs/athlete-panel/actions/runs/52131986543/job/161200807768) missed the simulated Garmin rate limit after navigation. The same failure reproduced on mobile. Blocking service workers in the [GPS tests](../../tests/e2e/race-gps.spec.ts) keeps requests visible to Playwright. A retry uses a separate race day. All 12 desktop and mobile cases passed locally with synthetic data.
- The Python security and release suite passed 187 tests and skipped two. The production audit reported one moderate [semver advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) for 7.7.3, fixed in 7.8.6. This release preparation leaves the dependency pins and lockfile unchanged.
- The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The root package, lockfile, installed Garmin FIT SDK and notices agree on 21.223.0. The installed agreement is dated October 12, 2022. Git contains no vendored SDK.

The [release workflow](../development.md#preparing-a-release-image-and-bundle) checks the tagged commit, runs the integration and browser suites and rehearses installation and recovery before publishing the verified image, deployment bundle and reports.
