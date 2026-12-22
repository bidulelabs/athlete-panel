# 052. Keep one completion when linking two cycling recordings

## Record

Status: proposed
Recorded on: 2026-12-21
Status basis: [Request #458](https://github.com/bidulelabs/athlete-panel/issues/458) requests both recordings on one workout.

## Context

A Garmin recording can arrive before Trainer saves. Linking a second completion or clearing the first would risk counting twice or losing the existing log.

## Decision and rationale

Reuse the [Trainer recording decision](048-trainer-recordings.md) and its single visible activity. Activity Records owns the pairing. Training projects the selected source onto the existing completion. Use a private workout action to inspect the two original recordings and correct the pair.

The owner subsequently requested [automatic linking](../features/activity-summary.md#automatic-linking-and-undo). Use only complete Garmin scans and saved Trainer rides with one existing workout link. Check uniqueness in both directions. The broader review rule vetoes ambiguous candidates before applying the stricter timing checks. This avoids order-dependent results on paginated imports.

Keep the first source and method on the pair. Persist a dismissible notice because the worker may finish when no browser is open. Undo restores the original link using current measurements and preserves the latest workout log. A stored separate decision prevents a later sync from reversing the owner's choice.

## Consequences

The existing activity, chart and history readers see one ride. Separating a pair restores two activities and requires a compatible remaining source. This does not generalize to arbitrary providers or multiple independent workouts. Reconsider the model if a third primary source is needed. Apply migration 008 before starting the matched web and worker. Rollback requires the corresponding pre-upgrade backup and application artifacts.

## Relationships

[Workout ride recordings](../features/activity-summary.md#workout-ride-recordings) · [Verification](../plans/workout-ride-sources.md)
