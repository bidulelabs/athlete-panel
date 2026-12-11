# Deployment and recovery execution record

## Authorized scope and baseline

On 2026-10-29 the owner requested implementation of “Simplified deployment and recovery, aligned with current CI.” The approved plan adopts one backup scheduler with heartbeat alerts, application services updated together, removal of redundant backup work, and extension of existing CI. Full pre-deployment restore rehearsal remains mandatory; monthly scheduling stays deferred. Implementation, documentation and synthetic isolated verification are authorized. Actual image publication, private-server deployment and external monitor activation are separate operational actions. No durable conversation URL is available.

Read development, architecture, hosted-operations/plugin specifications, repository instructions and existing release/recovery tooling before implementation. Fetched `origin/main` at `220a68a`; the clean detached checkout at `32bdd13` had no local commits to replay. Created `codex/deployment-recovery` directly from fetched main. Preserve parallel CI jobs/required checks, PR cancellation, backup cancellation cleanup and sanitized migration diagnostics.

## Implementation

- CI builds one AMD64 image, exports its checksum/image ID/commit and shares it with the three rehearsals. Aggregates reject skipped prerequisites. Gated tag publication preserves existing contents and emits a digest-pinned bundle and sanitized evidence.
- Controller operation format 2 adds attempts, timings, progress, lock-time reload, optional commit identity, preparation snapshot/restored-candidate checks, final post-maintenance recovery point, fresh worker readiness and stable ingress. Application services update together; PostgreSQL remains running.
- The backup scheduler's immediate startup run is the new release backup. Post-activation failure resumes only that service. Archive read-back is trusted in the same uninterrupted call; recorded points authenticate on resume/restore. Creation and daily retention share a lock.
- Optional private heartbeat endpoints have bounded delivery and sanitized local status. Manual `restore-test` shares the labelled disposable runner with blocked external networking, no live database credentials and paused provider jobs. Keys and matched-image/source recovery remain separate.
- [Hosted specification](../features/hosted-operations.md), [runbook](../development.md), [architecture](../architecture.md), [release gates](../release-readiness.md) and [ADR 012](../decisions/012-deployment-recovery.md) define behavior and ownership. No database migration, public HTTP API or training rule is added.

## Verification results

Environment: Node 22.23.4, pnpm 11.28.8, Docker Desktop 28.1.1 on arm64 with AMD64 emulation. Python checks use Homebrew Python because the existing pyenv installation emits unrelated missing blake2 diagnostics.

| Check | Actual outcome |
| --- | --- |
| `pnpm check` | Passed: 194 unit tests, both typechecks, lint with existing advisories, generated-source/boundary checks and 39 documentation files. |
| Full integration suite | Passed: 126 tests across 14 files on dedicated `athlete_panel_deployment_1029_test` storage. Includes missing owner, invalid saved domain data, retained-migration corruption, encrypted recovery and cancellation cleanup. |
| Additional backup-concurrency regression | Operations suite passed all 16 tests after adding simultaneous daily backup/retention coverage. Two waiting attempts do not overwrite status or create staging/output before the coordination lock; completed retention leaves one daily point and no partial archive. |
| Python security/controller/publication checks | Passed: 39 tests, including lock reload/contention, durable interrupted boundaries, moved tags, backup-only resume, fresh worker heartbeat, cleanup labels, checksums/platform/image identity, successful publication retries and refusal of conflicting contents. Publication tests mock registry/GitHub writes. |
| Production build and browsers | Local web/worker build passed. Full Chromium suite: 119 passed, three existing platform skips; desktop/mobile and both themes. Separate synthetic browser database/port removed afterward. |
| Local setup rehearsal | Passed: setup, cancellation/resume, login, worker, persistence, maintenance, backup and explicit forward upgrade. |
| AMD64 build-stage/runtime packaging | Both images built and passed the shared private-file exclusion/required-source fixtures from a disposable source copy. |
| Exact image handoff | Export/save/checksum/load verification passed. All three final container reports identify the same image ID below. |
| Container release rehearsal | Passed in 96.092 seconds: HTTPS, restricted roles, restart persistence, encrypted restore and failed-candidate rejection. |
| Hosted source rehearsal | Passed in 626.386 seconds: install, isolated restore-test, custom plugin/schema upgrade, interruption after commit, stable PostgreSQL/Caddy, matched-source recovery and empty replacement cluster. |
| Hosted registry rehearsal | Passed in 558.023 seconds: source-free bundle, immutable registry pulls, custom-plugin guards, upgrade/resume, exact-image recovery and missing-local-image recovery on a replacement cluster. Registry was disposable and bound to loopback. |
| Additional post-activation failure rehearsal | Passed: deliberate backup failure leaves normal use open; resume rechecks deployed readiness and restarts only backup. Web, worker, PostgreSQL and Caddy container IDs stay unchanged. Matching source, restored login/encrypted fixture and replacement-cluster recovery also passed. |
| Publication tree/history/security scans | Current worktree: 401 files, zero pattern findings; existing media still require ordinary rights/privacy review. Gitleaks scanned 111 reachable commits (11.13 MB), no leaks. Pinned Trivy dependency and runtime-image scans found no HIGH/CRITICAL vulnerabilities. |

