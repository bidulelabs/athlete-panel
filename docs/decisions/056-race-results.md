# 056. Keep official results in the race review and allow scoped drafts

## Record

Status: proposed

Recorded on 2026-12-23. [Issue #451](https://github.com/bidulelabs/athlete-panel/issues/451) requests a short entry flow and an exception to the owner-only review boundary in [decision 031](031-post-race-review-record.md).

## Context

Separate timing sources can disagree. A planning grant or access to lessons does not authorize an assistant to see an official result. A second result record would need its own synchronization, deletion and undo rules.

## Decision and rationale

Extend the existing revisioned Training review with optional fields. Preserve the frozen plan. Add explicit structured result and proposal permissions under [history](055-race-history.md). Keep existing read grants unchanged. Bind a single allowlisted patch to a selected race, grant, recording evidence and review revision. The server constructs the review, validates it and replays its exact changes for the owner's decision. A separate permission can append suggestions. Private explanations and other lessons never enter the response.

The owner requested all five race permissions by default for new Full coaching connections. With Race analysis on a private instance, preselect history, reviewed metrics, structured official results, drafts and suggested lessons together. Keep the existing date picker default of January 1 through approval. This lets a coach compare and draft results in one connection while keeping earlier seasons a deliberate choice. Owners can restrict dates, choose individual races or turn off permissions before approving. Stored grants never inherit preset changes.

## Consequences

One record keeps comparisons and undo consistent. Assistants must request a new baseline after concurrent changes. The owner must verify reported facts because an assistant's source label cannot authenticate an organizer. Older parsers require matched backup rollback after new fields are stored. Revisit this choice if race results acquire independent revisions or official imports.

## Relationships

See [result behavior and evidence](../features/race-results.md), [reviewed proposals](003-reviewed-proposals.md) and the [upgrade procedure](../development.md#race-results-upgrade).
