# Phase 6 — retire previous agent connections

**Status — implemented and verified locally.** See the [execution record](agent-role-cleanup-execution.md) for phase gates and actual verification. This plan follows [phases 0–5](agent-roles-and-updates.md) and the [unused code audit](agent-role-cleanup-audit.md). It replaces the prior plan’s compatibility goal for the next release. See the [current behavior](../features/agent-training.md) and [approval decision](../decisions/agent-connection-reset.md).

## Release decision

**Every agent must reconnect once.** After the operator installs this release, every previously issued agent credential stops working, including connections already using roles on development builds. A new browser approval creates a new grant, decision and credential. No old profile, restriction, opt-out, permission flag, date, resource choice or logging-only right supplies a default or a fallback. No silent promotion to Full coaching.

The athlete chooses a role and duration. Keep the existing fresh approval defaults, including Full coaching for 30 days on private instances. The owner sees the sensitive data and future capabilities covered by the role before confirming. Fresh date and resource selections still constrain access. Disconnecting and reconnecting is the only way to change roles. Ordinary renewal of a new connection extends expiry alone.

| Role | Fresh private approval |
| --- | --- |
| Full coaching | Eligible coaching reads and proposals, including individual heart rate, exact GPS, notes, files, workout completion and strength loads. Respect the owner’s new selections and available plugins. |
| Analyse | Authorized history and comparisons. No proposals, including race, feedback and attachment-only requests. |
| Plan | Planning context and allowed workout, training plan, phase and goal proposals. No completion or strength logging. |

No agent can approve or apply changes, administer the account or read provider secrets. The reset concerns Agent Bridge only. Keep the owner account, integration credentials, Apple Health imports, training data, applied work, undo history and past decisions intact.

**Athlete acceptance scenario.** A coach that previously excluded GPS can no longer read anything or renew. After a fresh Full coaching approval, the athlete asks whether a recorded climb supports changing heart rate zones. The coach can read eligible heart rate and route samples and explain the threshold evidence. A newly excluded recording stays inaccessible. Zones change only after owner review and Apply. The same coach can propose a strength log. A second routine release preserves this connection.

## Target architecture

