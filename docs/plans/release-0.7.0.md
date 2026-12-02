# Release 0.7.0

The December 2, 2026 release includes offline phone calendar support, calendar date-range loading, recorded strength loads and agent strength-log proposals, Apple Health and Garmin activity sport corrections, live Printable week plugin activation, assistant connection defaults, permission receipts, paged assistant workspace lists, the Next.js 16.4.6 security update, and the runtime image `tar`/build-tool removal merged since v0.6.0. The release branch started at `1f1de63` on `main`.

## Release notes and verification

- The [v0.7.0 changelog](../changelog.md#v070-2026-12-02) covers the upgrade from v0.6.0, including updated plugin composition recording, agent CLI compatibility and rollback from the matching backup. Its repository links point to the tagged documentation. All 17 links in the v0.7.0 entry (14 tagged repository documentation links, 1 upstream advisory link, and the release/documentation footer links) were verified against local files, headings or intended destinations, and earlier changelog entries remain byte-for-byte identical to `main`.
- `pnpm check` passed, including formatting, lint, generated-file freshness, import boundaries, both TypeScript checks, all 1,037 unit tests across 79 files, and documentation validation across 95 files.
- The Python security suite passed 119 tests on macOS (2 Linux-only skipped), including all 10 release-tag tests, and `scripts/release-ci.py` parsed the v0.7.0 changelog entry cleanly.
- The production web and worker build (`pnpm build`) passed.
- Local PostgreSQL integration, browser, container and history-security suites were not run locally because Docker Engine was not running; all required CI gates (`verify`, `publication-security` and `container-installation`) run on the release PR before merge and again on the `v0.7.0` tag before publication.
- `pnpm audit --prod` reported one moderate advisory on direct production dependency `fast-xml-parser` 5.12.0 (`GHSA-7cfw-w2rf-f3jc`, fixed in `>=5.12.1`) and zero high/critical advisories. [Advisory](https://github.com/advisories/GHSA-7cfw-w2rf-f3jc)

The [release procedure](../development.md#preparing-a-release-image-and-bundle) governs publication from the merged commit. The [v0.7.0 verification report](https://github.com/bidulelabs/athlete-panel/releases/download/v0.7.0/verification.json) records the published image digest and the installation, upgrade and recovery rehearsals for that image once published.
