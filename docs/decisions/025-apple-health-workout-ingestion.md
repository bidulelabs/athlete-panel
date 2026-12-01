# 025: Receive Apple Health workouts through a scoped upload

## Record

Status: accepted

Recorded on 2026-11-27. The owner approved implementation of the Apple Health plan. [Issue #157](https://github.com/bidulelabs/athlete-panel/issues/157)

## Context

Sync for Health sends workouts and HealthKit UUIDs in batches over HTTPS. It saves its HealthKit position after the server acknowledges a batch. Athlete Panel already has a private owner browser API and a shared transaction boundary for activities, calendar links and their audit. [Sync for Health protocol](https://github.com/vcnngr/sync-for-health/blob/main/docs/PROTOCOL.md)

## Decision and rationale

Use one Apple Health upload endpoint with a revocable, hashed token. Keep connection management and GPX download in owner operations. The Apple Health plugin owns connection state, observed sources, and UUID tracking. Activity Records owns normalized facts and the private route file. Training owns link reconciliation. Acknowledging after commit lets the phone retry and preserves consistent calendar and history views.

## Consequences

- Apple Health supplies its chart through the activity-detail contribution. Activity Records serves saved routes by activity provider, so a disabled importer still leaves routes available to the owner. [Composition verification](../../tests/unit/registry-contributions.test.ts)
- The same Apple activity appears across the existing calendar and history views, with stable IDs when the phone resends it.
- The panel’s activity ID identifies an Apple workout in approved agent reads. The original HealthKit ID supports import replay, and the recording-source label supports owner review and exclusion. Those two fields remain on the owner side of the grant. [Grant and snapshot verification](../../tests/integration/apple-health.test.ts)
- Sync progress is observed through received batches. The original owner-confirmation rule for Apple links was superseded on 2026-11-30. [Automatic Apple Health linking](026-apple-health-automatic-linking.md)
- Revisit route history limits if the sender adds bounded route batches or a documented completion signal.

## Relationships

- [Apple Health workout import](../features/apple-health-import.md)
- [Execution record](../plans/apple-health-workout-import.md)
