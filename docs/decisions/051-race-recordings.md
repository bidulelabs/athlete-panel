# ADR 051 · Keep race recordings separate from courses and reviews

## Record

Status: proposed. Recorded on 2026-12-21 for [issue #449](https://github.com/bidulelabs/athlete-panel/issues/449). The issue specifies independent roles and explicit authorization. This storage and permission design is awaiting review.

## Context

An owner may have a race and a watch activity before starting a review. A saved review holds a frozen plan and measured facts. An existing GPX may represent the organizer's intended course or an older watch export. Neither its contents nor a date alone establish the owner's intended role.

## Decision and rationale

Use one revisioned Training record per race with an explicit optional recording and optional immutable Race analysis asset. An older review supplies the initial association. Keep an empty decision after unlink to suppress that fallback. Use Training's audited mutation mechanism for changes and undo. Reuse an existing asset only on an explicit owner choice. An independent record permits linking before review and preserves the review snapshot when the recording changes.

Give Agent Bridge three explicit permissions inside history. Bind a matching proposal to the selected race evidence independently of the planning period. Validate all changes before any Garmin call. A Garmin token refresh can acquire the same domain lock, so release it before the request and validate the decisions again in the committing transaction.

For missing Garmin tracks use the [Personal API activity file](https://github.com/garmin/connect-personal-api-python#downloading-activity-files) only after owner confirmation. Keep a reusable GPX in Activity Records and a separate race asset for undo. Discard the original archive. Past effort proposals consume saved tracks only, so they cannot trigger a provider download during preflight. Existing cached routes remain readable.

## Consequences

- Training totals should remain unchanged because links refer to existing sessions. Older courses and reviews require no data rewrite.
- Unlinking or undoing a race does not erase the reusable activity GPX. A subsequent race import can use it without contacting Garmin.
- Historical route assets count toward the shared storage ceiling. Undo needs their original bytes. A detached recording is hidden from the race, and the audit history retains its reference.
- An uncached download requires two validation passes. If scope or records change during retrieval, discard the response. A provider request already made cannot be withdrawn.
- Revisit retention before adding automatic background matching or bulk file deletion. Earlier parsers may reject new records or grants. See the [upgrade procedure](../development.md#race-recording-upgrade).

## Alternatives

Updating a review would require a review to exist before matching and would change historical evidence. Reusing the course slot would affect predictions and preparation. Extending an existing planning grant would give agents access the owner never selected. See the [feature specification](../features/race-matching.md) and [implementation record](../plans/race-recordings.md).
