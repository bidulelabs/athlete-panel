# 455 · Reuse versioned performance observations across race comparisons

## Record

Status: proposed

Recorded on: 2026-12-26

Status basis: [Issue #455](https://github.com/bidulelabs/athlete-panel/issues/455) requests a reusable contract. The exact v1 schema, matching tolerances and evidence encoding await implementation review.

## Context

The athlete needs source-aware comparisons in the existing Races workflow. Ordinary activity consumers must remain usable when Race analysis is absent. A planning destination and two historical sources can have different permissions and revisions.

## Decision and rationale

Place the [neutral measurement schema](../../packages/contracts/src/performance-comparison.ts) in Contracts. Keep selection, official timing, matching and [calculation](../features/race-comparisons.md) in Race analysis. Reuse its interval and split services and return only derived overlaps. Bind an explicit comparison query and a digest over the scoped result, revisions and connection to the immutable proposal. Recompute under the existing owner application lock.

## Consequences

The UI and CLI share arithmetic and one revision policy. Read-only comparisons require no persisted snapshot. Replaying several recordings costs more than reading cached totals. Limit selection and evidence sizes and leave weak matches unexplained. Revisit these limits with measured longer-course use or a second activity consumer. A proposal based on changed evidence must be refreshed.
