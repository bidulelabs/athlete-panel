# Comparable strength history

## Purpose and scope

Before the next set, decide whether to repeat the last load or change the dose. The athlete can check this in workout details or while logging. The comparison works without a connection to an assistant. It neither estimates a maximum lift nor progresses a program automatically. No benchmark designation is needed.

## Intended behavior

Show the movement list and selected exercise in the existing workout and completion views. The count of exercises with sets is independent of workout completion. Jump to an exercise on a long list, or use the arrow keys, Home and End. **Log workout** carries the selection into logging. **Log set** opens a single set editor. **Add set** and **Repeat last set** stage independent results. A correction keeps the set identity. Check the draft in **Review log** before **Save completion**. Pressing Enter during set entry never saves the session. Substitutions and skipped exercises can be described in the session note without changing the prescription. A partial draft stays in the current tab.

**Back to workout** keeps an unsaved effort and note available through **Resume feedback**, including during a temporary Calendar disconnect while the session is valid. The feedback dialog stays open during a save. [Browser coverage](../../tests/e2e/completion-details.spec.ts)

[Issue #533 and the approved examples](https://github.com/bidulelabs/athlete-panel/issues/533) establish the scope. Show the most recent comparable **performed** sets below the exercise. Expand **Exercise history** for older sessions and explanations. A skipped session can explain a gap. It never replaces a result. An exercise without history keeps the ordinary compact layout. History links open the source workout.

Use **Log set** to enter a count or a hold, the counting convention, equipment and load. Confirm the actual equipment, even when starting from the planned setup. Choose **Unknown** for a performed set with no count. Leaving the item weight blank keeps the load unknown even when the prescription lists a total. A previously recorded total remains visible and editable when the item weights are missing. **Add set** stages the result in the workout log. Review the date and status and use **Save completion** to record it. Edit a set independently or remove it from the draft. The existing [completion and conflict rules](training-workspace.md) apply to manual and linked sessions. The recording supplies linked dates and measurements.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| 3 × 10 prescribed, 9 and 8 performed per side, then a skip | Show 9 and 8, partial status and performed date. Two 6 kg dumbbells add up to 12 kg | [Phone and desktop](../../tests/e2e/strength-history.spec.ts) |
| Hold, assisted pull-up, single implement, ambiguous repeated exercise or unknown count | Separate seconds, reps, equipment, added weight and assistance. Explain excluded rows | [Comparison tests](../../tests/unit/strength-history.test.ts) |
| Correction, undo, changed history, missing access or revoked connection | Owner and agent use the same actuals. Stale evidence blocks the proposal. No performed history through a denied read | [Database scenarios](../../tests/integration/strength-history.test.ts) |
| Role approval or legacy switch | Summary, receipt and Connected agents reflect the approved access | [Policy tests](../../tests/unit/coaching-access.test.ts) and [approval flow](../../tests/e2e/agent-connect.spec.ts) |

## Observed implementation

Training owns the [bounded read](../../plugins/training/strength-history.ts), [comparison](../../plugins/training/strength-comparison.ts) and [set editor](../../plugins/training/set-editor.tsx). The owner operation and [Agent Bridge](../../plugins/agent-bridge/strength-history.ts) use the same service. The [decision record](../decisions/069-strength-history.md) describes the storage choice.

### Identity and equipment

- The optional `movementId` is a stable cross-session key, independent of the prescription row ID. Without a key, match trimmed, whitespace-normalized, case-insensitive names only. Check the variant separately. **Exercise matching and counting** lets the athlete supply these fields and make the measure, load type and counting convention explicit. A saved result retains the original name, key and variant after a prescription edit.
- The [set contract](../../packages/contracts/src/strength.ts) extends `strengthSets` with an optional ordered `details` array. Use the tuple of workout ID, exercise row ID and set ID to identify a performed set. Cite the workout revision with it. New detailed sets have UUIDs. Earlier count lists use one-based slot IDs within that revision. Re-read them after any edit. One null rep entry represents a performed set with unknown reps or a timed hold. Holds store seconds separately.
- Equipment IDs and quantities must match regardless of order. Equipment uses [per-item weights](training-workspace.md#equipment-prescriptions). An unknown item weight leaves a total unknown unless explicitly recorded. Bodyweight has zero added load. Assistance stays separate from external kilograms. Never infer the actual implements from prescribed equipment or parse a descriptive load. A legacy shared total can accompany recorded counts. A weight alone establishes no sets. Adding detailed sets replaces the shared total with individual results.
- The service orders by performed date then workout ID descending, with up to 40 candidate workouts per query and 1–10 comparable sessions (default three). Continue from the last examined candidate, even on an empty page with a continuation. The read ends at the earlier of today and the authorized end date. A range starting after that cutoff is invalid. A same-day tie has no implied time of day. The comparison pairs original set positions in the two newest sessions on that page. It reports repetition or hold changes only at equal known load and external load changes only for like equipment. Assisted sets have no computed progression.

## Agent Workspace

The [query and result schemas](../../packages/contracts/src/strength-history.ts) define `POST /api/agent/strength-history`. Follow the [CLI guide](../development.md#comparable-strength-history) for a sample. Require training history and `includePerformedExercises`. Apply history dates before selecting candidates. Feedback and RPE require history follow-up access. A strength comparison and its citation include shared limitation choices but omit private explanations. Read those at the source with [workout history and notes access](reported-feedback.md). Inventory and preferences remain in planning context under the independent equipment permission. The comparison reads no saved inventory. The returned `ownerPath` requires an owner session.

On an explicit request to change the next dose, copy the returned `strengthEvidence` into a separate proposal for one future workout’s exercises. Keep the existing planning digest and expected revision. Preserve the exercise IDs returned in context, including position-based IDs on older exercises. The proposal binds the query, grant, returned sources, revisions and ordered results. Submission, review and application rerun the comparison. Refresh after a conflict. Only the owner applies or rejects changes, with the usual audit and revision-checked undo.

For an athlete-reported correction, use `athleteReported: true` and `allowStrengthLogs` in the approved performed period. Set edits also need `allowWorkoutLogs`. Keep unreported set details and IDs intact. When formatted values coincide, review includes the exact changed set details. A historical read grants neither permission. See [strength log proposals](agent-training.md#strength-log-proposals) and the [upgrade procedure](../development.md#comparable-strength-history).
