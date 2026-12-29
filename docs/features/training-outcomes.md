# Training outcomes

## Purpose and scope

Decide whether to keep the current approach, change the next block or repeat a test. Review the capability named in an [accepted phase objective](phase-objectives.md). Training volume, feedback and conditions can inform advice. They cannot establish that the block caused a change.

## Intended behavior

**Specification status** — Approved behavior and examples in [#539](https://github.com/bidulelabs/athlete-panel/issues/539). The selection and correction details below are implementation choices for review.

In Season, open the active objective once the review window starts. Show its status alongside the title. Expand for the accepted baseline, intended change, target, follow-up, actual change and limitations. Evidence shows the method, comparable and excluded attempts, reasons and links. Keep attendance and the athlete's own experience separate. Leave future objectives, ordinary logging and one-off coaching questions available without a new step.

Use the latest eligible completed attempt on or before today within the inclusive review window and after any linked baseline day. Break same-day ties by newest benchmark attachment. Never replace a later eligible result with a stronger earlier one. Require the accepted unit, direction, protocol and version. Check recorded interval bounds using the linked comparison when available. Describe differences in conditions, limited coverage and incompatible or partial tests. A change to the phase, baseline or accepted source requires reassessment.

For an athlete-reported measurement the owner selects a completed workout, confirms the stated protocol and enters a result in the accepted unit. For a qualitative check only the athlete can give the assessment. Record skipped, incomplete or incompatible tests explicitly. Allow one answer per objective revision per local day. Correct that answer with its current revision. Do not reuse answers after revising the objective. Keep a missing measurement distinct from zero.

For a numerical objective report the signed difference from baseline. Report changes in percentages as percentage points. Measure the distance to the acceptable set, including both endpoints of a range. Zero distance means met. A smaller positive distance means progressing. Other comparable results mean not met. A missing baseline or a lack of eligible results means insufficient evidence.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| 12% baseline, goal at most 8%, eligible results 8% then 9% | Progressing, down three percentage points, still one point above target | [Domain cases](../../tests/unit/training-outcome.test.ts) |
| All 16 workouts completed and test skipped | Insufficient evidence, with separate attendance and feedback | [Keyboard and CLI](../../tests/e2e/training-outcome.spec.ts) |
| Higher target, inclusive range, missing baseline, unconfirmed check | Apply the correct direction or band. Leave unknown results unknown | [Domain cases](../../tests/unit/training-outcome.test.ts) |
| Changed baseline, superseded protocol, limited power access or replaced lap | Show exclusions or refuse access. Block a stale proposal at review and apply | [Integration](../../tests/integration/training-outcome.test.ts) |
| The review covers different dates or recordings, or an earlier decision has no coverage information | Keep the decision visible and label its evidence unavailable for comparison. Never reopen the original connection | [Restricted decision tests](../../tests/integration/training-outcome.test.ts) |
| Correct a report after owner approval | Earlier decision stays intact with a reassessment indication. Rejecting a new proposal leaves the plan alone | [Integration](../../tests/integration/training-outcome.test.ts) |

## Contracts and constraints

Use the [version 1 query and citation](../../packages/contracts/src/outcome-evidence.ts) and [typed result](../../packages/contracts/src/training-outcome.ts). The owner and Agent Workspace use the same evaluation. Agent Workspace requires a private [Full coaching connection](adaptive-coaching.md#intended-behavior) with training history and access to objectives and outcomes. A past plan can be reviewed if its start and the objective dates are shared. Contiguous history and planning dates can cover an ongoing block. Require the linked baseline date, or the objective start for an unlinked numerical baseline, and coverage of the review period. Restrict results and counts to shared dates and sources. Enforce benchmark, exercise, activity, race, recording and sensor permissions before selection. Show feedback, notes, conditions and prior decisions only within the active role. Health interpretation is a separate authorized read.

The [coaching reference](../../.agents/skills/athlete-panel-training-coaching/references/training-outcome.md) covers advice and [weekly review](../plans/weekly-coaching-review.md). Supply the original citation alongside a fresh matching objective selection for optional weekly evidence. A read saves nothing. Only on request draft exact pending sessions, a matching retest, a revision of the objective or a phase edit. Require the destination's normal authorization and revision checks, owner review and Apply. Recording a coaching decision requires Full coaching and an eligible programming action. Refresh stale evidence and propose again. Rejection, audit and conflict-safe undo follow the existing workflow.

## Observed implementation

[Training](../../plugins/training/outcome-read.ts) resolves sources, [evaluates](../../plugins/training/outcome-evaluation.ts) the result and stores only explicit [owner reports](../../plugins/training/engine/handlers/objective-report.ts) in existing versioned records.

[Agent Bridge](../../plugins/agent-bridge/outcomes.ts) checks current access and replays cited evidence at proposal review and Apply. A fresh citation includes a `coverageDigest` for the effective review dates, activity access and applicable recording and sensor selections. Benchmark coverage also includes the dates available for excluded attempts outside the review window. A missing or changed fingerprint blocks replay.

For history, check up to ten recent visible decisions, including those from weekly reviews. A new objective revision sets `reassess`. For the same revision, compare the saved `basisDigest` with the current one only when coverage matches. A change to the phase or supporting records then sets `reassess`. Missing or different coverage sets `priorDecisions[].differentCoverage` and leaves the earlier evidence unavailable for comparison. The owner and agents see the same rule. Neither uses the previous connection’s permissions to reconstruct evidence.

Static inspection and synthetic cases do not establish training causality or real-device measurement accuracy.

## Verification and release

Follow the [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation) and [agent roles upgrade](../development.md#agent-roles-upgrade). Reconnect agents after the reset. Older decisions keep their original evidence without a backfill. For a new proposal, [read the outcome again](../development.md#training-outcomes-upgrade).

See [architecture](../architecture.md), the [design decision](../decisions/539-training-outcomes.md) and [issue #539](https://github.com/bidulelabs/athlete-panel/issues/539).
