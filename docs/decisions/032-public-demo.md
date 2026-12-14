# ADR 032: Isolate the shared public demo

## Record

Status: accepted. Recorded on 2026-12-03; updated on 2026-12-10.

[ADR 041](041-demo-agent-access.md) supersedes the restriction on browser-approved external agents and their proposals. The remaining provisions still apply.

The owner requested an opt-in public deployment in [issue 202](https://github.com/bidulelabs/athlete-panel/issues/202), approved tightening the reset and upload boundaries in [PR 203](https://github.com/bidulelabs/athlete-panel/pull/203), and approved enabling Cycling ZWO export and Smart trainer control while locking plugin activation changes on the public demo in [PR 294](https://github.com/bidulelabs/athlete-panel/pull/294). [ADR 001](001-private-instance.md) governs private installations.

## Context

Visitors need to try planning and logging a workout without installing a server or providing credentials. They share the same synthetic athlete and can see each other's edits.

## Decision and rationale

Enable the shared login only with `ATHLETE_PANEL_PUBLIC_DEMO=true`. The public demo password is a fixture built into the sign-in form. Entry uses the existing owner session, origin and rate-limit checks. The login screen asks visitors to use made-up data. Public demo seeding activates Cycling ZWO export and Smart trainer control while keeping Printable training week disabled; private installations keep their opt-in defaults. The server blocks GPS uploads, plugin activation changes (`host/plugins`), credential changes, token issuance, and external agent enrollment and approvals. The **Plugins** page disables activation controls in public demo mode and explains that plugin settings are locked.

Run the web app on Vercel Hobby with a dedicated Neon PostgreSQL 17 database named `athlete_panel_demo`. GitHub Actions stages each new stable release, resets and seeds the database, then promotes the release. A prerelease requires manual deployment. A nightly refresh uses the release serving the domain. This keeps synthetic workouts current without a worker, private credentials or a copy of athlete data.

## Consequences

- Visitors can change workouts for each other. Every refresh erases those changes and expires their sessions.
- Visitors cannot enable, disable or queue deployment requests for plugins on the shared demo; the **Plugins** controls are disabled and direct `host/plugins` requests return `403 public_demo_restricted`, keeping Cycling ZWO export and Smart trainer control available to everyone between refreshes.
- The reset connection owns the demo database and its application schemas. The operator must select the dedicated database, and the script checks its name and explicit reset confirmation. A failed refresh can interrupt the demo until the operator retries. See the [recovery procedure](../demo-deployment.md).
- Reconsider when visitors need private uploads, individual accounts or durable edits, or when the demo requires a background worker.