Final shared test image ID: `sha256:d821046c1cd94712815cedee66abb85aef58f3152e84f513db3987161437953c`. Its source fingerprint is `f46728427aa322eeefbebde526d8d90af535eb1859cbbdc16f8485f6df281ba4`. Commit metadata is deliberately synthetic (`a` repeated 40 times), not a release/commit publication claim. These are local Docker identities, not a published GHCR deployment digest. CI binds a real committed checkout to the released artifact.

Sanitized reports are retained locally under `.runtime/deployment-final-evidence/`; image export and identity are under `.runtime/deployment-final-candidate/`. Detailed command logs use `/tmp/athlete-panel-deployment-*`, `/tmp/athlete-panel-final-*` and `/tmp/athlete-panel-backup-retry.log`. The extra failure rehearsal recorded a 173.869-second upgrade with 36.700 seconds in maintenance, a 26.039-second manual restore test, and 48.037–61.343-second recoveries. The parallel CI-style runs recorded preparation rehearsals of 30.792–31.305 seconds, final backups of 9.585–9.823 seconds, migration/permission attempts of 3.190–3.708 seconds and restore phases of 7.205–11.260 seconds. These synthetic Mac/emulation timings are evidence of instrumentation, not target-VPS downtime estimates.

Failures investigated: the initial shared-default-database integration run had five conflicting-state/deadlock failures; all 125 then-existing tests passed when isolated to this task's database, followed by the 126-test run after adding data-verification coverage. The ARM test host initially pulled an AMD64 registry image without an explicit synthetic platform; the harness now consistently uses the selected base image's platform, including missing-image recovery. Production still rejects an incompatible server architecture. The first container history scan could not follow a host worktree Git pointer and scanned zero commits; that result was discarded and replaced with the successful scan of a disposable mirror containing all reachable history.

Framework validation covered required feature sections, acceptance scenarios, canonical commands, ownership/interaction changes, links and ADR 012's explicit approval basis. Existing schema migrations, contracts, framework templates and design references were preserved. Temporary rehearsal resources, source copies and this task's browser/integration databases were removed; shared owner/local databases and the shared test service were left untouched.

## Operational limits

No real publication, deployment, external heartbeat or owner-data access performed. Local container restore checks do not establish real NFS/SMB/SSHFS behavior, public DNS/CA renewal, remote retention, target VPS sizing or recovery after losing a physical server. Keep both application and backup encryption keys separately protected and perform a second-machine exercise. Actual GitHub permission/concurrency behavior and registry publication remain operational acceptance checks.

## PR 54 review follow-up

