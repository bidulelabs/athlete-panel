# Effort conditions verification

[Issue 537](https://github.com/bidulelabs/athlete-panel/issues/537) · [Feature specification](../features/effort-conditions.md)

The local baseline is 3f180069. A disposable loopback PostgreSQL cluster isolates the integration database and the two synthetic browser databases.

- The first complete checks passed 2,943 unit and 1,227 integration tests. Lint reported warnings. All six initial desktop and phone scenarios passed, including approval, standalone CLI, review and undo.
- Additional coverage checks a restricted linked race, hidden feedback, expiry, demo access, a date crossing and a long chart with a gap. All 14 focused integration cases passed.
- The reviewed decision is whether to compare the Riverside efforts when start air estimates differ. Keep the 12 minute watch gap visible and show why the two observations alone cannot attribute a slower time to heat.
- The expanded local run passed 2,946 unit tests, 1,229 integration tests, the production build, six browser scenarios and preflight. The first gallery check identified a repeated empty workout example. The race recipe now exercises a separate past race before any result is saved.

## Local review fixes after f9063b8a

The scoped clock and comparison suites passed 20 integration cases, including older unattributed entries, changes of race, proposal previews and undo, overnight windows, missing clocks and two available temperature sources. The production build and `pnpm check` passed with 2,946 unit tests and lint warnings. The six browser cases passed on desktop and phone, including metric and imperial defaults, correcting an invalid threshold, keyboard use and the separate GPX label. Both light and dark captures were inspected locally.

## Combined review on top of #515, #538 and #540

The [combined cases](../../tests/integration/weekly-objective.test.ts) exercise a pending weekly edit alongside a private condition report and an uncited objective. The initial run caught a change in the weekly digest from an unrelated objective. The weekly check now uses the selected records and their revisions. An explicit objective citation remains binding. Changed prescribed rest still invalidates approval. Verify mixed commands, evidence from another grant, an expired report proposal and swapped digests before Apply.

The merged build passed 70 desktop and phone scenarios covering activity comparisons, connection permissions, effort reports, phase objectives and proposal review. The scoped checks include read-only and demo restrictions, both manual clock aliases and the full overnight window. No external lookup or deployment is part of these checks.
