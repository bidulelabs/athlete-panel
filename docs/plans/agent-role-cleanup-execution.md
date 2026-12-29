# Agent cleanup execution record

[Phase 6 plan](agent-role-cleanup.md) · [Baseline audit](agent-role-cleanup-audit.md)

## 6.0 — baseline and cutover fixtures

Local evidence on 28 December 2026. All credentials and records were synthetic. No private instance or deployment was used.

- Before changing behavior, the repository check passed with 3,263 unit tests. The production web and worker build succeeded. The original 79 integration suites passed all 1,542 tests on the disposable PostgreSQL 17 service.
- Reproduced the public demo expiry and interrupted Apply browser failures. The [demo test](../../tests/e2e/workspace.spec.ts) now checks the rendered expiry against the review timestamp plus one hour. [Interrupted Apply](../../tests/e2e/mixed-proposal.spec.ts) selects the intended run by name and ID even when a seeded run has a similar name. All four public demo cases and both private cases passed on the production build across desktop and phone.
- Ran the [same synthetic data](../../tests/support/agent-upgrade.ts) on isolated source archives of v0.21.2 and 608ff0e4. Confirmed the real migration journals end at 009 and 010 respectively. Six active credentials on the release and seven on the PR returned their expected labels. The restricted recording selection excluded GPS. Expired and revoked credentials failed. Both versions exposed the pending handoff and a renewal offer, served two pages of workout history and verified the stored coaching decision.
- The [upgrade tests](../../tests/integration/agent-upgrade.test.ts) replay retained migrations in fresh databases, fingerprint training records, changes, decision evidence, proposals, grant metadata and prior approval receipts, then advance the journal twice. Only revocation state, short-lived handoffs and temporary authorization material should change. The tests also require actual undo and the corresponding decision history update.
- Expected failures before the reset migration were seven and eight rows still marked unrevoked respectively, including one expired grant in each. These assertions must pass once Phase 6.4 lands.

The orchestrator approved the baseline and opened Phase 6.1.

## 6.1 — fresh pairing

- Replaced manual issuance and role switching with the owner-reviewed pairing flow. Only matching private or demo approvals in storage format 4 can authorize a credential. Removed the checkout CLI token import, raw owner operation, conversion controls and fixture shortcuts.
- The [shared synthetic pairing helper](../../scripts/lib/synthetic-agent.ts) drives seeding, preview, benchmarking and integration tests. Browser scenarios use the [real HTTP flow](../../tests/e2e/pair-agent.ts). A private-mode check against a demo credential returns 401 on both access and source information. A visitor can still decide a previously submitted draft within the same demo session after the agent token expires.
- The preview opened with 44,000 history records and 1,000 annual workouts. The benchmark on 30,000 records completed a 1,500-command proposal, repeat submission, review, Apply, undo and stale history detection during a concurrent save.
- The production build and 3,259 unit tests passed. Focused browser runs covered 70 pairing and workflow cases, 23 mobile smoke cases, 12 desktop and mobile race import cases and four public demo cases. These runs overlap. Review found and corrected ordering of distinct same-batch workout references, the race-import duplicate check and the effect of a narrower past race period on matching.
- Upgrade and archive assertions written ahead of their owning phases remain separate from the fresh pairing checks. No intermediate version is ready to deploy.

The orchestrator approved fresh pairing and opened Phase 6.2.

## 6.2 — resolve approved roles directly

- Replaced the legacy flag builder and grant conversion paths with the [role policy](../../plugins/agent-bridge/role-policy.ts). Active access requires the correct approval format and instance mode. New proposal evidence includes the effective access digest. The CLI requires a role and terms.
- Compared 128 projections against the previous build using the same new decisions. All matched. The independent action tests also exercise mixed commands, excluded resources and failed access. A clipped race selection can no longer advertise wider results.
- Passed both TypeScript checks, lint with no errors and 3,235 unit tests. Focused integration runs passed 414 cases and a further 194 after review, with overlapping coverage. The signed launcher fixture now returns the real access shape.

The orchestrator approved the policy and opened Phase 6.3.

## 6.3 — inactive history

