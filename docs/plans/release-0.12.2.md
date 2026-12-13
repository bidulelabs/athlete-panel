# Release 0.12.2

The [December 13 release notes](../changelog.md#v0122-2026-12-13) cover [linked demo workouts](public-demo.md#linked-demo-workouts-2026-12-13) in `f808ea26`, the only change on main since v0.12.1. The [public demo deployment](../demo-deployment.md) refreshes the sample data. Private installations need no special upgrade steps.

## Local verification

- `pnpm check` passed with 2,114 unit tests. All 693 integration tests passed on a fresh PostgreSQL 17 test database. The production web and worker builds passed.
- After two synthetic refreshes with a non-superuser database owner, all 22 public demo browser checks passed using the restricted login. The partial workout and its Garmin recording appeared on one card in both themes on desktop and mobile.
- Ten private workspace browser checks passed, including the version in Settings and Plugins, training plan review and workout logging.
- The Python security suite passed with 149 tests and two skips. The production dependency audit found no known vulnerabilities.
