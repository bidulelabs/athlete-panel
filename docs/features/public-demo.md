# Feature: Public demo

## Purpose and scope

[Issue 202](https://github.com/bidulelabs/athlete-panel/issues/202) authorizes an opt-in shared synthetic workspace on Vercel Hobby and Neon PostgreSQL 17. Private installations retain their existing auth, migration and deployment procedures.

## Intended behavior

Only the exact server setting `ATHLETE_PANEL_PUBLIC_DEMO=true` activates public entry and demo restrictions. The sign-in screen tells visitors that everyone can see changes and asks them to use made-up data. **Enter Demo** signs into the seeded owner through the normal cookie, origin and rate-limit checks. Visitors may explore and log workouts. Credential configuration, token issuance, agent enrollment and approvals, and race GPS file uploads return 403 with an explanation. Owner recovery and maintenance remain console operations.

Newly published stable releases stage a web-only build, refresh the dedicated database, and promote the candidate. An operator can explicitly deploy a published prerelease by its tag. A nightly or manual reset selects the exact release currently serving the production domain. Failed refreshes require operator retry.

## Acceptance scenarios

| Situation | Expected result |
| --- | --- |
| Flag missing or false | Private login and existing operation permissions apply. |
| Remote database with any name except `athlete_panel_demo` | Reset and seed refuse the connection before making changes, even with both demo flags set. |
| Missing reset confirmation | Reset stops before DDL, including for a loopback `*_test` database. |
| Visitor submits a GPX course or FIT reference effort | The server returns 403 before reading or storing the file. |
| CLI starts agent enrollment on the public demo | The server returns `403 public_demo_restricted` before reading the body, spending an enrollment allowance or storing a connection. |
| A beta or release candidate is published | Publication skips automatic deployment and database refresh. |
| Preparing a release fails | Existing domain and data continue to serve visitors. |
| Vercel accepts promotion while the public domain still serves the previous build | Actions waits up to two minutes for the staged deployment ID. During that wait, it retries domain lookups after network or HTTP 5xx errors. Permission errors or a domain pointing to another project stop the job immediately. |
| Reset completes | Previous sessions and visitor edits disappear. A fresh visitor can enter and see this week's seeded workouts. |
| Deployment identity missing or inconsistent | Reset-only job stops before touching data. |

## Observed implementation

The [demo workflow](../../.github/workflows/demo-deploy.yml) uses published Git tags and Vercel deployment metadata. The [dispatcher policy](../../instance/public-demo.ts) checks authenticated operations before invoking their handlers. [Database verification](../../tests/integration/public-demo.test.ts) exercises two full reset cycles on isolated storage. The [implementation record](../plans/public-demo.md) lists local checks and changed files. Live rollout evidence belongs in the deployment run.

## Operating procedure

Follow the [setup and recovery guide](../demo-deployment.md) and [development command reference](../development.md#command-reference). The [public demo decision](../decisions/032-public-demo.md) records the isolation requirements.
