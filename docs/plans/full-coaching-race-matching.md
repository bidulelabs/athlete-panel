# Full coaching and past race matching

## Scope

On 2026-12-22 the owner asked to implement the proposed Full coaching defaults after confirming that race matching was excluded. The requested scope includes all past races within shared activity history, link proposals, route imports on owner application and batches of up to 20 races. It excludes automatic downloads and changes without owner confirmation. [Decision 054](../decisions/054-full-coaching-race-matching.md) records the approach.

## Implementation

- [Permission defaults](https://github.com/bidulelabs/athlete-panel/blob/608ff0e42bef16c3ee3c523086847e8c5e0d68ca/packages/contracts/src/coaching-access.ts) and the [approval form](../../plugins/agent-bridge/connection-access.tsx) show a history-wide choice and allow individual selection. The summary, connected agents, receipt and CLI describe the stored grant.
- [Race matching](../features/race-matching.md#agent-workspace) resolves dates, batches and selected races at read and proposal time. The [agent guide](../ai-agents.md#match-past-races) describes each batch and owner decision.
- The [upgrade procedure](../development.md#race-recording-upgrade) covers pinned plugin versions, CLI refresh and rollback.

## Verification

The [preset tests](../../tests/unit/coaching-access.test.ts) exercise opt-outs, unavailable Race analysis and public demo defaults. [Integration tests](../../tests/integration/race-matching.test.ts) exercise more than 20 races, excluded dates, independent digests and approval before any download. [Browser coverage](../../tests/e2e/agent-connect.spec.ts) includes switching presets, resetting, reading the receipt and asking the CLI for the next batch. All fixtures are synthetic.

The local verification on 2026-12-22 passed both type checks, 2,423 unit tests and 895 integration tests. The production web, CLI and worker build passed. A private synthetic workspace passed 74 browser checks across desktop and phone, including planning, race matching, reviews and workout logs in both themes. A separate public demo workspace passed eight checks, including confirmation that its Full coaching screen and standalone connection omit race matching. Lint reported warnings and no errors. No live Garmin account, existing athlete connection or production deployment was used.

## Review follow-up

The [batch regression](../../tests/integration/race-matching.test.ts) reproduced a proposal that stayed ready after a new race displaced a skipped race. Review and application now check the same complete batch as submission. All 17 race matching tests passed in an isolated database, including the unchanged selected race, blocked provider call, mixed permission scope and invalid batch numbers.

The iPhone CI trace showed two unauthorized responses during one calendar visit and a cancelled login navigation. Two [session tests](../../tests/unit/workspace-read.test.ts) verify a single redirect when requests overlap, including when local cleanup fails. All 25 [iPhone calendar checks](../../tests/e2e/offline-calendar.spec.ts) passed locally with the original navigation and saved data assertions.
