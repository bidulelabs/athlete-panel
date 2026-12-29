# Release 0.22.0

The [December 29 release notes](../changelog.md#v0220-2026-12-29) cover changes since v0.21.2 through [PR #573](https://github.com/bidulelabs/athlete-panel/pull/573) at `d4b56a07`. The [agent upgrade](../development.md#agent-roles-upgrade) ships Agent Bridge and Contracts 3.0.0 together. Migrations 010 and 011 introduce roles and retire earlier connections. Every agent needs a fresh approval.

## Verification

- All 10 [release tag tests](../../tests/security/test_release_tags.py) and 24 unit tests for the web version, release metadata and feedback passed. All six links in the new entry match the release paths and headings. Earlier entries are unchanged.
- The generated setup guide, CLI and agent inventory identify v0.22.0. The CLI checksum and all 28 inventory file sizes and checksums match.
- Formatting, lint, both TypeScript checks, generated files, import boundaries and documentation checks passed locally. The local environment restricted sockets, temporary image storage and Docker. Use the PR and tag workflows for the full suites, browser tests, build and installation checks.
- The [FIT packaging review](../release-readiness.md#fit-redistribution-decision) follows [ADR 039](../decisions/039-garmin-fit-distribution.md). The package pin, lockfile, installed SDK and notices agree on 21.223.0. Its license is dated October 12, 2022. Git contains no vendored SDK. The bundle adds a signed agent manifest and retains the image reference by digest.

The [release workflow](../development.md#preparing-a-release-image-and-bundle) verifies the tagged commit before publishing the image, signed agent tools, deployment bundle and reports. The [signing key](../development.md#signed-agent-publication) belongs in the protected release environment. Operators upgrade private servers separately.
