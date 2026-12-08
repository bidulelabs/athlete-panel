# Feature: Source plugins and external-agent development

## Purpose and scope

The owner extends their private Athlete Panel instance with trusted local source plugins. Installed features run without an agent or model service. The host supplies infrastructure and public extension points; athlete features and personal dashboards are composed through plugin manifests.

Outside scope: public marketplaces, arbitrary remote-code installation, runtime hot loading, process isolation, third-party sports providers, a built-in AI harness and embedded model orchestration.

## Intended behavior

Specification status: approved scope for a source-composed MVP, based on the owner's implementation instruction recorded in the [execution record](../plans/mvp-execution.md#authority-and-scope). The typed manifest/registry and adapter generation are implementation choices for that scope.

Each plugin declares identity, version, host API compatibility, required/optional dependencies, routes, client/server entry points, services, jobs, configuration, and owned schema/migrations when needed. A single instance composition pins local source paths and exact versions. The registry validates the complete composition before importing enabled entry points. Plugin pages consume public DTOs and UI primitives; ordinary extensions do not patch host internals or query other plugins' tables.

New or changed plugin code requires a build and restart. Under [issue #184](https://github.com/bidulelabs/athlete-panel/issues/184) and [issue #269](https://github.com/bidulelabs/athlete-panel/issues/269), the owner can switch installed live-activated optional client plugins—such as Printable week and Cycling ZWO export—on or off immediately. Their navigation entries, workout actions, plugin-row guidance, draft validators and Agent Bridge capability checks use the same active state. A build may omit those plugins entirely. Other plugins use deployment requests. Their rows show the running state, the requested change, and an explicit next-step sentence (`Request saved. Waiting for the server operator to deploy it.`). The owner can withdraw a request before staging. Once the operator copies it to a candidate, the row shows the staged choice. The owner can request a revised build, which the operator prepares by staging again. Required foundations are labelled Required. Garmin supplies a link to its existing pause or resume control when connected. Disable stops feature routes and future work while retaining stored data. Foundations cannot be disabled while required by the instance; dependent plugins must stay compatible. Removing plugin source/composition is distinct from deleting its data. A manifest capability is a declaration for review, not an enforced sandbox: trusted in-process code has the process's effective authority.

Personal plugins live outside upstream-owned feature directories and remain pinned during core upgrades. Upgrades check contracts/dependencies, migrations and tests before activation. Removing runtime code/composition must preserve every applied migration file at its recorded path with version provenance; immutable migration artifacts are required for matched backup and future verification. Code rollback is safe only against a compatible schema; otherwise restore the matching pre-upgrade backup. The [development guide](../development.md) owns those procedures.

## Acceptance scenarios

| Situation | Expected observable result | Verification |
| --- | --- | --- |
| Plugins arrive in arbitrary manifest order | Dependencies precede their consumers | [SDK tests](../../tests/unit/plugins.test.ts) |
| Missing/disabled/incompatible dependency, cycle or duplicate route/ID | Composition rejected before enabled source evaluation | SDK tests |
| Required foundation is disabled | Validation rejects the composition | SDK tests |
| Optional plugin is absent | Consumer can load without it; enabled incompatible version is rejected | SDK tests |
| Agent scaffolds a personal feature | New valid plugin-local files; existing composition untouched; no overwrite | Scaffolder test |
| Canonical skill changes | Generated Claude adapter check reports drift until regenerated | Adapter test |
| Existing non-generated Claude skill conflicts | Synchronization refuses overwrite | Adapter test |
| Printable week example is disabled/enabled | One installed build switches the page and its navigation together. A build that omits the plugin rejects activation | [Feature specification](printable-training-week.md), [registry test](../../tests/unit/registry-contributions.test.ts), browser checks |
| Cycling ZWO export is disabled/enabled live | One installed build toggles inspector actions, Plugins row guidance, editor validation and Agent Bridge Zwift checks together; disabling blocks pending Zwift-marked proposals cleanly with a link to Plugins | [Feature specification](cycling-zwo-export.md), [proposal integration checks](../../tests/integration/proposal-review.test.ts), [browser checks](../../tests/e2e/cycling-zwo-export.spec.ts) |
| Deployment-based plugin change is requested | Row shows current state, requested state, `Request saved. Waiting for the server operator to deploy it.`, and **Withdraw request** | [Browser checks](../../tests/e2e/printable-week.spec.ts) |
| Owner switches a live page on another device | Open tabs in the same browser receive the change. A workspace on another device checks the saved choice when it returns to the foreground | [Browser checks](../../tests/e2e/printable-week.spec.ts) |
| Plugin is disabled or an upgrade fails | Data remains recoverable; incompatible source/schema combination is not served | Host lifecycle/operations release checks |

## Observed implementation

Host API 1.6 adds the optional `calendar-header` slot below the Calendar heading, above the date navigation. The contribution owns its visible content and may return nothing. The existing `calendar` slot still renders after the weeks. [Calendar entry point](../../plugins/calendar/client.tsx)

Implemented public metadata validation is in [the plugin SDK](../../packages/plugin-sdk/src/index.ts). [Registry generation](../../scripts/registry.ts) composes the pinned [instance manifest](../../instance/composition.json) into separate client, server and metadata outputs. The plugin development [scaffolder](../../scripts/scaffold-plugin.ts) creates a read-only personal page and manifest without activating it. The initial template depends on `activity-records` and displays recorded activity totals across sports for the workspace's current date window; developers should change the dependency and behavior to match the requested feature.

Canonical repository skills cover [application plugin development](../../.agents/skills/athlete-panel-plugin-development/SKILL.md), [bounded training proposals](../../.agents/skills/athlete-panel-training-planning/SKILL.md), and the companion [coaching clarification workflow](../../.agents/skills/athlete-panel-training-coaching/SKILL.md). Training planning loads coaching guidance when creating programs or adapting workouts. [Adapter synchronization](../../scripts/sync-skills.ts) generates `.claude/skills/<name>/SKILL.md` from `.agents/skills/<name>/SKILL.md`, retains valid discovery frontmatter, and refuses to overwrite unrelated user-authored skills. Generated copies are not a second authority. Other harnesses can read the canonical skill directly; discovery compatibility must be checked for the particular installed harness.

Tests use synthetic manifests and temporary directories. They establish validation/tool behavior, not successful deployment, arbitrary plugin safety or tested compatibility with every external harness. The [printable training week](printable-training-week.md) is a read-only source example, pinned but disabled in the default composition. It uses Training’s public date resolution and workspace contracts, with no schema or server entry. Once enabled it works without a live agent or model integration. Backup/restore and hosted-upgrade checks use a separate synthetic owner-plugin fixture.

## Contracts and constraints

Host API 1.7 allows a pinned optional client page to declare `activation: "live"`. The registry validates both the default composition and bundled pages, including dependency versions and route collisions. A live page has no server entry, public exports, jobs, services, contributions, capabilities or migrations. The authenticated owner operation validates the resulting active set under the host write lock. Deployment requests validate their proposed set. Workspace status reports activation mode, active state and desired state.

The coordinated upgrade records bundled code and a live page’s release default in the installed composition. Backups verify both against the source. It initializes each missing live preference from the prior deployed state, or from the release default on first install. A differing legacy request stays pending for the owner to apply or withdraw. Ordinary migrations preserve the saved choice. Runtime changes never modify schema signatures or the source snapshot used by backup and restore. The `plugin-settings` contribution lets an enabled plugin provide a control or link on its own row. [Activation decision](../decisions/029-live-plugin-pages.md)

HTTP operations resolve only explicitly registered plugin entries and own, callable operation properties. Unknown, inherited and non-callable operations return a structured `404`; authentication, origin and enabled-plugin checks still apply. Missing worker handlers retain their explicit permanent-failure behavior.

Worker jobs retain checkpoints and retry deadlines across disable/re-enable; only one retained job per plugin/kind is activated behind any existing live job. Explicit pauses remain paused. Expired leases and unexpected handler failures count toward eight consecutive failures per checkpoint, with bounded exponential backoff; only committed progress resets the count. Failed jobs require explicit retry. Host API 1.2 adds generic job priority; each plugin owns its priority policy. Scheduler failures are isolated and reported as degraded worker status without preventing other schedulers or job claims. All settlements preserve lease fencing.

Optional `slots` metadata declares calendar, inspector, dashboard and authenticated workspace contributions. Workspace contributions mount once inside the workspace context outside the current page; they can render an owner dialog without a feature import in the shell. The client exports a `contributions` map keyed by slot ID; each component receives public workspace props and an optional selected entity. Generated registration and the generic `ExtensionSlot` renderer require no feature import in the host shell.

Uninstall removes executable/client source and composition entries while retaining the manifest/version record and applied migration files. Purging retained data is a separate owner operation requiring cross-schema reference checks and a verified backup; disabling a plugin never purges its data.

- Metadata authority: [SDK manifest schema and composition validation](../../packages/plugin-sdk/src/index.ts).
- Workspace/onboarding responses and bundled operation inputs/results are runtime-validated DTOs; arbitrary extension results remain `unknown` until validated. Data authority: [versioned shared runtime schemas/types](../../packages/contracts/src/index.ts). Never expose ORM tables as the extension contract.
- UI authority: [public UI exports](../../packages/ui/src/index.ts), including `PluginPageProps` with typed workspace data, refresh and authenticated plugin operation requests.
- Composition authority: `instance/composition.json` plus each plugin's `manifest.json`. Generated registry files are derived and must not be edited directly.
- Skill authority: `.agents/skills/`; generated Claude copies are checked for drift.

The integration owner coordinates SDK changes, shared DTO exports, migration ordering, registry generation and schema ownership. Individual plugin owners own their feature semantics, isolated source/tests, manifest and migration declarations. An ordinary read-only dashboard needs no migration and should not gain a backend capability merely because the template supports server entry points. Server/client boundaries must keep secrets out of browser imports. Host API 1.1 adds public-entry and onboarding-contribution metadata. Consumers of these new interfaces require provider 1.1; compatible 1.0 manifests remain accepted, including the bundled read-only examples. Manifest `public` entries name shared, client and server APIs; direct cross-plugin imports require a compatible mandatory dependency, including type-only imports. Shared/client graphs must remain browser-safe. Optional Garmin onboarding uses a typed `onboarding` contribution, omitted from disabled compositions; its busy callbacks preserve the setup flow. See [boundary decision](../decisions/008-public-plugin-boundaries.md).

## Development flow and release details

Host API 1.4 additionally supports optional named `uploads` handlers with a declared byte limit. The generic owner-only multipart adapter authenticates and checks origin/enabled registration before reading, bounds the streamed body before parsing, and dispatches one file plus plugin-validated metadata. It does not add agent upload access or change ordinary JSON operation limits. [Race analysis](race-analysis.md) is the first consumer; the coordinated SDK/contract/migration decision is [ADR 022](../decisions/022-race-course-analysis.md).

Host API 1.5 adds the `activity-detail` client contribution for the Calendar and Activities popups. A contribution receives the selected activity, the authenticated requester and the workspace data. It renders its own heading when it has content. The registry omits disabled contributions. Activity Records 2.4 hosts this slot and exports the shared zone bars. Apple Health 1.3 supplies the chart and owns its requests, settings link and retry state. [Activity details](activity-summary.md#activity-details)

The owner describes a feature to their coding agent in a local checkout. The agent reads the skill, scaffolds or edits a plugin, uses public contracts and synthetic data, verifies a responsive preview and reports concrete files/checks. Installing new source uses the owner-authorized composition, build and deployment procedure. An installed live page can then be activated in Plugins. A running feature is then independent of the harness.

Training proposals use the separate scoped CLI/API workflow: an agent can read permitted context and submit pending changes, while the owner reviews/applies the exact validated proposal in the app. Source-code access does not grant production database access or broaden the training grant.

Commands, prerequisites, preview and activation/rollback procedures are canonical in [development](../development.md). Documentation updates follow the [feature template](../templates/Feature-Template.md); code/behavior/deployment evidence must remain distinct.

Host API 1.8 adds the inline `workout-actions` contribution and optional `workoutValidator` entry point. A validator implements the shared `WorkoutValidator` contract and must be safe in browser and server code. Host API 1.9 extends `activation: "live"` to optional client plugins declaring `routes` or `workout-actions`, optional `plugin-settings` row guidance, and an optional browser-safe `workoutValidator`, while keeping plugins with `server`, `schema`, `migrations`, `jobs`, `services`, `capabilities`, `public` exports or other UI slots on the coordinated deployment path. Bundled live validators and actions follow the installation's persisted active state (`host.settings.livePlugins`). [Workout validation decision](../decisions/034-workout-validation.md) · [Live workout actions decision](../decisions/035-live-workout-actions.md)
