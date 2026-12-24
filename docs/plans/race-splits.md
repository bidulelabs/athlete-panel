# Recorded race splits implementation

[Issue #454](https://github.com/bidulelabs/athlete-panel/issues/454) follows the merged [recording analysis](race-recording-data.md). The [feature specification](../features/race-splits.md) describes the calculation and approval boundary.

## Local verification

Used synthetic recordings, isolated PostgreSQL databases, the production web build and the standalone agent. No provider credentials or real athlete records were used. No private instance was deployed.

The initial browser run identified a mobile tap behind the sticky header. The test now centers the plot before the second touch and checks both the profile and map selection. A near-tie in the terrain fixture also showed conflicting rounded pace and direction, so the comparison now uses whole seconds.

The standalone pacing check showed that the owner needed to expand the ordinary race plan row to see instructions. The evidence panel now shows the source recording, target and before and proposed instructions together.

- `pnpm check` passed with 2,729 unit tests, strict types, dependency boundaries, contracts, skill adapters and 211 documentation files. Lint reported warnings and no errors.
- `pnpm build` passed for the web app, worker and standalone agent.
- `pnpm test:integration` passed with 1,083 tests. The dedicated race recording suite then passed all 35 cases, including additional DNF coverage, an obsolete stamp and a mismatched pacing target.
- All 24 focused Playwright cases passed on desktop and phone, covering both themes, keyboard and touch, retry, permission controls, read parity, stale evidence, lesson undo and owner confirmation for a future race. Both pacing cases passed again after styling the evidence links. Inspected synthetic captures in both layouts.
- Checked the [feature specification](../features/race-splits.md), API reference, setup and planning guidance, changelog, architecture and upgrade steps against the implementation. The existing recording storage and Full coaching decisions still apply. No new storage or service boundary was needed.
