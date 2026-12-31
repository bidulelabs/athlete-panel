# 076. Match heart rate from one other Apple Health writer automatically

## Record

Status: accepted for strict automatic matching and historical recovery on 2026-12-29 by owner instruction recorded in the [execution record](../plans/apple-health-workout-import.md#automatic-cross-source-heart-rate). The [numerical limits](../features/apple-health-import.md#heart-rate-from-another-source) are implementation choices.

[Decision 077](077-apple-heart-rate-review.md) adds an owner review path for eligible pending readings. [Decision 078](078-automatic-heart-sensor.md) extends automatic matching to qualifying heart-only sensors and incidental readings.

## Context

The [v0.22 investigation](../plans/apple-heart-rate-investigation.md) identified a case where one app supplied the workout and another supplied the individual measurements. The upload has no sample-to-workout reference. Time overlap alone could attribute ambient readings to the wrong workout and expose them through an existing grant.

## Decision and rationale

Prefer exact-source matches. Accept a different writer only for one visible workout and one continuous series from included sources, with sufficient coverage and independent agreement with the workout summary. Apply the same decision to retained staging, new uploads and history resends. Reconsider affected matches under the import lock. A per-workout owner action would add recurring work without supplying a stronger signal of membership.

Keep the existing single workout reference and the writer on each sample. Reuse the normal charts, sensor grants and expiry policy. No schema change or phone update is required.

## Consequences

The association remains an inference. Pauses, another workout window, an unregistered Heart-only writer or missing summary data can prevent a legitimate match. A conflicting later batch can withdraw a match. Expired readings require another supply from the phone. Revisit these rules if the sender provides verifiable workout membership.
