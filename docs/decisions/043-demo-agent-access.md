# 043: Allow demo visitors to manage their own agents

## Record

Status: accepted for browser-approved connections and decisions on the visitor’s own proposals. Recorded on 2026-12-14.

The [owner request](../plans/public-demo.md#visitor-agent-connections) explicitly includes applying or rejecting those proposals on the shared calendar. The session binding, time limit and storage budget are implementation choices.

## Context

Visitors share one synthetic athlete and each sign-in creates a distinct session. The previous enrollment restriction kept visitors from trying the connection and review flow. The private owner’s authority over every agent would also let visitors disconnect one another’s agents or decide one another’s drafts.

## Decision and rationale

Keep the shared athlete. Bind the approved grant to the session that submitted the matching pairing code. Use that session to filter lists and individual reads, and check every target before a decision or replay. The seeded grant is explicitly identified for shared read-only inspection. Direct manual grants remain blocked. An agent has at most one hour of access and needs its approving session to remain active.

## Consequences

- Visitors can try their own agents. They need the same signed-in browser session to manage them. Signing out loses access to those drafts.
- Applied changes and their summaries join the shared calendar and history. Only use fictional data. The usual review, conflict and storage checks still apply.
- A demo reset removes all sessions, connections and proposals. Reconsider isolation if the demo needs durable personal workspaces.

## Relationships

- Supersedes the external agent restrictions in [ADR 032](032-public-demo.md). Private [agent lifetimes](027-agent-access-lifetime.md) are unchanged.
- [Public demo](../features/public-demo.md#agent-connections) and [reviewed proposals](../features/agent-training.md).
