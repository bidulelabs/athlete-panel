# 053. Separate attachment changes from permanent file deletion

## Record

Status: proposed
Recorded on: 2026-12-21
Status basis: [Issue #457](https://github.com/bidulelabs/athlete-panel/issues/457) asks for reviewed replacement and cleanup of selected originals. [PR #460](https://github.com/bidulelabs/athlete-panel/pull/460) implements this design and its [verification record](../plans/agent-file-management.md) documents the checks. The permission and deletion policy awaits maintainer acceptance.

## Context

A PDF or exercise image can be shared across many workouts. A global overwrite affects other workouts. Deletion can prevent restoring an older link during undo.

## Decision and rationale

Extend [file proposals](049-agent-workout-files.md) with an optional management permission for owner-selected library revisions. Show only links in the granted dates and permitted log scope. Expand a replacement into a removal and an addition on the same target. Reuse the Training transaction and link history.

Bind requested cleanup IDs to the proposal. Owners can confirm any subset when applying. Training checks every remaining use under the write lock after saving links. An unchecked original remains available for reuse or archival.

## Consequences

Existing grants retain their rights. Cleanup cannot delete a file outside the selection or one linked to an undated workout. Confirmed permanent deletion disables undo for the batch. Earlier changes that require missing originals retain their existing undo conflict. The management fields use existing grant, proposal and result JSON. Reverting an installation requires matching artifacts and a pre-upgrade backup. Downgrading code cannot recover deleted files.

## Relationships

[Specification](../features/agent-training.md#managing-selected-files) · [Verification](../plans/agent-file-management.md) · [File storage](047-workout-files.md)

[Decision 057](057-agent-file-library.md) extends access to the full active library on new private Full coaching approvals. Selected-only access remains available.
