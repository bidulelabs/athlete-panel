# 050. Select all available permissions for Full coaching

## Record

**Superseded in part by [the one-time connection reset](agent-connection-reset.md).** Earlier approval, compatibility and conversion rules below describe the previous model. All pre-upgrade credentials end. Fresh approvals use current role terms and renew expiry only.

Status: accepted for the Full coaching defaults. Recorded on 2026-12-21.

The [owner's request](../plans/full-coaching-defaults.md#scope) covers the previously unchecked options for new approvals. Race ordering and the initial injury dates are implementation choices.

## Context

The broadest preset left private notes, attachment proposals, a separate injury period and race preparation unchecked. An owner who wanted all of them had to open several groups for each new connection.

## Decision and rationale

Select the available permissions together when opening, choosing or resetting Full coaching. Keep the existing year of injury management and select the first five eligible races in the date order already shown. Show the data shared and the permitted proposals before approval. Allow new file proposals on private instances while leaving the selection of individual library files to the owner.

The [owner's follow-up](../plans/full-coaching-defaults.md#ongoing-permission-rule) extends this rule to future permissions and [management of selected files](053-agent-file-management.md). Check the preset against the grant schema during testing. The server continues to use only the saved permissions. This keeps future defaults explicit without widening past approvals.

## Consequences

The external agent may send more personal data to its model provider. The approval screen names private notes and selected races. Owners can narrow the scope before approving. Stored connections gain no rights. Changes still need owner review. Revisit the defaults if the race limit changes or new categories of private data become available.

## Relationships

This supersedes only the Full coaching checkbox defaults for [race lessons](024-race-day-in-race-plan.md), [scenarios](038-race-scenario-drafts.md) and [workout file proposals](049-agent-workout-files.md). The [date limits](044-open-agent-dates.md) and [review rules](003-reviewed-proposals.md) still apply. See [Adaptive coaching](../features/adaptive-coaching.md).

[Decision 054](054-full-coaching-race-matching.md) extends these defaults to past race matching within shared history.

[Decision 057](057-agent-file-library.md) extends access to the full active library on new private Full coaching approvals. Selected-only access remains available.
