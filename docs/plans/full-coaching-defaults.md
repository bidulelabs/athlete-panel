# Full coaching connection defaults

## Scope

On 2026-12-21, after reviewing the unchecked permissions, the owner asked “can we enable all of them by default when we select full coaching ?” [Decision 050](../decisions/050-full-coaching-defaults.md) records the scope and implementation choices.

## Implementation

The [preset](../../packages/contracts/src/coaching-access.ts) and [approval screen](../../plugins/agent-bridge/connection-access.tsx) use existing version 2 fields. The [connection receipt](../../plugins/agent-bridge/permission-receipt.tsx) and [connected agents](../../plugins/agent-bridge/connections-list.tsx) account for the demo's restriction on file proposals. See the [feature specification](../features/adaptive-coaching.md).

## Verification

Local checks used synthetic data in a temporary PostgreSQL 17 instance because the usual test port was occupied. The temporary instance was removed after testing.

- The project check passed, including type checks, 2,393 unit tests and documentation checks. Lint reported warnings for complexity and length with no errors. Generation left the registry, reference schemas and skill adapters unchanged.
- The integration suite passed 861 tests. A further 164 checks covering profiles, files, races and coaching passed after moving race option handling into the scope builder. The production web and worker build passed.
- All 52 initial desktop and phone browser cases passed, covering setup, planning, file proposals, race approvals, workout review and logging in both themes. Six public demo checks passed.
- A follow-up run passed 25 of 26 cases and caught receipt overflow at 200% zoom. The footer link now wraps. Eight desktop and phone checks passed after the fix, including legacy grants and the stricter receipt width check. Three additional desktop repetitions passed.

## Deployment

No live deployment or private athlete data access. Rebuild and restart using the [development guide](../development.md#updating-a-local-checkout). This change needs no composition change, schema migration or data rewrite. Rolling back the code restores the previous defaults. It leaves already approved permissions in place.
