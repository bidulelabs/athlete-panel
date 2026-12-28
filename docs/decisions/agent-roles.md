# Agent roles and retained approvals

## Record

**Superseded in part by [the one-time connection reset](agent-connection-reset.md).** Earlier approval, compatibility and conversion rules below describe the previous model. All pre-upgrade credentials end. Fresh approvals use current role terms and renew expiry only.

Status: accepted on 28 December 2026 for the role model in the [owner-approved implementation plan](../plans/agent-roles-and-updates.md#product-decisions). The [execution record](../plans/agent-roles-execution.md) distinguishes the reader from enrollment and deployment.

## Context

Athletes who use Full coaching want a new analysis to work without revisiting permission lists. A previous grant can resemble a preset while excluding specific data. Some earlier Plan grants include completed workouts and weights.

## Decision and rationale

Store the selected role, terms, decision ID and boundaries. Agent Bridge resolves the access each time. Full coaching covers current and future coaching capabilities within the disclosed terms. Analyse reads authorized history. Plan adds program, phase, goal and workout proposals. Logging performed work remains exclusive to Full coaching on new approvals. All changes still require owner review.

The [compatibility reader](../../plugins/agent-bridge/role-policy.ts) keeps legacy choices. Conversion requires a separate owner decision. Keep renewal of unchanged rights under [ADR 560](560-connection-renewal.md) and preserve earlier [defaults](050-full-coaching-defaults.md) on stored approvals.

## Consequences

The approval must describe future access and sensitive data. Grant selection and terms changes invalidate prior reviews. Plugin or date changes refresh the affected access. Legacy support remains necessary for restores and unchanged renewals. A server without the role reader cannot safely open a database containing these scopes. Reconsider the terms before adding a new class of data.
