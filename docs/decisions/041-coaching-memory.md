# 041: Explicit grants and reviewed coaching decisions

## Record

Status: proposed
Recorded on: 2026-12-14
Status basis: The [implementation request and checks](../plans/coaching-continuity.md) cover three access profiles, unchanged existing grants and ten prior decisions. The specific storage and digest design awaits review.

## Context

A long list of individual permissions makes routine pairing difficult. Remembering training decisions across connections can expose context that an athlete has since hidden or corrected.

## Decision and rationale

Expand a selected profile to explicit rights at approval. Derive the displayed profile from saved rights. Absent rights stay off when a capability is added. Only the owner applies proposals. Confirm every injury deletion separately against the simulated changes.

Agent Bridge stores a bounded, structured decision once per proposal. Bind its fingerprint to the proposal digest. Use the existing application and undo records to select visible decisions before limiting the next context to ten. Store a fingerprint of that context in planning snapshots so visibility changes require fresh review without copying previous summaries.

## Consequences

- Old grants require a new approval for new capabilities. A customized label can replace an old profile name as the available rights evolve.
- Hiding excludes a summary from future reads. The original owner review and prior exports remain. The author and reviewer must keep sensitive content out of the free-text fields.
- The [feature specification](../features/adaptive-coaching.md) describes the scope and checks. Reconsider pagination for the owner history if the number of applied programming proposals makes retrieval slow.
