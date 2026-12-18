# 047: Record Trainer rides and review watch duplicates

## Record

Status: accepted

Recorded on: 2026-12-18

Status basis: The owner approved the [Trainer plan](../plans/trainer-recordings.md) on 2026-12-18. Approval covers automatic recording, partial finishes, temporary device storage and Trainer priority after explicit review. The match thresholds are implementation choices.

## Context

The athlete may ride a planned session with a Bluetooth trainer and a watch. Either recording can arrive first. A server outage at the finish must allow recovery without keeping resistance engaged. Counting both records inflates workload, while a similar start time alone cannot establish that two recordings describe the same ride.

## Decision and rationale

Trainer owns device control and the session clock. At the finish, Activity Records queues a single submission on the device until the server confirms the save. The server stores private heart samples separately from the activity. Training links eligible scheduled workouts through its existing completion rules. Early termination records a partial reason.

On confirmation, retain the two provider identities and present one activity, preferring Trainer values. Original import identifiers allow source replays and withdrawals. A rejected match remains separate. Both decisions survive refresh.

## Consequences

The athlete can ride without a watch and recover a finished ride after a network failure. Until review, two matching activities can both contribute to totals. A pending copy contains private data in the athlete's browser. Clearing site data before sync can lose it. Revisit this storage model if a single origin serves multiple athletes.

## Relationships

[Trainer](../features/trainer-control.md) · [Activity summary](../features/activity-summary.md) · [Architecture](../architecture.md)
