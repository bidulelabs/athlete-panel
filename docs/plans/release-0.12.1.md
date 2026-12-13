# Release 0.12.1

The [December 13 release notes](../changelog.md#v0121-2026-12-13) cover the only change on main since v0.12.0, the [restricted database login fix](public-demo.md#repeated-runtime-role-provisioning-2026-12-13) in `9986e01f`. No new SQL migration or plugin version is needed.

## Local verification

- Checked the package version, both documentation links in the release entry and the unchanged earlier entries.
- `pnpm check` passed with 2,107 unit tests. All 693 integration tests passed on a fresh PostgreSQL 17 test instance. The production web and worker builds passed.
- Ten desktop and mobile browser checks passed on a synthetic private instance, covering the version in Settings and Plugins, training plans and workout logging in both themes.
- A non-superuser database owner completed two reset, migration and seed cycles on a separate synthetic demo database. All 18 desktop and mobile demo checks passed with the restricted login after the second cycle, including visitor sign-in and workout logging.
- The Python security suite passed with 149 tests and two skips. The production dependency audit found no known vulnerabilities.

## Publication

The [release workflow](../development.md#preparing-a-release-image-and-bundle) verifies the tagged commit and publishes the deployment bundle. The [demo deployment](../demo-deployment.md) checks visitor sign-in after promotion. The next scheduled reset provides a separate check that the live demo can reuse its restricted login.
