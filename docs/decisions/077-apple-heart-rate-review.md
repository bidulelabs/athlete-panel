# 077. Confirm a heart-rate sensor for one Apple workout

## Record

Status: accepted for local implementation on 2026-12-31 by the [owner request](../plans/apple-health-workout-import.md#workout-sensor-review). Extends [076](076-apple-heart-rate-matching.md) for readings left pending by strict automatic matching. The matching limits are implementation choices.

[Decision 078](078-automatic-heart-sensor.md) supersedes the requirement to confirm every heart-only sensor and the ban on choosing between competing series. The owner review safeguards still apply.

## Context

A belt can supply several different measurements at a single whole-second timestamp while the watch adds a few unrelated points. The uploader gives the receiver a source label and sample identities. It cannot establish that a generic label always names the same physical sensor. Trusting the largest group or relaxing the query that selects a workout could attach ambient measurements.

## Decision and rationale

Keep automatic checks intact. Let the owner inspect a qualifying alternate series, including a writer that never uploaded a workout. Require a clear, visible workout, independent agreement with its summary, adequate coverage and a current owner confirmation for that run. Compare the preview again in the domain transaction. Attach just the selected sample identities. Bind approval to the workout facts and source evidence. Withdrawal blocks automatic alternate matching on that workout until the owner makes a fresh choice.

Keep individual samples and compute same-second means only for a reviewed, regular high-rate stream that passes [the cadence checks](../features/apple-health-import.md#confirm-a-heart-rate-sensor). Share the computation across charts and the existing scoped agent read. Pending samples remain private.

## Consequences

The owner can recover a staged series without a full history resend while it is fresh. One confirmation cannot authorize future workouts. Unresolved collisions remain unavailable. Deletion or changed evidence can invalidate the decision, and a detached sample retains its original receipt time. Reconsider per-workout review if the phone supplies a stable device identity and explicit workout membership. Migration and recovery follow the [upgrade procedure](../development.md#apple-heart-rate-matching).
