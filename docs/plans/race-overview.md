# Race overview implementation

[Issue #452](https://github.com/bidulelabs/athlete-panel/issues/452) brings [race preparation](../features/race-preparation.md), [recordings](../features/race-matching.md) and [results](../features/race-results.md) together on [Overview](../features/race-overview.md).

## Scope

The view reuses the existing read permissions in [decision 055](../decisions/055-race-history.md) and [decision 056](../decisions/056-race-results.md). The owner receives the existing complete history projection. Agents receive a separate scoped response. No original file, coordinates, private notes or proposal authority are added by the overview. There is no independent state to backfill or undo.

## Local verification

Used a separate synthetic PostgreSQL workspace, the standalone agent and a production web build. No owner data, external activity fetch or private deployment was involved.

- The desktop and phone owner flow rejected a result proposal, returned to the unconfirmed race, then explicitly acknowledged and applied a replacement. The return action focused the same race and showed the saved official time of 26:03:07.
- A simulated clock crossed midnight in the profile timezone in both themes. Recovered from a failed history read and checked a same-day race switch with a dirty target. The original stored target remained unchanged.
- `pnpm check` passed with 2,443 unit tests and no lint errors. Lint reported 514 warnings. `pnpm test:integration` passed all 920 tests. `pnpm build` passed.
- A 98-case desktop and mobile run passed across the affected race workflows. After the changes to the saved watch snapshot and recorded route link, 52 overlapping checks passed on a fresh synthetic instance. Both themes, narrow phone layouts and keyboard navigation were covered.

- CI exposed four workflows on both desktop and mobile that still expected Course after a race switch. All eight cases passed locally after checking Overview and opening Course explicitly. The tests also check the selected race and tab after a reload and retain the draft and GPX assertions.

## Release

Follow the [coordinated upgrade](../development.md#race-overview-upgrade). The race overview adds no stored fields or operations that require a new grant.
