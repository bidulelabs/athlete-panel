# Release 0.20.0

The [December 26 release notes](../changelog.md#v0200-2026-12-26) cover v0.19.0 through [PR #528](https://github.com/bidulelabs/athlete-panel/pull/528) at `8671b026`. The [managed integrations upgrade](../development.md#managed-integrations) introduces host migration 006 and a plugin manager. Bundled migrations also cover Activity Records 009–011, Race analysis 003, Agent Bridge 008 and initial COROS and iGPSPORT storage on activation.

## Verification

- Checked all 22 tagged documentation links against the source. Earlier releases are unchanged.
- Formatting, lint (652 warnings), generated files, boundaries and both TypeScript checks passed. The first unit run hit a process group permission error in the local cancellation test. All 2,890 tests passed on a full unit rerun.
- Production web and worker builds passed. The generated CLI metadata reports 0.20.0 and matches the download’s SHA-256.
- The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The package pin, lockfile, notices and installed SDK agree on 21.223.0. The installed agreement is dated October 12, 2022. Git contains no vendored SDK.

The [release workflow](../development.md#preparing-a-release-image-and-bundle) verifies the tagged commit, including integration and browser suites, image contents, installation and recovery, before publishing the digest-pinned bundle.
