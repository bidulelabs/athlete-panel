# Add permissions to an existing agent connection

## Record

Status: rejected. The owner replaced this unshipped design with the [role and discovery plan](../plans/agent-roles-and-updates.md). The following describes the withdrawn prototype.

Recorded on 2026-12-28. The [owner request](../plans/permission-updates.md) covers adding access without pairing again and reuse for future permissions. The limits and mechanism below are implementation choices.

## Context

An athlete with a connected assistant wants it to evaluate a threshold test. The older approval lacks individual readings. Current defaults can include other permissions such as exact GPS. The stored grant does not reliably distinguish an earlier opt-out from a field introduced later.

## Withdrawn decision and rationale

Offer named additions within the existing boundaries, with no preselection. Both the dialog and server resolve choices through the same ordered list. Require a separate owner confirmation bound to the approved pairing and live grant. Apply the requested additions to a copy of that grant under lock. Keep the original approval intact for retry matching. [Renewal](560-connection-renewal.md) continues to change expiry alone. [Full coaching defaults](050-full-coaching-defaults.md) still govern new approvals.

## Consequences

The token stays valid and every holder receives the additional access immediately. A credential suspected of exposure should be disconnected. Dates, existing selections and unrelated exclusions survive. A different selection or reduced access requires the existing controls or a new connection. An open history review may become stale. Agents still need compatible client code for new operations.
