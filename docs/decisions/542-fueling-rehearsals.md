# 542 — Derive intake from confirmed serving snapshots

## Record

Status: proposed

Recorded on 2026-12-27. [Issue 542](https://github.com/bidulelabs/athlete-panel/issues/542) approves the workflow. The architecture choice awaits review.

## Context

A later product edit can make a past experiment look different. Race results, stomach comfort, weather and activity measurements have different sharing rules. A general result grant must not expose nutrition or feedback.

## Decision and rationale

Store optional label fields alongside the existing serving snapshots in Training. Derive quantities and comparisons in Race Analysis for both the owner and the scoped Agent Workspace. Retain the existing Activity Records readers for observations and recording comparisons. Bind the returned evidence to one requested change and re-read it under the grant before applying. Review nutrition settings separately.

## Consequences

The design preserves earlier records and avoids a second history cache. Older records can lack sodium or water, and incomplete quantities limit which rates can be shown. A proposal may need refreshing after a correction. Reconsider the bounded comparison if owners need long-term analysis spanning many seasons.

## Relationships

[Specification](../features/fueling-rehearsals.md) · [Verification](../plans/fueling-rehearsals.md) · [Effort observations](537-effort-conditions.md)
