# 057. Read the active workout file library under an explicit grant

## Record

Status: accepted for full library reads, the Full coaching default and owner approval of edits and deletions. Recorded on 2026-12-23.

The [owner request](../plans/agent-file-library.md#scope) establishes this scope. The pagination, revision format and archive boundary are implementation choices.

## Context

An assistant could reuse up to 24 chosen files but could not read a guide, find duplicate originals or discover newer files without reconnecting. Workout dates constrain attachment locations. They do not describe the contents of a PDF or picture.

## Decision and rationale

Store an explicit library permission on general planning grants. Enable it and management proposals on new private Full coaching approvals, with a visible opt-out. Exclude archives and pending uploads. Keep the existing selected-file path for narrower access. Fetch pages and individual originals on demand through Training. Bind the exact revisions referenced by each proposal and reject stale edits. Keep owner approval and per-file deletion confirmation.

## Consequences

The agent can receive private information from files outside the planning window. Archiving or disconnecting cannot retract previously downloaded copies. Earlier grants keep their original bounds. While connected, new and restored active files become visible. An owner who wants to review each disclosure can use selected metadata instead. A rollback to a version that cannot parse these grants requires the matching backup and application build.

## Relationships

This extends [workout uploads](049-agent-workout-files.md), [Full coaching defaults](050-full-coaching-defaults.md) and [reviewed management](053-agent-file-management.md) only for the new permission. See the [API and consent rules](../features/agent-training.md#full-file-library).
