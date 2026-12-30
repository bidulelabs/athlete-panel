# 074. Count an Apple Health workout and its Strava copy once

## Record

Status: proposed. Recorded on 2026-12-27. The owner asked to prefer any identifiable Apple Health recording app over a matching Strava copy while keeping Strava-only sessions. The thresholds and recovery rules are implementation choices. [Feature specification](../features/apple-health-import.md#strava-copies) · [Task record](../plans/apple-health-workout-import.md#strava-copies)

## Context

The same session can arrive as two Apple Health UUIDs in separate batches. Excluding Strava removes independent recordings too. By the time the original arrives, Training may have [automatically linked](026-apple-health-automatic-linking.md) the first recording to a plan.

## Decision and rationale

Use the [Apple importer](../../plugins/apple-health/reconcile-copies.ts) to check the old and new local days under the domain lock. Treat the single matching recording from a named writer other than Strava as the original. The upload identifies the app that saved a workout but does not prove which app recorded it first. Multiple possible originals stay separate. A hidden copy retains its HealthKit identity, private workout window, readings and route. Only its shared Activity Records row becomes inactive. A genuine withdrawal removes the window. All existing readers see the same visible activities, including when the uploader is disabled.

Keep the automatic link and the visibility change in one owner-reviewable history entry. An undone entry protects all restored recording IDs on replay. Leave conflicting owner decisions alone. This narrows the later-arrival rule in [ADR 026](026-apple-health-automatic-linking.md) to allow an automatic link to move to a unique match.

The original timer limit missed copies even after a history resend when the writers counted pauses differently. Allow a bounded difference with stronger distance evidence and compatible elapsed or paused times. Apply the same uniqueness check across both rules so a close timer cannot win by hiding a competing candidate. The [feature specification](../features/apple-health-import.md#strava-copies) owns the thresholds.

The owner also requested support for inconsistent indoor flags, long stops, shortened exports and repeated Strava writes. Apply the extra allowance only to unedited runs when Strava’s timer covers its entire interval and the other app reports a pause. The original interval then bounds how much stopped time Strava could have included. A shorter export needs an identical start and the same indoor classification. These checks let the athlete review weekly volume using the original timer while keeping the ordinary limits for other activities.

Evaluate repeated writes as a group around one unique original. Besides identical summaries, allow small start and indoor flag differences only when each Strava timer reproduces the original elapsed time and the distances closely agree. Compare the full spread so a series of small shifts cannot connect separate sessions. A competing original for one entry disqualifies the group. Keep each copy independently reversible. A pair of competing plan links must never be reassigned to the same original, and a new repeat cannot make an earlier recording eligible for automatic linking again.

An indoor export arriving later could restore an already matched standard copy even though both exports fit the same paused run. Use the same maximum start spread for either combination of indoor flags. Keep the tighter absolute distance limit between different classifications and require identical distances within each classification. The individual checks against the original still apply.

The owner requested distance as the deciding measurement for two near-simultaneous Strava runs and for a complete Strava summary of two successive runs. Limit this exception to isolated groups with matching endpoints or with timing and distance evidence for both segments. Ordinary matches still prefer the original app. The second segment can start hours after the summary, so use the existing window index to find affected local days and confirm each saved activity date. Treat both segments as a single decision and leave linked segments in place. Resolve a segment’s own Strava copies first and retain that independent decision when the combined run is restored or withdrawn. The same retained-window, correction, exclusion and Undo rules apply to either writer.

## Consequences

Similarity cannot prove a common origin. A close match can be wrong and paused workouts may differ enough to remain separate. The owner can page through [Recent changes](../features/training-workspace.md) to undo even an older match while its revisions are current. Training marks a copy restoration as final. Undoing that restoration could otherwise hide the last recording after the other app withdraws its copy. Reconsider the [limits](../../tests/unit/apple-workout-copies.test.ts) if the sender supplies a shared origin identifier or the source labels change. Existing history is checked on resend. No schema change or phone write is required.
