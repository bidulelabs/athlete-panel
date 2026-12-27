# Fueling rehearsal verification

[Issue 542](https://github.com/bidulelabs/athlete-panel/issues/542) · [Feature specification](../features/fueling-rehearsals.md)

Baseline 3c22015b includes the effort conditions, weekly review and objective changes. Use a disposable loopback PostgreSQL cluster with separate synthetic test, baseline and proposed browser databases. No private instance or deployment.

For Cedar Ridge, compare two confirmed servings and 750 ml in 100 minutes with a planned three servings. Inspect differences in comfort at the same rates, two shorter sessions excluded, three warm sessions and an untested 37.5 g/h proposal. Check the owner can reject or approve just the workout.

The initial keyboard checks covered logging, editing, concurrent changes and deletion. The phone rerun passed in both themes for keyboard actions and quick Race Review after interruptions on the shared machine. Two planning tests now isolate changes to private logs by keeping the added workout outside the planning window.

The production build, repository checks (2,984 unit tests with lint warnings), documentation checks and staged preflight passed. The focused integration run passed 199 cases. The added ninth fueling case verifies both aliases of an overnight manual race, a withheld clock and a shortened history window. After host sleep interrupted earlier runs, all 1,280 integration tests passed across 68 files.

The first browser approval run caught an ordering change to an existing workout. Review now identifies the new trial even when Calendar reorders the day. Both device sizes passed the six nutrition permission, approval and undo cases after correction. The other 22 focused browser cases passed across desktop and phone, including both themes for rehearsal logging and quick results. The 320 px check also caught a clipped comfort badge and a narrow temperature selector. The comparison now wraps these controls.

All 28 scenarios passed together on the final build. CI caught a Race Review test that expected inline labels after the move to table headers. The updated test passed on desktop and phone. It checks column order, servings and totals for a missing report, zero and 1.5 servings. At 320 px the saved plan stays unknown and the 37.5 g total fits without a rate when duration is unknown.

## Review follow-up

The regression tests reproduced the overnight intake disclosure and the duplicate manual effort. They also caught an official time shared without structured results and a lost recording duration for the public demo owner. After correction, 383 targeted unit tests and 266 integration tests passed with one worker and synthetic data. Both TypeScript checks, formatting, import boundaries and documentation checks passed. Targeted lint reported warnings only.

## Final integration

The merge includes the training outcome, multisport, weather and Power reviews. New regression checks cover independent opt-outs and reject mixed outcome and fueling evidence. Both builds, 3,106 unit tests and 402 focused integration tests passed.

The 320 px browser check tried to mark a race **Did not start** with 1.5 servings still recorded. Race Review correctly refused the change. The test now verifies the warning and retained draft, explicitly clears the servings and checks that the saved plan no longer produces a fueling panel.
