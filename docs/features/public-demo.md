# Feature: Public demo

## Purpose and scope

[Issue 202](https://github.com/bidulelabs/athlete-panel/issues/202) authorizes an opt-in shared synthetic workspace on Vercel Hobby and Neon PostgreSQL 17. Private installations retain their existing auth, migration and deployment procedures.

## Intended behavior

Only the exact server setting `ATHLETE_PANEL_PUBLIC_DEMO=true` activates public entry and demo restrictions. The sign-in screen tells visitors that everyone can see changes and asks them to use made-up data. **Enter Demo** signs into the seeded owner through the normal cookie, origin and rate-limit checks. Visitors may explore and log workouts. Public demo seeding activates **Cycling ZWO export** and **Smart trainer control** while keeping **Printable training week** disabled; private installations retain their opt-in defaults. The seeded three-week cycling plan includes structured percentage-of-FTP ramps, steady blocks, fixed-watt targets, watt bands, repeats and cues so every weekly cycling workout is immediately ready for **Preview ride**, **Download ZWO** and **Ride on trainer**. Plugin activation controls on **Plugins** are disabled with a read-only demo notice, and direct plugin activation requests, credential configuration, token issuance, agent enrollment and approvals, and race GPS file uploads return 403 with an explanation. Owner recovery and maintenance remain console operations.

Newly published stable releases stage a web-only build, refresh the dedicated database, and promote the candidate. An operator can explicitly deploy a published prerelease by its tag. A nightly or manual reset selects the exact release currently serving the production domain. Failed refreshes require operator retry.

## Acceptance scenarios

| Situation | Expected result |
| --- | --- |
| Flag missing or false | Private login, opt-in live plugin defaults and existing operation permissions apply. |
| Remote database with any name except `athlete_panel_demo` | Reset and seed refuse the connection before making changes, even with both demo flags set. |
| Missing reset confirmation | Reset stops before DDL, including for a loopback `*_test` database. |
| Visitor submits a GPX course or FIT reference effort | The server returns 403 before reading or storing the file. |
| Visitor views **Plugins** or sends a plugin activation request on the public demo | The **Plugins** page shows a read-only demo notice with switches and deployment buttons disabled; direct `host/plugins` requests return `403 public_demo_restricted` before modifying `host.settings`. |
| CLI starts agent enrollment on the public demo | The server returns `403 public_demo_restricted` before reading the body, spending an enrollment allowance or storing a connection. |
| A beta or release candidate is published | Publication skips automatic deployment and database refresh. |
| Preparing a release fails | Existing domain and data continue to serve visitors. |
| Vercel accepts promotion while the public domain still serves the previous build | Actions waits up to two minutes for the staged deployment ID. During that wait, it retries domain lookups after network or HTTP 5xx errors. Permission errors or a domain pointing to another project stop the job immediately. |
| Reset completes | Previous sessions and visitor edits disappear. **Cycling ZWO export** and **Smart trainer control** are active (**Printable training week** stays off), **Trainer** appears in navigation, and opening **Easy miles** in the current week shows **Preview ride**, **Download ZWO** and **Ride on trainer**. |
| Deployment identity missing or inconsistent | Reset-only job stops before touching data. |

## Observed implementation

The [demo workflow](../../.github/workflows/demo-deploy.yml) uses published Git tags and Vercel deployment metadata. The [dispatcher policy](../../instance/public-demo.ts) checks authenticated operations before invoking their handlers. [Demo seeding](../../scripts/seed-demo.ts) and the [progressive demo plan](../../scripts/lib/demo-plan.ts) activate **Cycling ZWO export** and **Smart trainer control** only for public demo runs and populate ZWO- and trainer-ready cycling workouts, verified live by [the visitor smoke check](../../scripts/lib/check-public-demo.ts). [Database verification](../../tests/integration/public-demo.test.ts) exercises two full reset cycles plus local opt-in parity on isolated storage. The [implementation record](../plans/public-demo.md) lists local checks and changed files. Live rollout evidence belongs in the deployment run.

## Operating procedure

Follow the [setup and recovery guide](../demo-deployment.md) and [development command reference](../development.md#command-reference). The [public demo decision](../decisions/032-public-demo.md) records the isolation requirements.
