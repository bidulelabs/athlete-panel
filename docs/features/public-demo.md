# Feature: Public demo

## Purpose and scope

[Issue 202](https://github.com/bidulelabs/athlete-panel/issues/202) authorizes an opt-in shared synthetic workspace on Vercel Hobby and Neon PostgreSQL 17. Private installations retain their existing auth, migration and deployment procedures.

## Intended behavior

Only the exact server setting `ATHLETE_PANEL_PUBLIC_DEMO=true` activates public entry and demo restrictions. **Enter Demo** signs into the seeded owner through the normal cookie, origin and rate-limit checks. Visitors may explore and log workouts. Credential configuration, token issuance and agent approvals return 403 with a visible explanation. Owner recovery and maintenance remain console operations.

Published releases stage a web-only build, refresh the dedicated database, and promote the candidate. A nightly or manual reset selects the exact release currently serving the production domain. Manual redeployment accepts published release tags. Failed refreshes require operator retry.

## Acceptance scenarios

| Situation | Expected result |
| --- | --- |
| Flag missing or false | Private login and existing operation permissions apply. |
| Missing confirmation or ineligible DB name | Reset stops before DDL. |
| Preparing a release fails | Existing domain and data continue to serve visitors. |
| Reset completes | Previous sessions and visitor edits disappear. A fresh visitor can enter and see this week's seeded workouts. |
| Deployment identity missing or inconsistent | Reset-only job stops before touching data. |

## Observed implementation

The [demo workflow](../../.github/workflows/demo-deploy.yml) uses published Git tags and Vercel deployment metadata. The [dispatcher policy](../../instance/public-demo.ts) checks authenticated operations before invoking their handlers. [Database verification](../../tests/integration/public-demo.test.ts) exercises two full reset cycles on isolated storage. The [implementation record](../plans/public-demo.md) lists local checks and changed files. Live rollout evidence belongs in the deployment run.

## Operating procedure

Follow the [setup and recovery guide](../demo-deployment.md) and [development command reference](../development.md#command-reference).
