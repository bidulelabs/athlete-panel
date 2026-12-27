# Standalone agent setup

On 2026-12-14 the owner requested implementation of [issue #373](https://github.com/bidulelabs/athlete-panel/issues/373). [Feature specification](../features/agent-training.md#standalone-agent-setup) · [Distribution decision](../decisions/042-standalone-agent.md) · [User guide](../ai-agents.md#connect-an-agent)

## Local verification

The [archived screenshots](https://github.com/bidulelabs/athlete-panel/tree/d1c32140d3150f78b29ed7aa784ab1d95a81796a/docs/images/standalone-agent) show the private connection dialog on desktop and the demo’s **Copy**, **Paste** and **Approve** steps on a phone in dark mode. The demo inbox contains two visitor drafts and a read-only sample.

The [browser helper](../../tests/support/agent-cli.ts) fetches public files from an isolated synthetic instance, checks the version, checksum, skill links and schemas, and invokes the download in a fresh directory with a temporary home and empty executable search path. The [private test](../../tests/e2e/agent-connect.spec.ts) also declines a replacement request, reads history and verifies server disconnection. The [demo test](../../tests/e2e/workspace.spec.ts) checks proposal review, both decisions, the read-only example and revocation from the browser.

On 2026-12-14, `pnpm check` passed with 2,143 unit tests and 138 documentation files. All 704 integration tests passed. The production web and worker build succeeded. The local browser runs passed all 26 public demo and 54 private agent checks across desktop and phone Chromium, including both themes.

A separate two-server exercise used a single temporary home. Both origins paired and returned context, the private connection continued to work after demo disconnection, and both profiles were removed after disconnection. No public release, private deployment or external model session was used.

The final build passed 26 demo checks and 14 focused private checks covering the copied prompt, pairing, version display, race shortcut and workout logging. The disposable [local rehearsal](../../scripts/rehearse-local.py) served the CLI, restarted successfully and completed the upgrade checks on two clean runs, including the default temporary directory. Earlier runs saw an intermittent HTTP 500 on a development workspace read. One reported a missing SWC helper. The cause was not established.

## Guided connection dialog

On 2026-12-14 the owner chose the three-step guide for private and demo connections. The [dialog](../../plugins/agent-bridge/connect-agent-dialog.tsx) keeps the manual download available and leaves the approval and proposal permissions unchanged.

The production build and `pnpm check` passed, including 2,143 unit tests. The first integration run encountered a migration recorded in the existing test database that this branch does not contain. All 704 integration tests passed on a new isolated test database.

After correcting a layout conflict with an older global style, 26 demo and 10 focused private browser checks passed on desktop and phone Chromium. They cover setup, terminal commands, clipboard fallback, race reminders, planning examples, connection and proposal handling, and workout logging in both themes. Additional visual checks at 320px and 390px confirmed that each step fits the viewport width. The copy checks use a simulated clipboard. No external model or live deployment was involved.

## PR review follow-up

On 2026-12-15 the [disconnect regression](../../tests/integration/agent-connections.test.ts) reproduced a pending proposal that remained applicable after the CLI's cancellation request. The server now revokes the matching grant even when a later enrollment has removed the expired pairing. The test verifies that applying the proposal returns `403 invalid_grant`, repeating disconnect succeeds and a second connection stays active.

The [demo storage checks](../../tests/integration/public-demo.test.ts) fill the shared allowance to within 128 bytes of 32 MiB. A planning read and a proposal submission each return `429 public_demo_limit` and leave no new row. Both succeed again when space is available.

The production build, all 704 integration tests on isolated PostgreSQL 17 and all 20 [connection browser checks](../../tests/e2e/agent-connect.spec.ts) on desktop and phone Chromium passed. The browser checks use the downloaded CLI and exercise cleanup during a subsequent enrollment.

## Demo limits and terminal verification

The second review on 2026-12-15 added coverage for an expired session whose database row still exists. The [demo tests](../../tests/integration/public-demo.test.ts) exercise all four history operations against the shared request budget. They also verify that two agents approved by the same session share 8 MiB, another visitor can still save a snapshot, and writes above either the session or 32 MiB global limit roll back. The [two-origin test](../../tests/unit/standalone-agent.test.ts) uses synthetic profiles and a simulated server.

The terminal dialog now shows the expected SHA-256 inside the copyable command. A local shell check launched the downloaded CLI with `--help` and stopped before running a modified copy. Browser checks verified the clipboard contents against the downloaded bytes and disabled copying on a missing, invalid or mismatched release file.

The production build and `pnpm check` passed with 2,144 unit tests. All 704 integration tests, 12 focused private browser checks and 26 demo browser checks passed on synthetic instances. The Chromium runs covered desktop and phone layouts in both themes, including workout planning and logging. No deployment was performed.

## Integration with coaching permissions

The merge with `main` at `47e2f496` retains Analyse, Plan and Full coaching in the approval form. The demo keeps the one-hour maximum and session-specific proposal controls. Applied coaching decisions join the shared read-only history and count toward the [demo storage limits](../features/public-demo.md#agent-connections). The standalone download includes the eight coaching references linked by the updated skill.

The merged production build passed. After renumbering the [demo decision](../decisions/043-demo-agent-access.md) to avoid a duplicate identifier, `pnpm check` passed with 2,170 unit tests. All 719 integration tests passed on isolated PostgreSQL 17. On synthetic instances, 20 focused private and 26 demo Chromium checks passed across desktop and phone in both themes.

## Prefilled approval codes

On 2026-12-16 the owner asked for approval links that prefill the code. The [pairing decision](../decisions/003-reviewed-proposals.md#amendment) preserves explicit approval. The [browser checks](../../tests/e2e/agent-connect.spec.ts) cover sign-in, an existing session, matching and malformed fragments, manual entry and a reload after the code is removed from the address bar.

The synthetic approval form shows the editable code and the permissions to review on desktop in light mode and on a phone in dark mode.

The production build and `pnpm check` passed with 2,182 unit tests. One coaching test inherited the enrollment limit from another suite. After isolating its synthetic request counter, all 727 integration tests passed on a disposable PostgreSQL 17 instance.

All 50 private and 26 demo Chromium scenarios passed on synthetic desktop and phone layouts in light and dark themes, including workout planning and logging. An additional WebKit run with an emulated iPhone found that closing the guide could lose focus. Focusing the opening button before showing the guide fixed the issue. All three targeted WebKit scenarios then passed. No deployment was performed.

The [review of PR #403](https://github.com/bidulelabs/athlete-panel/pull/403#discussion_r4950524555) prompted [unit tests for the fragment parser](../../tests/unit/agent-approval-code.test.ts). Removing uppercase normalization made the lowercase case fail. Restoring it passed all ten cases, including extra text, encoded separators, duplicate markers and repeated codes.

## Optional troubleshooting

On 2026-12-27 the owner requested an [optional skill](../features/agent-training.md#optional-troubleshooting) to inspect code matching the installed version and prepare bug reports or feature requests. [ADR 563](../decisions/563-agent-troubleshooting.md) describes the choice to serve build metadata only to active agents.

Two synthetic conversations exercised the delivered skill against local Git objects. With the v0.20.0 commit, the agent identified that the CLI rejected `weekly-review` before checking access, suggested the supported history summary and drafted a feature request. With a custom build and an apparent double count, it labelled the upstream comparison as approximate and drafted reproduction steps with fictional data. Neither draft included the supplied name, private origin or workout. Nothing was posted.

The skill validator, production build and `pnpm check` passed with 3,107 unit tests. All 1,368 integration tests passed on disposable PostgreSQL 17. Ten private and four demo Chromium scenarios passed on desktop and phone in both themes. The private build used a local fingerprint and the isolated demo build used a synthetic commit. The [downloaded CLI checks](../../tests/support/agent-cli.ts) compared both with App status and checked the public files for leaked revisions. In the isolated copy, disabling Agent Bridge removed the setup directory. No live instance was used or deployed.
