# ADR 061 — Per-instance activation of bundled server integrations

## Record

Status: proposed

Recorded on 2026-12-23. [Issue #485](https://github.com/bidulelabs/athlete-panel/issues/485) requests an extension to [ADR 029](029-live-plugin-pages.md). The implementation and its synthetic tests are available for review. Production rollout remains a separate decision.

## Context

The standard build needs to support multiple activity providers. Each owner should be able to choose a subset without operating a build pipeline. A provider can own SQL, inbound endpoints and background work that sends data. Loading an entry point or registering a route must have no startup effects. An existing database may contain retained tables for a provider its owner disabled.

## Decision and rationale

Add an optional `managed` server mode to host API 1.12. Generate the complete reviewed bundle, with ordered SQL paths and SHA-256 checksums. The release signature stays stable across owner choices. Keep client-only live switches and deployment choices separate.

Record the effective choice, target, phase, operation ID and release in `host.plugin_activation`. Before planning provider SQL on the first upgrade, use the previous stored composition. Carry unresolved requests into explicit review. Preserve subsequent choices and all historical migration files. Require operator review when the prior release cannot be established.

The owner endpoint can request a change. Only a separate local administrative process publishes activation. It resolves identifiers against its own generated registry. Transactions use the existing backup, migration and domain locks. Commit missing migrations, read access for the restricted backup login and a permissions checkpoint together. A failure at this boundary rolls back the migration. Refresh write grants and verify the journal before publishing. Failed or withdrawn activations leave committed schemas readable for backups. Requests and jobs hold a shared advisory lock across provider calls. Disable closes admission immediately and waits for an exclusive lock to fence outstanding claims. No activation action connects accounts, changes pause settings or grants consent.

## Consequences

- A single release can serve different active sets. Dormant schemas consume no space on first install. Deactivation retains storage and secrets. Owners can disconnect first.
- This adds an administrative process and a small connection pool for in-flight work. Review plugin entry points and migrations as trusted code. Keep the manager private and monitor pending changes.
- A failed SQL step rolls back. A failed permissions step leaves the integration off and retryable. Recovery requires the matching release and backup if schema compatibility is lost.
- Reconsider the lock and grant model before introducing untrusted plugins, multi-owner hosting or nontransactional migrations.

## Relationships

- [Plugin behavior and acceptance scenarios](../features/plugins.md)
- [Upgrade and recovery](../development.md#managed-integrations)
- [Lifecycle checks](../../tests/integration/managed-plugins.test.ts)
- [Implementation and rehearsal results](../plans/managed-integrations.md)
