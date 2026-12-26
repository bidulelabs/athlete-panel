# 538. Keep phase objectives independently revisioned

## Record

Status: proposed

Recorded on: 2026-12-26

[Issue #538](https://github.com/bidulelabs/athlete-panel/issues/538) establishes the intended interaction. The persistence choice awaits review.

## Context

A dated phase can appear in more than one plan. A recording may be corrected or a race moved after the athlete accepts a goal. Embedding the goal in weekly edits would couple their permissions and undo histories. Recomputing a baseline on every read could change the meaning of an accepted target.

## Decision and rationale

Store an [objective](../features/phase-objectives.md) as a Training record with a stable ID, an independent revision and the original phase ID. Keep the accepted measurement and protocol with a revisioned citation. Resolve the current source for comparison under the reader’s access. Validate phase coverage on mutation and undo. Bind the proposal to the checked projection. Keep review, audit and undo on the existing path.

## Consequences

Earlier audit entries preserve prior versions. Retiring a goal keeps its accepted values. A phase move outside the accepted dates requires a deliberate revision or retirement. Source resolution adds work when opening the selected phase. No new SQL or data backfill is required. Rollback after new records requires the matching backup and application.
