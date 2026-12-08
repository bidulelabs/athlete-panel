# 035: Live activation for stateless workout actions and validators

## Record

Status: accepted
Recorded on: 2026-12-07
Status basis: the owner requested creation and implementation of [issue #269](https://github.com/bidulelabs/athlete-panel/issues/269) on 2026-12-07, adopting Phase 1 of the plugin activation improvements.

## Context

In `v0.9.0`, [Cycling ZWO export](../features/cycling-zwo-export.md) shipped disabled under deployment activation because [ADR 029](029-live-plugin-pages.md) restricted `activation: "live"` to client pages declaring routes with no slots or validators. Although the plugin has no server entry, database schema, migrations, background jobs or public exports, enabling it required building and rehearsing a custom Docker image and maintaining that divergence across upgrades.

At the same time, [ADR 034](034-workout-validation.md) composed workout validators statically at build time, so Training's draft editor and Agent Bridge assumed every generated validator entry was active.

## Decision and rationale

Host API `1.9.0` narrowly extends `activation: "live"` to optional client plugins that declare `routes` or a `workout-actions` slot, optional `plugin-settings` guidance on their own Plugins row, and an optional browser-safe `workoutValidator`. Plugins with `server`, `schema`, `migrations`, `jobs`, `services`, `capabilities`, `public` exports or other UI slots remain on the coordinated deployment path.

Cycling ZWO export `0.2.0` uses `activation: "live"` and ships bundled in the standard image with `enabled: false` as the default for fresh installations. Its effective per-installation state is stored in `host.settings.livePlugins` and enforced consistently across:

- `ExtensionSlot` filtering in the workspace shell (`workout-actions` and `plugin-settings`);
- draft validation in Training's workout editor (`envelope.plugins`); and
- Agent Bridge context capabilities, preflight, submission, proposal review and application through `readRuntimePluginEnabled()` inside the owning database transaction.

Upgrading an installation that previously ran a custom ZWO-enabled build initializes `livePlugins["cycling-zwo-export"]` to `true` via `initializePluginActivation`. An outstanding `v0.9.0` enable request remains visible in Plugins with **Apply request now** and **Withdraw request**.

## Consequences

- Benefits: owners can enable or disable Cycling ZWO export immediately from Plugins on the standard release image without rebuilding, restarting or maintaining a custom image across upgrades; full ZWO browser checks run against the default build.
- Costs and risks: Agent Bridge reads `host.settings` inside existing planning/review transactions to check live plugin state, and disabling ZWO while a Zwift-marked proposal is pending blocks application with `zwift_unavailable` and a direct link to Plugins until re-enabled.
- Reconsider when: an optional workout exporter requires server-side endpoints, background jobs or persisted plugin-owned tables, in which case it must remain deployment-activated.

## Alternatives

- Keeping Cycling ZWO export deployment-activated and adding an automated on-VPS custom image builder to `scripts/hosted.py`: rejected for Phase 1 because it moves standard installations off digest-pinned CI-verified images and adds build CPU/RAM and package-registry dependencies to private servers when ZWO has no backend state.

## Relationships

- Extends: [ADR 029 — Live activation of installed client pages](029-live-plugin-pages.md) and [ADR 034 — Share workout compatibility checks across authoring and export](034-workout-validation.md).
- Related requirements: [Source plugins](../features/plugins.md) and [Cycling ZWO export](../features/cycling-zwo-export.md).
- Implementation tracking: [Issue #269](https://github.com/bidulelabs/athlete-panel/issues/269).
