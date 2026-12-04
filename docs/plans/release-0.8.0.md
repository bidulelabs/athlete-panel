# Release 0.8.0

The December 4, 2026 release includes post-race review (Review tab, result editor, plan comparison, data notices and past race lessons), date-aware assistant workout logging with its additive Agent Bridge migration, opt-in public demo mode with staged releases and nightly resets, a five-second worker heartbeat interval, and parallelized CI browser and adoption rehearsals merged since v0.7.0. The release branch started at `9e64efe` on `main`.

## Release notes and verification

- The [v0.8.0 changelog](../changelog.md#v080-2026-12-04) covers the upgrade from v0.7.0, including the additive Agent Bridge migration (`003-requested-workout-log.sql`), updated plugin composition recording, agent CLI compatibility and rollback from the matching backup. Its repository links point to the tagged documentation. All 15 links in the v0.8.0 entry (13 tagged repository documentation links and the 2 release/documentation footer links) were verified against local files, headings or intended destinations, and earlier changelog entries remain byte-for-byte identical to `main`.
- `pnpm check` passed, including formatting, lint, generated-file freshness, import boundaries, both TypeScript checks, all 1,237 unit tests across 85 files, and documentation validation across 102 files.
- The Python security suite passed 130 tests on macOS (2 Linux-only skipped), including the release-tag and public-demo release tests, and `scripts/release-ci.py` parsed the committed v0.8.0 changelog entry cleanly.
- The production web and worker build (`pnpm build`) passed.
- Local PostgreSQL integration, browser, container and history-security suites were not run locally because Docker Engine was not running; all required CI gates (`verify`, `publication-security` and `container-installation`) run on the release PR before merge and again on the `v0.8.0` tag before publication.
- `pnpm audit --prod` reported one moderate advisory on direct production dependency `fast-xml-parser` 5.12.0 (`GHSA-7cfw-w2rf-f3jc`, fixed in `>=5.12.1`) and zero high/critical advisories. [Advisory](https://github.com/advisories/GHSA-7cfw-w2rf-f3jc)

The [release procedure](../development.md#preparing-a-release-image-and-bundle) governs publication from the merged commit. The [v0.8.0 verification report](https://github.com/bidulelabs/athlete-panel/releases/download/v0.8.0/verification.json) records the published image digest and the installation, upgrade and recovery rehearsals for that image once published.
