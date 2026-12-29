# Technical plan for agent roles, discovery and repository cleanup

**Status — implementation and local Docker rehearsal complete.** See the [execution record](agent-roles-execution.md) for phase reviews and outstanding release checks. The [agent specification](../features/agent-training.md) describes the implementation.

## Outcome

An athlete connects a coach once. After the operator manually installs a GitHub release on the VPS, the athlete can ask whether a recorded climb supports changing their heart rate zones. The same agent discovers the new analysis skill, reads the permitted measurements and explains the result. The athlete reviews any proposed zone change before it takes effect.

**Engineering goal.** Adding a read-only analysis that uses the existing JSON transport should require a domain service, one operation declaration and handler binding, tests, and guide or skill changes. The same installed client should discover and invoke it without changes to the approval UI, stored grants, hand-maintained command lists or executable.

**Deployment stays manual.** Publishing a release alone changes nothing on a private instance. The client checks the selected instance on use. It updates only Athlete Panel tools in the agent environment. The AI application, its settings and the VPS stay under their existing management.

**Keep the architecture small.** Use Agent Bridge, the existing plugin registry and the release pipeline. Avoid a separate authorization service, general permission framework, updater daemon, second plugin registry or independent npm publication. The agent needs neither GitHub access nor deployment credentials.

## Product decisions

| Role | Allowed | Excluded |
| --- | --- | --- |
| **Full coaching** (default) | Current and future coaching reads and proposals within the disclosed scope, including individual heart rate, exact GPS, notes, files, logging workouts and recording strength loads | Applying changes, account administration, credentials and provider secrets |
| **Analyse** | Read and compare authorized history | Training changes and all proposals, including standalone race and feedback proposals |
| **Plan** | Read the context needed to plan and propose workouts, programs, phases and goals | Logging performed work, strength corrections and unrelated coaching access |

Keep sensitive data and future access visible before approval. In **Connected agents**, show identity, role, status, expiry, access details, renewal and disconnect. Retain the existing workout log, approval, rejection and undo workflows.

