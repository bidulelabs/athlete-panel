# Phase objectives

## Purpose and scope

When reviewing a block, check what change you wanted and how you planned to measure it. An objective describes an intention. Weekly targets describe a prescription. A completed workout alone cannot establish progress.

## Intended behavior

[Issue #538 and its approved examples](https://github.com/bidulelabs/athlete-panel/issues/538) define the workflow. Choose **Training plans → Phases & targets**, select the phase, then **Add objective**. Ordinary plans need no extra fields. Open the objective line for baseline, target, review date, method, evidence and rationale. Choose **Revise** or **Retire** to change it. These actions leave the schedule and weekly targets untouched.

Choose a measurable target or range, or give a qualitative check for the athlete to answer. Missing baselines stay unknown. Keep the accepted measurement, direction and protocol when evidence changes. A different phase on similar dates cannot take over an objective. Review a proposed change separately from a phase edit or scheduled test.

## Acceptance scenarios

| Decision | Expected behavior | Synthetic verification |
| --- | --- | --- |
| Reduce a hill repeat gap from 12% to at most 8% | The signed target change is −4 percentage points, including on a phone | [Domain](../../tests/unit/phase-objectives.test.ts) and [keyboard workflow](../../tests/e2e/phase-objectives.spec.ts) |
| The athlete has no measured baseline or prefers a qualitative check | Awaiting measurement or the stated check. Zero stays measurable | [Domain](../../tests/unit/phase-objectives.test.ts) |
| A recording changes under the same ID, the protocol is replaced, a workout is skipped or a race moves | Flag changed evidence. Keep the accepted target, baseline, source, review date and protocol | [Source and revision tests](../../tests/integration/phase-objectives.test.ts) |
| Duplicate, unschedule or delete a plan, move or remove the phase, edit on two devices | No copy of an objective or prior result. Reject invalid phase references and stale changes | [Phase conflicts](../../tests/integration/phase-objectives.test.ts) |
| Read only, missing source grant, expired or revoked access, out-of-range dates | Hide unshared evidence and derived comparisons. Refuse unauthorized changes | [Access](../../tests/integration/phase-objectives.test.ts) and [connection defaults](../../tests/unit/coaching-access.test.ts) |
| Review a change from 10% to 8%, reject it or undo after an unrelated edit | Exact preview. Only an approved objective changes. A later objective edit blocks undo | [Review and undo](../../tests/integration/phase-objectives.test.ts) and [browser review](../../tests/e2e/phase-objectives.spec.ts) |

## Observed implementation

Training stores one active objective per [calendar phase](plan-phases.md) plus retired records. The [engine](../../plugins/training/engine/handlers/objective.ts) requires the original phase to cover the effective start through the final review day. Revise or retire first if moving the phase would exclude those dates. Retired records remain in history even if the phase is deleted. The current plan model has no separate archive flag. Unscheduled and deleted plans expose no phase view. Another scheduled plan may show the same dated phase. Duplication creates no objective or result.

The [reader](../../plugins/training/objective-read.ts) resolves a selected completed workout, an optional feedback reference or a [benchmark attempt](workout-benchmarks.md) in one snapshot. Workout-linked numbers are explicitly reported. For example, enter the measured gap and describe how to repeat the hill test. No gap is inferred from planned intervals. A benchmark uses the actual eligible value, units, direction, citation and protocol version. A race reference pins the selected event and date. Changes to the recording, completion, attempt eligibility, protocol or race trigger a new review. A corrected value needs an explicit revision. A source may be removed explicitly.

### Agent Workspace

The [access rules](adaptive-coaching.md#intended-behavior) apply. A private planning connection needs `planning.objectives.read`, a visible scheduled plan and the phase ID. Ordinary reads include objectives wholly within the inclusive planning dates. Outcome access can also include objectives from shared training history. The [scoped read](../../plugins/agent-bridge/objectives.ts) uses the profile timezone. No planning snapshot or decision is saved. Training history, activity history, feedback and benchmark rights remain independent. Check source dates, selected recording IDs, sport and performed-set permissions for benchmark results. A linked race requires the selected event in the planning window. Withheld evidence hides links, accepted baseline, method, rationale and change. Feedback links never copy notes.

With `planning.objectives.propose`, propose one create, revision or retirement. Use the exact read digest, phase revision and applicable objective revision. Include all authorized rows in the digest, even retired objectives in shared history. The plan must be visible for planning. Both the existing objective and any proposed dates must fit the planning window. Require access to the existing and proposed evidence. Check again at owner review and Apply. Replacement proposals need fresh evidence after a conflict. The owner can reject or undo through [proposal review](agent-training.md#proposal-review-presentation). Phase edits require `allowPhaseChanges`. A retest needs a separate permitted workout or benchmark scheduling proposal. Coaching decisions keep their own permission and programming requirements.

## Contracts and constraints

[Contracts](../../packages/contracts/src/phase-objective.ts) export `ObjectiveQuery`, `ObjectivePage`, `ObjectiveCommand`, `ObjectivePreview` and `PhaseObjectiveView`. Both owner and agent receive the [same projection](../../plugins/training/objective-view.ts). Each row carries `objective.id`, `revision`, `phaseId`, `phaseRevision`, `status`, `startDate`, inclusive `reviewFrom` and `reviewDate`, `measure`, `source`, `race`, `method`, `eligibility`, `evidenceStatus`, `delta` and `ownerPath`. A one-day window has identical endpoints. For measurable goals, use `measure.direction` (higher, lower or range), `unit`, nullable `baseline`, `target` and optional `upper`. The delta is the signed target minus baseline, or distance to the nearest point in the range. It never describes achieved progress.

The [weekly review](agent-training.md#weekly-review-protocol) can cite a shared objective and its accepted source without proposing any objective edit. The proposal shows the title and review dates and links to the phase. Changed or withheld evidence requires reassessment.

The [training outcome read](training-outcomes.md) uses the accepted revision and review window. With separate outcome permission, the objective read also includes dated objectives in shared training history. Proposal dates remain unchanged. [Consumer fixture](../../tests/fixtures/phase-objectives.ts) · [Storage decision](../decisions/538-phase-objectives.md)

## Verification and release details

Follow the [coordinated upgrade](../development.md#phase-objectives). Run `pnpm db:migrate` during maintenance to refresh the plugin composition before restarting the web and worker services together. Refresh agent downloads. Check the active role and objective access after [reconnecting](../decisions/agent-connection-reset.md).

See the [agent workflow](../ai-agents.md#set-a-phase-objective) and [skill scenarios](../../tests/unit/phase-objectives.test.ts). Execution results belong in the PR.
