# Permission updates for connected agents

On 28 December 2026 the owner requested an Update permissions option for existing agents so an athlete can authorize new capabilities without reconnecting. The workflow must also serve future permissions. The owner subsequently chose [role-based access](agent-roles-and-updates.md). These results describe the retired prototype. [Decision](../decisions/permission-updates.md)

## Local verification

Used a disposable local PostgreSQL 17 cluster, synthetic data and separate loopback builds for the earlier and updated browser flows. Docker was unavailable. No private instance, external publication or remote CI.

- The production build and repository check passed, including type checks, generated contracts, the six skill adapters, 3,250 unit tests and documentation links. Lint reported warnings with no errors. One run saw a process cleanup failure in the local setup tests. All 20 passed in isolation and the full check passed on retry.
- All 1,531 integration tests passed. After consolidating permission checks, 305 focused integration tests passed. The prototype grant tests exercised an older approval, expiry, revocation, stale reviews, excluded sensors and an unchanged bearer credential.
- All 46 selected desktop and mobile browser checks passed, including planning, logging, approval, renewal and the standalone CLI. A prior history review correctly became stale on permission change. The prototype CLI scenario verified rejection and a successful fresh review on the same connection.
- After clarifying prerequisite labels, eight focused browser checks passed on the final build. These include two new cases for an activity history connection without comparison rights. The athlete explicitly adds comparisons, heart rate averages and individual readings while keeping GPS off, including at a width of 320 pixels.
- Inspected 16 synthetic images in both themes on desktop and phone. The retired review recipe passed the focused gallery check using temporary snapshots before and after the permission changes. Both fixtures use private Full coaching with Garmin enabled and no upcoming races. Season planning coach has all available permissions. Uphill training coach excludes history notes, planning notes, individual readings and GPS.