**Narrower roles.** Preserve the [current presets’ read limits](https://github.com/bidulelabs/athlete-panel/blob/608ff0e42bef16c3ee3c523086847e8c5e0d68ca/packages/contracts/src/coaching-access.ts). Today Plan includes logs and loads. Remove those rights for new Plan approvals only. An existing grant keeps its approved rights and exclusions until the owner explicitly changes them. Data outside the disclosed role requires a new owner decision.

## Delivery order

Land independently testable changes. Steps 2 and 3 can proceed together after step 1. Ship the compatibility reader before writing new grants. Keep the old client download available during the transition.

| Step | Deliverable | Exit condition |
| --- | --- | --- |
| 0 | Separate unshipped work | The recording features work without the permission editor. Capture legacy fixtures before refactoring. |
| 1 | Shared operation registry and contracts | One declaration drives both schema exports, API validation, discovery and help. Each action has a role decision. |
| 2 | Role policy and legacy adapter | All access paths use one resolver. Existing grants produce equivalent results. |
| 3 | Discovery and signed updates | An existing client uses a new analysis without an executable update. An incompatible protocol triggers a verified client update. |
| 4 | Approval and migration | Three roles replace checkbox configuration. New and existing connections pass logging and renewal checks. |
| 5 | Release rehearsal and retirement | Prove rollback and compatibility. Retire only paths whose remaining consumers have been accounted for. |

## 0. Remove the unshipped permission editor first

The editor and the recording work overlap in this worktree. Confirm the editor has not shipped before removing it. Separate changes by behavior, including mixed files. If a release has exposed its API, handle those callers under the compatibility plan in step 5.

| Cleanup target | Preserve or replace |
| --- | --- |
| `plugins/agent-bridge/permission-editor.tsx`, `permission-options.ts`, `update-permissions.ts` | Remove the editor, additive permission catalog and write path together. Retain shared connection locking, renewal checks and resource validation. |
| **Update permissions** button, styles, `permissionReview`, `agent-bridge/update-permissions`, schemas, exports and demo exceptions | Trace references through the workspace, contracts, server registrations and generated outputs. Preserve ordinary renew, disconnect and date edits. |
| `tests/unit/permission-options.test.ts`, `tests/integration/agent-permissions.test.ts`, editor-only browser cases and screenshot recipes | Transfer distinct authorization, opt-out, stale-review and credential-reuse cases to role or compatibility tests before retiring redundant cases. |
| Editor prompts in CLI help, setup, skills, guides and Unreleased | Remove instructions for the unshipped flow. Preserve historical records and mark the editor proposal as withdrawn when the decision is recorded. |

Keep individual heart rate, GPS, Apple Health import, the threshold skill and the `activity-samples` command. Exercise the standalone download and a restricted recording selection before and after the removal. Avoid reverting a shared file wholesale.

## 1. Declare each agent operation once

Inventory the [external API](../../apps/web/app/api/agent/[operation]/route.ts), [CLI](../../scripts/lib/agent-client.ts), commands inside proposals and sensitive response fields. Capture representative unversioned, version 2, customized, logging-only and demo fixtures. Classify owner-only and connection lifecycle actions separately.

Use the existing [contracts package](../../packages/contracts/src/operations.ts) for a typed catalog of **external agent operations**. Keep the existing plugin registry responsible for installation and activation. Expose only explicitly declared agent operations. The owner workspace also has operations such as Apply and grant creation, which must never become agent commands through automatic enumeration.

| Declare once | Consumers |
| --- | --- |
| Stable operation ID, owning plugin, purpose, transport, argument shape and help | Discovery, command lookup, CLI help and reference documentation |
| Request and result schemas, compatibility version, input limits and demo budget class | API validation, both schema exports, client checks and parity tests |
| Read or proposal classification, required capability and sensitive outputs | Role policy, filtered discovery, receipt details and authorization tests |

Keep handler bindings server-side in Agent Bridge. Reuse plugin public services. Limit generic dispatch to declared IDs and supported request types. Keep pairing, streaming files, multipart uploads and proposal submission explicit where they have distinct behavior. Check every nested proposal command even when the outer operation is allowed.

Replace duplicate schema lists in [the reference generator](../../scripts/contracts.ts) and [the agent build](../../scripts/build-agent.ts) with one projection of the catalog. Keep their distinct output formats and owner-only documentation. Generate command validation, help and public operation descriptions from the same declarations. Delete the corresponding repeated CLI branches and route lists as each family moves. Use `activity-samples` as the first end-to-end example.

## 2. Store roles and isolate legacy grants

Coordinate the contract and persistence changes with the integration owner. Add a strict version 3 shape to the **stored** scope in [contracts](../../packages/contracts/src/domain.ts). Keep the existing effective history and planning types for domain services during the transition.

| Data | Ownership and behavior |
| --- | --- |
| Grant ID, token hash, label, expiry, revocation | Keep existing [host grant fields](../../packages/host/migrations/001-host.sql). Never rotate the credential on a role transition. |
| Stored scope | Role, version of the disclosed access terms, approved date rules and resource selections. Preserve rolling versus fixed dates and all resources versus selected IDs. Read the saved role directly. |
| Effective access | Compute from the role, disclosed terms, active plugins, demo limits, athlete-local date and selections. No persistent copy of current switches. |
| Immutable approval history | Preserve the original pairing receipt. Record what the owner reviewed at each transition, including role, boundaries, terms and time. Historical evidence cannot grant live authority. |

Prefer the existing JSON scope column. Inventory SQL field lookups, backup validation and old readers before ruling out a migration. If a separate approval record is needed, add an Agent Bridge migration and test restore. Preserve applied migrations.

Agent Bridge owns the role-to-capability policy. Each operation names the capability it requires. A new analysis can reuse an existing capability within its disclosed limits. Deny unknown capabilities. Domain plugins own measurement and resource checks. Keep training rules out of the host. See [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).

### One authorization path

1. Put unversioned and version 2 interpretation in one compatibility adapter behind [effective grant resolution](../../plugins/agent-bridge/workout-dates.ts). Both the adapter and the role resolver return the same effective access type. Preserve `logOnly` action and date limits, approved race IDs, recording and sensor selections, file restrictions and fixed injury dates. Reject unknown versions. Move legacy conditionals out of consumers only after proving equivalent denials.
2. Route [token reads](https://github.com/bidulelabs/athlete-panel/blob/608ff0e42bef16c3ee3c523086847e8c5e0d68ca/plugins/agent-bridge/race-access.ts), [workspace receipts](../../plugins/agent-bridge/workspace-lists.ts), [connection status and date edits](../../plugins/agent-bridge/connections.ts), uploads, downloads and [proposal processing](../../plugins/agent-bridge/service.ts) through the same policy. Audit direct scope parsing, SQL JSON paths and the upload precheck in the web API. Check access before loading sensitive records and again before delivery.
3. Keep the current [access response](../features/agent-training.md#renewing-a-connection) for older callers, projecting resolved history and planning rights into the existing format. Let the updated CLI request a versioned response with role or legacy status, effective capabilities, boundaries, expiry and an access revision. Derive approval summaries, receipts and client discovery from the same policy. Client declarations never authorize server operations.
4. Bind [history reviews](../../plugins/agent-bridge/history-session.ts), proposal contexts and owner previews to the applicable access and evidence revisions. Recheck under the [Apply lock](../../plugins/agent-bridge/proposal-review.ts). A changed scope invalidates stale work. Restart affected reads and rebuild drafts for review. Never automatically resubmit a write or apply an earlier proposal under broader rights.

## 3. Discover capabilities and refresh only what changed

Keep the client responsible for origin selection, credentials, discovery, transport, file transfer and verified caching. The server owns authorization. A command shown in a cached guide conveys no access.

Separate the **public release manifest** from **authenticated discovery**. The manifest identifies verified files and supported protocols. Discovery joins the active operation catalog with this connection’s current access, returning eligible IDs, limits, access revision and references to matching schemas and skills. Never publish personal data in release assets. Refresh access independently of the release version so revocation, plugin changes and date boundaries take effect immediately.

| What changed on the selected instance | Client behavior |
| --- | --- |
| Role, expiry, plugin availability or selections | Refresh live access and discard affected reviews. Keep the executable and unchanged files. |
| Skill, help text, schema or operation using a supported transport | Fetch only changed verified resources. Expose the operation through discovery and help. |
| Authentication, transport, protocol or a required client fix | Install the signed compatible executable before dispatch. |
| GitHub published a release and the operator has not installed it | Continue using the current instance. |

Use a bounded request mechanism for declared JSON operations. Accept an operation ID and validated input. The client constructs the same-origin agent route. Reject arbitrary URLs, shell instructions, unknown transports and owner routes. Downloaded operation definitions are data. The server validates every request again, including limits that exported schemas cannot express.

### Package and sign

Extend the agent build with a deterministic inventory of the executable, operation descriptions, guides, skills, linked references and contracts. Include format version, application build identity, required client protocol, supported runtimes, file paths, sizes and digests. Give the executable its own compatibility version and digest. Move the current application version out of the executable’s compatibility check. Keep reporting the actual server build for troubleshooting. Preserve the existing standalone download and checksum for legacy clients.

The [release pipeline](../development.md#preparing-a-release-image-and-bundle) publishes the exact tested image. The proposed signing process preserves that image.

1. After verification, the protected [publication job](../../scripts/release-ci.py) reads the inventory from that image, checks the bytes and signs the manifest including the verified release identity, a monotonically increasing release sequence and the signing key ID. Keep signing credentials outside the image, PR jobs and VPS. Ensure retries reuse the same sequence and matching signed assets.
2. Include the signed manifest in the existing [deployment archive](../../scripts/package-release.py). Have the [hosted installer](../../scripts/hosted.py) retain it with each release and expose it read-only to the web service. Serve it from the instance alongside the matching agent files only when their identities agree. Rehearse install, upgrade, recovery and rollback using the same operator steps.
3. Distribute the initial launcher through a trusted release channel with a pinned verification key. Define key rotation, revocation and minimum supported versions before enabling unattended updates. A checksum downloaded with the code is insufficient to establish publisher identity. Use the [TUF security model](https://theupdateframework.io/docs/security/) to review substitution, replay and downgrade risks.

### Run the stable client

Keep the familiar command and origin argument. Offer a stable entry point saved locally as `athlete-panel.mjs`. Keep the old download URL during migration. Reuse [per-origin credentials](../../scripts/lib/agent-client.ts) independently of the resource cache. Keep the developer checkout workflow.

1. On use, validate the origin and check its manifest without credentials or redirects. Verify signatures, compatibility, release identity and allowed paths. The installed instance determines the target.
2. Reuse verified files by digest. Under a per-origin lock, stage bounded downloads privately and atomically activate a complete compatible set. Keep the previous verified set. Each concurrent command sees one consistent revision.
3. Discover available commands and local guide paths before choosing a skill. Reload changed instructions. Dispatch once and reconcile uncertain writes by ID. If the instance changes during a review, restart affected reads without mixing revisions.
4. Keep tokens out of assets, command arguments and logs. A missing signature, unexpected downgrade, partial download or incompatible runtime leaves the working installation intact. Use cached tools only when compatibility remains verified. Otherwise stop with a recovery message. Preserve owner-side disconnect.

**Bootstrap limits.** Existing CLI copies need a one-time launcher installation. Reuse the saved profile on the same origin. A running AI session may need to reload instructions, and its host can still require execution approval. For unsigned custom builds retain manual matching downloads unless an operator trust key is explicitly configured. Do not silently downgrade verification after a signed installation.

## 4. Switch approval and migration together

Reduce the [connection dialog](../../plugins/agent-bridge/connection-access.tsx) to three reusable parts.

- **Role selection** defaults to Full coaching and explains the three roles.
- **Access boundaries** keeps duration and relevant date and resource limits. Preserve approved selections when reopening a review.
- **Access summary** renders one server-derived preview for approval, the [receipt](../../plugins/agent-bridge/permission-receipt.tsx) and [connected agents](../../plugins/agent-bridge/connections-list.tsx). Use the same view data in the CLI. Keep exact GPS, notes, files and future access visible when shared.

Delete the granular checkbox state, customization and reset branches, dependent toggles and obsolete styles. Remove `effectiveProfile()` inference from role-based flows. Label older grants as legacy with their actual details. Retire profile inference entirely once its remaining display callers are replaced. Keep shared date and resource pickers where they enforce real limits.

Bind confirmation to the exact pairing, role, terms, limits and expiry. Reject stale previews and injected permission flags. Ordinary renewal extends expiry alone. For legacy conversion, offer **Switch role and renew** in that same review. Revalidate under the [renewal lock](../../plugins/agent-bridge/renewal.ts), then write both changes atomically. Preserve proposal deadlines and reject duplicate submissions.

| Existing state | Transition |
| --- | --- |
| Active role grant | Renew the term without changing role or selections. New capabilities within that role take effect without renewal. |
| Active verified private legacy pairing | At renewal show the current access, proposed role and differences, including newly shared data. Convert only on explicit approval under lock. Preserve grant ID, token and representable boundaries. Cancel leaves it untouched. |
| Customized grant with exclusions a role cannot express | Keep its original limits. Offer unchanged renewal or an explicit role choice with the differences visible. Never infer consent from a matching preset name. |
| Logging-only grant or outstanding logging request | Let existing grants expire with their original limits. Stop new logging enrollments. An old request receives instructions for normal pairing. Never promote it to Full coaching. |
| Direct, expired, revoked or demo grant | No automatic conversion. Keep demo isolation and its existing cap. Require fresh private approval where appropriate. |

Retire the dedicated logging enrollment UI, prompts and CLI flags `--log-workout` and `--log-weights`. Reject new `requestedLog` requests with a clear upgrade message. Redirect ordinary logging instructions to the existing Full coaching connection. Keep workout and strength log commands, date checks, owner approval and undo.

## 5. Verification, rollout and final cleanup

Use [the repository verification loop](../development.md#verification) and synthetic data. Replace permutations of obsolete checkboxes with table-driven role tests. Keep independent expected outcomes so a wrong registry entry cannot also define a passing test. Record actual results and remaining compatibility dependencies in the execution record.

| Test surface | Required evidence |
| --- | --- |
| [Registry and contracts](../../tests/unit/contracts-reference.test.ts) | Reject duplicate IDs, missing policies, unbound handlers and owner-only operations. Check shared schemas agree across both exports and every discoverable operation has help and a working handler. |
| [Role tests](../../tests/unit/coaching-access.test.ts) | Full coaching covers all eligible coaching capabilities. Analyse cannot change training data. Plan cannot log. A mixed proposal containing one forbidden command fails. The agent cannot Apply. Disabled plugins and excluded dates, recordings, sensors and files stay inaccessible. |
| [Connection integration](../../tests/integration/agent-connections.test.ts) | Old grants unchanged, explicit conversion reuses the token, conflicting renewals fail, stale history and proposals fail, revoked access stays revoked. Exercise old and new clients against the transition server. |
| [Browser workflows](../../tests/e2e/agent-connect.spec.ts) | Inspect desktop planning and phone logging in both themes. Cover all three roles, cancellation, renewal, opt-outs, demo isolation and owner review. Follow [visual review](../development.md#visual-review) with synthetic fixtures. |
| [Standalone client](../../tests/support/agent-cli.ts) | Two origins, same-version different builds, changed access without a release, a skills-only change, key rotation, invalid signatures, interrupted downloads, concurrent launches and attempted rollback. A failed update never executes unverified bytes or repeats a proposal. |
| [Release rehearsal](../../scripts/rehearse-hosted.py) | Pair on A. Publishing B alone does nothing. Manually install B with a new JSON analysis. Verify discovery, updated help, matching skills, an unchanged executable digest and the same credential. Install C requiring a new transport and verify one signed executable update. Restore A with matching metadata and compatible data. |

**End-to-end acceptance.** With Full coaching, read an eligible synthetic climb, evaluate its threshold evidence and prepare a zone proposal. Confirm zones stay unchanged until approval. Then submit a strength log over the same connection. Repeat with an excluded recording and verify no protected samples are returned. Adding the analysis must require no checkbox, grant migration or client command branch.

### Rollback and retirement

- **Server.** First disable new role writes while retaining the compatibility reader. Once any version 3 grant exists, roll back only to a compatible reader or restore a matching pre-upgrade backup.
- **Client.** Keep a per-origin record of the highest trusted release sequence. Reject older metadata by default. For a deliberate VPS rollback, allow recovery to a specific verified bundle with an explicit local pin for that origin. Remove the pin on return to a current trusted release. Test a replayed manifest separately from this recovery path.
- **Legacy data.** Retain readers while active grants, pending reviews or supported restores need them. Unchanged renewal can extend that period. Test restored legacy data before retiring any reader. Preserve applied migrations.

### Deletion criteria

| Remove | Evidence required first |
| --- | --- |
| Old preset builders, role inference, duplicate summaries, checkbox styles and UI-only tests | No current approval, receipt, demo or fixture uses them. All three role flows and legacy access details pass visual and authorization checks. |
| Parallel command lists, schema inventories and specialized handlers for routine JSON reads | Both exports match, help resolves the same IDs and the existing CLI still works against the transition server. Retain special handling for files, pairing and writes. |
| Scattered `logOnly`, `requestedLog` and old scope branches | Equivalent restrictions are verified through the adapter. Keep stored-format decoding and denial tests until the last supported dependency is gone. |
| Old standalone distribution paths and response projections | The published compatibility window has ended, supported clients can bootstrap or recover and rollback has been rehearsed. |

Review direct grant creation separately. The [demo seed](../../scripts/seed-demo.ts), [history preview](../../scripts/preview-history.ts) and [review benchmark](../../scripts/benchmark-review.ts) still use it. Keep those workflows functional. Check for dead imports, public exports, styles, routes, generated references and broken links after each deletion.

### Documentation at cutover

- Keep [role rules](../features/adaptive-coaching.md), [agent behavior and distribution](../features/agent-training.md), [operator and developer procedures](../development.md) and [athlete instructions](../ai-agents.md) authoritative for their audiences. Consolidate repeated per-feature permission and upgrade text into links. Retain historical release notes, execution records, framework guides and templates.
- Update [repository instructions](../../AGENTS.md) when the role model ships. Replace the per-checkbox checklist with operation registration, role coverage, denials, scoped evidence, summary and discovery checks. Regenerate contracts and skill adapters from their canonical sources.
- Update [architecture](../architecture.md) and [Unreleased](../changelog.md#unreleased). Document the one-time launcher transition, legacy renewal options and unchanged manual VPS procedure. Record the role and release-trust decisions with evidence. Reconcile [the existing defaults](../decisions/050-full-coaching-defaults.md), [renewal](../decisions/560-connection-renewal.md), [standalone distribution](../decisions/042-standalone-agent.md) and the [permission editor proposal](../decisions/permission-updates.md).
