# Standalone agent setup

On 2026-12-14 the owner requested implementation of [issue #373](https://github.com/bidulelabs/athlete-panel/issues/373). [Feature specification](../features/agent-training.md#standalone-agent-setup) · [Distribution decision](../decisions/042-standalone-agent.md) · [User guide](../ai-agents.md#connect-an-agent)

## Local verification

Synthetic browser captures show the [private connection dialog on desktop](../images/standalone-agent/private-connect-desktop-light.png), the [demo dialog on a phone in dark mode](../images/standalone-agent/demo-connect-mobile-dark.png) and the [demo inbox with two visitor drafts and a read-only sample](../images/standalone-agent/demo-inbox-desktop-light.png).

The [browser helper](../../tests/support/agent-cli.ts) fetches public files from an isolated synthetic instance, checks the version, checksum, skill links and schemas, and invokes the download in a fresh directory with a temporary home and empty executable search path. The [private test](../../tests/e2e/agent-connect.spec.ts) also declines a replacement request, reads history and verifies server disconnection. The [demo test](../../tests/e2e/workspace.spec.ts) checks proposal review, both decisions, the read-only example and revocation from the browser.

On 2026-12-14, `pnpm check` passed with 2,143 unit tests and 138 documentation files. All 704 integration tests passed. The production web and worker build succeeded. The local browser runs passed all 26 public demo and 54 private agent checks across desktop and phone Chromium, including both themes.

A separate two-server exercise used a single temporary home. Both origins paired and returned context, the private connection continued to work after demo disconnection, and both profiles were removed after disconnection. No public release, private deployment or external model session was used.

The final build passed 26 demo checks and 14 focused private checks covering the copied prompt, pairing, version display, race shortcut and workout logging. The disposable [local rehearsal](../../scripts/rehearse-local.py) served the CLI, restarted successfully and completed the upgrade checks on two clean runs, including the default temporary directory. Earlier runs saw an intermittent HTTP 500 on a development workspace read. One reported a missing SWC helper. The cause was not established.
