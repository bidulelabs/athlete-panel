# 074. Count an Apple Health workout and its Strava copy once

## Record

Status: proposed. Recorded on 2026-12-27. The owner asked to prefer any identifiable Apple Health recording app over a matching Strava copy while keeping Strava-only sessions. The thresholds and recovery rules are implementation choices. [Feature specification](../features/apple-health-import.md#strava-copies) · [Task record](../plans/apple-health-workout-import.md#strava-copies)

## Context

The same session can arrive as two Apple Health UUIDs in separate batches. Excluding Strava removes independent recordings too. By the time the original arrives, Training may have [automatically linked](026-apple-health-automatic-linking.md) the first recording to a plan.

## Decision and rationale

Use the [Apple importer](../../plugins/apple-health/reconcile-copies.ts) to check the old and new local days under the domain lock. Treat the single matching recording from a named writer other than Strava as the original. The upload identifies the app that saved a workout but does not prove which app recorded it first. Multiple possible originals stay separate. A hidden copy retains its HealthKit identity, private workout window, readings and route. Only its shared Activity Records row becomes inactive. A genuine withdrawal removes the window. All existing readers see the same visible activities, including when the uploader is disabled.

Keep the automatic link and the visibility change in one owner-reviewable history entry. An undone entry protects all restored recording IDs on replay. Leave conflicting owner decisions alone. This narrows the later-arrival rule in [ADR 026](026-apple-health-automatic-linking.md) to allow an automatic link to move to a unique match.

The original timer limit missed copies even after a history resend when the writers counted pauses differently. Allow a bounded difference with stronger distance evidence, compatible elapsed times and enough extra stopped time on the shorter timer to explain the gap. Equal paused times alone would let two uninterrupted recordings with very different finishes match. A shortened export still needs the stricter evidence of a recorded stop and nearly identical distance. The [feature specification](../features/apple-health-import.md#strava-copies) owns the thresholds.

Use the same [distance rules](../../plugins/apple-health/workout-copies.ts) across measured distance sports. Group by local day and exact Apple workout type before matching. The [sport catalog mapping](../../plugins/apple-health/workout-sports.ts) determines eligibility. A broad family such as water sports cannot establish a match. Indoor variants of running, cycling and rowing need stronger timing and distance evidence. Missing measurements and sports such as yoga retain the narrower limits.

Test repeated Strava exports against the same unique original and the spread of the whole group. Slightly different start times, distances and indoor flags can describe the same paused session. Every variant must account for the original elapsed time. Each ordinary copy remains independently reversible.

The owner requested distance as the deciding measurement when the clocks agree closely but a pair disagrees materially on distance. Require an isolated pair with consistent timers and tightly matched starts and finishes. Use a larger distance allowance for two uninterrupted Strava exports than for a pair from different writers. Where two Strava recordings agree closely on distance but count pauses differently, preserve the paused timer with heart rate if the other timer falls within the observed limits. Unexplained overlaps stay visible. A distance correction can reverse which writer wins, so protect an undone pair in either direction.

A complete Strava summary can cover two successive segments. Check the combined distance and both segments’ timing before resolving ordinary copies. Otherwise a short final segment can cause the full summary to be hidden as a copy of the first segment. Require a single qualifying summary and final segment. Allow only verified exports of the first segment alongside them and retain those independent decisions through Undo and withdrawal. Leave linked segments in place. The second segment can start hours after the summary, so use the existing window index to find affected local days and confirm each saved activity date. The same retained-window, correction, exclusion and Undo rules apply to either writer.

Training restores an entire change atomically. Reuse an existing match only when its active history entry covers exactly the same hidden activity IDs at their current deletion revisions. A moved workout link belongs to the change but does not count as a hidden activity. If a combined match splits, renew the remaining segment’s revision and record its independent match so the owner can still restore it. Keep the superseded entry intact for history and let Training reject stale Undo requests.

## Consequences

Similarity cannot prove a common origin. A close match can be wrong and paused workouts may differ enough to remain separate. The owner can page through [Recent changes](../features/training-workspace.md) to undo even an older match while its revisions are current. Training marks a copy restoration as final. Undoing that restoration could otherwise hide the last recording after the other app withdraws its copy. Reconsider the [limits](../../tests/unit/apple-workout-copies.test.ts) if the sender supplies a shared origin identifier or the source labels change. Existing history is checked on resend. No schema change or phone write is required.