The owner authorized fixes for the six code/testing comments on [PR 54](https://github.com/bidulelabs/athlete-panel/pull/54), explicitly excluding release-tag protection. The changes preserve the existing deployment workflow and add:

- Durable, validated ingress activation with retry after a failed/interrupted Caddy reload and no reload for unchanged ingress.
- Bounded stopping and termination confirmation when the previous worker cannot drain; fresh candidate readiness remains required.
- Independent authenticated-backup and retention outcomes, with visible retention warnings and alerts instead of repeated deployment backup attempts.
- Cancellation-aware scheduled notifications, preserving backup cleanup and local failed-attempt evidence.
- The shared validator for current images, exact-controller-payload integration tests for both current and legacy layouts, and removal of the unused duplicate `backup-status` console command.
- Bounded publication diagnostics that identify the failed operation/exit code and classify the reason without printing raw arguments or remote stderr.

Verification completed: `pnpm check` passed with 198 unit tests and 39 documentation files; all 128 integration tests and 46 Python tests passed. Web/worker and AMD64 runtime builds passed. All three container rehearsals (release, hosted source, hosted registry/bundle) passed. The hosted rehearsals interrupt ingress activation after the mounted file write and confirm successful resume with the same Caddy container, then exercise backup-only retry, matching-source/image recovery and an empty replacement cluster. Cancellation cleanup and a real retention unlink failure are covered by integration tests; scheduled alert suppression and sanitized command diagnostics have dedicated regressions.

The first integration run passed 127 tests and failed the new legacy-layout fixture because it omitted TypeScript path configuration. Adding the actual configuration fixed the fixture; the full rerun passed. Initial hosted runs caught readiness outside a pending operation (restart verification); the controller now accepts unchanged ingress in that case and has a regression test. Both hosted reruns passed. These failures are not counted as successful verification.

Reports are retained under `.runtime/review54-hosted.json` and `.runtime/review54-registry.json`; command logs use `/tmp/athlete-panel-review54-*`. Source/registry upgrades took 193.296/140.265 seconds with 61.003/60.070 seconds in maintenance, including the injected interruptions. Recovery took 52.655–123.840 seconds. These are synthetic local/emulated measurements, not VPS estimates. Temporary services/volumes and the dedicated test database were removed. Publication scanning found zero findings across 402 working-tree candidates; existing unchanged media retain their prior review status. Framework validation covered the updated feature acceptance scenarios, canonical runbook, architecture, ADR and local links. No browser UI changed in this follow-up; the prior browser evidence remains separate, and PR CI runs the complete workflow again after pushing.

Release-tag rules/settings were left unchanged as requested. No real release publication, deployment or monitor activation was performed.

## Beta and stable release follow-up

On 2026-10-29 the owner subsequently requested the GitHub settings changes and then “Update the release script directly in this pr.” The active [Protect release tags ruleset](https://github.com/bidulelabs/athlete-panel/settings/rules/26133364) was created for `v*` with creation/update/deletion restrictions and initially Repository admin as its only bypass. Subsequent inspection found both Maintain and Repository admin in the bypass list; the owner explicitly confirmed that maintainers are intended releasers. The runbook now records both roles, and this follow-up leaves the live ruleset unchanged. Release immutability was enabled and confirmed after reloading settings. This supersedes the earlier exclusion of tag-protection changes; it does not authorize publishing a release or deploying a server.

The release helper now marks beta/rc/suffixed versions as prereleases excluded from Latest, including draft completion. Stable tags must match a commit on freshly fetched main on every attempt; fetch/ancestry errors fail before registry/release writes. Exact tag/package/commit/image/evidence checks remain required. Already-published classification conflicts are preserved for explicit investigation. No permanent development branch or additional CI workflow is introduced. The runbook describes version bumps, temporary feature branches and explicitly selected isolated beta installations.

Verification completed: all 55 Python security/controller/publication tests passed (4.673 seconds), including real local Git histories for annotated tags, colliding branch names, feature-only stable tags, stale tracking refs, newly updated main, older stable ancestors, failed/missing remotes and sanitized ancestry errors. Publication lifecycle tests cover stable, beta and rc versions through initial creation, incomplete-draft completion, unchanged successful retries and classification/content conflicts, with GitHub/registry writes mocked. `pnpm check` passed with 198 unit tests, type/boundary/generated checks and 39 documentation files; existing lint advisories remain. Working-tree publication inspection covered 403 files with zero findings; the five unchanged media files retain their existing review status. `git diff --check` passed.

Framework validation checked authoritative behavior, canonical commands, acceptance scenarios, architecture/ADR consistency and local links; no diagrams changed. This follow-up changes only publication Python/tests and documentation. Application integration, build, browser and container rehearsals were not repeated locally; their previous evidence above remains separate and the existing PR workflow reruns them after pushing. No live release or server changes are part of this code follow-up.

| Topic | Canonical document | Coverage completed | Remaining gaps |
| --- | --- | --- | --- |
| Beta/stable publication | Hosted operations; development release procedure | Matching versions/commits, fresh stable ancestry, prerelease/latest flags and retry scenarios | Real GitHub/GHCR publication |
| Release authorization/integrity | Architecture; ADR 012; release readiness | External tag ruleset/immutability distinguished from versioned-script checks | Operator acceptance of a published release and explicitly selected test instance |

## Public readiness and intended releasers follow-up

The owner requested the readiness fix from the subsequent report and confirmed that maintainers are intended releasers. The public controller probe now requires HTTP 200, JSON content type and an object containing `status: ready` from the configured endpoint. A dedicated redirect handler prevents following any redirect; the existing TLS trust configuration, retry bound and fresh candidate-worker check remain. Bodies are limited to 4 KiB, valid extra fields remain supported, and rejected HTTP response resources are explicitly closed.

Regression tests use a real loopback HTTP server with synthetic responses. They cover unrelated HTML, misleading content types, malformed/invalid/non-object JSON, non-ready status, oversized bodies, HTTP errors, same-origin and cross-origin redirects for 301/302/303/307/308, and eventual readiness after transient failures. A redirect target intentionally returns valid readiness so the tests prove it is never contacted. Both normal and synthetic-marker readiness responses pass.

Verification completed: all 59 Python security/controller/publication tests passed in 7.726 seconds; `pnpm check` passed with 198 unit tests, type/generated/boundary checks and documentation validation. Existing lint advisories remain. The initial Python run exposed response-resource warnings; explicitly closing rejected HTTP responses removed them in the successful rerun. Working-tree publication inspection covered 404 files with zero findings; the five unchanged media files retain their existing review status.

The full hosted source rehearsal passed using the current controller and the retained synthetic AMD64 application image `athlete-panel:review54-check` as its base, then building a custom-plugin upgrade fixture. It exercised actual Caddy HTTPS, installation, isolated restore testing, migration/reload interruptions and resume, backup-only retry with unchanged serving containers, matched recovery and an empty replacement cluster. Disposable services, volumes and state were removed. The report is `.runtime/readiness54-hosted.json`; logs use `/tmp/athlete-panel-readiness-*`. Upgrade took 214.495 seconds including deliberate interruptions, with 62.537 seconds in maintenance; the manual restore test took 24.168 seconds. These are local synthetic/emulated timings, not VPS estimates. Application integration, browser and the other two container rehearsals were not repeated locally for this controller-only fix; their earlier evidence remains separate and the PR workflow reruns the complete suite.

Framework validation covers the readiness contract and acceptance scenario, architecture, canonical release authorization guidance and this execution evidence. This is a correction within ADR 012's existing verification boundary, so no new ADR is required. Maintain and Repository admin remain the intended tag-ruleset bypass roles; no GitHub settings are changed. Before/after record-preservation comparisons from the report remain a separate follow-up. No live publication, private-server deployment or production-data access is part of this change.

## Deployment health client follow-up

On 2026-10-31 the owner requested a controller fix after a v0.2.0 deployment encountered HTTP 403 / Cloudflare error 1010 with Python's default User-Agent during maintenance. The reported request succeeded with `AthletePanelDeployment/0.2.0`. Authorized scope is implementation and synthetic local verification, explicitly excluding deployment and publication.

The official controller now shares one public readiness client between the current-app upgrade preflight and candidate checks. Requests identify the deployment probe and checked release version, with a product-only fallback for absent or unsafe custom metadata. Rejections include only a bounded HTTP status diagnostic, including explicit 403/proxy wording. TLS verification, redirect rejection, retry/request bounds, response size/content validation, image identity and fresh-worker checks remain intact.

The `verify-current-https` preparation phase runs immediately before maintenance, repeats on preparation retries, and remains cancellable. Maintenance intent/completion bypasses this prerequisite on resume; interrupted operations, including older checkpoints without the added phase, can recreate stopped services and still verify the candidate. No operation-format change, application contract, migration, training rule or new runtime service is introduced. This corrects ADR 012's existing readiness boundary and does not require a new ADR.

Verification completed on macOS with Python 3.12.8, Node 22.22.0 and pnpm 11.28.8:

| Check | Actual result |
| --- | --- |
| Full Python security/controller/recovery/publication suite | 113 passed, two Linux-only checks skipped (115 discovered, 9.086 seconds). Includes versioned/fallback User-Agent, real loopback 403 before maintenance, safe diagnostics, cancellation and successful resume through candidate readiness, preparation rechecks, interrupted-maintenance/stopped-service resume, TLS context/request timeout, redirect/JSON/size/status validation, and image/worker checks. Publication effects are mocked. |
| Repository checks | `pnpm check` passed: 252 unit tests across 35 files, both typechecks, generated/contract/skill/boundary checks, formatting, lint (141 existing warnings, no errors), and 43 documentation files. |
| Production build | `pnpm build` passed for the web and worker. |
| Diff and documentation review | Whitespace checks passed; affected specification, canonical runbook, architecture and links reviewed for behavior, ordering, recovery boundaries and requirement coverage. No diagrams or shared visual conventions changed. |

The initial full Python run failed one existing cancellation test because its process-reconciliation lookup contacted the stopped Docker daemon. The test now mocks that lookup while retaining its cancellation/maintenance assertions; the complete rerun passed. Focused readiness and recovery runs also passed before the broader run. Logs are local under `/tmp/athlete-panel-health-*.log`.

| Topic | Canonical document | Coverage completed | Remaining gaps |
| --- | --- | --- | --- |
| Public health identification and rejection | Hosted operations; architecture | Shared truthful User-Agent, sanitized HTTP status, unchanged readiness safeguards | Actual Cloudflare/public HTTPS acceptance |
| Upgrade and interrupted resume | Development upgrade procedure; hosted operations | Pre-maintenance current-app check, repeated preparation checks, cancellation and safe recreation-stage resume | Docker-backed hosted/recovery rehearsal |

Tests use synthetic loopback responses and mocked deployment side effects; no real private server, proxy rules, credentials or athlete records are involved. Docker is not running, so container rehearsals and database integration checks were not run. No UI behavior changed, and browser checks were not repeated. Local checks do not establish live Cloudflare behavior. No deployment or publication was performed.

The owner subsequently authorized committing the fix and opening a pull request with a title and description. This authorizes pushing the source branch for review; deployment and release publication remain outside scope.

### PR 67 review follow-up

The owner requested review of [PR 67's feedback](https://github.com/bidulelabs/athlete-panel/pull/67#discussion_r4431823931). The single actionable comment identifies a pre-existing HTTP parser exception gap: `BadStatusLine` is an `http.client.HTTPException`, which escaped the readiness retry handler. Two new loopback regressions reproduced the uncaught exception before the fix, including a synthetic private URL in the raw status line.

The public probe now catches `HTTPException` alongside existing transport/JSON failures, preserving the retry limit and sanitized readiness error without printing parser details. Tests cover 60 failed attempts without advancing to the worker, and malformed HTTP followed by valid readiness. The hosted acceptance scenarios include this case; no deployment phase, public contract, migration or architecture ownership changes.

Verification: the complete Python suite passed (115 passed, two Linux-only tests skipped), including both new real-loopback regressions and the existing deployment/recovery checks. Documentation checks passed for 43 files, and the diff passed whitespace review. Framework validation checked the updated acceptance scenario, test references and this execution record; ownership and operating commands are unchanged. Application type/build/database/browser checks were not repeated for this Python-only exception-handling correction. No deployment or release publication was performed.

### GitHub first-install path (2026-11-04)

The README now links new Linux AMD64 operators directly to the [first-install guide](../development.md#private-server-installation), with separate paths for a local checkout and an existing managed server. The guide covers the published assets, checksum, install command and first sign-in. The first revision of the release notes added fresh installation and a link to the guide at the release tag.

Verification used the anonymous latest-stable download URLs in an empty temporary directory. Both v0.3.0 assets downloaded, the checksum passed, and the extracted installer accepted `install --help` with the documented arguments. The hosted controller, deployment/recovery and release-tag suites passed (61 tests), including stable and prerelease note generation. The documentation checker passed (55 files). Verification stopped at installer help; it did not provision a server or exercise public HTTPS sign-in. The published v0.3.0 release notes still contain their original upgrade instructions.

### Documentation audit corrections (2026-11-04)

Verified that GitHub private reporting was enabled, the Advisories page exposed the reporting form, and signed-out visitors were directed to sign in. The tagged v0.3.0 documentation was publicly reachable. Its verification report recorded successful release, hosted and hosted-registry rehearsals. The README links those results separately from operator checks, identifies features added after v0.3.0, and describes history reads, planning proposals and owner approval separately.

Exercised the local upgrade examples in one shell across two temporary checkout directories using a stand-in for the operational commands. The backup and migration received the same absolute key path, and the migration received the exact printed archive path, including spaces. This checked the documentation without modifying a database. The documentation checker passed for all 55 files in its scope.

The [changelog](../changelog.md) now lists unreleased changes and links each of the three published versions to its own documentation. Public release dates and tag contents were checked against GitHub and Git. The release and documentation links for all three tags were reachable anonymously. The documentation checker included the changelog and passed for 56 files. The 25 deployment/recovery tests passed with the updated release-note link.

### Changelog in GitHub release notes (2026-11-04)

The [publisher](../../scripts/release-ci.py) reads the matching entry from the verified commit for stable and prerelease tags. Version-specific steps and the standard managed upgrade come before fresh installation. The [release procedure](../development.md#preparing-a-release-image-and-bundle) documents what maintainers must add before tagging.

Local tests used disposable Git history to distinguish committed notes from working-tree edits and simulated GitHub draft creation, resumption and published retries. The release-tag and deployment/recovery suites cover missing, empty and duplicate entries, fenced upgrade commands, note ordering and preservation of published releases. No image or GitHub release was published.

### Operator and contributor documentation follow-up (2026-11-04)

The [operations guide](../development.md) distinguishes local upgrades from managed server upgrades and uses the registered backup directory and recorded archive name throughout the managed recovery examples. The [security policy](../../SECURITY.md) identifies the client-IP header a trusted HTTPS proxy must overwrite. The [contributor guide](../../CONTRIBUTING.md) and pull request template explain when to update the changelog. The unreleased entry for [planning reads](../decisions/019-planning-read-baseline.md) includes the reread needed for a draft started before upgrading.

The documentation checker passed for 58 active files. An isolated fixture confirmed that valid links to headings on the same page and in another file pass, missing headings fail, and fenced shell comments cannot serve as targets. All 24 hosted examples parsed against the controller CLI. The managed verification, restore-test and recovery examples use the same directory as remote installation. The adopted installation uses its own registered directory. These checks exercised the instructions and link checker without running a backup or recovery.

### PR 92 changelog review follow-up (2026-11-05)

[Review feedback](https://github.com/bidulelabs/athlete-panel/pull/92#discussion_r4478123266) identified two missing v0.3.0 highlights. The changelog now covers public HTTPS checks before upgrade maintenance, proxy request identification and HTTP 403 guidance, and weekly health summaries in agent planning context. Both changes were verified against the v0.2.0–v0.3.0 Git range and the tagged controller and agent specification.

Verification passed for all 58 files in the documentation checker and whitespace review. The worktree publication scan reported zero findings.

### Production pnpm packaging (2026-12-02)

The release image scan reported 17 high-severity findings in the copy of `tar` 7.5.22 bundled with pnpm 11.28.8. The only bundled package declaring that dependency was `node-gyp`. Native add-ons build before the production install finishes. The final image now receives a copy of pnpm with the native builder, its launchers and its tar library removed. [Release image scan](https://github.com/bidulelabs/athlete-panel/actions/runs/46852631379/job/143361778694)

With those files removed from the official pnpm package, `pnpm --version`, `pnpm exec tsx --version`, `pnpm db:migrate` and `pnpm ops verify-schema` passed against a disposable PostgreSQL 17 database. The release rehearsal covers worker health, backup and recovery in the packaged image. [Release rehearsal](../../scripts/rehearse-release.py)

The source-copy rehearsal now reads complete Dockerfile `COPY` instructions, including line continuations, to check its source allowlist. All 119 applicable Python security tests passed on macOS, with two Linux-only skips.

### Verification of older image-backed archives (2026-12-11)

The archive reader now computes the release fingerprint from the source entries it authenticated during unpacking. A format-1 fixture containing a custom plugin GPX file verified successfully even though a new backup would exclude that path. Changing the fixture contents while retaining its original release fingerprint failed verification. The repository checks passed, including 1,757 unit tests. No production archive or installation was used.

The managed setup regression was reproduced under UID 0 in a disposable application container. After moving the UID restriction to the manual CLI, the same test generated the managed configuration and a root-owned key with mode 0600, then checked that the manual command refused UID 0. The release rehearsal now runs both paths against the candidate image. The hosted setup unit tests and documentation checks passed locally.
