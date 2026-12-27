# 537 — Keep effort observations with recorded activities

## Record

Status: proposed

Recorded on 2026-12-26. [Issue 537](https://github.com/bidulelabs/athlete-panel/issues/537) approves the workflow and examples. The storage and permission design awaits architectural review.

## Context

A linked workout and race can describe one recording. Duplicating observations would let a correction leave a second version in a comparison. Planned conditions and perceived heat have different sources and access rules.

## Decision and rationale

Use the Activity Records repository for revisioned reports and historical estimates. Resolve explicit parent links through Training. Keep temperatures in the immutable recording when available. Derive coverage once in Activity Records and include observation evidence in the existing [interval calculation](535-activity-comparisons.md). The agent receives a scoped projection and can propose only a report. Retain the original parent for pre-link observations.

## Consequences

Changing the recording, link, observation or access can invalidate a review. A fresh comparison is necessary. A recording without retained samples has no device series. This avoids automatic provider access and duplicate records. The one-entry-per-source-category model cannot represent multiple independent stations along a route.

## Relationships

[Specification](../features/effort-conditions.md) · [Verification](../plans/effort-conditions.md)
