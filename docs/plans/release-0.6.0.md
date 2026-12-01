# Release 0.6.0

The December 1, 2026 release includes Apple Health workout import, GPX course analysis, race preparation and calendar changes merged since v0.5.0. The release branch started at `dcf266e` on `main`.

## Release notes and verification

- The [v0.6.0 changelog](../changelog.md#v060-2026-12-01) covers the upgrade from v0.5.0, including plugin migrations, agent CLI compatibility and rollback from the matching backup. Its repository links point to the tagged documentation. All 24 link targets were checked against the release paths or their intended destinations, including local checks of each documentation anchor.
- GPX course analysis landed after the v0.5.0 tag. Moving its two misplaced notes into this release restores the earlier changelog entries byte for byte to the published v0.5.0 source.
- `pnpm check` passed, including the two TypeScript checks and all 1,021 unit tests. `pnpm test:integration` passed all 396 tests on a disposable local PostgreSQL 17 cluster.
- The Python security suite passed 119 tests on macOS, including all 10 release-tag tests. The other two tests run on Linux in CI.
- The production web and worker build passed on retry. The first run reported Next.js security advisories. The npm registry listed seven moderate advisories for the 16.4.3 dependency on December 1. [Upstream advisories](https://github.com/vercel/next.js/security/advisories)

The [release procedure](../development.md#preparing-a-release-image-and-bundle) governs publication from the merged commit. The [v0.6.0 verification report](https://github.com/bidulelabs/athlete-panel/releases/download/v0.6.0/verification.json) records the published image digest and the installation, upgrade and recovery rehearsals for that image.
