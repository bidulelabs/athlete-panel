# ADR 029 — Live activation of installed client pages

## Record

Status: accepted
Recorded on: 2026-12-01
Status basis: the owner requested implementation of [issue #184](https://github.com/bidulelabs/athlete-panel/issues/184) on this date.

## Context

Printing a planned week previously required deploying a different build. The Plugins screen also represented deployment requests with a switch that could appear off while imports were running.

## Decision and rationale

The reviewed release determines which source runs on the instance. An optional client page can explicitly request live activation. Printable week is the first such page. The host stores its active state in the owner database and validates each change. The authenticated workspace uses this state for navigation and bookmarked routes. Building with a page omitted removes it from the available choices.

The release and backup record identifies the bundled code. The owner’s preference is backed up as application data. On upgrade, the host initializes the first preference from the previous deployed state and presents outstanding requests for review. Deployment-based features use explicit request and withdrawal actions.

## Consequences

The owner can try a page in the running app and retain that choice across upgrades. The web client must resolve a page only after it has loaded plugin status. Extending live activation to integrations requires a separate decision about their endpoints, scheduling and work in flight.

## Relationships

This partially supersedes the activation rule in [ADR 002](002-source-plugins.md). [ADR 035](035-live-workout-actions.md) extends live activation to optional stateless workout actions, plugin-settings guidance and pure workout validators. See the [plugin specification](../features/plugins.md) and [verification record](../plans/live-plugin-pages.md).
