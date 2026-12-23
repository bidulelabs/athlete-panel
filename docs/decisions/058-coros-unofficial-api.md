# 058: Read COROS through the official MCP and the undocumented Training Hub API

## Record

Status: proposed

Recorded on 2026-12-16. Awaiting the project owner's decision on the [COROS import](../features/coros-import.md). [Pull request #405](https://github.com/bidulelabs/athlete-panel/pull/405)

## Context

COROS offers no personal API comparable to Garmin's. Two channels exist:

- The **COROS MCP** (`mcp.coros.com`) is official. It uses OAuth with a one-time state and PKCE, and stores no password. It answers in English prose, not in a documented schema. It exposes sleep, daily health, fitness, recovery and training load, and can write scheduled workouts.
- The **Training Hub web API** (the one behind training.coros.com) is the only source of the activity list, the daily analysis and the training calendar's plan IDs. COROS does not document it. It takes the account email and an MD5 of the password, so the instance must keep the password.

## Decision and rationale

Use both, each for what only it provides, behind an optional plugin that ships disabled and, once enabled, reads nothing until the owner connects an account:

- The MCP for health metrics and, when connected, for sending workouts.
- The Training Hub for activities, the analysis and deleting workouts the athlete removed from the plan.
- FIT upload as a path that needs neither.

Each works without the other: an owner who does not want to store a password can connect the MCP alone.

The password is encrypted with the instance key, never logged, and removed on **Disconnect**. Every Training Hub and MCP reply is validated: an unknown shape or wording fails the import with `invalid_payload` instead of importing nothing silently. The only writes are to the athlete's own training calendar, and sending is off until the owner turns it on. They hold the title, date, steps and exercises of a workout, never its notes. Those sent through the MCP also carry a random reference: the MCP does not say which account it uses, so the Training Hub removes an entry only when it shows that reference.

## Consequences

- COROS may change or close the Training Hub API without notice. Imports then fail visibly; FIT upload and the MCP keep working.
- The instance holds a third-party password. This is the main reason the decision needs the owner's approval.
- MCP parsing depends on wording. Tests pin the replies seen on 2026-12-16 and 2026-12-22; a change to the labels fails the import until the parser follows. Tools change too: on 2026-12-23 `queryEvoLab` had replaced the fitness, recovery and training load tools.
- Revisit if COROS publishes a personal API or an MCP tool that lists activities.

## Relationships

- [COROS import](../features/coros-import.md)
- [Garmin import](../features/garmin-import.md), which uses an official personal API
