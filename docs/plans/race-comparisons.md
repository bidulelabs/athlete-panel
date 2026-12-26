# Race comparison verification

[Issue #455](https://github.com/bidulelabs/athlete-panel/issues/455) · [Feature specification](../features/race-comparisons.md)

The first commit isolates the reusable result and manual fixtures. The remaining work extends Race analysis and Agent Bridge, reusing existing grants, split measurements and proposal review. Local verification uses a disposable PostgreSQL 17 cluster and separate synthetic production builds for base and head. No provider credentials or real athlete records. No deployment.

- Domain fixtures exercised clock separation, reversal, partial outcomes, chronological trends, common slope windows, both unit systems, reversed routes, ambiguous passes and changed starts.
- Local `pnpm check` passed including strict types, boundaries, docs and 2,897 unit tests. Lint reported warnings. All 1,176 integration tests passed. The focused run of 54 race integration tests passed again after coverage refinements.
- Production builds passed. Sixteen Playwright checks exercised keyboard swapping, failed-request retry, interval navigation and stale selection on desktop and phone in both themes. The standalone client and owner operation agreed without sensor access. Calendar planning, completion logging and reload passed on both devices in both themes. The six comparison checks passed again after fixing desktop action spacing and covering both pointer and keyboard input.
- See the implementation PR for the final commit, complete suite results, synthetic gallery and CI state.

## Follow-up to the review of 44b69cb9

The original build reproduced the lost owner clock in a real browser. Five targeted tests exposed the missing query binding for lesson and pacing proposals, the grant expiry window, the owner clock and the trend identity error. The fixes preserve the exact server query and independent clocks, check grant expiry at the final write, and distinguish race events from recorded streams. Suggestion metadata uses one batch for the current page with explicit ordering.

All 66 focused domain and integration checks passed, including denial of an overnight recording and loss of split access between review and application. All 16 desktop and mobile cases passed against the rebuilt application. The comparison fixture now shows independent changes of −2:30 official, −2:35 watch and −3:00 owner in the standalone CLI and browser.
