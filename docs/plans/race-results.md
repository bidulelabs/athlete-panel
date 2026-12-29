# Race result implementation

## Scope

[Issue #451](https://github.com/bidulelabs/athlete-panel/issues/451) adds [official results](../features/race-results.md) to a single race review. The [agent integration](../features/agent-training.md#race-result-proposals) separates structured access, result drafts and lesson suggestions. [Decision 056](../decisions/056-race-results.md) records the permission boundary.

The owner subsequently requested all five remaining permissions by default for new Full coaching connections. The [preset](https://github.com/bidulelabs/athlete-panel/blob/608ff0e42bef16c3ee3c523086847e8c5e0d68ca/packages/contracts/src/coaching-access.ts) uses the existing January 1 through approval date selection on private instances with Race analysis. This changes the initial selection in the [approval form](../../plugins/agent-bridge/connection-access.tsx). Only the stored grant authorizes agent operations. The owner still confirms and applies each proposed result.

## Local verification

Used local synthetic PostgreSQL databases, the production web build and the standalone agent. No personal activities, Garmin credentials or private deployment were involved.

- `pnpm check` passed, including 2,438 unit tests, both TypeScript configurations, plugin boundaries, generated contracts, skill adapters and documentation. ESLint reported warnings and no errors. The year recap prefers an official finish without adding a workout to activity totals.
- `pnpm test:integration` passed 914 tests. The result tests cover a revised recording, concurrent saves, expiry, revocation, rejection, duplicate submission, owner acknowledgement, undo and private fields. Future race planning and lesson access alone could neither read nor propose official results.
- `pnpm build` passed. All 94 race browser cases passed across desktop and phone, including both themes and keyboard navigation. After clarifying the permission receipt, 18 additional browser checks passed, including four repeated agent cases, Calendar navigation, cancellation, sport planning and workout logging. Reviewed synthetic screenshots in both themes.
- A manual finish of 1:42:08 survived a failed request, retry and reload. Copying a watch duration of 1:44:12 into the race clocks left the official time intact and showed a 2:04 difference. The form retained a zero rating. Switching to DNS with a draft finish clock focused the conflict, and clearing the clock allowed a stationless DNF.
- The standalone agent read one selected race, checked and submitted a 26:03:07 result with a suggested lesson. The owner had to acknowledge the facts before Apply. The history link showed the saved time after approval.
- A long synthetic history moved the desired race onto a later page. The navigation test now filters for its race before checking keyboard focus. Reusing previously populated matching fixtures also produced duplicate recordings. Repeated the browser suite on a fresh synthetic workspace.
- After changing the Full coaching preset, 44 desktop and phone cases passed across Agent connect, Race history and Race matching. Verified checked controls, opt-outs, reset, switching profiles, the permission receipt and the standalone agent’s actual permissions. A new Full coaching grant could draft a result with a suggested lesson. The old metrics-only grant could not. An unconfirmed proposal left the race untouched.

## PR review follow-up

- Reproduced two authorization and freshness failures with synthetic data. Changing a shared manual completion now invalidates a result draft at submission, review and application. A grant that expires during application rolls back the result and leaves the proposal pending. A grant without access to the manual completion sees no change.
- Changed terrain in a second tab before the first save. After reload, the form kept the official 6:42:08 and five-minute stop, then saved the refreshed estimate and station arrivals. With 19 lessons already saved, the form kept both new entries until the owner chose one.
- `pnpm check` passed with 2,439 unit tests and a fresh generation check against the committed contracts reference. `pnpm test:integration` passed 916 tests. The production build passed, as did 114 desktop and phone cases across Race review, Race history, agent race plans and workout logging.

## Release

Follow the [coordinated upgrade](../development.md#race-results-upgrade). Existing grants retain their prior access.
