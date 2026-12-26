# Effort conditions verification

[Issue 537](https://github.com/bidulelabs/athlete-panel/issues/537) · [Feature specification](../features/effort-conditions.md)

The local baseline is 3f180069. A disposable loopback PostgreSQL cluster isolates the integration database and the two synthetic browser databases.

- The first complete checks passed 2,943 unit and 1,227 integration tests. Lint reported warnings. All six initial desktop and phone scenarios passed, including approval, standalone CLI, review and undo.
- Additional coverage checks a restricted linked race, hidden feedback, expiry, demo access, a date crossing and a long chart with a gap. All 14 focused integration cases passed.
- The reviewed decision is whether to compare the Riverside efforts when start air estimates differ. Keep the 12 minute watch gap visible and show why the two observations alone cannot attribute a slower time to heat.