- Inactive rows expose only metadata. Lists, counts and deadlines agree about unavailable drafts. Disconnection does not change a stored decision or create a rejection. A review refreshed after disconnect also disables the write controls.
- Staged downloads and Apply require a matching access revision. A fresh replacement can update evidence only within the same active connection with an unexpired binding. Missing bindings and earlier connections cannot supply predecessors. Only current v3 and v4 contexts execute.
- Historical outcome evidence retains its original coverage. A comparison requiring unavailable coverage is identified as such.
- Production build, type checking, 3,236 unit tests and 222 targeted integration tests passed. Additional focused runs covered 33 outcome cases and 32 connection cases, with some overlap. Local review used synthetic records in both themes at phone and desktop widths.
- The rebuilt browser scenarios passed 38 of 38 cases across archives, workspace, dates and workout matching. The reviewer compared local before and after views of active and inactive connections. The [archive recipe](https://github.com/bidulelabs/athlete-panel/blob/bfdf1bfae72e1fcd4d6bb7d9610c6be9cce024e9/docs/images/inactive-connections/ui-review.json) describes the checks. No external publication took place.

The orchestrator approved archived history and opened Phase 6.4.

## 6.4 — one-time reset

- Registered [migration 011](../../plugins/agent-bridge/migrations/011-retire-previous-connections.sql) with Agent Bridge 3.0.0, the matching composition and Contracts 3.0.0. All earlier migration files remain unchanged.
- Reopened the two databases prepared in Phase 6.0 with the released and intermediate applications. Both migrated to 011 with unchanged evidence fingerprints. All 17 old credentials failed with 401. Original renewal offers, pending codes and saved second-page cursors failed. An identically named fresh approval survived restart and migration replay.
- The [upgrade suite](../../tests/integration/agent-upgrade.test.ts) verified all 612 combinations of 36 protected routes and 17 old credentials. Failed journal writes rolled back both fixtures. Retry, disabled then re-enabled Agent Bridge, a fresh install and another release passed. Permanent files, training records, historical decisions and undo survived. The [lifecycle suite](../../tests/integration/lifecycle.test.ts) passed 18 cases. The broader focused run passed 187 tests in 11 files.
- Type checks and generated checks passed. The first unit run encountered a local process-group signal error. All 3,236 passed on rerun. Twelve historical links to deleted sources needed references to the original revision, addressed with the current documentation in Phase 6.5.

The orchestrator approved the migration and opened Phase 6.5.

## 6.5 — recovery and reconnection

- Encrypted restores initially retained open handoffs on both previous schemas and on a current backup. [Restore](../../scripts/restore.ts) now invalidates them in the maintenance transaction and clears temporary access state when those tables exist. The operations and legacy backup suites passed 28 tests, with five targeted checks repeated after extracting the helper. Disabled and absent schemas were covered.
- All 26 focused client tests passed, including signed client updates, origin isolation, refused and cancelled pairings, mismatched approval, network failure, signature failure and prevention of automatic proposal retries.
- A local Docker Compose rehearsal used isolated PostgreSQL, HTTPS with a local CA, disposable signing keys and synthetic athlete records. Release A used v0.21.2. The operator path rejected an incompatible candidate and recovered A from a verified encrypted backup into isolated storage. The restored owner sessions and old access were gone. That reader retained a pending handoff. Simulated expiry left zero eligible codes. Keep such a recovery closed through code expiry.
- Release B was built from `608ff0e4`. Its signed launcher paired with the original instance. Release C was a local build of this change. It denied both previous credentials and the handoff. The unchanged launcher refreshed the client and requested reconnection without starting a pairing or overwriting the profile. A new browser approval issued fresh access.
- On C the new coach read 601 heart rate grid positions and 601 route points from a ten-minute synthetic climb. This verifies sample access. The short recording with a stop is insufficient for a threshold determination. No zones changed. Preflight correctly refused a partial workout without a reason. With a reason included, workout completion and strength loads remained pending until owner review and Apply.
- Release D carried the next signed client and inventory. The same launcher refreshed the client without changing the saved credential. There was still exactly one migration 011 entry and one active grant. Restoring D’s encrypted backup into a separate database preserved the workout, cleared sessions and grants and invalidated a new pending pairing. The release handoff used local production images and synthetic release identifiers. No GitHub publication, VPS deployment or production restore was performed.

The orchestrator approved recovery and reconnection and opened Phase 6.6.

## 6.6 — final cleanup

- Removed nine unused helpers, their exclusive imports and constants, and the race base map forwarding file. The map test, specification and IGN attribution point to the owning module. No dependency or lockfile change was required.
- Removed 161 redundant exports across 87 internal plugin and script files. Compared the same 1,357 source files by count on each revision, including new and removed files. The TypeScript scan follows aliases and shorthand references, excludes pure import and re-export declarations and checks dynamic imports and public barrels before deletion.
- Local-only exports fell from 309 to 148, test-only exports from 188 to 183 and declarations without detected uses from 121 to 112. All nine removed helpers came from the last group. No new unused declaration appeared. Keep the remaining 32 framework, configuration and dynamic entries, 25 public contracts, 52 shared UI exports and three Activity Records public exports. The scan cannot rule out consumers in personal plugins. The shared UI utility alias remains in component configuration.
- Removed 291 CSS lines for 16 obsolete classes. All 40 before and after screenshot pairs were byte-identical across ten synthetic states, two themes and desktop and phone layouts. They covered planning, calendar, notes and cancellation, inspection, logging, library, plan details and Connect. Kept dynamically composed selectors and retained visual references.
- The full run exposed an intermittent macOS process-group error during local shutdown. Two isolated reproductions returned EPERM immediately after parent exit, then ESRCH after reaping. Retry that final macOS cleanup signal once after 20 ms. Propagate a persistent permission failure. Both simulated cases failed before the fix and passed afterwards alongside the real descendant test.
- The final repository check passed with 3,240 unit tests in 224 files, both TypeScript configurations, format and lint checks, registry and schema generation, skill adapters, dependency boundaries and 286 documentation files. A separate TypeScript run with unused locals and parameters enabled passed. The full isolated integration suite passed 1,520 tests in 80 files. Obsolete authorization and compatibility scenarios were replaced with pairing, denial, archive and recovery coverage.
- The production web and worker build and the separate final Docker release rehearsal passed, including HTTPS, owner bootstrap, restricted runtime roles, restart, backup verification, encrypted restore, missing-key and invalid-candidate rejection.
- The broad private Playwright run passed 152 of 156 scenarios. The four remaining cases assumed an empty expired archive, a single visible archive or the former seven-day message. After correcting those expectations, the ten-case rerun passed, including all four failures with a previously disconnected coach. Four public demo scenarios passed across phone and desktop in both themes. These were targeted browser suites.
- The retired identifiers scan found only reserved operation names, intentional denial tests, migration fixtures and historical SQL. There are no production callers of the old grant, role-switch or logging-only paths.

### Line and dependency changes

Compared with `608ff0e4` using Git line counts without rename detection and including new files. Production includes application code, manifests, migrations and scripts. Generated files include the registry, contract reference and Claude adapters. The six package manifests and lockfile show no dependency changes. The private contracts package version and Agent Bridge were advanced to 3.0.0.

| Category | Added | Removed | Net |
| --- | ---: | ---: | ---: |
| Production and tools | 1,392 | 2,663 | −1,271 |
| Generated | 2,550 | 6,081 | −3,531 |
| Tests and fixtures | 4,308 | 6,118 | −1,810 |
| Docs, canonical skills and visual recipes | 525 | 197 | +328 |
| **Total** | **8,775** | **15,059** | **−6,284** |

The orchestrator approved Phase 6.6 and closed the local implementation review. Publication and a private VPS upgrade remain separate operator actions.

## PR 569 review follow-up

- The [connection tests](../../tests/integration/agent-connections.test.ts) cover incompatible clients, approved handoff and credential reuse. The v0.21.2 standalone client built from the PR base displayed the setup path against an isolated upgraded server. The pairing count stayed at zero. The [single-recording case](../../tests/integration/activity-comparison.test.ts) preserved the selected recording and heart rate and GPS permissions.
- The [launcher tests](../../tests/unit/agent-launcher.test.ts) served an exact signed fixture and checked empty, uncached 404 responses for a disabled bridge, invalid metadata and release mismatches. The [upgrade instructions](../development.md#agent-roles-upgrade) distinguish the managed installer from a checkout composition refresh.
- Local verification passed the production build, `pnpm check` with 3,241 unit tests and 286 documentation files, 84 targeted integration tests and 70 desktop and mobile cases without retries. The browser cases covered pairing, history, nutrition, race plans, coaching decisions and workout logging. No production deployment was involved.
