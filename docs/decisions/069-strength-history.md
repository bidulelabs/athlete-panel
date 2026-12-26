# 069. Keep performed set identity on the completion

## Record

Status: proposed

Date: 2026-12-26
 [Issue #533](https://github.com/bidulelabs/athlete-panel/issues/533) approves comparable history. The data representation is proposed for review.

## Context

A prescription row can move or disappear. An older log has a single added weight and an ordered count list. That total cannot establish how many implements the athlete held. A prescription can change after the athlete trains.

## Decision and rationale

Snapshot movement key and variant with the recorded name. Extend the ordered results with optional per-set UUIDs and equipment details. Keep count lists and the old shared weight readable. Use the existing performed-date index and workout revision to select and cite the source. Agent Bridge binds the scoped comparison to an immutable proposal and reruns it at review and apply. The [feature specification](../features/strength-history.md) describes the public contract.

## Consequences

The [same read](../../plugins/training/strength-history.ts) follows corrections, linked sessions and undo without a second history store or backfill. Legacy set positions are only valid at their cited revision. Free-text equipment can limit comparisons. Revisit the index if measured costs for sparse movements justify a dedicated projection. Older releases can reject new JSON, so rollback after new writes needs the matching backup.
