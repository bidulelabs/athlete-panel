# Release 0.10.0

The December 8, 2026 release lets the owner turn Cycling ZWO export on and off live from Plugins on the standard release image, explains on each Plugins row what a pending deployment-based request is waiting for, and normalizes file modes in the Docker build so restrictive host umasks no longer break restricted backup and restore containers, with an access check before the backup rehearsal.

## Release notes and verification

- The [v0.10.0 changelog](../changelog.md#v0100-2026-12-08) covers the upgrade from v0.9.0: no SQL migration, updated plugin composition recording (Host API 1.9.0, Training 2.22.0, Agent Bridge 2.14.0 and Cycling ZWO export 0.2.0), and the return from a custom ZWO-enabled v0.9.0 build to the standard image. Its repository links use the tagged documentation URLs.
- `pnpm check` passed on Node 22.23.5 and pnpm 11.28.8, including formatting, lint, generated-file freshness, import boundaries, both TypeScript checks, all 1,485 unit tests across 97 files, and documentation validation across 110 files.
- The Python security suite passed 145 tests (2 skipped) on macOS.
- `pnpm audit --prod` reported the same single moderate advisory on direct production dependency `fast-xml-parser` as for v0.9.0 and zero high or critical advisories. [Advisory](https://github.com/advisories/GHSA-7cfw-w2rf-f3jc)
- Not run locally: `pnpm build`, the PostgreSQL integration tests, and the browser, container and history-security suites. All required CI gates (`verify`, `publication-security` and `container-installation`) run on the release PR before merge and again on the `v0.10.0` tag before publication.

The [release procedure](../development.md#preparing-a-release-image-and-bundle) governs publication from the merged commit. The [v0.10.0 verification report](https://github.com/bidulelabs/athlete-panel/releases/download/v0.10.0/verification.json) records the published image digest and the installation, upgrade and recovery rehearsals for that image once published.
