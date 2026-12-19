# 047. Keep private workout files in Training

## Record

Status: accepted
Recorded on: 2026-12-18
Status basis: the owner's explicit instruction to implement the six phases recorded in the [workout files task](../plans/workout-files.md), including private database storage, reuse and offline access to preparation materials.

## Context

A circuit can have a common PDF, two exercises with identical names and a result photo. A copied plan needs the same instructions. An agent permitted to propose workout edits has no grant to read the athlete's files. The installed phone app needs those instructions on first use without a connection.

## Decision and rationale

Training owns immutable originals and static image previews in PostgreSQL. Separate workout links identify usage and an optional exercise. Historical links refer to the audit change. This lets a single transaction enforce revision checks and reverse the training change without duplicating media or embedding library data in a general workspace or proposal.

The host provides authenticated byte transport. Calendar reads preparation links through a Training operation. It stores one local file per immutable ID in IndexedDB alongside the saved calendar. The public offline cache contains the reader and PDF worker, each checked against a build digest.

## Consequences

The existing encrypted backup and matched restore cover files, links and history. Database and backup sizes increase with the library. Local storage can run out independently. A completed file download and the availability marker commit together. Clearing a device copy invalidates outstanding downloads. A remote deletion cannot immediately reach a disconnected device. Permanent deletion of an unused file can make an earlier edit impossible to reverse.

## Relationships

[ADR 049](049-agent-workout-files.md) extends the original boundary for opt-in proposals with new uploads and selected library references.

[Workout files](../features/workout-files.md) · [Offline calendar](../features/offline-calendar.md) · [Architecture](../architecture.md#private-workout-files)
