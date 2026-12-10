# Release 0.11.0

The December 10, 2026 release adds optional race priorities (`A`, `B`, `C`), priority-aware taper and recovery planning in the agent skills, other races on the way in Preparation, the Races **Season** block, **Copy from another race** for food plans and briefings, opt-in agent nutrition settings proposals, the optional live-activated **Smart trainer control** personal plugin (`personal-plugins/trainer-control`), the streamlined **Health history** page and the **Charts** link to Health merged since v0.10.0. The release branch started at `e7a7c74` on `main`.

## Release notes and verification

- The [v0.11.0 changelog](../changelog.md#v0110-2026-12-10) covers the upgrade from v0.10.0: no SQL migration, updated plugin composition recording (Athlete 1.9.0, Training 2.24.0, Health history 1.3.0, Charts 2.3.0, Agent Bridge 2.16.0 and optional live-activated Smart trainer control 0.1.0, with Contracts 2.31.0), agent CLI compatibility, race-connection re-approval for nutrition proposals, race priority context refresh, and rollback from the matching backup. All 20 links in the v0.11.0 entry (18 tagged repository documentation links and 2 release/documentation footer links) were verified against local files, headings or intended destinations, and earlier changelog entries remain byte-for-byte identical to `main`.
- `pnpm check` passed on Node 22.22.0 and pnpm 11.28.8, including formatting, lint, generated-file freshness, import boundaries, both TypeScript checks, all 1,663 unit tests across 103 files, and documentation validation across 121 files.
- `pnpm test:integration` passed all 539 tests across 36 files on a clean disposable local PostgreSQL 17 container (`compose.test.yml`).
- The production web and worker build (`pnpm build`) passed.
- The Python security suite passed 145 tests (2 Linux-only skipped) on macOS, and `scripts/release-ci.py` parsed the committed `v0.11.0` changelog entry cleanly.
- `pnpm audit --prod` reported the same single moderate advisory on direct production dependency `fast-xml-parser` 5.12.0 (`GHSA-7cfw-w2rf-f3jc`, fixed in `>=5.12.1`) as for v0.9.0 and v0.10.0, and zero high or critical advisories. [Advisory](https://github.com/advisories/GHSA-7cfw-w2rf-f3jc)
- Not run locally: the browser, container and history-security suites. All required CI gates (`verify`, `publication-security` and `container-installation`) run on the release PR before merge and again on the `v0.11.0` tag before publication.

The [release procedure](../development.md#preparing-a-release-image-and-bundle) governs publication from the merged commit. The [v0.11.0 verification report](https://github.com/bidulelabs/athlete-panel/releases/download/v0.11.0/verification.json) records the published image digest and the installation, upgrade and recovery rehearsals for that image once published.
