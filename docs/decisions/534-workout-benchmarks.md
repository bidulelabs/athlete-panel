# 534. Resolve benchmark attempts against revisioned source records

## Record

Status: proposed

Recorded on: 2026-12-26

[Issue #534](https://github.com/bidulelabs/athlete-panel/issues/534) establishes the intended behavior. The storage and selection choices await review.

## Context

A linked workout and its recording represent the same performance. Corrections can replace measurements or sets, and a grant may permit only part of the history. Saving a global delta could reveal an earlier unshared recording.

## Decision and rationale

Store versioned protocols and attempted source references in a Training record. Keep the measurements in the original completion or recording. Retain the elapsed clock and sample coverage where verified at import. Timer duration and chart buckets can hide pauses and missing readings. Intersect access before the [shared result calculation](../../plugins/training/benchmark-read.ts) and recompute at review and apply. The [attempt citation](../../packages/contracts/src/benchmark-attempt.ts) binds the selection to its source revision. See the [feature specification](../features/workout-benchmarks.md) for the public boundary.

## Consequences

The approach preserves correction and undo without a second ledger of results. An incompatible protocol stays visible. Reads cost more as attempts accumulate, particularly for long recordings. Revisit the bounded read if measurements justify an indexed projection. New stored records and proposal commands require the matching backup and application for rollback.
