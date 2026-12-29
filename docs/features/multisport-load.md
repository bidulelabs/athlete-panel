# Feature: Weekly training by sport

## Purpose and scope

Decide whether more endurance time also gave you the running distance, climbing or downhill practice your event requires. Start from the week you are already reviewing in Calendar or Charts. Keep the existing summary, chart periods, zone charts and overnight measures available. This review makes no recovery diagnosis or readiness score.

## Intended behavior

Specification status: approved scope and interaction in [issue 541 and its desktop and phone examples](https://github.com/bidulelabs/athlete-panel/issues/541).

- Open **By sport** on demand. Compare planned and recorded work and applicable phase goals. Inspect a sport for dates, sources, measured sessions and missing data. Keep the normal phone logging path short.
- Count a linked effort once. Preserve unresolved sports and disclose potential overlaps. Keep running time, distances and ascent and descent for each sport separate. Compare matching periods, including weeks in progress. A day without records says nothing about rest.
- Keep cardiovascular work, performed strength and reported effort distinct. Show what a missing sensor, profile setting or report prevents measuring. Changing units or the start of the week should agree across surfaces.
- Support the same question through a bounded [weekly read](agent-training.md#weekly-review-protocol). Respect each [access choice](adaptive-coaching.md#intended-behavior). Advice saves nothing. Only a separate request with planning access may propose moving, shortening or substituting named sessions. Preserve the objective and show the sport tradeoff before owner review.

## Acceptance scenarios

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| The workspace refreshes while the athlete inspects Running | The dialog shows the latest sessions for the same week and sport. Escape returns focus to the same row. Changing weeks or losing that sport clears the selection. | [Calendar and Charts](../../tests/e2e/multisport.spec.ts) |
| Two hours riding indoors and one running | Three endurance hours, one running hour. The ride remains visible without distance or heart rate. | [Domain cases](../../tests/unit/multisport.test.ts) |
| Ski ascent increases while running descent falls | The two directions are visible together. A measured zero, missing descent and a date without records remain distinct. | [Synthetic week](../../tests/fixtures/multisport.ts) and [browser checks](../../tests/e2e/multisport.spec.ts) |
| Combined Trainer and watch ride, clipped dates, or an uncertain manual duplicate | Count a combined ride once, keep measurements from out-of-window watches private and flag uncertain totals. | [Access tests](../../tests/integration/multisport.test.ts) |
| Sunday or Monday, metric or imperial, no maximum heart rate | The owner and equally authorized agent receive the same dates and base units. HR coverage remains independent of the estimate. | [Parity tests](../../tests/integration/multisport.test.ts) |
| Only training or activities shared, sets or feedback withheld, grant revoked | Return only permitted facts. Deny missing or revoked access. Draw no conclusions from health records. | [Access tests](../../tests/integration/multisport.test.ts) |
| Replace an aerobic run with a ride | Preflight and owner review show both sports. A changed target week or cited recording requires fresh evidence. Reject leaves the plan intact. Applying supports conflict-safe undo. | [Proposal tests](../../tests/integration/multisport.test.ts) |
| Include a [phase outcome](training-outcomes.md) with a proposed substitution | Require separate outcome access. Keep the outcome and sport totals distinct and refresh the proposal after a correction. | [Combined review](../../tests/integration/training-outcome.test.ts) |
| Keyboard or narrow phone | Retry a failed read, open Running, dismiss back to the row and follow the same week to Charts. | [Two themes](../../tests/e2e/multisport.spec.ts) |

## Observed implementation

[Training](../../plugins/training/multisport-read.ts) selects the existing weekly cohort through today. Planned dates use scheduled prescriptions. Manual completions use performed dates and recordings use provider local dates. The same weekdays seven days earlier form the comparison only when fully shared. [Calculation version multisport-v1](../../plugins/training/multisport.ts) uses seconds and metres. Known counts and missing counts accompany sums. A zero with no observations means an empty cohort. A null value means all applicable observations are missing. Changes require measured, complete totals on both sides and no possible manual overlap.

Running, cycling (including indoor), swimming, hiking, walking, rowing, ski touring, cross-country skiing and wheelchair runs and walks contribute measured endurance time. Strength, unresolved sports and other activities remain separate. Only resolved runs contribute running descent. Distance stays within sport. A phase target is the applicable weekly range for the phase at the start of the week. Partial observations never establish goal completion.

The [shared view](../../plugins/training/sport-review.tsx) shows dated source sessions and links. [Activity Records](../../plugins/activity-records/history.ts) retains combined provider identities inside the window. A combined ride with any out-of-window watch conservatively uses its own original measurements. A recorded average heart rate is independent of watch zones. [Estimated TRIMP](../../plugins/training/session-load.ts) uses the same duration, average and current resting and maximum heart rates as [Charts](charts.md). Hard counts explicit hard or very hard feelings. RPE stays separate. Performed set counts follow [strength history](strength-history.md), including logged sets with an unknown repetition count.

## Contracts and constraints

The [typed result](../../packages/contracts/src/multisport.ts) is available through the owner read `training.multisport-load` and the optional `multisport: true` field of [weekly review](../../packages/contracts/src/weekly-review.ts). Match recordings by source, ID, revision and date. The weekly selection and response limits apply. See [architecture](../architecture.md).

Training or activities history is required. Activity averages require activities. Profile units require context and HR estimates additionally require a configured profile. Follow-up and performed exercises each require their own training option. No health source is queried or counted. Use independent authorized health reads for any further analysis. Upcoming sessions and targets require a planning window. The optional target in the agent breakdown requires that window to cover the same full week. A selected objective retains its separate grant and revision checks. Include `outcomeEvidence` only with the matching objective and outcome permission. The result remains in `basis.outcome` alongside the optional sport breakdown.

The [bridge](../../plugins/agent-bridge/weekly-review.ts) checks grants, plugins, dates and expiry. Weekly evidence binds the scoped current and earlier records, revisions, settings and authorized plan. [Proposals](../../plugins/agent-bridge/weekly-proposal.ts) require that evidence and the separate planning digest. Only pending sessions within the shared upcoming window can change. Preview each edit and the before and after by sport. Recheck at review and apply. Refresh stale evidence and submit a replacement for owner approval. Preserve existing rejection, audit and undo behavior. Source activities, personal zones and health preferences stay unchanged.

## Verification and release details

Use the [coordinated upgrade and verification guide](../development.md#multisport-review-upgrade). No new SQL or grant is required. Run the synthetic week on both builds with the same profile and calendar boundary. Keep individual results and release status in the [task record](https://github.com/bidulelabs/athlete-panel/issues/541).
