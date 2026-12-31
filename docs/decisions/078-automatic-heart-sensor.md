# 078. Automatically match a clear heart-rate sensor

## Record

Status: accepted on 2026-12-31 for PR #590 by [owner instruction](../plans/apple-health-workout-import.md#automatic-sensor-selection). Extends [076](076-apple-heart-rate-matching.md) and supersedes the confirmation rule in [077](077-apple-heart-rate-review.md). The numerical cutoffs are implementation choices.

## Context

A chest belt can supply nearly every second of a workout while a watch supplies a few unrelated readings. Requiring a click before the pending samples expire can prevent the athlete from comparing the two halves of a steady effort. The uploader supplies labels and timestamps without reliable hardware identity or workout membership.

## Decision and rationale

Use the existing importer and recovery worker. Keep exact-source priority, visibility, exclusions and independent agreement with the workout. For a heart-only sensor or several writers, require [dense observed seconds, consistent cadence and negligible competition](../features/apple-health-import.md#heart-rate-from-another-source). Choose a single writer per workout without a setting. A second credible sensor suspends an automatic choice. Offer qualifying sensors individually, with no default, and leave all readings private until resolved.

Keep automatic matches distinct from an explicit confirmation or withdrawal. Changes to a selection rotate its decision revision. The owner can remove the link, and a sync or replayed confirmation cannot undo removal. Keep the existing scoped agent read and its recording and sensor limits.

## Consequences

The [synthetic regression](../../tests/integration/apple-health.test.ts) covers page boundaries, late competition, recovery, removal and the authorized agent read. A generic label can still group multiple devices. Reconsider the inference rules if the phone supplies stable identities or explicit workout membership. [Upgrade and rollback](../development.md#apple-heart-rate-matching) require matched application artifacts and a backup.