| Responsibility | One owner | What disappears |
| --- | --- | --- |
| Stored authority | [Role contract](../../packages/contracts/src/agent-roles.ts) with one strict current format | The union of saved presets, raw scopes and role grants. No conversion reader for authorization. |
| Pairing and lifecycle | [Role approval](../../plugins/agent-bridge/role-approval.ts), [connections](../../plugins/agent-bridge/connections.ts) and [renewal](../../plugins/agent-bridge/renewal.ts) | Direct manual issuance, switch-and-renew, old defaults and conversion diffs. |
| Effective access | [Agent Bridge policy](../../plugins/agent-bridge/role-policy.ts) projects a role and its new boundaries directly into typed history and planning limits | The [flag builder](https://github.com/bidulelabs/athlete-panel/blob/608ff0e42bef16c3ee3c523086847e8c5e0d68ca/packages/contracts/src/coaching-access.ts), duplicate defaulting and legacy branches in domain consumers. |
| Operations and evidence | Existing [operation catalog](../../packages/contracts/src/agent-operations.ts), [proposal classifications](../../plugins/agent-bridge/role-actions.ts) and owning domain services | Role bypasses, repeated version tests, redundant grant queries and alternate review bindings. Keep resource and revision checks where facts are read or changed. |
| History | Existing archive, proposal and decision records | Reconstructing live rights from old JSON to render history or compare evidence. |

Use the existing plugin, contracts package, host grant envelope and migration journal. Add no authorization service, compatibility adapter, parallel registry, background revocation job or permanent reset switch.

## Delivery order

Each step has an exit test. Build and verify these as one coordinated release. Intermediate commits that still accept old grants must stay out of deployment. Keep unrelated deletions independently reviewable.

### 6.0 — establish the baseline and change the acceptance tests

- Record the current unit, integration, browser and build results using the [development guide](../development.md#verification). Reproduce or resolve the previously observed demo and interrupted Apply browser failures before relying on those checks. Use disposable databases and synthetic data.
- Build an upgrade fixture on the last shipped schema and another on the PR schema. Include unversioned and v2 grants, customized opt-outs, logging-only grants, v3 role grants, direct grants, demos, expired and revoked grants, pending and approved handoffs, a renewal offer, a history cursor, planning reads, staged files, normal and race drafts, applied decisions and undo.
- Keep old examples in [migration fixtures](../../tests/fixtures/legacy-agent-grants.ts) only. Capture IDs, statuses, training records and decision digests before upgrade. Document which fields may change.

**Exit test.** The previous build can use the synthetic active credentials. The new tests distinguish rejecting all old access from merely replacing its permissions. Record the expected failures before implementation.

### 6.1 — make fresh pairing the only producer

1. Define one compact persisted role format. Use a distinct storage version, proposed v4, to reject pre-release v3 rows even if a revoked flag is accidentally cleared. Store role, terms, decision ID, approval date, week start and explicit date and resource selections. Derive defaults from the confirmed role. Remove the prior selection merge, duplicate matching IDs and conversion-only creation range. Keep token hash, expiry, label and revocation in `host.grants`.
2. Keep the existing start, preview and confirm workflow. Bind review to the request, terms, role, selections, expiry and effective access. Revalidate under the existing lock. Save only after confirmation and issue a new credential for each pairing. Reject injected flags, old logging requests and switch payloads through strict input schemas.
3. Use a shared setup helper for synthetic tests and developer commands that goes through the actual role approval service. Browser fixtures should exercise the public start and authenticated owner preview and confirm paths. Isolate the enrollment budget in disposable test databases as the [connection suite](../../tests/e2e/agent-connect.spec.ts) does. Leave production rate limits intact. Cover old custom combinations that remain meaningful through fresh selections, narrower roles or disabled plugins. Keep impossible old states in rejection fixtures only.
4. Move [preview](../../scripts/preview-history.ts) and [benchmark](../../scripts/benchmark-review.ts) to role-based setup. Pass the [annual fixture range](../../tests/fixtures/annual-review.ts) explicitly to context reads so the short default workout window cannot shrink the 1,500-command workload. Verify the same coverage, export sizes and proposal results with deterministic dates.
5. Move visitor approval and [demo sample creation](../../scripts/seed-demo.ts) to the same projection. Keep visitor login closed until all fixtures have committed. Account for the final [owner bootstrap](../../packages/host/src/auth.ts) revoking grants. Only the newly generated, read-only sample may appear after bootstrap. Discard its token and never reactivate a previously saved ID. Preserve the visitor’s one-hour cap, session ownership, narrower data, quotas, sample isolation and [owner review rules](../features/public-demo.md#agent-connections). The server alone determines demo mode. Prevent demo approvals from becoming private through a mode change.
6. Once callers are gone, remove `createGrant`, the owner `agent-bridge/grant` operation, raw approval schemas and the checkout CLI’s manual `configure --token-stdin` flow. Remove obsolete registrations, demo exceptions and documentation. Keep retired operation names unavailable to discovery. Retain the checkout CLI and standalone signed and unsigned distribution paths.

**Exit test.** All three roles, demo sessions, seeding, history preview and benchmarking work without direct grants. No public or owner endpoint can mint a credential from an arbitrary scope. The credential never appears in logs or a browser URL.

### 6.2 — resolve access once and remove compatibility branches

- Replace `recommendedPermissions → assistantAccess → projectRole` with a direct typed projection in Agent Bridge. Accept a validated role, approved boundaries, active plugins, server demo limits and athlete-local day. Return the approved limits and derive today’s effective dates once. Keep the existing bounded response shape where useful. A wire version is independent of permission storage.
- Consolidate shared token lookup and scope resolution currently split across [race access](https://github.com/bidulelabs/athlete-panel/blob/608ff0e42bef16c3ee3c523086847e8c5e0d68ca/plugins/agent-bridge/race-access.ts), [workout dates](../../plugins/agent-bridge/workout-dates.ts) and role policy. Keep race-specific rules in their owner. Enforce the current storage format at credential lookup, including routes such as `source-info` that never request a projection. Check every nested action and special attachment or match, then recheck grant, source revisions and expiry before delivery or mutation. Retain transactional locks and idempotency.
- Use the same result for approval preview, receipt, Connected agents, CLI, discovery and handler eligibility. Keep explicit server authorization even when a command is hidden. Remove legacy-only nullable role and terms, `isRoleGrant` escape paths, unversioned scope accessors and the fallback write for workout dates. Keep one review revision per approved selection and plugin projection. Preserve normal local-midnight behavior.
- Delete `requestedLog`, `logOnly`, related action schemas, notices and special guards across the [audited files](agent-role-cleanup-audit.md#agent-dependencies-that-block-deletion). Keep role classification for `workout.complete` and `workout.logStrengthLoads`, performed-date checks, evidence, approval and undo. Map each removed denial to an independent role or resource test.
- Remove switch input and output contracts, `switch-role`, the converter, role difference UI and legacy renewal offer. Keep verified fresh-pair renewal, expiry, disconnect and date edits. Changing boundaries invalidates old reviews. Do not conflate an ordinary renewal with a change of access.

**Exit test.** A table independent of the catalog covers every operation and nested action, mixed proposals, disabled plugins, date rollover, excluded recordings, sensors, files and races. Injected commands and missing or malformed roles fail closed. Analyse and Plan cannot log. New Full coaching can do both kinds of logging through owner review.

### 6.3 — detach history from authorization

- Separate active summaries from inactive metadata in [response contracts](../../packages/contracts/src/responses.ts) and [workspace lists](../../plugins/agent-bridge/workspace-lists.ts). Show inactive label, dates, status and a reconnect instruction. Do not parse old scopes for access, populate approval controls or offer renewal. Keep historical receipts as evidence only.
- Make old pending proposals unavailable for Apply, retry, replacement, new review, file download or import. Use grant revocation and the existing derived archive state consistently for rows, counts, cursors, race views and next expiry. Explain that the connection ended and a fresh proposal is required. Never transfer a draft to a new grant or record a fictitious owner rejection.
- Keep applied and rejected history, changes, undo, source evidence and decision visibility. Read only the fields needed for archived views. Remove live unversioned and v2 proposal execution after checking [current context producers](../../plugins/agent-bridge/service.ts). Retain current v3 and v4 proposal variants while both are written. Require a current proposal binding for every new actionable draft.
- In [outcome history](../../plugins/agent-bridge/outcomes.ts), show historical evidence without resolving old permissions. When coverage is incomparable, label it unavailable for comparison. Never recompute that evidence using a new, broader grant.

**Exit test.** A revoked unknown-format row cannot break the workspace or become actionable. An archived decision and its undo survive. A fresh coach with the same label cannot reuse a cursor, review, retry key, attachment or proposal from a previous connection.

### 6.4 — perform the one-time reset

Coordinate the contract, manifest and migration with the integration owner. Append a new Agent Bridge migration after [010](../../plugins/agent-bridge/migrations/010-role-access.sql), provisionally `011-retire-previous-connections.sql`. Register it in the [manifest](../../plugins/agent-bridge/manifest.json) and regenerate the registry. Never edit an applied migration.

| Order inside maintenance | Required result |
| --- | --- |
| Drain old processes and take the verified recovery snapshot | No older worker, web process or manager can issue a credential while the migration runs. Use the existing [coordinated upgrade](../development.md#coordinated-upgrades-and-plugin-activation). |
| Revoke every pre-existing Agent Bridge grant in the migration transaction | Include old role, manual, demo and expired rows. Keep already revoked rows revoked. Retain IDs and proposal references. Do not copy any old permission state. |
| Cancel previous pending and approved handoffs | Polling, prefilled codes, old tabs, review tokens, date edits and renewal offers cannot reactivate a grant. Drop the unused `requested_log` column only after its readers are removed. |
| Clear temporary authorization artifacts for those grants | Verify the existing planning-read trigger. Clean orphaned or expired planning reads, proposal bindings, workout reviews and staged proposal bytes for invalidated work. Keep applied files, permanent records, receipts, backups and change history intact. |
| Commit with the existing migration journal and verify | Run once on active installations or before first use when Agent Bridge is re-enabled. Restart and migration replay must preserve subsequent approvals. Reject unknown live formats at runtime even when the plugin was previously disabled. |

**Exit test.** Exercise fresh install, upgrade from both fixtures, disabled then enabled plugin, interrupted migration, retry, restart and a later normal release. Every old token fails with `401 invalid_grant` on protected agent endpoints before returning data. Old requests cannot complete. The before/after record comparison shows only the intended access and temporary state changes.

### 6.5 — reconnect and rehearse release recovery

- The operator keeps installing the GitHub release on the VPS manually. Existing signed launchers can refresh the compatible client and skills. Only a fresh owner approval can establish access. For old standalone copies, link the instance’s matching setup and explain the one-time launcher installation.
- On the first failed command, prompt the user to run `connect` for that instance. Keep the [existing 401 handling](../../scripts/lib/agent-client.ts). Never auto-submit proposals, erase unrelated profiles, reuse an old label as proof, or reconnect on a network or signature failure. Replace the local credential only after success. Test cancellation, two origins and another routine upgrade.
- Test [restore](../../scripts/restore.ts) from both old and current backups. Restore already revokes grants. Ensure it also invalidates pending pairings before reopening, including backups where migration 011 is already recorded. A disabled or absent plugin must not break recovery. Recover a failed upgrade with its matching verified backup and build. If the restored build predates pending-request invalidation, keep ingress closed until all restored pairing codes have expired. Verify that tokens and open pairing links remain unusable. Keep the existing signed-client rollback protections.
- Update the [role decision](../decisions/agent-roles.md) with a linked successor and reconcile [renewal](../decisions/560-connection-renewal.md), [defaults](../decisions/050-full-coaching-defaults.md), [agent behavior](../features/agent-training.md), [coaching](../features/adaptive-coaching.md), [demo](../features/public-demo.md), [sample access](../features/activity-samples.md), outcome history, architecture, development guide, active skills, repository instructions and [Unreleased](../changelog.md#unreleased). Keep historical release notes and execution records intact. Regenerate contracts and skill adapters from their sources.

**Exit test.** A real isolated Docker upgrade shows the old client failing safely, one successful fresh pairing, the threshold and logging scenario, then another signed update without reconnection. Recovery never revives old access. Record verification separately from any real deployment.

### 6.6 — finish the repository cleanup

Use the [candidate list](agent-role-cleanup-audit.md#other-removal-candidates) in separate, reversible changes. Remove proven unused helpers, the map forwarding module after moving its consumers, redundant internal exports and verified stale styles. Review SDK, public plugin contracts and shared UI exports separately. Keep attribution, framework guides, templates, generated entry points and retained visual references. Leave public exports with unresolved consumers in place and record why.

**Final review.** Re-run the [verification loop](../development.md#verification), targeted browser and CLI tests, schema and generated-file checks, the unused-code scan and Docker rehearsals. Verify desktop planning and phone logging in both themes using synthetic data and the [visual review process](../development.md#visual-review). Confirm removed grant, switch and logging-only identifiers have no runtime consumers outside deliberate rejection tests or reserved names. Record actual production line and dependency changes separately from generated files, tests and docs. No deletion quota substitutes for passing behavior checks.
