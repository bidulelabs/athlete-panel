# 049. Review proposed files before importing them

## Record

Status: proposed
Recorded on: 2026-12-19
Status basis: the owner requested both sources in the [workout files task](../plans/workout-files.md#agent-attachments). The storage and permission design is proposed for maintainer review.

## Context

The owner wants new PDFs and images from the assistant and reuse of specific library files. Existing planning grants were approved without file access. A training proposal can be rejected, superseded, revoked or left to expire.

## Decision and rationale

Add an optional selection of file IDs and revisions to planning and workout logging access. The owner chooses the files, and Agent Bridge returns only their active metadata. This avoids a library search or download endpoint for the assistant. Recheck the selection at submission, review and application.

Keep proposed originals in a separate Agent Bridge table. The existing proposal digest binds file destinations and the digests of the uploaded originals. The authenticated owner reviews the files through the existing viewer. On approval, Training imports the verified bytes, links them to the proposed sessions or exercises and records link history in the training transaction.

## Consequences

Rejection leaves the library unchanged. Expired uploads require periodic cleanup. Pending originals use database and backup space. The permission is disabled by default. An owner who restores an archived item must select it again for a new connection. Earlier applications cannot interpret these grants. Rollback requires the matching backup and previous artifacts.

## Relationships

[ADR 050](050-full-coaching-defaults.md) supersedes the disabled file proposal default for Full coaching.

[Private workout files](047-workout-files.md) · [Agent training](../features/agent-training.md#workout-file-proposals) · [Upgrade](../development.md#workout-files-upgrade)

[Decision 057](057-agent-file-library.md) extends access to the full active library on new private Full coaching approvals. Selected-only access remains available.
