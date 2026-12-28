# Development and operations

This is the command authority for the repository. The executable definitions are [package scripts](../package.json), [production Compose](../compose.yml), [local database Compose](../compose.local.yml), [Dockerfile](../Dockerfile), and [operational scripts](../scripts/operations.ts). Read [architecture](architecture.md) and the relevant [feature specification](README.md) before changing behavior. Verification results and deployment gates belong in the [execution record](plans/mvp-execution.md), not this runbook.

## Find a task

| Task | Start here |
| --- | --- |
| Work on a change | [Local development](#local-development) · [Troubleshooting](#local-setup-troubleshooting) · [Verification](#verification) · [Browser checks](#isolated-browser-checks) · [Visual review](#visual-review) |
| Look up a command | [Command reference](#command-reference) · [Agent CLI](#external-agent-cli) · [Historical review](#historical-review-and-annual-planning-commands) |
| Operate an instance | [Install](#private-server-installation) · [Adopt Compose](#adopting-an-existing-compose-installation) · [Backups](#backup-policy-and-monitoring) · [Recovery](#restore-and-owner-recovery) |
| Upgrade or release | [Local checkout](#updating-a-local-checkout) · [Server and plugins](#coordinated-upgrades-and-plugin-activation) · [Release procedure](#preparing-a-release-image-and-bundle) |
| Extend the app | [Plugins and docs](#extension-and-documentation-maintenance) · [Shared UI](#shared-ui-component-maintenance) · [Database access](#runtime-database-access-and-existing-installations) |

## Prerequisites and configuration

Use a currently patched Node.js 22 release (minimum compatible version 22.13), pnpm 11.28.8, and PostgreSQL 17. Backups/restores additionally need matching PostgreSQL 17 `pg_dump` and `pg_restore` binaries on `PATH`, or `PG_BIN_DIR` pointing to their directory. The production image includes these tools. Docker Engine with Compose v2 is required for the packaged installation. The application has no required model service, Garmin account, hosted database, or external authentication provider.

For a local installation, install dependencies with `pnpm install --frozen-lockfile`, then use `pnpm run setup` and `pnpm run local` as described below. Those commands load private configuration automatically. For a fresh private server, use the [guided VPS installer](#private-server-installation), which generates and manages technical credentials outside the checkout. `.env.example` is an advanced reference, not a second required setup step. Existing configurations and keys must be retained during upgrades. Standalone TypeScript scripts do not automatically load this file. For advanced host commands, export its values from your trusted local configuration using the following shell sequence; manual Compose loads `.env` itself.

```sh
set -a
. ./.env
set +a
```

| Variable | Meaning and requirements |
| --- | --- |
| `DATABASE_URL` | Restricted runtime PostgreSQL connection URL (`athlete_panel_app`). The persistent local container uses `127.0.0.1:55440/athlete_panel`. Production Compose constructs the container URL from its database settings; it does not expose a database port. |
| `ADMIN_DATABASE_URL` | Host console connection for migrations, owner bootstrap/recovery and restore. Never export it to web/worker. In Compose, only `admin` and `recovery` receive an administrative connection. |
| `POSTGRES_USER`, `APP_DATABASE_ROLE` | Saved administrative/runtime SQL identities, generated for new installations. Keep existing identities during upgrades. |
| `APP_DATABASE_PASSWORD` | Separate runtime password, 32–128 hexadecimal characters. `db:migrate` provisions the role and refreshes its grants when this is configured. Generate with `openssl rand -hex 32`. |
| `TRUST_PROXY_CLIENT_IP` | Defaults to `false`. Production Compose enables it behind Caddy. A self-hosted proxy must overwrite `X-Athlete-Panel-Client-IP` with the verified client address on every request and have exclusive access to the web port. With proxy trust enabled, a public demo on Vercel (`VERCEL=1`) reads `x-vercel-forwarded-for` for the login rate limit. |
| `ATHLETE_PANEL_PUBLIC_DEMO` | Only the exact value `true` enables shared demo entry and server-side restrictions. Set it on the dedicated [public demo deployment](demo-deployment.md). |
| `ENCRYPTION_KEY` | Independent random 32-byte application key, base64 encoded. Encrypts provider credentials; retain it separately from backups and source. Changing it without re-encrypting credentials loses access to those credentials. |
| `APP_ORIGIN` | Canonical browser origin, including scheme and port. Local HTTP accepts `127.0.0.1` and `localhost` on the same port only when secure cookies and trusted proxy mode are disabled. Hosted/HTTPS origins remain exact. Production Compose derives HTTPS from the domain. |
| `COOKIE_SECURE` | `false` only for local HTTP; production Compose forces `true`. |
| `ATHLETE_PANEL_INSTANCE_PATH` | Registry-generation composition path. The packaged release and backup workflow use the canonical `instance/composition.json`; keep that path for deployed instances. |
| `ATHLETE_PANEL_DOMAIN` | Production DNS name pointing to the private server; Caddy terminates HTTPS. No scheme or path. |
| `ATHLETE_PANEL_RELEASE` | Local production image tag; use a distinct release identifier rather than overwriting an earlier image. Default `local` is for development. |
| `POSTGRES_PASSWORD` | Local-container and production database password. Generate a long random hexadecimal value so it is also URL safe; use the same value in `ADMIN_DATABASE_URL`, different from `APP_DATABASE_PASSWORD`. |
| `POSTGRES_DB` | Production database name, default `athlete_panel`. Recovery can select a newly created database while retaining the old one. |
| `BACKUP_KEY_FILE` | Path to a separate random 32-byte base64 backup key, mode 0600. The file must be outside source directories archived by the backup script. Compose mounts it as a secret. |
| `BACKUP_DESTINATION` | Host directory mounted at `/backups` in the backup service. For disaster recovery, this must be an independently mounted off-host storage target, not the server's database disk. |
| `BACKUP_HOUR_UTC` | Daily scheduled backup hour, 0–23, default 3 UTC. |
| `PG_BIN_DIR` | Optional directory containing matching PostgreSQL client binaries for host operations/tests. |
| `TEST_DATABASE_URL` | Explicit local database whose name ends in `_test`; operations tests never fall back to `DATABASE_URL`. The role needs permission to create/drop its isolated temporary test databases. |
| `PLAYWRIGHT_BASE_URL`, `E2E_PASSWORD` | Running loopback synthetic instance and its owner password for browser tests. |
| `ATHLETE_PANEL_IMAGE_TMPDIR` | Optional existing absolute disk-backed directory for private temporary image exports; default `/var/tmp`, independent of `TMPDIR`. Linux memory filesystems are rejected. Allow the inspected image size plus at least 64 MiB overhead; concurrent writes/multi-platform exports can require more. Temporary exports are removed after success, errors or handled interruption. |
| `ATHLETE_PANEL_AGENT_CONFIG` | Optional configuration path for the checkout CLI only. Defaults to `~/.config/athlete-panel/agent.json`. |

Generate independent keys using Node's `crypto.randomBytes(32).toString('base64')`. A protected backup key file can be created without displaying its contents:

```sh
umask 077
mkdir -p .secrets
node -e 'require("node:fs").writeFileSync(".secrets/backup-key",require("node:crypto").randomBytes(32).toString("base64")+"\n",{flag:"wx",mode:0o600})'
```

Store another recovery copy of this key and of `ENCRYPTION_KEY` in your password manager or other separate protected location. Neither key belongs in Git, the backup destination, an agent grant, logs, or a support attachment. The backup key and application encryption key must be different. A backup cannot recover a lost application key.

### Source quality checks

Production source also passes `pnpm typecheck:strict` (`noUncheckedIndexedAccess`); scripts/tests retain the existing strict configuration. Run `pnpm format` after source edits; `pnpm format:check` and `pnpm lint` run in `pnpm check`. Complexity, function length and existing explicit `any` usage initially warn. Generated files, applied migrations and documentation history are excluded from formatting.

After changing contracts, manifests/composition or canonical skills, run `pnpm generate` once to refresh all derived artifacts. `pnpm check` validates freshness without rewriting them. Final feature versions are selected relative to `main`; unreleased intermediate branch revisions do not need additional version bumps. PR #70 also replaces workspace audit arrays with summary metadata plus an owner-only detail operation; rebuild/restart the matched web/worker artifacts and reload older browser tabs together. Stored audit rows and main migrations require no rewrite for this response change.

`pnpm boundaries:check` resolves imports through TypeScript, including browser roots, re-exports and aliases. Cross-plugin imports use declared public shared/client/server entries and required manifest dependencies; optional UI integrations use enabled contributions.

## Local development

Start Docker Desktop/Engine. Use a private terminal because setup displays a one-time code. For automation use the protected stdin option below. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm run setup
pnpm run local
```

Setup checks Node/pnpm/Docker, generates independent random database passwords and an application encryption key, and creates `.env` atomically with mode 0600. It starts the persistent PostgreSQL container and initializes a fresh database, then displays a **one-time setup code**. Copy it before closing the terminal. After starting the app, paste the code into **Create your password** within 24 hours, then enter and confirm your new password. Use 12–256 characters without control characters or trailing whitespace. No Garmin or model credentials are required. Database passwords and encryption keys stay private. Setup stores neither the code nor your login password in configuration. Keep a separately recoverable private copy of `.env`; losing its application key prevents decrypting imported-provider credentials. Backup scheduling/storage is a separate operation.

Local uses PostgreSQL 17 on `127.0.0.1:55440`, database `athlete_panel`, runtime role `athlete_panel_app` and administrative role `athlete_panel`. The Docker volume `athlete-panel-local_database` retains records across restarts. Web and worker run on the host. Only the setup/migration/bootstrap process receives the admin connection. Both commands ignore ambient database/test/Compose overrides and parse `.env` as data rather than sourcing shell commands. The protected file is the configuration authority for these local commands.

`pnpm run local` starts the database if necessary, checks the installed composition/schema and owner, then runs the web development server and background worker together. Open the URL printed at startup (default `http://127.0.0.1:3000`, also available at `http://localhost:3000`). Sessions belong to the hostname used for login. Ctrl+C stops both process groups (including descendants), allowing up to 40 seconds for graceful shutdown before termination. If either exits unexpectedly, the sibling stops and the launcher returns a failure. PostgreSQL remains running and no volumes are removed. Stop the local launcher before using database start/stop commands. `pnpm db:stop` stops the local database when desired; `pnpm db:start` starts it again. Normal subsequent sessions need only `pnpm run local`.

Setup preserves valid existing configuration and initialized owner accounts. An interrupted fresh setup resumes using the same secrets; an existing owner/database is checked without migrations or password changes. If the checkout and database schema differ, follow [Updating a local checkout](#updating-a-local-checkout). Neither command is an automatic update or password-recovery operation. Existing installations whose permissions predate the restricted runtime role need the documented permission transition first.

The local wizard supports macOS/Linux terminals. On Windows use WSL2 with Docker integration; native Windows process/permission behavior is not supported by these commands. Required host tools remain Node.js, pnpm and Docker Compose. Private-server deployment follows its own section below.

For noninteractive automation only, setup accepts a protected password-manager pipe or file via stdin:

```sh
pnpm run setup --password-stdin < /secure/owner-password.txt
```

No password argument or environment variable is supported. Use `pnpm run setup --password-prompt` to choose and confirm the password in the terminal instead. Both entries are visible in terminal scrollback. The stdin option does not echo its input. Existing accounts are never reset by this command.

To change an existing password, open **Settings → Change password**. Enter the current password and confirm a new one. You stay signed in here with a new session. All other browser sessions end. Agent access stays unchanged.

After first sign-in, the welcome dialog confirms preferences and offers Garmin, Apple Health, COROS and iGPSPORT. Closing defers setup. **Settings → Activity sources** lets existing owners add or manage a provider. Upgrades carry forward saved connections and import checkpoints. [Onboarding behavior](features/first-time-onboarding.md)

### Advanced manual startup

The lower-level commands remain available for contributors and console administration. Prepare and explicitly load a trusted `.env` as described above, then for a fresh instance:

```sh
pnpm db:start
pnpm registry:generate
pnpm db:migrate
pnpm run owner bootstrap --password-stdin < /secure/owner-password.txt
unset ADMIN_DATABASE_URL POSTGRES_PASSWORD APP_DATABASE_PASSWORD
pnpm dev
```

For browser setup you can replace the bootstrap line with `pnpm run owner setup` in a private terminal. If using a password file, keep it temporary and owner-readable. Remove it after use. Bootstrap refuses to replace an existing owner. For separate manual worker operation, load the same configuration in a second terminal, unset the same administrative variables and run `pnpm worker`. The simplified launcher already performs this separation.

The disposable test database uses port 55439 and must never target persistent personal storage. Local development seeding requires an isolated loopback `_test` database, completed migrations, and explicit `ATHLETE_PANEL_DEMO=true`. It is a one-time seed for an empty test workspace. Set `DEMO_PASSWORD` to control its synthetic owner password; the fallback is `AthletePanel-demo-only-2026`. The [public demo setup](demo-deployment.md) describes the separate hosted target and shared login.

## Local setup troubleshooting

- **Docker is unavailable:** start Docker Desktop/Engine and enable Compose v2, then retry. A first startup may need network access to download PostgreSQL.
- **Request origin is not allowed:** local HTTP accepts both `localhost` and `127.0.0.1` on the configured port. Other hosts, ports or protocols must match the configured application address; hosted deployments keep exact origin checks. Follow the address in the error and restart older running code if needed.
- **A port is occupied:** stop the previous web/worker or database process using that port. Local startup refuses to silently switch to another browser origin.
- **Existing `.env` is incomplete or incompatible:** it is left unchanged. Compare the configuration table above; the wizard supports two different 32–128-character hexadecimal database passwords, matching loopback URLs and a 32-byte base64 application key. Use the existing-installation transition for old credentials/permissions. Never replace the encryption key of an existing instance casually.
- **`.env` permissions are too broad:** run `chmod 600 .env`. Symlinks and hard-linked configuration are refused.
- **Storage exists but `.env` is missing:** restore the original private configuration from your password manager/recovery copy. Setup does not invent new passwords for old storage. Removing a container alone does not remove its data volume.
- **Setup was interrupted:** run it again. Generated credentials and completed initialization are retained. If a hard crash left `.runtime/local-command.lock`, the command reports whether its process is gone; remove that file only after confirming no setup/local command is running.
- **Database schema differs from the checkout.** Follow [Updating a local checkout](#updating-a-local-checkout) to back up the installed version and migrate with `pnpm local:ops`.
- **Lost or expired setup code** — Setup preserves the original owner when repeated. Follow [owner recovery](#restore-and-owner-recovery) to set a password, refresh and sign in.
- **Wrong saved database password:** changing `.env` alone does not rotate PostgreSQL passwords. Restore the matching configuration or perform deliberate console recovery.

Advanced isolated instances may set `ATHLETE_PANEL_LOCAL_PROJECT` (default `athlete-panel-local`, or a name beginning `athlete-panel-local-`), `ATHLETE_PANEL_LOCAL_DB_PORT` (55440) and `ATHLETE_PANEL_LOCAL_WEB_PORT` (3000) in `.env`; update both URLs and `APP_ORIGIN` consistently. The wizard does not offer multiple-instance creation automatically. If configuration is absent, any labelled local Athlete Panel data volume blocks fresh credential generation until that storage is accounted for.

## Command reference

Run these from the repository root. Setup/local load their own `.env`; advanced commands require the intended environment exported. Commands that connect to storage use that environment, so review the target first.

| Command | Purpose and side effects |
| --- | --- |
| `pnpm run setup` | Generates private local configuration and shows a one-time code for new owners. Preserves existing installations. |
| `pnpm run local` | Loads protected configuration, starts PostgreSQL plus web/worker, and supervises shutdown; does not migrate or delete data. |
| `pnpm dev` | Generates the registry and starts the local Next development server. |
| `pnpm build` | Generates the registry, creates the web standalone build and bundles the worker into `dist/worker/index.js`. No database migration. |
| `pnpm start` | Starts the built local Next server on loopback. The production image uses the standalone server directly. |
| `pnpm worker` | Runs the worker from source; may import Garmin data only when configured and jobs are enabled. |
| `pnpm db:start` | Starts the persistent local PostgreSQL container on loopback port 55440 and waits for readiness. |
| `pnpm db:stop` | Stops the persistent local database container without removing stored data. |
| `pnpm db:migrate` | Verifies immutable applied migration checksums, applies pending enabled-plugin migrations and records the installed composition. Use maintenance for an existing instance. |
| `pnpm run owner setup` | Reserves the single owner and displays a one-time browser setup code in a private terminal. Requires the administrative connection. |
| `pnpm run owner bootstrap --password-stdin` | Creates the single owner from stdin. No public signup. |
| `pnpm run owner recover --password-stdin` | Replaces an existing owner's password and revokes all sessions and agent grants. Requires server/database control. |
| `pnpm generate` | Refreshes registry, contract reference and generated skill adapters together. |
| `pnpm preview:history [port]` | Starts a disposable five-year/annual-review preview on loopback (default 3017); requires a build and guarded `TEST_DATABASE_URL`. Creates its own database and drops only that database on shutdown. |
| `pnpm registry:generate` | Validates pinned manifests/dependencies and rewrites derived client/server/metadata registries. |
| `pnpm registry:generate --check` | Rejects drift without writing registry files. |
| `pnpm plugins stage` | Writes validated desired enable/disable settings from the database into the source composition. It does not activate them. |
| `pnpm plugin-manager run` | Run the private manager from the installed checkout with `ADMIN_DATABASE_URL` and `APP_DATABASE_ROLE`. Supervised local and standard hosted launches already start it. |
| `pnpm plugin-manager apply <id>` | Process one pending owner request using the same administrative configuration. See [managed integrations](#managed-integrations). |
| `pnpm plugin:scaffold activity-report "Activity report"` | Creates a client-only page with live activation and refuses to overwrite an existing plugin. Review the files, pin the generated version in `instance/composition.json` with `enabled: false`, run `pnpm registry:generate`, verify and deploy the build, then enable the page in **Plugins**. |
| `pnpm skills:sync` | Generates Claude adapters from canonical `.agents/skills` instructions. |
| `pnpm skills:sync --check` | Checks adapter drift and refuses conflicting user-authored copies. |
| `pnpm contracts:generate` | Regenerates `docs/reference/contracts.json` from runtime schemas. Add `--check` for read-only drift validation. |
| `pnpm boundaries:check` | Checks host/personal-plugin/client import boundaries. This is a structural check, not a code sandbox. |
| `pnpm typecheck` | TypeScript validation. |
| `pnpm test:unit` | Synthetic contract, domain-engine, transport and plugin-tool tests; no provider credentials. |
| `pnpm test:integration` | Destructive isolated database tests; requires explicit loopback `_test` storage. Includes actual PostgreSQL dump/restore and failure cases. |
| `pnpm test:e2e` | Desktop/mobile Chromium checks against an already running synthetic loopback instance. |
| `pnpm ui:capture docs/images/<slug>/ui-review.json <side>` | Capture one side of the [visual review](#visual-review) from the selected synthetic server under the ignored `.runtime/ui-review/` directory. |
| `pnpm ui:check [base] [head] [--focus folder1,folder2]` | Check the committed recipes against the merge base, verify local captures and preview the gallery. The workflow adds `--ci` to verify published attachments. |
| `pnpm ui:publish <pr-number> [--focus folder1,folder2] [--dry-run]` | Check the current PR head and upload reviewed screenshots to its description. A dry run only reads the PR and previews the update. |
| `pnpm test` | All Vitest tests, including integration prerequisites; not a database-free shortcut. |
| `pnpm docs:check` | Checks active document sections, placeholders, local file links and links to headings on the same page or in another document. |
| `pnpm pr:preflight [--base REF] [--full]` | [Check publication before pushing](#local-pr-preflight) in disposable copies of committed and staged files. Requires Python 3 and installed dependencies. |
| `pnpm check` | Registry/contract/skill adapter drift, import boundaries, TypeScript, unit tests and documentation checks as defined in `package.json`. Run additional relevant integration/build/browser checks separately. |
| `pnpm test:db:start` | Creates the dedicated loopback test PostgreSQL service on port 55439 using `compose.test.yml`. |
| `pnpm test:db:stop` | Removes that test service and its disposable storage. Never substitute the production Compose file. |
| `ATHLETE_PANEL_PUBLIC_DEMO=true DEMO_DATABASE_RESET_CONFIRM=reset-public-demo pnpm demo:reset` | Erases non-system schemas in `athlete_panel_demo`. A local test target must end in `_test` and use `localhost` or `127.0.0.1`. |
| `ATHLETE_PANEL_PUBLIC_DEMO=true pnpm demo:seed` | Seeds the migrated `athlete_panel_demo` database. Set `ATHLETE_PANEL_DEMO=true` as well to seed a loopback `*_test` database with public demo entry for browser tests. See [public demo setup](demo-deployment.md). |
| `ATHLETE_PANEL_DEMO=true pnpm demo:seed` | Creates synthetic owner/training/history in a local `_test` database. |
| `pnpm seed:power-rides` | Adds three synthetic cycling rides that carry power, dated to leave the default 12-week period above the three-ride floor and the last 4 weeks below it, to a local `_test` database that opted in through `ATHLETE_PANEL_DEMO`, by the same target check `pnpm demo:seed` uses, and refuses anything else. The [power curve](features/power-curve.md) needs them: the demo seed stores no power stream, so without this the Charts **Power** section shows its missing-data state. |
| `pnpm seed:recorded-ride` | Adds one synthetic recorded ride — every series, four laps, a strap dropout and a route — to a local `_test` database, for looking at the [activity track charts](features/activity-track-charts.md). Refuses any other database. |
| `pnpm ops maintenance on` | Waits for in-flight domain mutations and blocks subsequent domain writes. |
| `pnpm ops maintenance off` | Checks installed composition/schema compatibility before reopening mutations. |
| `pnpm ops verify-schema` | Checks that the current release matches the installed composition/schema. |
| `pnpm backup` | Creates one encrypted matched database/source/configuration archive. |
| `pnpm backup --daily` | Creates an encrypted archive and applies seven-daily/four-weekly retention. |
| `pnpm backup:verify /backups/recovery.fgr` | Authenticates and checks an archive using the configured backup/application keys without modifying a database. |
| `pnpm ops backup-loop` | Immediate backup, then daily backups at the configured UTC hour. |
| `python3 scripts/hosted.py install --domain training.example.com --backup-directory "$HOME/athlete-panel-backups"` | First install from the extracted release bundle. Replace the example domain with your server's hostname. |
| `python3 scripts/hosted.py upgrade` | From a trusted bundle: prepare/rehearse, create final recovery point, migrate, verify and reopen. |
| `python3 scripts/hosted.py status` | Read current release, operation attempts/timings and sanitized backup/worker/notification status without taking the deployment lock. |
| `python3 scripts/hosted.py resume` | Reconcile and continue the pinned pending operation; after activation retry only backups. |
| `python3 scripts/hosted.py restore-test` | Restore the latest successful backup in disposable isolated containers; optional `--archive PATH` selects another. |
| `python3 scripts/hosted.py recover --archive PATH --confirm-recovery` | Explicit matched snapshot recovery into a new database, retaining the previous database. |
| `node --import tsx scripts/hosted-console.ts verify-data` | Console-only schema, retained-migration, owner and existing domain validation against configured storage. |
| `python3 scripts/release-ci.py export\|verify --commit FULL_COMMIT` | Export or verify the run-scoped AMD64 CI image artifact; never publish. |
| `pnpm restore /backups/recovery.fgr --confirm-replace --source-dir /recovery/new-source` | Authenticates a backup, restores the target database and extracts matching source into a new directory. Destructive; follow the recovery procedure below. |

### Adding a JSON agent command

Declare the external operation in the [catalog](../packages/contracts/src/agent-operations.ts), reference its [public schemas](../packages/contracts/src/agent-schemas.ts) and bind the [server handler](../plugins/agent-bridge/operation-handlers.ts). The CLI, route and both schema outputs use these declarations. Update the independent [operation inventory test](../tests/unit/agent-operations.test.ts) and cover denied access, response scope, size limits and demo cost. See [special transports](features/agent-training.md#agent-operation-catalog).

### External-agent CLI

**Agent workspace → Connect an agent** offers a [copyable instruction and a manual download](ai-agents.md#connect-an-agent) for the private instance and the [public demo](features/public-demo.md#agent-connections). The agent needs Node.js 22.13 or newer and access to that origin. Serve the generated `/agent-setup/` directory alongside the other web assets. The web build, dev server and local launcher generate the same files automatically. Rebuild and restart after changing the CLI, skills or contracts. No npm publication, operator configuration or database migration is needed.

From the directory containing the downloaded file, replace the example origin throughout. Check the origin, release and SHA-256 against the setup guide before running code from a trusted instance.

```sh
node athlete-panel.mjs --url https://training.example connect --no-open
node athlete-panel.mjs --url https://training.example context --out context.json
node athlete-panel.mjs --url https://training.example propose --check --file proposal.json
node athlete-panel.mjs --url https://training.example propose --file proposal.json
```

Run `node athlete-panel.mjs --url https://training.example disconnect` to revoke the connection and remove the saved profile and history review sidecar. The standalone CLI requires `--url` on every operation. It selects a profile in `~/.config/athlete-panel/instances/` by the SHA-256 of the normalized origin. It ignores `APP_ORIGIN` and `ATHLETE_PANEL_AGENT_CONFIG`. It never migrates or replaces the checkout profile. Existing connections survive a declined request.

#### Troubleshooting an installed build

Read [the troubleshooting skill](../.agents/skills/athlete-panel-troubleshooting/SKILL.md) or its standalone copy at `/agent-setup/troubleshooting.md`. To identify the running web build through an active connection, use `node athlete-panel.mjs --url https://training.example source-info` or `pnpm agent --url https://training.example source-info` for the checkout profile. Both accept `--out <file>`. The command contacts only that instance. The [response](features/agent-training.md#optional-troubleshooting) omits local source fingerprints.

Update the web build and its generated setup files together using the [local](#updating-a-local-checkout) or [hosted](#coordinated-upgrades-and-plugin-activation) procedure. Refresh the guide and verified CLI even if the package version stayed the same. This addition needs no migration, settings or new approval for a valid connection.

#### Checkout CLI

The commands below use the original developer workflow. Run the connection command from the repository root with dependencies installed.

```sh
pnpm agent connect
```

The command verifies a saved credential for this origin or opens the owner approval page. Sign in if necessary and check that the code matches the terminal. Review the [roles and limits](features/adaptive-coaching.md#intended-behavior), duration and summary before **Connect assistant**. The CLI saves the credential privately and reports success. Keep tokens out of the conversation. Manage expiry and disconnection in **Connected agents**.

The instance defaults to the previously configured URL, then `APP_ORIGIN`, then `http://127.0.0.1:3000`. For a different instance or a terminal without a browser:

```sh
pnpm agent connect --url https://your-instance.example --label "Training assistant"
pnpm agent connect --no-open
```

`--no-open` prints the approval link for you to open. Approval requests expire after ten minutes. Shorter options include 1 hour, 4 hours, 24 hours and 1 week. **Connected agents → Renew** adds the same term once in advance without changing the saved scope. Use `pnpm agent connect --new` only for a separate approval at the owner's request. Declining, timing out or cancelling leaves an existing saved configuration unchanged. Ctrl+C attempts to cancel the request and revoke any newly approved but unsaved grant; if the server is unreachable, disconnect it in the app when connectivity returns. Run the connection command again when access expires or is disconnected; there is no silent renewal.

Ask your agent to read the [training skill](../.agents/skills/athlete-panel-training-planning/SKILL.md) and describe the desired program or adjustment. Its linked [coaching workflow](../.agents/skills/athlete-panel-training-coaching/SKILL.md) reads context before asking only material clarification questions; sufficient context proceeds directly. After essential answers, the agent prepares the requested scope and refreshes context if clarification paused the task. Questions use the harness's available interface or ordinary chat; no special planning mode is required. The agent handles these commands and the intermediate files:

```sh
pnpm agent context --out /secure/training-context.json
pnpm agent propose --check --file /secure/proposal.json
pnpm agent propose --file /secure/proposal.json
```

Configuration defaults to `~/.config/athlete-panel/agent.json`; `ATHLETE_PANEL_AGENT_CONFIG` selects another path. Credentials and JSON exports are atomically saved with mode 0600. Windows has no such mode bits: these files get the permissions of their folder, so keep them inside your account’s profile. The CLI leaves credentials, exports and downloaded originals unencrypted on the local filesystem. Keep context/proposal files outside Git. Runtime command schemas are documented in the [generated reference](reference/contracts.json). The grant permits only its explicitly approved historical and/or planning capabilities. History alone cannot authorize training edits. Selected race recording links have an [independent proposal permission](features/race-matching.md#agent-workspace). The owner reviews/applies the exact proposal in the app; there is no CLI apply command or SQL grant.

For a proposal with new workout files, append `--attach /secure/circuit.pdf` to both proposal commands above. Repeat the flag for each file. Use the exact basename in the proposal's `upload` field. [Proposal format and permission](ai-agents.md#workout-attachments)

When using the checkout CLI for multiple instances, select a separate `ATHLETE_PANEL_AGENT_CONFIG` for each one before connecting. The downloadable CLI handles this automatically.

Advanced compatibility: an owner-created manual grant can still be configured using `pnpm agent configure --url https://your-instance.example --token-stdin < /secure/agent-grant.txt`. This command refuses interactive terminal input and recommends browser connection instead. Remote connections require HTTPS, credentials are never put in browser URLs, and CLI HTTP requests do not follow redirects.

#### Agent file library

Only `scope.workoutFiles.library: true` permits these private reads. Keep downloaded files in a private working directory. With the standalone CLI, use the same commands after `node athlete-panel.mjs --url <origin>` in place of `pnpm agent`.

```sh
pnpm agent file-library --out /secure/page.json
pnpm agent file-library --file /secure/filters.json --out /secure/matches.json
pnpm agent file-download --id <uuid> --revision <number> --out /secure/guide.pdf
```

For example, use `{"search":"strength","format":"pdf","offset":0,"includeLinks":true}` with management access. Follow `nextOffset` until null. The download requires an explicit new output path and writes with mode 0600. It never uses the remote name as a path. See the [library contract](features/agent-training.md#full-file-library) for revision checks and the [upgrade procedure](#workout-files-upgrade).

#### Proposal inbox upgrade

Use the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) with Agent Bridge 2.23, Contracts 2.40 and the matching web, worker and CLI. Back up first, apply [migration 005](../plugins/agent-bridge/migrations/005-proposal-inbox.sql) through the normal migrator and restart both services. It indexes proposal state and adds optional titles, revision links and decision metadata. Existing proposals need no backfill. Refresh open browsers. Older agents can still submit independent proposals. For rollback restore the matching backup and previous artifacts together because older readers do not understand superseded decisions.

#### Workout logging upgrade

Upgrade Training 2.19, Activity Records 2.6.3, Agent Bridge 2.11 and Contracts 2.24 together with the agent CLI. Use the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) to apply the additive request metadata migration and restart web and worker. Older pairing requests open with the general defaults, and older grants keep their original capabilities. Existing weight-only proposals stay reviewable. Roll back with the matching pre-upgrade backup and artifact.

Use Full coaching with the appropriate performed dates for workout and strength logs. Legacy logging-only credentials retain their limits until expiry or disconnection.

#### Agent roles upgrade

Keep the existing manual GitHub release installation on the VPS. Verify a backup first. Ship the matching contracts, Agent Bridge 2.71.0, web, worker and manager together. The normal migrator applies [010](../plugins/agent-bridge/migrations/010-role-access.sql) and refreshes composition. Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) for a checkout. Restart services and refresh open tabs. No grant backfill. Test [discovery](features/agent-training.md#role-resolution-and-discovery) and check a legacy receipt before enrolling a role.

Across all feature upgrades below, **Renew** preserves existing permission limits. Use [Switch role and renew](features/agent-training.md#renewing-a-connection) for eligible legacy credentials. New [role approvals](features/adaptive-coaching.md#intended-behavior) include future capabilities within their terms. Install the trusted launcher once from the publisher’s release assets for [signed agent updates](#signed-agent-publication). It checks the installed instance on use. Publishing a release alone changes neither server nor client.

For rollback, keep the current reader running while blocking owner POSTs to `/api/plugins/agent-bridge/approve-connection`, `/api/plugins/agent-bridge/switch-role` and `/api/plugins/agent-bridge/workout-dates` at every ingress. Verify the block and drain in-flight requests. If direct access cannot be excluded, close ingress and stop the application services for maintenance. Preserve a recovery backup. Never run an older reader against a database containing version 3 grants. Restore the matching pre-upgrade backup and release controls together or use a compatible reader. Check legacy access and signed metadata before reopening. A deliberate client rollback needs the [verified release pin](#signed-agent-publication).

#### Training outcomes upgrade

Ship Contracts 2.84.0, Training 2.60.0, Activity Records 2.26.0 and Agent Bridge 2.65.0 together. Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation). Back up, rebuild, run `pnpm db:migrate` in maintenance to record composition, restart the web, worker and any manager together and refresh browser tabs and the agent bundle. No SQL change or backfill. After new reports, grants or proposals, roll back with the matching backup and artifact.

Use the [objective read](#phase-objectives) first. Save version 1, phaseId, objectiveId and objectiveRevision from the selected active row in a private query file. See [training outcomes](features/training-outcomes.md) for permissions and evidence replay.

```sh
pnpm agent training-outcome --file /secure/outcome.json --out /secure/result.json
```

#### Phase objectives

For [one shared phase](features/phase-objectives.md#agent-workspace), save its `phaseId` and optional source `candidate` in a private query file. Use the returned `contextDigest` on both the single objective command and proposal. Review the [command fields](../packages/contracts/src/phase-objective.ts) before proposing.

```sh
pnpm agent objectives --file /secure/query.json --out /secure/phase.json
pnpm agent propose --check --file /secure/objective.json
pnpm agent propose --file /secure/objective.json
```

Upgrade Contracts 2.81.0, Training 2.57.0 and Agent Bridge 2.62.0 through the [coordinated procedure](#coordinated-upgrades-and-plugin-activation). Back up, rebuild, run `pnpm db:migrate` in maintenance to record the composition, restart web and worker together and refresh browser tabs and agent downloads. No SQL change or backfill. After new records or approvals, roll back with the matching artifact and pre-upgrade backup.

#### Repeatable workout benchmarks

Save a [benchmark query](features/workout-benchmarks.md#agent-workspace) in a private file. Start with `{}` for definitions and then select the shared benchmark and source IDs.

```sh
pnpm agent benchmarks --file /secure/query.json --out /secure/benchmarks.json
```

Use the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) for Contracts 2.78.0, Training 2.55.0, Calendar 2.13.0, Activity Records 2.22.0, Race Analysis 1.48.1, Agent Bridge 2.59.0, Garmin 2.13.0, Apple Health 1.6.0, COROS 1.1.0 and iGPSPORT 1.1.0. Back up, rebuild and refresh composition with `pnpm db:migrate` in maintenance. Restart web and worker together, reload browser tabs and refresh the agent bundle and skills. No new SQL or backfill is needed. Reimport older efforts to supply elapsed evidence where available. Existing connections gain no rights. For rollback after benchmark writes, restore the matching pre-upgrade backup and artifact together.

#### Comparable strength history

With training history and performed sets enabled, save a `strengthHistoryQuery` in a private file. For example, use `{"target":{"name":"Dumbbell split squat","measure":"reps","perSide":true,"loadKind":"external","equipment":[{"equipmentId":"dumbbells","quantity":2}]},"limit":3}`. Include any saved movement key and variant. Run:

```sh
pnpm agent strength-history --file /secure/query.json --out /secure/sets.json
```

Pass a non-null `next` as `after` with the same filters. See [comparisons and proposals](features/strength-history.md#agent-workspace). Upgrade Contracts 2.77, Training 2.54, Activity Records 2.21, Race analysis 1.48 and Agent Bridge 2.58 together. Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation), including backup, build, `pnpm db:migrate` to refresh composition, and restart of web and worker. Refresh browser tabs and the standalone agent bundle. No new SQL or backfill is required. Existing grants gain no rights. A logging grant alone no longer returns previous weights. Request performed exercises in training history for a comparison. Refresh pending corrections with athlete-reported facts and strength logging permission. Restore the matching backup and artifact to roll back after new set records or proposals are saved.

#### Recorded strength loads upgrade

The v0.7.0 release introduced opt-in weight-only proposals on existing JSON records. For the current approval experience and migration, follow the [workout logging upgrade](#workout-logging-upgrade). Rollback after writing new exercise IDs, loads, grants or proposals requires the pre-upgrade backup with its matching application. [Strength log proposals](features/agent-training.md#strength-log-proposals)

#### Event proposal upgrade

Agent Bridge 2.3 and Training 2.2 add reviewed race/goal creation. Upgrade the application and CLI checkout together, regenerate/build the matched composition, and reload browser tabs. Follow the complete [local update](#updating-a-local-checkout) or [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) procedure, including composition activation; there is no new SQL migration. Existing grants and pending proposals keep their original scopes. Plan and Full coaching can propose events. Analyse is read-only.

Old strict scope parsers reject grants containing `allowEventCreation`, including explicit false, and old proposal parsers reject event commands. Do not roll older artifacts back over storage containing those records. Use the matching pre-upgrade backup and normal recovery procedure. Existing event records themselves retain their original storage format.

#### Plan phase proposal upgrade

Plan phase proposals add `allowPhaseChanges` to planning scopes and `period.*` commands to agent proposals, released with plan phases in Agent Bridge 2.4 and Training 2.3. Follow the [event proposal upgrade](#event-proposal-upgrade) steps: upgrade the application and CLI together, no SQL migration. Existing grants keep their scopes. Older parsers reject these grants and proposals, so roll back only with the matching pre-upgrade backup.

#### Race plan upgrade

Race plans add the `racePlan` record to Training, `raceId` to planning scopes and `racePlan.create` and `racePlan.update` to owner commands and agent proposals, released in Agent Bridge 2.5 and Training 2.5. Follow the [event proposal upgrade](#event-proposal-upgrade) steps: upgrade the application and CLI together, no SQL migration. Existing grants keep their scopes and their planning context is unchanged. Older parsers reject a workspace holding a race plan, and these grants and proposals, so roll back only with the matching pre-upgrade backup.

#### Race day upgrade

Race plans gain `startTime`, `finishCutoff` and `stations`, owner fields only, released in Training 2.6 and Agent Bridge 2.5.1. Upgrade the application and CLI together, no SQL migration. Stored plans are read with no start time, no cutoff and no station. A planning context limited to a race includes these fields in its race plan: a context read by an agent before the upgrade no longer matches, so the agent reads it again; contexts of grants without a race are unchanged. Older parsers reject a race plan holding these fields, so roll back only with the matching pre-upgrade backup.

#### Race nutrition upgrade

Race plans gain `nutrition` (targets per hour, a food schedule, cues and days-before, breakfast and recovery texts), an owner field only, released in Training 2.7 with contracts 2.8. Upgrade the application and CLI together, no SQL migration. Stored plans are read with unknown targets, no schedule, no cue and empty texts. A planning context limited to a race includes `nutrition` in its race plan from the upgrade on: a context read by an agent before the upgrade no longer matches, so the agent reads it again; contexts of grants without a race are unchanged. Older parsers reject a race plan holding `nutrition`, so roll back only with the matching pre-upgrade backup.

#### Race effort upgrade

Race plans gain `effortPercent`, `weatherPercent` and `weatherNote`, owner fields only, released in Training 2.10 and Agent Bridge 2.6.1 with contracts 2.11. Upgrade the application and CLI together, no SQL migration. Stored plans are read with no effort, no weather and an empty note. A planning context never includes these fields, so no context digest changes with the upgrade. Older parsers reject a race plan holding these fields, so roll back from the backup taken before the upgrade.

#### Race review upgrade

Training gains the `raceReview` record (the post-race review of a race, with a frozen copy of its plan) and the owner commands `raceReview.create`, `raceReview.update` and `raceReview.delete`, released in Training 2.18 with contracts 2.23. Upgrade the application and CLI together, no SQL migration. Agents cannot write reviews and no planning context holds them, so no context digest changes and a proposal waiting before the upgrade stays valid. Older releases ignore stored reviews but cannot read a change history that holds one, so roll back only with the matching pre-upgrade backup.

#### Race lessons upgrade

A planning scope gains the optional `includeRaceLessons`, refused without a race (`raceId`, `raceIds` since Agent Bridge 2.17), and a context approved with it gains `raceLessons`, released in Agent Bridge 2.10.0 and Race analysis 1.15.0 with contracts 2.23. Upgrade the application and CLI together, no SQL migration. A grant approved before the upgrade has no flag, so its context and digest do not change and a proposal waiting before the upgrade stays valid. Older parsers reject a stored proposal or a scope holding the new fields, so roll back only with the matching pre-upgrade backup.

#### Race priority upgrade

Events of kind race gain the optional `priority` (`A`, `B` or `C`), set by the owner in the event window or by an assistant in `event.create`, released in Training 2.24, Athlete 1.9 and Agent Bridge 2.16 with contracts 2.31. Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin versions in the stored composition; no new SQL migration. Stored events are read with no priority. A planning context carries events as stored, so setting a priority on a race inside a grant's dates changes that context and its digest, and the agent reads it again; contexts of events without a priority and proposals waiting before the upgrade are unchanged. Grants keep their scopes: no new permission. Older parsers reject an event holding a priority, so roll back only with the matching pre-upgrade backup.

#### Race scenario sharing upgrade

A planning scope gains the optional `allowRaceScenarios`, refused without `raceIds`, and a context approved with it keeps the effort, weather and weather note of each `racePlans` row and gains `raceScenarios`, released in Agent Bridge 2.18 with contracts 2.34. Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin version in the stored composition. Sharing adds no SQL migration of its own: the same run applies Agent Bridge `004-race-ids.sql` of the [race ids upgrade](#race-ids-upgrade). A grant approved before the upgrade has no flag, so its context and digest do not change and a proposal waiting before the upgrade stays valid. A grant with the flag also binds the course summary of its races to each read, so a terrain, course or estimate change between a read and a submission asks the assistant to read again. Older parsers reject a scope holding the new key, so roll back only with the matching pre-upgrade backup.

#### Past efforts copy upgrade

**Copy from another race** can copy the past efforts of another race, released in Race analysis 1.22, Training 2.25 (its `undoChangeInTransaction`, the undo of a change inside another transaction) and contracts 2.33. Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin versions in the stored composition; no new SQL migration. A copy writes ordinary `reference_efforts` rows that point at a file already stored, so storage does not grow and the 512 MiB limit is untouched. A file can now be used by the efforts of several races: `assets.race_id` names the race it was first uploaded for, so a future retention or purge procedure must look at `reference_efforts.asset_id` and `courses.asset_id` before it deletes any file. Roll back only with the matching pre-upgrade backup.

#### Agent past efforts upgrade

An assistant can propose past efforts (`raceEffort.create`, `raceEffort.delete`) for the races of a connection, released in Race analysis 1.27, Activity records 2.8, Training 2.34 and Agent Bridge 2.31 with contracts 2.48. Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin versions in the stored composition; no new SQL migration. The planning context gains `routeActivities` and the references of `raceCourses` gain `id`; for a connection that shares race scenarios the digest of the course summary changes once, so a stored proposal waiting for review at the upgrade asks for a new proposal. Efforts added this way are ordinary `reference_efforts` rows with their file stored in `assets`, counted in the 512 MiB limit.

#### Agent profile update upgrade

An assistant can propose `profile.set` for the goals text, heart rate zones, resting heart rate and maximum heart rate, released in Agent Bridge 2.33 with contracts 2.51. Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin version in the stored composition; no new SQL migration. The command requires `allowProfileChanges`, included in Full coaching. Earlier grants keep their scope. Nothing stored and no context digest changes. Older parsers reject a stored proposal holding the command, so roll back only with the matching pre-upgrade backup once one was submitted.

#### Agent past efforts history upgrade

The `routeActivities` of a planning context, and the activities a past effort can come from, cover the shared activity history as well as the planning dates, released in Race analysis 1.29, Activity records 2.10 and Agent Bridge 2.34 with contracts 2.52. Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin versions in the stored composition; no new SQL migration. The list holds up to 200 activities instead of 50 for every connection, and a connection without activity history keeps the same dates. No stored data and no context digest changes. A proposal submitted before the upgrade keeps its scope and is checked against it, so nothing it could do before is refused, and older parsers read every stored proposal, so the previous version can be restored without a matching backup.

#### Agent event update upgrade

An assistant can propose `event.update` for a race or a goal of its context, released in Agent Bridge 2.35 with contracts 2.53. Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin version in the stored composition; no new SQL migration. The command uses the existing `allowEventCreation` permission, so a connection approved to create races and goals can now also change them inside its dates, and each change still waits for your review. The permission is now worded **Create and change races and goals**. Nothing stored and no context digest changes. Older parsers reject a stored proposal holding the command, so roll back only with the matching pre-upgrade backup once one was submitted.

#### Threshold source upgrade

The profile gains the optional `thresholdSources`, the source (`tested`, `device_estimate` or `entered`) and the day of the maximum heart rate, the resting heart rate and the heart rate zones, released in Athlete 1.15, Training 2.38 and Agent Bridge 2.36 with contracts 2.54. It is stacked on the profile update above, which this upgrade note follows. Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin versions in the stored composition; no new SQL migration. Stored profiles stay as they are and read with no source. Once a profile holds `thresholdSources`, a version without it refuses to parse that profile and its audit snapshots, so roll back only with the matching pre-upgrade backup. The profile in a planning context carries the field only when a source was recorded, so the context digest of a profile without one does not change.

#### Agent Garmin routes upgrade

Garmin 2.9 introduced the optional `garminRouteAvailable` field. For activities synced before that release, use **Refresh date range** with **Activities** for the relevant dates to update the availability flag. This refresh leaves recorded tracks alone. Follow the [race recording upgrade](#race-recording-upgrade) for the current route import and past effort behavior.

#### Fueling review upgrade

Back up before the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation). Ship Contracts 2.86.0, Training 2.62.0, Race Analysis 1.52.0 and Agent Bridge 2.67.0 together with Activity Records 2.27.0. This release includes [multisport review](#multisport-review-upgrade), [objective outcomes](#training-outcomes-upgrade) and the [Power tab](features/power-curve.md). Refresh composition with `pnpm db:migrate`, rebuild, restart web, worker and any manager, reload tabs and update the standalone CLI and training skills. No new SQL or backfill is required. Restore a matched backup for rollback after saving new fields.

Existing grants gain no rights. Re-read planning context because rehearsal dates, notes, feedback and conditions now follow separate scopes. Replace pending proposals that mix nutrition settings with other commands. Approve saved products separately before proposing a race plan that names them.

For [fueling review](features/fueling-rehearsals.md), put a shared race UUID in a private file as `{"raceId":"…"}`. Add a shared rehearsal or review UUID as `focusId` to change the comparison. The optional `temperature` filter accepts `warm` or `mild`.

```sh
pnpm agent fueling-review --file race.json
```

#### Effort conditions upgrade

Back up before the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation). Ship Contracts 2.83.0, Training 2.59.0, Activity Records 2.24.0, Race Analysis 1.50.0 and Agent Bridge 2.64.0 together. Refresh composition with `pnpm db:migrate`, rebuild, restart web, worker and any manager, reload tabs and refresh the standalone CLI and training skills. No new SQL or backfill is required. Existing grants retain their permissions. Refresh pending weekly adjustments made before the upgrade and request a replacement if still needed. Their evidence now follows the selected records and revisions. Earlier imports may lack temperature. No weather provider or location configuration is needed. After saving observations or importing new sample data, restore a matched backup for rollback.

For [effort conditions](features/effort-conditions.md), put the shared parent kind and UUID in a private query file. Use the existing activity comparison command below for groups.

```sh
pnpm agent effort-conditions --file effort.json
```

#### Individual activity samples

Update the server, worker and downloadable CLI together. No new migration or composition change. See [recording access](features/activity-samples.md) and the [test skill](../.agents/skills/athlete-panel-threshold-tests/SKILL.md), also served as `/agent-setup/threshold-tests.md`.

Run `pnpm agent history discover` and check the recording and sensor grants. Run `pnpm agent activity-comparison-options --file options.json` with a sport or date filter for permitted IDs and revisions. Use `pnpm agent activity-samples --file query.json --out page.json` for one read. The standalone command uses the same arguments. For example, replace the placeholders in this treadmill query with the returned values.

```json
{"id":"<activity UUID>","revision":"<revision>","streams":["heartRate"],"window":{"from":900,"to":4500}}
```

The endpoint is `POST /api/agent/activity-samples`. Add `"gps"` to streams only for separately approved coordinates. Omit window for the entire recording. Follow each non-null next value as after. Keep the output private. Refresh options and restart from the first page after a stale read.

#### Activity comparison upgrade

For [activity comparisons](features/activity-comparisons.md), back up and ship Contracts 2.79, Training 2.56, Activity Records 2.23, Race analysis 1.49 and Agent Bridge 2.60 together. Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation). Run `pnpm db:migrate` to refresh composition, rebuild and restart web, worker and any plugin manager, refresh the standalone CLI and reload tabs. No SQL change or backfill is required. Existing grants stay unchanged. Older readers cannot validate the new grant and proposal fields. Restore a matching pre-upgrade backup and release for rollback.

Keep the provider and Calendar versions from the [benchmark upgrade](#repeatable-workout-benchmarks). Refresh the skills together with the CLI. Reimport a timer-only recording when elapsed evidence is unavailable. The upgrade never downloads a recording on read.

Use the [activity query example](ai-agents.md#compare-recorded-activities) on an approved private origin. For a recorded benchmark, first obtain the eligible attempt references using the [benchmark query](#repeatable-workout-benchmarks). Supply their ordered `attempts` array in comparison.json instead of specifying interval bounds yourself.

```sh
pnpm agent activity-comparison-options --file options.json
pnpm agent activity-comparison --file comparison.json --out /secure/comparison.json
```

#### Race comparison upgrade

For [race comparisons](features/race-comparisons.md), back up and ship Contracts 2.77, Training 2.54, Activity Records 2.21, Race analysis 1.48 and Agent Bridge 2.58 together. Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation). Run `pnpm db:migrate` to refresh composition, rebuild and restart web, worker and any plugin manager, refresh the standalone CLI and reload browser tabs. No SQL migration, new permission or backfill. Restore a matching pre-upgrade backup and release when reverting after a proposal with comparison evidence has been saved. Older strict readers cannot replay it.

Read the [query and proposal example](ai-agents.md#compare-race-editions). Use these commands in a checkout or substitute the standalone CLI on the approved origin.

```sh
pnpm agent race-comparison-options --file options.json
pnpm agent race-comparison --file comparison.json --out /secure/comparison.json
```

#### Race recording upgrade

For [season imports](features/agent-training.md#coordinated-race-import), upgrade contracts 2.74, Training 2.52, Race analysis 1.46 and Agent Bridge 2.55 together. Run `pnpm db:migrate` for composition refresh, rebuild and restart web, worker and plugin manager, refresh the standalone CLI, then reload browser tabs. There is no new SQL migration. Before reverting, finish or reject outstanding imports. Restore a consistent pre-upgrade backup and matching artifacts for full rollback. An older client cannot review coordinated receipts or safely undo their combined dependencies.

Use `pnpm agent race-import-check --file rows.json`, `pnpm agent race-import --file draft.json` and `pnpm agent race-import-status --file query.json` for the [season workflow](ai-agents.md#review-a-season-import).

For [Garmin GPS discovery](features/race-matching.md#garmin-track-retention), upgrade Garmin 2.12, Race analysis 1.41, Agent Bridge 2.50 and contracts 2.69 together. Back up, run `pnpm db:migrate` to refresh composition, rebuild and restart web, worker and plugin manager together. See [managed integrations](#managed-integrations) for first-upgrade activation, on-demand provider migrations and recovery. No provider is enabled by discovery. Reload open tabs and refresh the standalone CLI. There is no new migration, permission or automatic backfill for discovery. Refresh stale searches and proposals before confirming. Roll back with the pre-upgrade backup if new `tryGarmin` commands have been stored.

For [recorded splits](features/race-splits.md), upgrade Training 2.49, Race analysis 1.40, Agent Bridge 2.49 and contracts 2.68 together. Back up the database, run `pnpm db:migrate` to refresh the composition, then rebuild and restart web, worker and plugin manager together. Refresh the standalone CLI. There is no new SQL migration or data backfill. Older interval links and proposed interval evidence must be refreshed for the updated projection. Saved lessons remain readable. Restore a matching pre-upgrade backup before reverting after storing new permissions or evidence.

For [recorded measurements](features/race-recording-data.md), upgrade Activity Records 2.17, Training 2.48, Race analysis 1.38, Agent Bridge 2.48 and contracts 2.67 together. Back up the database, run `pnpm db:migrate` to apply Activity Records migration 009 and refresh the composition, then rebuild and restart web, worker and plugin manager together. Refresh the standalone CLI. No automatic download or data backfill runs. Include the recording tables in private backups. Restore the matching backup for rollback after storing new link fields or grants.

Run `pnpm agent race-recording <race-id>` to check available measurements under a [scoped grant](ai-agents.md#check-a-race-recording). Use [interval queries](ai-agents.md#compare-recorded-intervals) for section comparisons. If migration 009 is already installed, the composition refresh still applies. Back up before granting interval access or saving evidence. Older versions cannot validate these fields, so restore the matching pre-upgrade backup when reverting after a write.

For the earlier Full coaching matching defaults alone, upgrade Training 2.42, Race analysis 1.33 and Agent Bridge 2.41 with contracts 2.59 and the pinned Garmin and Activity Records plugins. New history grants may use `raceMatching.raceIds: "all"`. Older code cannot parse these grants. Back up before upgrading and restore the matching backup if downgrading after new grants or proposals have been stored. The frozen lockfile includes `yauzl` for in-memory processing of Garmin activity downloads. Only an owner-confirmed race import can fetch a missing Garmin route. Past effort proposals now require a local route. Existing saved tracks remain usable. Use the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout). Run the usual composition migration, rebuild and restart the web and worker services and refresh the standalone CLI. No new SQL migration or backfill is required. Existing grants are unchanged. Restore the matching pre-upgrade backup if reverting after writing recording decisions, matching grants or proposals.

For a matching connection use the following in a checkout, with a private output directory. In a standalone installation use the [external CLI](#external-agent-cli) with the approved origin. Read [the command fields and approval rules](ai-agents.md#match-past-races) first.

```sh
pnpm agent race-matches --out /secure/matches.json
# When nextBatch is 2, read it using a separate output file.
pnpm agent race-matches --batch 2 --out /secure/matches-2.json
pnpm agent propose --check --file /secure/links.json
pnpm agent propose --file /secure/links.json
pnpm agent race-matches --out /secure/decisions.json
```

#### Race proposal status upgrade

Upgrade Agent Bridge 2.54, Race analysis 1.45 and contracts 2.73 together. Back up the database, run `pnpm db:migrate` for Agent Bridge migration 008 and composition refresh, then rebuild and restart web, worker and plugin manager together. Refresh the browser and standalone CLI. The indexes cover existing proposal targets and creation order. Budget time to build them on large archives. No proposal or grant is rewritten. For rollback restore the matching pre-upgrade backup and release before reopening writes.

Use `pnpm agent race-proposals --file filters.json` for [scoped status and retry guidance](ai-agents.md#track-race-proposals).

#### Race overview upgrade

Upgrade Training 2.46, Race analysis 1.36, Agent Bridge 2.45 and contracts 2.63 together. Back up first and follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local checkout procedure](#updating-a-local-checkout). Run `pnpm db:migrate` to refresh composition, rebuild and restart web and worker together, then refresh the standalone CLI. There is no new SQL migration, backfill or permission. To roll back this change alone, restore the previous matching build and refresh its composition. Earlier result or grant format changes still require their matching backup.

Use `pnpm agent race-overview <race-id>` to [check one shared race](ai-agents.md#read-a-race-overview).

#### Multisport review upgrade

Ship Contracts 2.85.0, Training 2.61.0, Activity Records 2.27.0, Calendar 2.14.0, Charts 2.11.0 and Agent Bridge 2.66.0 together. These versions also include [training outcomes](#training-outcomes-upgrade) and the [Power tab](features/power-curve.md). Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation). Back up and rebuild, run `pnpm db:migrate` in maintenance to refresh composition, then restart web, worker and any manager. Reload open tabs and update the CLI and skills. The sport breakdown adds no SQL, backfill or new permission. Existing grants and opt-outs still apply. Resolve pending substitutions before rollback and restore the matching backup and release.

For [weekly training by sport](features/multisport-load.md), run `pnpm agent history discover` then `pnpm agent weekly-review --file week.json` with `{"week":"last","multisport":true}`. Add a shared planning week only for a requested plan review. Use the [weekly protocol](features/agent-training.md#weekly-review-protocol) for requested edits.

#### Weekly review upgrade

Ship Training 2.58.0, Agent Bridge 2.63.0 and Contracts 2.82.0 with the matching skills. Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation), run `pnpm db:migrate` to refresh composition, rebuild and restart web, worker and any manager. Refresh the standalone CLI and instructions. No new SQL, backfill, preset change or reconnection is required for basic reviews. Optional [phase objectives](#phase-objectives) require their existing separate access. Resolve pending weekly adjustments before restoring the previous matched release and composition. Older versions do not understand their evidence.

For a [weekly review](features/agent-training.md#weekly-review-protocol) run `pnpm agent history discover` then `pnpm agent weekly-review --file week.json` with `{"week":"last"}`. Add `"planningWeek":"next"` only for an authorized planning window. For a relevant shared objective use the [phase read](#phase-objectives) and copy the [weekly selection](features/agent-training.md#weekly-review-protocol) into the same query. Keep [planning context](#historical-review-and-annual-planning-commands) and proposal commands for requested changes.

#### Performance assessment upgrade

Ship Agent Bridge 2.61.0 and Contracts 2.80.0 with the matching training skills and the [activity comparison dependencies](#activity-comparison-upgrade). Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation), run `pnpm db:migrate` to refresh composition, rebuild and restart web, worker and any manager. Refresh the standalone CLI and instructions. No new SQL, backfill, preset change or reconnection is required for existing access. Rollback uses the prior matched release and composition.

For [read-only assessment](features/adaptive-coaching.md#on-demand-performance-assessment), check `pnpm agent --help` and the approved scope, then use [historical review](#historical-review-and-annual-planning-commands). Only with shared coaching history, use `pnpm agent coaching-history` (optional `--out FILE`). It has no date or sport filter. Keep ordinary planning context for requested edits.

#### Reported feedback upgrade

Upgrade Contracts 2.77, Training 2.54, Activity Records 2.21, Race analysis 1.48 and Agent Bridge 2.58 with the standalone agent bundle together using the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation). Run `pnpm db:migrate` to refresh installed versions before restarting the web and worker processes. [Reported limitations](features/reported-feedback.md) use optional JSON fields with no SQL migration or backfill. Previous grants stay unchanged. Once new records or proposals exist, rollback requires the matching pre-upgrade backup and build.

#### Race results upgrade

Upgrade Training 2.44, Race analysis 1.35, Charts 2.8 and Agent Bridge 2.43 with contracts 2.61. Back up first and follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation). Run `pnpm db:migrate` to refresh composition, rebuild and restart web and worker together, then refresh the standalone CLI. There is no SQL migration or backfill. Existing permissions stay unchanged. After saving new fields, grants or proposals, rollback needs the matching backup and release.

#### Published results upgrade

Back up first. Upgrade contracts 2.72, Training 2.51, Race analysis 1.44 and Agent Bridge 2.53 together. Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation), run `pnpm db:migrate` to refresh the composition, rebuild and restart web, worker and the manager when present. Refresh the standalone CLI and guides. The optional JSON fields require no SQL rewrite. Old category records keep their meaning. Existing connections never inherit the new evidence permission. Refresh and resubmit older drafts whose exact replay now differs. For a blocked older result proposal with a private link, request a new proposal using a public link without parameters. The original proposal remains in private storage for audit and undo. Protect backups accordingly.

Rollback requires a matching pre-upgrade backup and release after a new selection, grant, review or proposal is saved. Earlier strict parsers cannot read the new fields. Restore the matching composition and runtime grants before restarting services. See [published results](features/race-results.md#published-results).

#### Past race import upgrade

Back up first. Ship contracts 2.71, Training 2.50, Activity Records 2.20, Race analysis 1.43 and Agent Bridge 2.52 together. Run `pnpm db:migrate` to refresh composition, rebuild, restart web, worker and [plugin manager](#managed-integrations) together, refresh the browser and replace the standalone CLI. This feature adds no SQL migration or backfill. The [import](features/race-history.md#add-past-race) stores optional immutable source data on the event. Existing grants remain unchanged. Older readers cannot parse the new event fields, scopes or proposals. Restore the corresponding pre-upgrade backup before downgrading.

#### Race history upgrade

For the coverage summary, install Race analysis 1.42 and Agent Bridge 2.51 with contracts 2.70. Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation), run `pnpm db:migrate` for composition, rebuild, restart web, worker and plugin manager together, reload browser tabs and refresh the standalone CLI. This step adds no SQL migration or stored field. Existing approvals, proposals and audit entries stay intact. To roll back just this summary, restore the previous matched build and composition together and rerun the composition refresh. Earlier [managed integration](#managed-integrations), Garmin, split and recording upgrades still have their own [rollback requirements](#race-recording-upgrade).

Upgrade Training 2.43, Activity Records 2.14, Race analysis 1.34, Charts 2.7 and Agent Bridge 2.42 with contracts 2.60 together. Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout). Back up first. Refresh composition with `pnpm db:migrate`, rebuild, restart web and worker together and refresh the standalone CLI. No SQL migration or backfill is required. Existing grants are unchanged. After storing edition metadata or new grants, a downgrade requires restoring the matching backup.

#### Race gear upgrade

Race plans gain `gear`, a packing list of up to 60 items (name, place, mandatory, packed), released in Race analysis 1.24, Training 2.28 and Agent Bridge 2.20 with contracts 2.37. Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin versions in the stored composition; no new SQL migration. Stored plans are read with an empty list. A planning context limited to a race includes `gear`, ticks included, in the race plan row of a plan that has gear; a plan with no gear has no `gear` in the context, so no context digest changes at the upgrade and a context read before it stays valid until the owner adds gear. Ticks are the owner's: an assistant cannot write `packed`, and a tick changes the plan revision like any save, so a proposal waiting for that plan asks for a replacement. Older parsers reject a race plan holding `gear`, so roll back only with the matching pre-upgrade backup.

#### Race scenario drafts upgrade

The agent command `raceScenario.create` and the optional `weatherSource` of a scenario (`{ name, readAt }`) are released in Training 2.29, Race analysis 1.25 and Agent Bridge 2.21 with contracts 2.38 ([decision 038](decisions/038-race-scenario-drafts.md)). Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin versions in the stored composition; no new SQL migration. The command is allowed only on a grant that holds `allowRaceScenarios`, the one box that shares the scenarios and lets the assistant propose new ones. No release holds a grant approved for sharing alone, but a connection approved on a build of main between the sharing change and this one can propose drafts after the upgrade; the owner still reviews every draft before it is saved. A proposal stores the command with the stops of every station and `basedOn` filled in by the server, so Agent Bridge reads stored commands with a second schema; proposals stored before the upgrade hold no scenario command and are read as before. Older parsers reject a stored proposal that holds the command and a scenario that holds a weather source, so roll back only with the matching pre-upgrade backup.

#### Race scenario outcomes upgrade

The review of a proposal that drafts race scenarios, and the assistant's `preflight` answer, gain `raceScenarioOutcomes`, one outcome per draft worked out on the server, released in Race analysis 1.26 and Agent Bridge 2.22 with contracts 2.39. Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin versions in the stored composition; no new SQL migration. Nothing is stored: proposals, grants and the digest of the context an assistant reads do not change, and a proposal stored before the upgrade shows its outcomes from the first review. A draft is refused, and a waiting one blocked, while Race analysis is turned off. The key is absent when a proposal has no draft, so an older reader of the review keeps working. Roll back to the release with scenario drafts without restoring a backup; a rollback to a release before the drafts needs the matching pre-upgrade backup and release, as the [race scenario drafts upgrade](#race-scenario-drafts-upgrade) says.

#### Race ids upgrade

A planning scope's `raceId` becomes `raceIds`, one to five different races, and the planning context's `raceCourse` becomes `raceCourses`, released in Agent Bridge 2.17 with contracts 2.32 ([decision 036](decisions/036-races-of-one-connection.md)). Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin versions in the stored composition and to apply Agent Bridge `004-race-ids.sql`. That migration rewrites `raceId` as `raceIds: [raceId]` in `host.grants.scope`, in `host.proposals.context` and in `agent_bridge.connections.approval`, only in rows that still have `raceId` and no `raceIds`, so running it again changes nothing. A migrated grant keeps the same `racePlans`, `rehearsals` and `raceLessons`, so its context digest does not change and a proposal waiting before the upgrade stays valid. The agent of such a grant reads `raceIds` and `raceCourses` instead of `raceId` and `raceCourse`: upgrade its checkout so the skills read the new names. That version restricted approvals to races within a year. See [open-ended agent dates](#open-ended-agent-dates) for current behavior. Older parsers reject a scope or a proposal context holding `raceIds`, so roll back only with the matching pre-upgrade backup. While Agent Bridge is not deployed its migration does not run, so the owner workspace shows no connections or proposals; the next `pnpm db:migrate` after Agent Bridge is deployed again rewrites them.

#### Race scenario upgrade

Training gains the `raceScenario` record and the owner commands `raceScenario.create`, `raceScenario.update` and `raceScenario.delete`, released in Training 2.11 with contracts 2.12. Upgrade the application and CLI together, no SQL migration. Agents cannot write scenarios and no planning context holds them, so no context digest changes. Older releases ignore stored scenarios but cannot read a change history that holds one, so roll back only with the matching pre-upgrade backup.

#### Rehearsal upgrade

Training gains the `rehearsal` record (a fueling rehearsal logged on a completed or partial session for a race) and the owner commands `rehearsal.create`, `rehearsal.update` and `rehearsal.delete`, released in Training 2.8 with contracts 2.9. Upgrade the application and CLI together, no SQL migration. Agents cannot write rehearsals; see Race assistant upgrade for their planning context. Older releases ignore stored rehearsals but cannot read a change history that holds one, so roll back only with the matching pre-upgrade backup.

#### Race assistant upgrade

An assistant connected for a race can write `startTime`, `finishCutoff`, `stations` and `nutrition` of that race's plan, and a planning context gains `rehearsals`, the race's fueling rehearsals, only for a grant approved with `includeRehearsals`, released in Training 2.9, Agent Bridge 2.6 and Race analysis 1.7.1 with contracts 2.10. Upgrade the application and CLI together, no SQL migration. Grants approved before the upgrade, with or without a race, keep their exact context and digest and do not receive rehearsals. A grant approved after the upgrade with a race reads rehearsals, and logging one asks that connection to read its context again. Stations written by an assistant start not confirmed; the agent schema has no `verified` or `source`. Older CLIs reject the new fields, so roll back only with the matching pre-upgrade backup.

#### Nutrition profile upgrade

Athlete 1.8 and Agent Bridge 2.12 with contracts 2.28 add two optional sets to `nutrition`, `usualPerHour` and `goalPerHour` (carbohydrate, fluid and sodium per hour). Upgrade the application as usual; no SQL migration. Profiles, grants and context digests stay as they are until the owner saves an amount. A connection already approved for a race reads the amounts when they are saved, because they sit in the nutrition profile that connection already shares. Older parsers reject a profile that holds them, so roll back only with the matching pre-upgrade backup.

Training 2.23 and Agent Bridge 2.15 with contracts 2.30 add the agent command `nutrition.update` and the optional planning scope key `allowNutritionChanges`, included in Full coaching with a selected race. Upgrade the application and CLI together; no SQL migration. Grants approved before the upgrade keep their scope without the key and cannot change nutrition. Context digests do not change. Older parsers reject a stored proposal or scope that holds the command or the key, so roll back only with the matching pre-upgrade backup.

The athlete profile gains an optional `nutrition` key (products, carry capacity, preferences), released in Athlete 1.4 and Agent Bridge 2.5.1 with contracts 2.7. Upgrade the application as usual; no SQL migration. Existing profiles, grants and their context digests are unchanged until the owner saves nutrition. The profile is strict: older parsers reject a workspace whose profile holds `nutrition`, so roll back only with the matching pre-upgrade backup.

#### Manual elevation gain upgrade

A completion gains the optional `elevationGainMeters`, entered in **Log completion** on a manual completion or proposed by an assistant in `workout.complete`, released in Training 2.27, Charts 2.6 and Agent Bridge 2.19 with contracts 2.35. Upgrade the application and CLI together through the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) or [local update](#updating-a-local-checkout) procedure, which runs `pnpm db:migrate` to record the new plugin version in the stored composition; no new SQL migration. A stored completion has no elevation gain and is read unchanged, so no total, planning context or digest changes until an elevation gain is saved, and proposals waiting before the upgrade stay valid. Grants keep their scopes: no new permission. Linking a workout to an imported activity drops the elevation gain of its manual completion, as it replaces the manual duration and distance, and a `workout.complete` on a linked workout that sets an elevation gain is refused with `HISTORY_CONFLICT`. Older parsers reject a completion, a submitted proposal or a change record holding `elevationGainMeters`, so roll back only with the matching pre-upgrade backup once an elevation gain was saved or proposed.

#### Connection renewal upgrade

Follow the [combined upgrade](#garmin-workout-match-upgrade) for this release. Existing approvals keep their expiry and permissions. A previous client can still use its credential until its cached expiry. Refresh that client to pick up extensions.

#### Garmin workout match upgrade

Back up first. Upgrade Agent Bridge 2.70, Training 2.65 and Contracts 2.89 together through the [local update](#updating-a-local-checkout) or [coordinated upgrade](#coordinated-upgrades-and-plugin-activation). Run `pnpm db:migrate` for Agent Bridge migration `009-workout-review.sql` and the composition refresh. Rebuild and restart web, worker and any plugin manager. Reload open tabs and replace the CLI and skills. Reopen pending matches for a fresh preview. No new Garmin connection is required. Existing grants retain their permissions. For rollback, restore the matching pre-upgrade backup, composition and application build together.

#### Workout date upgrade

Use the [combined upgrade](#garmin-workout-match-upgrade). Refresh dated planning and history reads after the upgrade. Existing grants keep their approved scope. See the [workout date decision](decisions/557-workout-dates.md).

#### Open-ended agent dates

Upgrade Agent Bridge 2.30 and contracts 2.47 together through the [local update](#updating-a-local-checkout) or [coordinated upgrade](#coordinated-upgrades-and-plugin-activation). Run `pnpm db:migrate` to record the composition, rebuild and restart the services, then reload browser tabs. Refresh the checkout CLI or download the instance CLI again before connecting. Older clients reject open dates. No SQL change or grant rewrite is required. After a new open-ended approval, rollback to older parsers requires the matching pre-upgrade backup. [Access decision](decisions/044-open-agent-dates.md)

### Historical review and annual planning commands

Dates are inclusive. A null `history.from` covers all earlier records and a null `planning.to` leaves future dates open. The approval day anchors these periods unless the private grant includes `planning.workoutDates`. In that case history advances through each local day within the approved dates. Use `pnpm agent context --from 2026-10-05 --to 2026-10-15 --out /secure/context.json` for one current workout snapshot in that range. [Workout dates](features/agent-training.md#workout-dates) Existing grants retain their old dates and do not gain history access. Future scheduled records are permitted. The browser captures the current resolved week boundary for the review.

```sh
pnpm agent connect --label "Training assistant"
# Choose Analyse for history alone, or Plan or Full coaching to include proposals.
pnpm agent history --out /secure/history-overview.json
pnpm agent history summary --from 2025-01-01 --to 2025-12-31 --out /secure/year.json
pnpm agent history summary --from 2025-10-01 --to 2025-10-31 --period week --out /secure/month.json
pnpm agent history records --category activities --sport running --from 2025-10-01 --to 2025-10-31 --out /secure/runs.json
pnpm agent history context --out /secure/current-context.json
# After history_changed: discard the previous analysis and explicitly begin again.
pnpm agent history --restart --out /secure/history-overview.json
```

`history` without a subcommand produces the default monthly summary over the approved range. The CLI discovers the permitted data and stores a private review sidecar beside its configured credential file (`agent.json.history-review.json` by default). The sidecar contains discovery metadata and an opaque review token, never the connection credential or detailed historical records. Later history commands reuse that review automatically, bound to the instance and credential fingerprint. Server authorization still runs on every request. Reconnecting cannot reuse another grant's review. Keep these files outside Git. Separate CLI configuration paths provide independent reviews.

With `--out`, summaries and records retrieve all pages sequentially by default, using bounded requests and an atomic protected output file. Without `--out`, a single response is printed. The agent handles exports; the owner only approves access. Start with monthly measurements and known/missing counts, then request weekly or individual-record evidence. Source references, unknown measurements, import coverage and planned/actual distinctions are preserved in every export.

Advanced explicit discovery, review files and individual pages remain available:

```sh
pnpm agent history discover --out /secure/history.json
pnpm agent history summary --review-file /secure/history.json --from 2021-10-31 --to 2026-10-31 --period month --all --out /secure/overview.json
pnpm agent history records --review-file /secure/history.json --category activities --sport running --from 2025-10-01 --to 2025-10-31 --page --limit 100 --out /secure/page-1.json
pnpm agent history records --after-file /secure/page-1.json --out /secure/page-2.json
```

Check that the approved categories and dates cover the query. `history discover` lists available categories/date bounds and supported filters. `history summary` defaults to calendar months; use `--period week` for drill-down. `history records` requires `--category activities|health|workouts|plans|notes|events|injuries|coverage`. Sport/subgroup filters apply only to activities/workouts; `--metric` requires health. Workouts expose counts of prescription parts; use `--record-id UUID --section steps|exercises` to page those parts. When discovery advertises `performedExercises`, use `--category workouts --record-id UUID --section performedExercises` with the performed date in the selected range. Page those results independently of the prescription. Core details are the default. Notes require the corresponding capability's notes permission.

All history commands accept `--review-file` to explicitly select source versions instead of the automatic review. `--page` opts into one-page output; `--after-file` also remains one-page by default. Existing `--all` commands still work. Existing scripts expecting a single page with `--out` must add `--page`. Summary/record pages default to 100 items, permit `--limit 1..200`, and never exceed 1 MiB. `--after-file` reads the previous response's exact query/token/cursor. `--all --out FILE` streams pages into a protected temporary file and replaces the destination only after successful completion. Changed records return `history_changed`: discard the prior review/results and restart with `--restart` without explicit review/cursor files. A stale cached review remains stale until that explicit restart; the CLI never silently retries with newer data. Explicit file workflows obtain a fresh discovery with `--restart`. The CLI does not silently mix versions or publish a partial export. Collection-wide invalidation can also occur after an unrelated import/edit. Current-profile context is not historical profile evidence. See the [summary semantics](features/agent-training.md#summary-semantics-and-evidence).

Read recent or long-term facts through `history` when granted; `context` contains records only within the separate proposal period, plus permitted current profile context. Keep its digest for proposal submission. History access never authorizes copying or editing a source outside proposal dates.

Before choosing or adapting upcoming training, read the approved recent weeks as well as planning context. For example, if these dates and relevant categories are shared:

```sh
pnpm agent history summary --from 2026-10-04 --to 2026-10-31 --period week --out /secure/recent-history.json
pnpm agent context --out /secure/planning-context.json
```

With the default proposal period starting today and recorded measurements ending today, planning `health` includes at most today and `healthWeeks` is empty. Future-only proposals contain no past measurements. If history is disabled, a category is excluded or earlier dates are outside approved access, explain the context gap and clarify only material questions under the coaching guidance; do not silently widen proposal dates or treat missing data as inactivity. History review tokens and planning context digests have distinct purposes.

Unchanged rescans, empty writes and operational timestamp updates do not invalidate history. Historical coverage uses stable `hasCompletedScan` evidence; live last-scan times remain in the owner's Garmin status and are omitted from new historical responses. A repeat scan in progress retains the prior completed coverage evidence; first scans, changed results/status or record corrections still require restart. See [the consistency decision](decisions/018-history-factual-invalidation.md).

For annual planning use the existing planning context/proposal commands above. One proposal supports 1,500 commands and 4 MiB; oversized requests fail with guidance. Submission does not change training. Review the complete proposal and explicitly apply it in Agent workspace. There is no CLI apply command.

The populated-year and complete-export benchmark uses a separate temporary database under the same guarded test server:

```sh
pnpm exec tsx scripts/benchmark-review.ts 30000 current
pnpm exec tsx scripts/benchmark-review.ts 100000 current --history-only
```

It adds 1,000 existing interval workouts and a plan to the five-year fixture, then measures a single 1,500-command proposal (500 creates, 500 moves/edits, 500 deletions), review, application and undo. History measurements include SQL discovery, first/next pages, selected-month details, complete sequential exports with cached and fresh selections, the full automatic discovery-plus-export workflow, a concurrent owner workout save, and actual activity/health/training read query plans with buffers. `--history-only` omits annual mutation measurements but still exercises the concurrent save. An optional lowercase report label distinguishes local runs; results stay under ignored `.runtime/review-performance/`. First calls and fresh grants are not cold-database-cache results. Warm page/review quantiles have only three samples; exports have two observations. Compare the same fixture and environment rather than treating local measurements as a production capacity guarantee.

To profile the smaller workload with the same instrumentation used by its recorded before/after comparison:

```sh
node --cpu-prof --cpu-prof-dir=.runtime/review-performance --import tsx scripts/benchmark-review.ts 30000 profiled
```

Create the ignored report directory first if it does not yet exist. Keep profiles and raw JSON outside Git.

The first fixture contains at least 30,000 representative records spanning five calendar years; the second adds explicitly synthetic activity stress records. Reports include actual counts, environment, first/warm timings, query counts/plans, response bytes, memory and annual proposal timings. Caches are not forcibly cleared; these are local measurements, not production-capacity guarantees.

### Disposable historical preview

After `pnpm build`, with the explicit loopback `_test` `TEST_DATABASE_URL` from Verification:

```sh
pnpm preview:history 3017
```

This creates a uniquely named synthetic database, seeds five-year history, a synthetic owner/profile, and a 1,500-command pending annual proposal, and starts the built web app and worker. Sign in using `AthletePanel-demo-only-2026`. Use `pnpm agent connect --url http://127.0.0.1:3017` to exercise ordinary browser approval with protected CLI credentials. Tokens are never printed. The seeded proposal is for reviewing the UI, not a training recommendation; no proposal is automatically applied.

The command ignores `.env` and ambient application/admin credentials. It saves its own configuration privately under `.runtime/history-preview/`, copies the built web artifact so later builds cannot overwrite it, and binds only loopback. Ctrl+C stops both processes and drops only the database created by that invocation. It does not reset an existing preview or personal database. Stop the prior preview before reusing its port. The PostgreSQL test server must remain running while the preview is in use.

### PR #70 pre-release migration boundary

The final feature adds four owning-plugin migrations: Activity Records/Training `003-history-reads.sql`, Athlete `004-history-reads.sql`, Garmin `005-history-reads.sql`. The 16 migrations already on main revision `09770bda9119a380982284726ad5364a4c5b13dd` remain byte-for-byte unchanged. The upgrade test lists those baseline files and verifies the upgrade preserves existing data; it stores no additional file fingerprints. Each new migration installs its final counter, transition triggers and indexes directly. Final versions are Athlete 1.3.0 and Training, Activity Records, Garmin and Agent bridge 2.1.0, with host API 1.3.0.

The owner explicitly authorized replacing intermediate, unreleased PR migrations and formats. Disposable databases created by earlier PR revisions must be recreated; they are not an upgrade source. This exception does not apply to deployed or main-era databases. Existing main grants, CLI credentials and legacy proposal digests/snapshots retain their meanings. New history records use category-specific fields and required completed-scan evidence; prior branch-only history exports need regeneration. Upgrade CLI, web, worker, manifests/composition and generated contracts together using the coordinated procedure. Rollback after new grant/snapshot data requires the matching pre-upgrade backup. No deployment is part of local verification.

## Verification

### Unit checks and build

Use a clean shell at the repository root with Node 22.13+ in the 22 line and pnpm 11.28.8. Leave owner settings and database URLs out of test shells. `pnpm check` includes unit tests. For just the unit suite run `pnpm test:unit`. Neither step needs guided setup.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
```

After password-policy changes, run `pnpm exec tsx scripts/benchmark-passwords.ts` to record synthetic single/concurrent-check latency and peak process memory; it reads no owner data and is not a timing-sensitive CI gate. Scrypt uses N=65536, r=8, p=2 and a 96 MiB allocation limit, with two concurrent login checks per web process. Legacy hashes upgrade on successful login. The coordinated migration/permission-refresh procedure installs the restricted upgrade function; previous artifacts require matched-backup rollback after a hash upgrade.

### Local PR preflight

After `pnpm install --frozen-lockfile`, stage the files you intend to publish and run `pnpm pr:preflight` from the repository root. Run it again after committing. Use a trusted checkout and a clean shell. No database or provider credentials are needed. The command runs repository code and creates temporary copies with offline, frozen installs, so keep the local pnpm store available. It leaves the working tree, index, history and Git settings alone.

The [publication scanner](../scripts/publication-check.py) checks HEAD and both email fields of every reachable commit. It also checks the exact index when changes are staged. Each scan uses its own snapshot’s scanner, dependencies and private-file rules. Preflight stops on tracked symlinks or submodules to avoid following links outside the snapshot. Staged content has no author or committer yet. Unstaged and untracked files are excluded. The command checks generated registries, contract reference, skill adapters and import boundaries on each changed snapshot, including both HEAD and the index for a mixed branch. A clean checkout still checks HEAD.

The default comparison uses the merge base with local `origin/main`. For a stack, pass `--base origin/parent-branch`. The [short unit list](../scripts/pr-preflight.py) covers contracts and host consumers plus known plugin groups and direct references. Shared contracts, public plugin entries, unknown changes or a missing base select all unit tests. Use `pnpm pr:preflight --full` for `pnpm check` on each snapshot. Integration, build, browser tests, manual media review, history scanning and all CI gates still apply.

For example, one clean run of `pnpm pr:preflight` on macOS with a warm store checked 1,604 committed files and seven unit files in 16 seconds. The same checkout took 84 seconds with `--full`. Mixed changes can require two runs of the checks. Timings depend on the machine and cache.

Preflight suppresses subprocess output to avoid exposing private values. Reproduce the failed step locally with the printed command using the same files. Inspect identity findings with `python3 scripts/publication-check.py --ref HEAD` and coordinate any history correction with a maintainer. For staged findings, remove private content, review `git diff --cached` locally and restage only intended files. For drift, review the sources and run `pnpm generate`, then inspect and stage the expected output. Use `pnpm boundaries:check` or `pnpm test:unit` for detailed diagnostics.

### Disposable database and integration tests

Install **PostgreSQL 17 client tools** on the host. Check `pg_dump --version` and `pg_restore --version`. If needed, point `PG_BIN_DIR` at their version 17 directory and add it to `PATH` for `createdb`. Use the disposable [test Compose service](../compose.test.yml) with its own privileged test role. The suites manage roles and databases. The operations suite creates and drops uniquely named databases to exercise encrypted backup and restore with real `pg_dump` and `pg_restore`. Never give this role access to personal storage.

```sh
pnpm test:db:start
export TEST_DATABASE_URL=postgres://athlete_panel_test:synthetic-test-only@127.0.0.1:55439/athlete_panel_test
pnpm check
pnpm test:integration
pnpm build
```

The service uses temporary storage. Keep it running for browser checks. Run `pnpm test:db:stop` when finished. Stop and recreate this disposable service for a fresh browser run.

### Guided setup rehearsal

After installing dependencies, use Python 3, Docker Compose, the PostgreSQL tools and cached pnpm dependencies. Run `python3 scripts/rehearse-local.py` for a disposable checkout with a unique project and ports. It never loads your `.env`. On a **disposable Docker host** with no local installation and port 55440 free, CI runs `python3 scripts/rehearse-local.py --fresh` to exercise port conflict and initial configuration through the actual CLI. Both modes check cancellation, resume, first sign-in, save, restart and upgrade safeguards.

### Isolated browser checks

Use the production build above, a fresh test service and free loopback port 3000. In a dedicated shell run the following from the repository root. Stop on any error, including an existing database. These values are exclusively for disposable synthetic fixtures.

```sh
(
  set -eu
  # Migrations prefer ADMIN_DATABASE_URL when set. Keep the entire run on test storage.
  unset ADMIN_DATABASE_URL APP_DATABASE_PASSWORD APP_DATABASE_ROLE ATHLETE_PANEL_INSTANCE_PATH
  unset ATHLETE_PANEL_DEMO ATHLETE_PANEL_PUBLIC_DEMO E2E_PUBLIC_DEMO DEMO_PASSWORD
  pnpm exec playwright install chromium webkit
  export DATABASE_URL=postgres://athlete_panel_test:synthetic-test-only@127.0.0.1:55439/athlete_panel_ui_test
  export E2E_DATABASE_URL="$DATABASE_URL" E2E_PASSWORD=AthletePanel-demo-only-2026
  export ATHLETE_PANEL_E2E=true COOKIE_SECURE=false
  export ENCRYPTION_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=
  export APP_ORIGIN=http://127.0.0.1:3000 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000
  PGPASSWORD=synthetic-test-only createdb -h 127.0.0.1 -p 55439 -U athlete_panel_test athlete_panel_ui_test
  APP_DATABASE_PASSWORD=$(openssl rand -hex 32) pnpm db:migrate
  pnpm exec tsx tests/support/seed-browser-providers.ts
  ATHLETE_PANEL_DEMO=true pnpm demo:seed
  node --import tsx scripts/plugin-manager.ts run &
  manager=$!
  web=apps/web/.next/standalone/apps/web
  mkdir -p "$web/.next/static" "$web/public"
  cp -R apps/web/.next/static/. "$web/.next/static/"
  cp -R apps/web/public/. "$web/public/"
  HOSTNAME=127.0.0.1 PORT=3000 node "$web/server.js" &
  server=$!
  trap 'kill "$server" "$manager" 2>/dev/null || true' EXIT
  curl --retry 10 --retry-connrefused --retry-delay 1 --fail --silent "$APP_ORIGIN/api/health"
  pnpm test:e2e --project=desktop --project=mobile --project=offline-iphone
)
```

The browser fixture explicitly enables Garmin and Apple Health for connection tests. The managed integration suite uses the remaining providers. For a fresh onboarding rehearsal omit the provider fixture. For the public demo matrix repeat the subshell with `athlete_panel_demo_ui_test` in both `createdb` and the URL, and port 3001 in both origins and `PORT`. Before migration export `ATHLETE_PANEL_DEMO=true ATHLETE_PANEL_PUBLIC_DEMO=true`. Skip the manager and remove `"$manager"` from the cleanup command for this demo. Replace the last Playwright command with the following.

```sh
E2E_PUBLIC_DEMO=true pnpm test:e2e tests/e2e/workspace.spec.ts --project=desktop --project=mobile --grep 'create, edit, log completion|public demo'
```

The offline iPhone project exercises the saved calendar in mobile WebKit. Playwright requires an explicit loopback `PLAYWRIGHT_BASE_URL` and checks readiness for isolated synthetic storage before mutations. `ATHLETE_PANEL_E2E=true` leaves authentication and permissions intact. Keep `E2E_DATABASE_URL` identical to the browser server’s loopback `_test` database. Onboarding resets synthetic setup, profile and connection fixtures there. Review desktop and mobile layouts, keyboard use, both themes and failure states alongside the assertions. [CI sequence](../.github/workflows/verify.yml)

#### Browser shard benchmarks

Full PR checks and pushes to main use `balanced-8` (eight balanced Playwright shards per device), which halves the slowest browser job without dropping a single test. Release tags always use four native shards, including manual tag runs. The [Verify application workflow](../.github/workflows/verify.yml) selects both the matrix and planner in **Select browser shards**. Only branch dispatches honor the manual `browser_strategy` choice.

| Choice | Desktop and mobile, each | Expected default report |
| --- | --- | --- |
| `current` | Four native shards | `current`, 1/4 through 4/4 |
| `balanced` | Four balanced shards | `balanced`, 1/4 through 4/4 |
| `balanced-5` | Five balanced shards | `balanced`, 1/5 through 5/5 |
| `balanced-8` | Eight balanced shards | `balanced`, 1/8 through 8/8 |

Each job has its own synthetic service, one worker and the usual failure traces. Shard one also runs the public demo on separate storage for each device. The two omitted-plugin jobs and offline iPhone run individually. All these special runs use native 1/1.

Run `pnpm exec tsx scripts/browser-shards.ts check` without a server to compare real collected test IDs for all splits, the offline iPhone project and each special composition. To replay a job, use the [isolated browser setup](#isolated-browser-checks) and replace its final command with `pnpm exec tsx scripts/browser-shards.ts mobile default 2/4 balanced`. Substitute `desktop`, the desired shard (including `2/5` for five jobs) or `current` as needed. Use fresh storage for each run. Set `CI=true` to match the workflow's one visible retry.

The [planner](../scripts/lib/browser-shards.ts) schedules whole files longest first, reserving the measured demo time on shard one. New or renamed files use the middle known cost of the live files. Deleted files are ignored. Missing or invalid [history](../scripts/browser-timings.json), including a missing device or empty timing map, disables balancing. A device with no matching files or an empty planned shard also falls back. Expect a warning and `current` in the report. The selected shard count stays fixed, so an eight-way run falls back to native eight: a stale history costs balance, never coverage. To change the split for PRs and main, set `ORDINARY` in **Select browser shards** to another choice in the table, then check every default shard on the resulting PR.

To refresh, download the seven-day `browser-timings-*` artifacts for several successful, comparable runs. Check each run's commit, strategy and complete shard set. For each device and default file, sum passed attempt durations in milliseconds per run, excluding skipped tests and failed attempts. Store the rounded median of positive samples in `projects.<device>.files`. Set `demoMs` to the median duration of the entire public demo workflow step, including startup, and update `runs` with the source run IDs. Review the diff, rerun the ID check and benchmark before changing defaults.

For a five-pair comparison, dispatch **Verify application** on one pinned branch revision with `current` then `balanced-5`. Alternate the order each pair. Finish each run before starting the next, including any failures. Confirm the SHA, resolved job names, per-device strategy and shard numbers in the timing artifacts. Compare the first-attempt IDs and skips per project and composition. Count retries and first failures per non-skipped first attempt, including recovered failures. Investigate missing reports and fallback separately.

From the jobs API, record the longest browser duration, longest browser queue (creation to start), time from workflow creation to the last browser finish, last job and total workflow wall time. Sum active job seconds for runner consumption, excluding queues. Setup and Playwright timing overlap. Compare paired changes, medians and nearest-rank p90 (maximum for five runs). After rollout track the same metrics for the next 30 comparable full PR runs. Investigate queue growth, retries or coverage drift. Revisit the split if median browser gains fall below 20%, workflow gains below 10% or median runner minutes grow by more than 5%.

#### Investigating a browser failure

Each browser job lists failed attempts and retries first. Expand **All attempts** for the test IDs and durations. Download **Attempt data** within seven days. Each composition has a JSON file mapping IDs to test files. On the first default desktop or mobile shard, check for `public-demo.json` as well as `default.json`. If the demo failed without a report, inspect its migration, provider setup and server startup logs. The [reporter](../scripts/playwright-timings.ts) records scheduling data and a failure category without titles, error text or fixture values. The linked report and traces retain the first failure even when a retry passes. Recovered runs keep those diagnostics for seven days. Failing runs keep the repository retention period.

1. In a disposable checkout of the recorded commit (the tested merge commit for a PR), follow [isolated browser checks](#isolated-browser-checks) with fresh storage. Use the same composition, provider seed and demo seed as the job. The demo creates fresh IDs and date-relative records. For an omitted-plugin run rebuild with the [workflow's composition and flags](../.github/workflows/verify.yml). For public demo use the separate demo database and server.
2. Replay the [original shard](#browser-shard-benchmarks). To isolate a failure, look up its ID with `pnpm test:e2e --project=mobile --list --reporter=json` and use the matching spec and line, for example `pnpm test:e2e tests/e2e/onboarding.spec.ts:409 --project=mobile --repeat-each=10 --retries=0`. Then repeat the file without the line selector. Compare both applicable projects and keep one worker per database.
3. Group first failures by project, composition, test ID and category. Count non-skipped first attempts as the denominator and report how many failures later passed on the same invocation. An assertion identifies a failing expectation. Check both traces and compare a clean base with the proposed revision. Report a repeatable application regression with its commit, reproduction and exact failed behavior. Only change a fixture after reproducing the ordering or state problem, and keep a negative control.
4. Provider setup errors occur before the tests. Confirm the synthetic database and migrations first. An interrupted worker or job may have no complete report. Review the workflow logs for runner loss or cancellation. Unexplained failures and timeouts stay unclassified. Preserve the single CI retry and investigate before rerunning.

### Visual review

Every PR that changes the interface needs screenshots of the running application, whoever authored it. For a major feature (a new screen or substantially changed workflow), first share synthetic desktop and phone mockups in an issue or design PR and get them reviewed. Link that discussion in the implementation review file. Every new page needs a major review with its own matching after path.

Run `pnpm ui:check origin/main HEAD` after committing the change to see missing recipes. For a stacked PR, use its own base branch. Backend, documentation and test changes with no visible effect require no gallery. Add a recipe explicitly if a server change affects the rendered interface.

1. Choose representative workflows using [Review scope](#review-scope). Commit only the small capture instructions under `docs/images/<slug>/`. Use a new lowercase slug per review. The example below is `ui-review.json` for an existing calendar. For interactive changes, also commit [ui-comparisons.json](#comparing-interactions-and-empty-states).
2. Follow [Isolated browser checks](#isolated-browser-checks) on the merge base and proposed commit with matching synthetic fixtures and separate disposable databases. Enable any relevant optional plugin. From the proposed checkout, point `PLAYWRIGHT_BASE_URL` and `E2E_PASSWORD` at each build in turn. Use a selector that identifies the **finished** state on both desktop and mobile.
3. Inspect each image under `.runtime/ui-review/<head>/docs/images/<slug>/` for layout, relevance and private information. The capture tool checks the committed recipe and isolated loopback server. The checker refuses generated PR screenshots added to Git. Keep permanent documentation images in their existing locations.
4. Push the branch, open the PR with the template markers and publish the checked gallery. An initial missing-evidence check can fail until the PR description is updated. Repeat capture and publication after pushing a new head.

```json
{
  "synthetic": true,
  "change": "existing",
  "interactive": false,
  "major": false,
  "before": { "path": "/calendar", "ready": "h1" },
  "after": { "path": "/calendar", "ready": "h1" }
}
```

```sh
# Point PLAYWRIGHT_BASE_URL at the base build for this command.
pnpm ui:capture docs/images/calendar-layout/ui-review.json before
# Switch PLAYWRIGHT_BASE_URL to the proposed build for this command.
pnpm ui:capture docs/images/calendar-layout/ui-review.json after
# Check locally, then preview and publish to the open PR using its actual number.
pnpm ui:check origin/main HEAD
pnpm ui:publish 123 --dry-run
pnpm ui:publish 123
# Optional for a race PR with two main workflows. Use actual folder names.
pnpm ui:publish 123 --focus race-history,agent-review
```

#### Review scope

Capture the directly changed screen, dialog and relevant states. For instance, a change to the race picker needs the race workflow. Calendar also needs its own review when its control changes. For a control contributed by a plugin, include its host page as well as the plugin page. A Garmin onboarding change, for example, needs both Settings and Garmin. The check follows the registered component and its local dependencies on both builds. If it cannot resolve the registration, the associated host remains required. A shared import alone can reach many unrelated pages.

The check traces runtime imports and plugin contributions in both committed trees. It keeps directly owned routes, route registration or removal, and narrow changes affecting up to two screens mandatory. A dependency shared by three or more existing screens needs one representative consumer. Global styles and layout require two distinct examples where available. Direct reviews can satisfy these requirements. Inspect other affected states and include additional examples when they show a distinct change. Reviewers assess whether the examples are representative.

| Change | Required views |
| --- | --- |
| New page | Set `change` to `new` and capture `after`. |
| Existing page, including a new component | Set `change` to `existing`. Include `before` and `after` on the same route in one review. Queries and fragments may differ. |
| Removed or renamed page | Capture `before` on the old path and `after` on the replacement or a surviving page. A new replacement path also needs its major review. |
| New or changed interaction | Set `interactive` to true and add `interaction` and `empty` scenes. Declare their comparisons in `ui-comparisons.json` alongside the review. |
| Major feature | Set `major` to true and add `mockup` with the full GitHub issue, PR or review comment URL in this repository. |

Each scene opens its relative `path` in a fresh browser context, clicks the optional `click` array of Playwright selectors in order, then waits for the `ready` selector. For example, use `"click": ["button:has-text('Add a race')"]` and `"ready": "[role=dialog]"` on the races page. For flows requiring additional setup, use the existing synthetic browser fixtures and Playwright tests to produce the same PNGs. Each state needs `<state>-<desktop|mobile>-<light|dark>.png` at 1440 × 1000 and 390 × 844 CSS pixels respectively. Capture PNGs at CSS scale. Taller pages are supported up to eight megapixels and 8 MiB per file.

#### Comparing interactions and empty states

For each `interaction` or `empty` scene, put a matching key in `ui-comparisons.json`. This file keeps the base instructions separate so earlier capture tools can still read `ui-review.json`. Here the existing dialog used a different button on the base build and the empty state did not change.

```json
{
  "interaction": {
    "path": "/races?history=1",
    "click": ["button:text-is('Add route') >> nth=0"],
    "ready": "[role=dialog]"
  },
  "empty": "unchanged"
}
```

| What existed on the base build | Value in the comparison file | Gallery |
| --- | --- | --- |
| The same steps open the previous version | `"same"` | Compare the two builds using the same selectors. |
| The steps or controls changed | A base scene with `path`, optional `click` and `ready` | Compare the equivalent states. Use the same synthetic example. |
| The action or empty state is new | `"new"` | Show the proposed view alone under **New feature**. |
| An empty state has the same design and behavior | `"unchanged"` for `empty` only | Check its proposed captures and leave them out of the gallery. |

Run the before command for every comparison, even if the primary page is new. It produces `before-interaction-…` and `before-empty-…` PNGs where required. If every scene is new, run only the after command. It still captures every declared interaction and empty state. A renamed button, a relocated action or a new control inside an existing dialog needs a comparison of the existing workflow. Reserve `"new"` for a state the reviewer could not reach before. Reviewers verify these choices against the base build.

#### Compact screenshot review

Check both themes on desktop and phone locally. Each comparison uses decoded pixels and treats changed heights as layout changes. The gallery shows one theme per device for the main screen and a representative example per supplemental state. Inspect warnings below 0.5% changed pixels for meaningful labels or controls. Use `--focus` to select one or two workflow folders in order and include even small changes. Automatic selection prioritizes major, new and interactive workflows. Exact pairs drop out. When the entire selection is identical, a single labeled example represents both builds.

Up to six images appear initially. Other examples of the selected workflows are folded. The checklist covers every declared local capture, including those omitted from the preview. Only selected images are uploaded. There is no remote archive of omitted images.

#### Publishing and verification

Use an authenticated [GitHub CLI with attachment support](https://docs.github.com/en/github-cli/github-cli/attaching-files-with-github-cli) and push access to the target repository. Check that `gh pr edit --help` lists `--attach`. Fetch the PR base locally before publishing. The command replaces only the block between `<!-- athlete-panel-ui -->` and `<!-- /athlete-panel-ui -->`. For an older description, surround its existing Visual review section with these markers first. If upload fails, inspect the live PR for a partial edit before retrying. Keep discussion and verification notes outside this block. Images in this public repository are public.

[Review screenshots](../.github/workflows/ui-evidence.yml) runs on every PR update, including description edits. A read-only step fetches the open PR and GitHub’s rendered image sources before checkout. The checker matches the PR number, head and base branch and tip to the event, even when it reports no UI changes. For a UI change it reconstructs the gallery from committed instructions and the local comparison summary, checks the receipt against the head and Git merge base, and downloads each rendered image without the workflow token. Missing, stale, hidden or substituted attachments fail the check. The author supplies the receipt. Reviewers still check the product states, synthetic data and major design review links.

A new edit supersedes screenshot validation for the same PR. The final `ui-evidence` job uses a fresh runner to confirm that the PR state, commits, target branch and description still match. If it reports a race, check the newest run. If a base change left no applicable run, refresh the PR against the target and republish. After activation, correcting the gallery alone can recover `ui-evidence` on the same head. A new commit, retarget, readiness transition, reopening or ambiguous edit still runs full verification.

A description edit still creates a Verify application run. All three required code checks must report in GitHub’s latest check suite. For an eligible edit, one read-only runner looks up the latest earlier PR run on this head and confirms the event-time target branch and base commit. It waits with bounded backoff if verification is running. It requires successful code, publication scan and gate jobs from the same run attempt, and a successful container build only when this event verifies the [container tier](#container-tier). An ordinary pull request defers that tier, so its runs stay reusable. Labelling a deferred pull request `verify-containers` starts a full run instead of reusing a run that skipped the tier. The three gates report against that evidence. An earlier edit can never serve as the proof. The wait costs one runner for up to 75 minutes, plus the short gate jobs, instead of restarting the test matrix.

If the base has advanced or the history cannot establish a matching full run, the edit triggers full verification. Failed or cancelled checks, API failures and changes to the PR during validation block reuse. Inspect the `route` log for the source run and refresh against the current target if necessary. Re-running **all jobs** on the edit runs full verification.

#### Enforcing screenshot checks

1. Keep the existing GitHub Actions checks `verify`, `publication-security` and `container-installation` required. Run the new workflow alongside them. Until the new rule is active on the target branch, [Verify application](../.github/workflows/verify.yml) still checks screenshots under `verify`. This also applies when branch rules cannot be read. In this mode only title or description edits on changes confined to workflows, scripts, tests and Markdown documentation can bypass full CI.
2. After seeing a successful `ui-evidence` run, a repository administrator must **add** `ui-evidence` from **GitHub Actions** (app ID `15368`) to required status checks in the active `main` ruleset. Retain all three existing requirements. Verify that the effective rules list the new context and source. Apply the same rule to other protected targets that should use independent validation. Refresh open PRs with a new full run so they have all four results.
3. Edit a description during a full run. Confirm that the same full run continues. The edit should start Review screenshots. Verify application should run only `route`, `verify`, `publication-security` and `container-installation`. Confirm that all three gates pass in the latest suite and GitHub recognizes them on the PR. Check that the latest `ui-evidence` is required. Review a corrected gallery on the same head before relying on the switch.
4. To roll back, first restore the in-`verify` check on all PR updates and disable the routing shortcut while keeping Review screenshots and all four requirements. Verify that a missing gallery fails `verify` and a correction recovers it. Refresh open PRs. Only then may an administrator remove the `ui-evidence` requirement and retire the extra workflow.

### Additional operational checks

Build and unit success do not establish Docker deployment, HTTPS, off-host durability, Garmin account permissions or visual correctness. CI runs the packaging and installation rehearsals on `main`, on release tags and on a pull request labelled `verify-containers`; see the [container tier](#container-tier).

After building the production image, exercise worker process reaping with:

```sh
python3 scripts/rehearse-worker-health.py --image athlete-panel:release-check --report .runtime/worker-health-results.json
```

This runs the unchanged packaged health-check command through Docker's health-check scheduler, with 20 successful, 20 failed and 20 timed-out probes. An idle Node parent and synthetic PostgreSQL views provide deterministic heartbeat states without provider jobs or owner data. Only the fixture's probe interval/timeout/startup grace/retries are shortened; its PID limit is 256. Tests inspect zombies and cgroup task counts and compare six successful probes without init to diagnose the subprocess chain. Each run owns an internal network and temporary database with no published ports, and removes its containers/storage afterward. The release container rehearsal runs this check in CI. It is a bounded regression test, not a production soak test.

Garmin routine tests use injectable transport and synthetic fixtures. An owner-account smoke check is a separate authorized step: configure the Personal API key and timezone in the app; health-history bounds are selected internally; check recent data, historical coverage/progress, retry after interruption, daily metric availability and a provider correction without duplicating records. Never paste API keys or real provider payloads into test fixtures or logs.

## Private-server installation

Use this path for a **new Linux AMD64 (x86-64) server** with persistent storage, Python 3.10+, and Docker Engine with Compose v2 and Buildx. Run it as a user who can run Docker. Point your domain at the server and allow inbound TCP ports 80 and 443 for Caddy. The bundle selects the tested image from GHCR. The server does not need Node, pnpm or a source checkout. If you already have a managed installation, follow the [upgrade guide](#coordinated-upgrades-and-plugin-activation).

### Download the release bundle

Open the [latest stable GitHub release](https://github.com/bidulelabs/athlete-panel/releases/latest). Under **Assets**, choose `athlete-panel-deploy.tgz` and `athlete-panel-deploy.tgz.sha256`. GitHub's source archives are for developers. To download both deployment files for the latest stable release directly on the server, run these commands in a new empty directory. For a particular version, download the two assets from that version's release page.

```sh
release_url="https://github.com/bidulelabs/athlete-panel/releases/latest/download"
curl -fLO "$release_url/athlete-panel-deploy.tgz" &&
  curl -fLO "$release_url/athlete-panel-deploy.tgz.sha256"
```

### Verify the bundle

From the directory containing both files, verify the checksum before extracting. A successful check prints `athlete-panel-deploy.tgz: OK`. If it fails, download both files again from the same release.

```sh
sha256sum -c athlete-panel-deploy.tgz.sha256 && tar -xzf athlete-panel-deploy.tgz
```

### Install and sign in

Run the following command from the directory containing `release.json`, replacing `training.example.com` with your domain. This example keeps encrypted backups on the server. To keep backups on a separate machine, mount the remote storage first and use the remote-mode command below instead.

```sh
python3 scripts/hosted.py install --domain training.example.com --backup-directory "$HOME/athlete-panel-backups"
```

Use a private terminal and copy the one-time setup code when it appears. The installer pulls the pinned image, generates credentials, starts PostgreSQL, web, worker and Caddy, and waits for HTTPS, worker readiness and the first verified backup. When it finishes, open your domain over HTTPS. Paste the code within 24 hours and choose a password. Older images that prompt for a password in the terminal still use that password for sign-in. Create a workout, reload the calendar and confirm the workout is still there. You can do this without a Garmin key or an AI connection.

Use `--backup-mode local` to state the default explicitly. The directory must belong to the controller account, be private (0700), and be separate from the controller state directory. Choose a destination outside source checkouts. Existing directories, keys and archives are never reset or made private automatically. For off-server storage, mount a dedicated destination first, then install with:

```sh
python3 scripts/hosted.py install --domain training.example.com --backup-mode remote --backup-directory /mnt/offsite/athlete-panel
```

Remote mode registers the mount fingerprint and storage marker. An absent/changed mount, policy or marker blocks operations; it never becomes local storage. The selected mode and path persist in `installation.json` across upgrades, resume, recovery and restore tests. Older controller records without a mode remain remote. There is no automatic mode conversion, and `reconcile` cannot change it.

Private operator state lives in `~/.local/share/athlete-panel/hosted` with mode 0700 and private files. Use `--state /absolute/private/directory` **before** the subcommand to choose another location, consistently for all commands. State contains generated `.env`, `.secrets`, the installed image/database identity, private rendered Compose configuration and operation checkpoints. It is separate from source checkouts; the controller never reads the checkout's `.env`. Keep the state directory outside the repository and backup destination.

Save a separate protected recovery kit containing `.env`, `.secrets/backup-key`, `installation.json` and `.secrets/backup-storage.json` when using remote mode. Keep this kit in a password manager or independently encrypted private store, separate from `.fgr` archives and independently recoverable after losing the VPS. It contains credentials. Keep pending `operation.json` too when preserving an interrupted operation. The controller cannot replace lost encryption keys. Local archives alone do not survive loss of the server; arrange an independent protected copy if that recovery guarantee is needed.

Repeating install never resets an installed owner or regenerates existing secrets. After interruption:

```sh
python3 scripts/hosted.py status
python3 scripts/hosted.py resume
```

A missing configuration with existing database storage fails closed. Setup does not adopt an existing manually deployed Compose project or a local `pnpm run setup` database. Those installations retain the advanced procedures below until deliberately transferred; running this installer is not a migration of their data.

If readiness fails, inspect the relevant service, correct DNS/firewall/port/storage problems and resume:

```sh
python3 scripts/hosted.py logs --service caddy
python3 scripts/hosted.py logs --service worker
python3 scripts/hosted.py logs --service backup
```

Pull, metadata and build failures occur before the upgrade maintenance window; details are retained in the private state directory’s `build.log`. A failed setup/upgrade never reports success merely because containers started. Public certificate issuance and renewal, remote retention and physical-server recovery must still be rehearsed on the intended infrastructure.

### Advanced manual Compose installations

Existing manual deployments may continue using their protected `.env` and the checked-in Compose file. `pnpm configure:hosted` remains a configuration-only tool for fresh manual deployments; it does not start services or establish remote-storage protection. Its secrets are created exclusively and never overwrite an existing `.env` or backup key. This path requires host Node/pnpm for that generator. The managed controller above supplies those tools through its image instead.

For a fresh manual install, run the generator as the non-root account that owns the private backup destination. It writes that account’s numeric UID and primary GID to `.env` and creates its backup key with mode 0600. Keep the dedicated destination mode 0700 and writable by that account on the storage host. When using the shipped ingress, check that the Caddyfile contains only the supplied non-secret configuration and run `chmod 0644 ./Caddyfile` inside the private release directory. Keep `.env` and the backup key at 0600.

```sh
docker compose --profile backup config --quiet
docker compose build web
docker compose up -d --wait db
docker compose run --rm --no-deps admin pnpm db:migrate
docker compose run --rm --no-deps -T admin pnpm run owner bootstrap --password-stdin < /secure/owner-password.txt
docker compose up -d --wait web worker manager caddy
docker compose --profile backup run --rm --no-deps backup pnpm backup
# Substitute the exact /backups/... path printed by the preceding command.
docker compose --profile tools run --rm --no-deps recovery pnpm backup:verify /backups/recorded-archive.fgr
# Start scheduled backups only after the first archive verifies successfully.
docker compose --profile backup up -d backup
```

To create your password in the browser, replace the bootstrap command with `docker compose run --rm --no-deps admin pnpm run owner setup` in a private terminal. If you use a temporary password file instead, keep it mode 0600 and remove it after bootstrap. The image contains web/worker builds, source for matched backups, runtime dependencies and PostgreSQL 17 client tools. Manual backups without a registered storage policy remain explicitly labelled as having unverified off-host protection.

#### Moving manual backups to a non-root service account

Before replacing a manual Compose release that ran backups as root, [create and verify a final archive with the installed image](#backup-policy-and-monitoring). Record its basename, stop the old backup scheduler, and retain the old image, Compose configuration, keys and an independent copy of the archive until the candidate can authenticate it.

1. Choose a non-root host account for both backup and recovery. Set its numeric `BACKUP_UID` and `BACKUP_GID` in the candidate’s protected `.env` (defaults are both 1000). Use the same backup destination, backup key and application encryption key as the installed release. Resolve relative bind paths against the candidate Compose directory so they still point to the existing files.
2. On the storage host, give that account ownership of the dedicated backup directory, its retained archives and the separate backup key. Keep the directory mode 0700 and the files mode 0600. The Linux example below uses UID and GID 1000. Replace both numbers and paths with the actual values. On network storage, apply equivalent ownership on the storage server if required.

   ```sh
   backup_dir=/absolute/path/to/this-installations-backups
   key_file=/absolute/path/to/this-installations-backup-key
   sudo chown 1000:1000 "$backup_dir" "$key_file"
   sudo chmod 0700 "$backup_dir"
   sudo chmod 0600 "$key_file"
   sudo find "$backup_dir" -maxdepth 1 -type f -name '*.fgr' -exec chown 1000:1000 {} +
   sudo find "$backup_dir" -maxdepth 1 -type f -name '*.fgr' -exec chmod 0600 {} +
   ```

3. From the candidate checkout with its image built or pulled, verify the recorded **pre-upgrade** archive using the candidate recovery service. Substitute its exact basename. This checks both keys and does not restore a database.

   ```sh
   docker compose run --rm --no-deps recovery pnpm backup:verify /backups/recorded-archive.fgr
   ```

   If verification fails, stop before migrating or retiring the old setup. Check the bind paths, numeric ownership, retained keys and archive. Use the same service account for the [restore output directory](#advanced-manual-restore-and-owner-recovery).

### Workout files upgrade

Full library access uses Training 2.45.0, Agent Bridge 2.44.0 and Contracts 2.62.0. Follow the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation) with a fresh verified backup. Rebuild, run `pnpm db:migrate` to refresh plugin versions, restart web and worker together and refresh the standalone CLI. This change adds no SQL migration. Older binaries may reject the new grant and proposal fields. Restore the matching build and pre-upgrade backup if a rollback is necessary.

For installations predating file storage, run `pnpm db:migrate` during maintenance to apply Training migration `004-workout-files.sql` and, when Agent Bridge is enabled, `007-proposal-files.sql`. Those migrations originally shipped with Training 2.39.0, Calendar 2.11.0 and Agent Bridge 2.37.0. The migrations add three Training tables and one temporary upload store in Agent Bridge. There is no media directory to mount. For rollback, restore the matching backup and previous application build together.

Install the pinned packages, rebuild web and worker together and serve the generated public reader, `sw.js` and `workout-pdf-worker.mjs` from the web origin. The PDF worker must be served as JavaScript. Use the matching Contracts 2.55.0 and refresh the standalone CLI from the upgraded instance. Old connections keep their existing permissions. To enable [agent attachments](ai-agents.md#workout-attachments), approve a fresh connection. Check free space for database growth, encrypted backups and restore staging.

The packaged proxy and web CSP allow `blob:` for images. Add it to `img-src` in any extra proxy policy. Keep authentication in front of download URLs and bypass shared caches for private API routes. Allow a request body of at least 20 MiB plus 16 KiB multipart overhead. Open Calendar online once on each device after upgrading. Check **Offline details** before relying on a download. [Workout files](features/workout-files.md)

### Content security policy and the optional race base map

The shipped `Caddyfile` sends `Referrer-Policy same-origin` and a `Content-Security-Policy` whose `img-src` is `'self' blob: https://data.geopf.fr`. Race analysis can draw the course route over the Plan IGN v2 map. The owner turns it on per browser from the route figure and it is off by default (see [race analysis](features/race-analysis.md)). While it is on, that browser loads map tiles from `data.geopf.fr`, so IGN sees the browser's IP address, its user agent and the tile coordinates, which show the area of the course. With the shipped `Referrer-Policy` the browser sends no `Referer`, so the address of your server is not disclosed. With the map off, no request goes to that host.

- Hosted installations: the coordinated upgrade writes the new `Caddyfile` like any other ingress change. Nothing else is needed.
- An installation with its own ingress (`--ingress external`) or an edited `Caddyfile` must add `https://data.geopf.fr` to the `img-src` of its policy and keep `Referrer-Policy` at `same-origin` or stricter. Without the `img-src` entry the browser blocks the tiles: the route figure says no map could be loaded and the route itself is unaffected. A more permissive `Referrer-Policy` sends the address of your server to IGN.
- For the optional race weather forecast, the policy's `connect-src` is `'self' https://api.open-meteo.com`. The owner turns the forecast on per browser from the Pacing tab and it is off by default (see [cycling race pacing](features/cycling-race-pacing.md) and [ADR 071](decisions/071-race-weather-forecast.md)). While it is on, that browser requests the forecast from `api.open-meteo.com`, so the provider sees the browser's IP address, its user agent and one point of the course rounded to about a kilometre. The server of the instance never makes that request. An installation with its own ingress or an edited `Caddyfile` must add that `connect-src` source; without it the browser blocks the request, the Pacing tab says no forecast could be read and the still-air plan is unaffected. For another provider, update the host, query and parsing in `forecast-source.ts` and add its origin to `connect-src` in the [application CSP](../apps/web/next.config.ts) and in the shipped Caddyfile. Use a provider that requires no private key in browser requests.
- For a custom tile provider, update the tile URL, layers and attribution in `base-map.ts`. Add the tile origin to `img-src` in the [application CSP](../apps/web/next.config.ts) and in the shipped Caddyfile or any additional CSP sent by your proxy. Browsers enforce every policy they receive. Rebuild and restart the web application and reload the ingress configuration, then verify tile loading and the referrer policy. Use a provider that requires no private key in browser requests.

## Adopting an existing Compose installation

Use this only for the [supported matrix](features/hosted-operations.md#initial-support-matrix). Read the release's controller guidance before changing controller versions; finish an existing operation with its original controller. Existing managed installations do not need adoption; their reserved `athlete-panel-hosted-*` project names require the original controller state and cannot be adopted into a second state directory. A local host-process setup is not a production Compose installation and cannot be adopted this way.

Requirements: Linux, Python 3.10+, Docker Compose v2 (plus Buildx for registry image verification), access through an explicit local Unix Docker context, a working HTTPS installation, private file-backed credentials, backup/recovery containers explicitly using the controller account UID, and an existing backup bind directory. Local directories must be private (0700, controller-owned); remote storage must already have its registered mount/policy. Preview explicitly reports the mode. Adoption does not create a remote policy, start a scheduler, change retention or downgrade remote protection. Fix reported prerequisites using the existing manual operations procedure first; retain the old installation until the preview passes. Keep external ingress's client-IP overwrite contract and its own recovery configuration.

The database may use an official `postgres:17…` tag or `postgres@sha256:…` digest, including the `docker.io/library/postgres` spelling. Adoption checks the running server's actual major version and verifies that the configured image resolves to the existing database image; digest references also receive the shared descriptor/content verification. Subsequent controller Compose commands retain that inspected database image. A moved tag or different major version is a blocker, not permission to update PostgreSQL during adoption.

Preview with explicit paths and ordered overrides (an empty mode-0600 environment file is valid when no interpolation is needed):

```sh
python3 scripts/hosted.py --state /var/lib/athlete-panel/training-a adopt \
  --context default --project training-a --project-directory /srv/training-a \
  --compose-file /srv/training-a/compose.yml \
  --compose-file /srv/training-a/production.yml \
  --env-file /etc/training-a/app.env --ingress external \
  --dry-run
```

Use `--ingress caddy` for an existing Caddy service. For nonstandard names add mappings such as `--service web=dashboard --service worker=jobs --service db=postgres --service backup=archives`. You can also map admin, recovery and Caddy. A plugin manager named `manager` is detected automatically. For a custom name use `--service manager=integrations`. Adoption preserves older installations without this service. See [manual activation processing](#managed-integrations) for those installations. No shell wrapper or environment script is executed. Compose parses the supplied configuration, and the controller inspects only the selected project. Unrelated services, replicas, custom entrypoints/source mounts, Compose include/extends graphs and external databases are blockers.

Read the sanitized preview, then repeat the **same command**, replacing `--dry-run` with `--confirm FINGERPRINT`, using its exact confirmation value. Preview does not create controller state or change services. Confirmation revalidates the installation, saves its image archive and atomically records the private profile. It does not start/stop containers, migrate, bootstrap an owner, rotate credentials, edit Compose files or make backups. Allow disk space for temporary image export plus the retained original image. A stale preview fails and requires a new preview; interrupted saving can be retried with the same state path.

Use the same state directory for later releases:

```sh
python3 scripts/hosted.py --state /var/lib/athlete-panel/training-a upgrade --image ghcr.io/bidulelabs/athlete-panel@sha256:RELEASE_DIGEST
python3 scripts/hosted.py --state /var/lib/athlete-panel/training-a status
python3 scripts/hosted.py --state /var/lib/athlete-panel/training-a resume
python3 scripts/hosted.py --state /var/lib/athlete-panel/training-a restore-test
```

From a release bundle, omit `--image` to use that bundle's pinned image. Custom images/source use the same existing selectors and compatibility rules. An initially local/custom image requires the existing explicit acknowledgement before switching publishers or dropping plugins. Preparation still performs the mandatory full isolated restore rehearsal, followed by maintenance/draining and a second fresh recovery snapshot; adoption introduces no shortcut. Web/worker/backup update together. PostgreSQL and existing ingress containers stay in place. Adopted Caddy and external ingress retain operator-owned routing; update it explicitly when needed, rather than letting a candidate template replace it.

If the backup container disappears after reopening, `resume` recreates only backup and waits for a new verified startup backup. If web/worker containers are missing, an upgrade can recreate them after its final recovery snapshot, or use explicit `recover` below. Missing application containers do not block recovery to a selected archive. Database/ingress containers, recorded volumes/networks, configuration/keys and the configured backup storage must still match; these protections are never bypassed to repair an application container.

Configuration drift blocks upgrades. Review the changed files and the saved private profile, resolve discrepancies with the running installation, then preview/confirm reconciliation:

```sh
python3 scripts/hosted.py --state /var/lib/athlete-panel/training-a reconcile --dry-run
python3 scripts/hosted.py --state /var/lib/athlete-panel/training-a reconcile --confirm FINGERPRINT
```

Reconciliation requires the same daemon, cluster, storage/network identities, service mappings and keys. It never accepts a different running release or rotates credentials. It cannot be used during a pending deployment; restore the expected inputs, resume/cancel safely, then reconcile. Database/volume/key replacement requires explicit recovery, not a drift acknowledgement. Avoid manual application restarts/configuration changes while the controller owns a deployment. The original Compose files remain your configuration references; the controller's private rendered deployment model owns subsequent release/database selection.

To roll back, select the recorded **final** pre-upgrade archive and recover it into a new database. Replace the example path with the exact archive path in the adopted installation’s backup directory.

```sh
python3 scripts/hosted.py --state /var/lib/athlete-panel/training-a recover \
  --archive /mnt/offsite/training-a/RECORDED_FINAL_ARCHIVE.fgr --confirm-recovery
```

Recovery authenticates the archive and selects its matching image/source. The adoption record retains the original release, plugins and image archive so the first managed upgrade has a recovery target. The previous database remains available; recovery does not perform down migrations. Keep the original manual Compose/config files and all referenced secrets in a protected recovery kit, alongside the complete controller state (`installation.json`, `adopted-image.tar`, operation records) and the private project ownership directory recorded as `ownershipDirectory`. Application and backup encryption keys need separately recoverable copies; source/database archives exclude them. A replacement host needs explicitly restored infrastructure and ownership/configuration references; do not bypass endpoint/cluster checks by editing state. The advanced lost-server procedure remains necessary for an adopted topology on a different host.

The permanent host ownership claim lives under `/var/lib/athlete-panel/controllers/athlete-panel-controller-*`, keyed by Docker daemon and Compose project. It must remain outside temporary-file cleanup. The shared parent belongs to root with mode 1777; each claim is private (0700) and belongs to its controller account. Root creates the parent automatically when needed. Before confirming adoption as a non-root Docker-capable user, ask the server administrator to prepare it once:

```sh
sudo install -d -o root -g root -m 1777 /var/lib/athlete-panel/controllers
```

The controller validates the parent and its ancestors; it never falls back to a temporary ownership directory. Existing `/var/tmp/athlete-panel-controller-*` records migrate on the next locked operation: lock both locations, verify matching ownership, atomically copy the claim and refresh `ownershipDirectory` in installation state. Keep the legacy record; conflicting records or another active controller block migration. An interruption can retry without re-adoption. If cleanup already removed the legacy record and no permanent claim exists, restore its original record from the recovery kit first. Never invent a replacement claim or delete one to create a second controller. Use the updated bundle for subsequent operations and retire older controllers/manual wrappers; do not run them concurrently. Different Docker-capable accounts cannot independently adopt the same project; root/Docker administrators remain trusted.

Image verification exports to a fresh private directory on disk, independent of a RAM-backed `/tmp` or `TMPDIR`. Set `ATHLETE_PANEL_IMAGE_TMPDIR` if `/var/tmp` is unsuitable. A capacity check precedes export; insufficient-space/export errors name the image-verification step, with command output withheld. Existing image archives are verified directly without an extra export. Repeated adoption inspections still revalidate live image identity; enough disk space and export time remain necessary.

Docker and Compose are checked on every operation. Buildx is checked when inspecting registry descriptors (including a digest-pinned adopted PostgreSQL image) or building source, with a specific installation/retry message if unavailable. Recovery using a retained local image/archive does not require Buildx when its path needs neither registry verification nor rebuilding. Do not remove registry checks to work around a missing plugin; install the Buildx package supplied with your Docker installation and resume.

Synthetic developer rehearsal (creates and removes its own projects only):

```sh
python3 scripts/rehearse-adoption.py --image athlete-panel:release-check --report .runtime/adoption-results.json
```

For a direct cross-store identity check, use the disposable Docker-in-Docker runner. It requires a reviewed local daemon image, a privileged test container, and spare image-export disk space; it never changes the host Docker backend or mounts its Docker socket/application storage. The guest has no network or published ports. It tests image transfer and legacy identity relationships, not a full second-machine application restore.

```sh
docker pull docker:29.9.2-dind
python3 scripts/rehearse-image-stores.py --image athlete-panel:release-check \
  --daemon-image docker:29.9.2-dind --report .runtime/image-store-results.json
```

Two CI rehearsal jobs run adoption against the downloaded tested image, one per ingress (`adoption-caddy` and `adoption-external`). See the [execution record](plans/compose-adoption.md) for actual backend coverage, timings and limitations.

## Backup policy and monitoring

Both modes use the same encrypted archive format, authenticated read-back, seven-daily/four-weekly retention, sole daily backup scheduler and optional heartbeat notifications. Both require the complete restore rehearsal before upgrades and a fresh recovery snapshot after draining writes. `backup`, `restore-test` and `recover --archive … --confirm-recovery` use the saved mode and existing keys; select an archive from your configured directory. Neither recovery nor resume recreates a missing storage directory.

The owner’s operational status and `hosted.py status` distinguish **“Local backup verified; off-server copy not configured”** from **“Verified backup on registered remote storage”**. Failed, pending or overdue backups are reported separately. Verification describes the last completed archive, not an ongoing storage availability guarantee. Old images continue to produce authenticated local archives using their existing unregistered-storage path: the new controller validates the private directory and reports local protection, while the old image’s UI may still say “Archive available; off-host protection not verified”. Upgrading to the current image adds the precise local wording. Remote policies are passed unchanged to old images; no compatibility path removes them.

For a manual Compose installation, adoption infers remote mode from its existing `BACKUP_STORAGE_POLICY`, and local mode when no policy/mode is configured and its backup bind directory is private. Optional `adopt --backup-mode local` or `--backup-mode remote` asserts the existing mode; it cannot override it. A marker left without its remote policy is a blocker, not permission to fall back. Preview shows the mode before confirmation; recording adoption writes only controller state. Until the next controller upgrade, the unchanged running backup service can retain its earlier UI status wording; use `hosted.py status` for the recorded protection mode. Existing backup/recovery UIDs, key files, destinations and retention settings remain prerequisites. Named backup volumes remain unsupported. Mode conversion and automated off-server copying are outside this workflow.

Backups contain a custom-format PostgreSQL dump, source/configuration including pinned plugins and personal plugin source, migration checksums and public deployment metadata. Managed image backups also authenticate the local image ID, portable registry digest when available, version and source fingerprint. New compatible images additionally record configuration/platform-manifest/index identity; old image metadata remains readable. Docker local IDs are engine-specific, so the controller verifies descriptor relationships rather than equating them with CI configuration digests. A source snapshot that differs from the built image is refused. Existing archives without image identity remain readable. `.env` files, `.secrets`, dependency/build directories, Git history and existing backup archives are excluded. The source composition and applied migrations must match the installed database. Run backups from the current immutable release; staging a new composition into that checkout before backing it up will correctly fail this check.

The archive streams through gzip and AES-256-GCM with a fresh random nonce. An authenticated completion tag and per-file hashes protect integrity. The final destination is read back and authenticated before a partial archive is renamed to a successful `.fgr` file. Backup and application keys remain separate. The script coordinates with domain and migration locks while collecting the database/source snapshot; long backups can temporarily delay writes.

The scheduled sidecar runs immediately at startup and then at the configured UTC hour. After each successful daily backup it retains the newest archive for seven distinct days and four distinct ISO weeks; a single archive may satisfy both. Manual backups are not pruned. A failed run logs `backup_failed`, keeps previous completed archives and tries again at the next scheduled time. Monitor both the process and the age of the newest off-host archive; a running container alone does not demonstrate successful backup. Alert externally if no successful daily archive arrives within 26 hours. Store periodic recovery evidence outside the archived instance.

Retention cleanup has a separate outcome: a verified archive keeps `backupAttempt.state=succeeded` even when `backupAttempt.retention=failed`. The `backup_retention_failed` log and scheduled failure heartbeat still report the storage problem. Inspect remote permissions/free space and let the next daily backup retry cleanup. Deployment accepts the verified archive with a warning instead of repeatedly restarting backups. An intentional SIGINT/SIGTERM cancellation preserves local failed-attempt status and cleanup but sends no failure heartbeat; missing-success monitoring continues to detect prolonged downtime.

Optional monitoring uses a private file in the operator state, `.secrets/backup-heartbeat.json`, owned by the operator with mode 0600. Set `success` to the monitor's secret HTTPS success URL and optionally `failure` to its failure URL. Obtain these from your chosen monitor; never put real URLs in source, shell arguments or logs. The next backup-service start mounts this file read-only. Configure the external monitor for daily signals plus a suitable grace period (for example 26 hours). Its missing-signal alert also detects a stopped VPS when that deadline passes, not immediately. Backup success is sent only after authenticated read-back and retention succeed; delivery has three attempts, each with a five-second timeout and no redirects. Notification failure is logged as `backup_notification`/`failed` and saved in `host.settings.backupNotification`, without endpoints or response bodies. A notification outage does not invalidate a completed backup. No additional scheduler or host monitor is needed. Real monitor activation is an operator action.

For a managed installation, create a backup and read the archive name from the `file` field in the output:

```sh
python3 scripts/hosted.py backup
```

To verify that archive, use its exact path on the server. Combine the `backupDirectory` recorded in your installation’s `installation.json` with the archive name. Replace the entire example path below with that path.

```sh
python3 scripts/hosted.py verify-backup --archive /mnt/offsite/athlete-panel/recorded-archive.fgr
```

In remote mode, the hosted controller checks the registered remote filesystem and its identity marker. Scheduled backups repeat these checks inside the container, before and after writing. An absent mount/marker fails instead of creating a local replacement folder. Local mode checks its private directory instead. Fresh installation refuses a directory containing another installation’s marker or archives, preventing accidental key replacement or cross-instance retention. A marker alone is insufficient for remote protection: the filesystem type and source fingerprint must match the registered network mount. Deliberately replacing storage requires a separate reviewed procedure; never copy the marker onto a local folder to suppress a failure. Read-back verifies archive integrity, not remote-provider durability, deletion resistance or successful recovery after losing the VPS.

Advanced manual installations can create a pre-upgrade backup using the installed image:

```sh
docker compose --profile backup run --rm --no-deps backup pnpm backup
# Substitute the archive basename returned above:
docker compose run --rm --no-deps recovery pnpm backup:verify /backups/recorded-archive.fgr
```

The returned archive name identifies the exact recovery point. Record it along with the old release image tag and key locations. Never print key contents while checking them.

## Updating a local checkout

This is for installations created with `pnpm run setup`, not production Compose. Normal setup/startup deliberately refuses a new schema. Keep the installed checkout and its `.env`; prepare candidate source in a **separate directory**. Never edit source while its development server is running.

1. In the installed terminal, press Ctrl+C and wait for web and worker to exit. PostgreSQL stays running. `local:ops` refuses an active launcher lock or occupied configured web port.
2. Reuse your existing backup key. For a first backup, run the [key-generation example](#prerequisites-and-configuration) in the installed checkout. It creates `.secrets/backup-key`. Keep a separate protected copy. Install PostgreSQL 17 client tools or set `PG_BIN_DIR` to their directory.
3. In the **installed checkout**, set the absolute path to your key and the directory on your mounted off-host storage. Replace the example destination with your actual mount, and adjust `backup_key` if you already keep the key elsewhere. Use the same terminal through the migration so these paths stay available when you change directories.

```sh
backup_key="$PWD/.secrets/backup-key"
backup_dir="/mounted/off-host/athlete-panel"
pnpm local:ops maintenance on
pnpm local:ops backup --key-file "$backup_key" --destination "$backup_dir"
```

The command prints `Verified encrypted backup:` followed by the full archive path after verification succeeds. Confirm that file exists on your off-host storage. Run the following line, paste just that printed path, and press Enter. The migration will use that exact archive.

```sh
IFS= read -r backup_archive
```

4. Copy the existing protected `.env` to the reviewed candidate checkout (mode 0600), preserving the same project name, ports, database passwords and application key. Carry forward personal plugins and composition; do **not** copy `.runtime/local-command.lock`. In the candidate:

```sh
pnpm install --frozen-lockfile
pnpm registry:generate
pnpm check
pnpm build
pnpm local:ops migrate --backup "$backup_archive" --key-file "$backup_key"
pnpm run local
```

Migration requires stopped local processes, maintenance mode, a valid encrypted archive and matching installed migration checksums. It never resets the owner or regenerates keys. It leaves writes closed. Inspect login, calendar and operational state. The worker may report maintenance while writes are deliberately closed.

5. Stop the candidate launcher, explicitly reopen writes, and restart:

```sh
pnpm local:ops maintenance off
pnpm run local
```

If a candidate fails, keep maintenance enabled. Reuse old code only when both SQL **and persisted JSON contracts** remain compatible. Otherwise restore the recorded matched snapshot using the restore procedure; a code downgrade is not a database rollback. Host-side restore uses the saved administrative URL, matching application key and separate backup key. Recover into a fresh database/project where possible and retain the failed database until recovery is confirmed. The [isolated local rehearsal](../scripts/rehearse-local.py) exercises maintenance, backup verification, an actual forward migration and reopening writes separately; the operations tests and production rehearsal exercise snapshot restore.

Local maintenance automatically reads `.env` as data and passes only the appropriate runtime/admin credentials to each operation. It does not source shell code or provision off-host storage. A valid archive is not proof it includes recent changes: create it immediately after stopping the installed release and enabling maintenance.

## Coordinated upgrades and plugin activation

For workers installed before the process-reaping fix, also follow [Worker process reaping](#worker-process-reaping). Adopted installations retain their saved Compose settings across image upgrades.

For an ordinary managed installation, extract the next trusted **deployment bundle** into a separate directory and run its controller using the same account and persistent state location:

```sh
python3 scripts/hosted.py upgrade
```

The bundle selects its pinned digest. To select an image explicitly instead, use `upgrade --image registry.example.com/athlete-panel:VERSION` (replace the illustrative registry/version with the maintainer’s real reference). Private registries require a prior `docker login`; credentials stay in Docker’s configuration, never in an image reference. Tags are resolved once to an immutable local ID plus portable registry digest. Resume never follows a subsequently moved tag. Unversioned references and `latest` are refused. `status` reports the selected version/digest; Compose uses the recorded local ID with pulling disabled. Database, configuration, keys and named volumes remain outside the application image.

Image metadata compatibility and installed-plugin checks run before maintenance. Only trusted images are supported: images and source plugins are executable code, and matching fingerprints are integrity checks, not publisher authentication. A stock image cannot carry arbitrary local edits. See the custom path below.

The command performs the complete deployment in this order:

1. Lock and reload private state; pull/inspect the pinned candidate (or build custom source), validate platform/configuration, retained migrations, installed plugins, and restricted restore-container access (`/app/package.json`, release metadata and `scripts/restore.ts` under the operator UID with `cap_drop: [ALL]`).
2. Create a verified preparation snapshot. Restore it to disposable containers with separate storage and an internal network, apply candidate migrations/grants, and check schema, saved data, application health and a paused worker. Normal use stays open during this work.
3. Verify public access to the current app using the deployment health client, then enable maintenance and drain mutations. Create the **final verified recovery point**. This includes writes accepted during rehearsal; the earlier preparation snapshot is not substituted for it.
4. Stop web, worker, manager (when present) and backup together, apply migrations and refresh runtime grants. PostgreSQL stays running. Caddy keeps its stable configuration mount; explicit ingress changes are reloaded.
5. Start the candidate web/worker, verify schema/data/HTTPS and a fresh heartbeat from that image, select the release and reopen normal use.
6. Start the backup service and observe its matching startup backup. There is no separate controller post-upgrade backup. A failure reports **application deployed, backup failed**; `resume` retries only the backup service while normal use remains open.

Old images/databases and manual recovery snapshots are retained. `status` remains readable while an operation holds the lock. Private `operation.json`, `completed-*.json` and `rehearsal-result-*.json` record phase intent, attempts, durations, image/commit identity and recovery references. After interruption use `status` and `resume`; lingering operation containers are reconciled, recorded archives are authenticated again, and current readiness is rechecked. A committed migration is not reapplied because its journal records it; an interrupted permission refresh is retried. Finish operations created by an older controller with that controller before switching versions.

Public health requests identify themselves as `AthletePanelDeployment/<version>` using the checked release's safe version metadata, or `AthletePanelDeployment` when unavailable. Both current-app and candidate checks retain verified TLS, redirect rejection, five-second request timeouts, 60 attempts with two-second waits, and HTTP 200 JSON readiness validation. An HTTP rejection reports its status without the URL or response body; HTTP 403 identifies denial by the endpoint or proxy. A failed current-app check leaves maintenance off and writers running. Correct public access before resuming, or cancel the preparation. Resume repeats this check while still in preparation, but skips it once maintenance may have begun; it never requires the old app to be healthy before recreating services. The upgraded app must still pass all readiness checks before reopening.

Ingress changes are validated before the mounted Caddyfile is written. A durable pending-reload record makes resume retry even when that file already contains the candidate configuration; unchanged ingress is not reloaded. If the previous worker misses the drain heartbeat deadline, the controller stops it with a 30-second grace period and confirms it is no longer running before the final snapshot. A failed stop keeps maintenance enabled and blocks migration. These rules do not relax the new worker's fresh-readiness requirement.

CI publication failures report the failed operation, exit code when available and a sanitized category such as permissions, network, rate limit, storage or conflicting assets. Command arguments, private paths, URLs and arbitrary remote stderr are withheld from public logs.

SQL migrations run in one exclusive transaction. A failed SQL migration rolls back its data/schema/journal changes. Runtime-role provisioning runs afterward: its failure means **the migrations have committed**. The CLI distinguishes these failures. Correct the underlying candidate/administrative configuration before retrying; if the prepared image itself is defective, recover the recorded snapshot rather than editing deployed source. A worker paused for maintenance remains healthy but does not import or claim work. If a prepared candidate fails validation **before maintenance starts**, use `python3 scripts/hosted.py cancel`, fix the source and start a new upgrade. Cancel is refused as soon as maintenance may have started; use resume or recovery then.

This controller supports PostgreSQL **17** and rejects a candidate declaring a different database major. Application schema migrations do not upgrade PostgreSQL's storage format. Database major-version upgrades require a separately rehearsed procedure; never change the image major and reuse the volume blindly. There is no unattended updater, automatic down migration or automatic destructive rollback.

### Worker process reaping

The packaged worker uses Docker Compose `init: true` so Docker's init process runs as PID 1, forwards signals to Node and reaps orphaned health-check descendants. The worker command, health check, timeouts and process limits are unchanged. A running application heartbeat alone does not prove Docker can still fork its probe. This fixes process accumulation; it does not require a SQL migration or athlete-data conversion.

**Ordinary managed installations** (created by `hosted.py install`, without an adopted profile): use the complete coordinated upgrade above with a release containing this fix. The controller loads that candidate's Compose controls and recreates the worker with init. Finish any pending operation with its original controller first. Reconciliation is only for adopted profiles; do not edit private `installation.json` or generated `deployment.json`.

**Adopted installations**, including ones subsequently upgraded by the managed controller: image upgrades preserve the saved Compose model, so the new default does not replace an absent/false init setting. Before starting the upgrade:

1. Check `status` with the installation's existing state directory. Finish or safely cancel any pending operation using its original controller. Keep the existing configuration and recovery kit.
2. In an **already recorded Compose input file**, add `init: true` under the mapped worker service. Use the last applicable override so it wins; for a service mapped as `worker=jobs`, edit `services.jobs`. Preserve the other settings, especially `pids_limit`, health checks, images, credentials, mounts and networks. Do not add an unrecorded override or edit the controller's generated deployment file.

```yaml
services:
  worker:
    init: true
```

3. Reconcile the edited inputs with the same controller account, Docker context and state directory. Replace the example state path with the existing one and use the exact fingerprint returned by the preview:

```sh
python3 scripts/hosted.py --state /var/lib/athlete-panel/training-a reconcile --dry-run
python3 scripts/hosted.py --state /var/lib/athlete-panel/training-a reconcile --confirm FINGERPRINT
```

Review that only the intended configuration/input change appears. Reconciliation records the setting; it does **not** recreate the running worker or remove its existing zombies. Then perform the complete coordinated upgrade with the same state directory. Its normal backups, rehearsal, maintenance, worker replacement and readiness checks remain required. The reconciled model also retains init when selecting an older image for recovery; an unreconciled profile does not acquire it just by changing images.

**Manual Compose installations**: retain the setting in the installation's own worker configuration and use the existing project, ordered Compose/env files and Docker context. If changing only init on the already installed image, recreate just the worker with that exact Compose invocation followed by `up -d --no-deps --force-recreate worker` (substitute its actual service name). This briefly interrupts background work. `restart` alone does not apply new container settings. If also changing the application image, use the complete [manual upgrade procedure](#advanced-manual-upgrades-and-plugin-activation) instead of this configuration-only shortcut.

After replacement, inspect the actual worker container, substituting the installation's project and mapped service name:

```sh
worker_id=$(docker ps -q --filter label=com.docker.compose.project=YOUR_PROJECT --filter label=com.docker.compose.service=worker --filter label=com.docker.compose.oneoff=False)
docker inspect --format 'init={{.HostConfig.Init}} health={{.State.Health.Status}} pids_limit={{.HostConfig.PidsLimit}}' "$worker_id"
docker top "$worker_id" -eo pid,ppid,stat,comm
docker exec "$worker_id" cat /sys/fs/cgroup/pids.current /sys/fs/cgroup/pids.max
```

Use the installation's Docker context for these commands. Expect `init=true`, Docker health `healthy`, the original process limit and no persistent `Z` processes. The final command is for cgroup v2; on v1 use `/sys/fs/cgroup/pids/pids.current` and `/sys/fs/cgroup/pids/pids.max`. Also verify a fresh healthy application heartbeat. Repeat these observations after sustained operation; short local tests do not establish long-term stability. Do not raise/remove the process limit or disable health checks to hide accumulation.

### Custom images and source upgrades

Keep local changes, `personal-plugins/`, composition version pins and **all applied migration files** in a separate maintained source checkout. Merge the new upstream release there, resolve conflicts and run relevant checks against isolated storage. Do not mount source folders into the running production image.

Build on a development/build machine, then transfer the image with Docker save/load or push it to your own trusted registry. On the VPS select one of:

```sh
# An image already built or loaded on this VPS (never pulled):
python3 scripts/hosted.py upgrade --local-image athlete-panel-custom:v2
# Alternatively build the reviewed checkout on this VPS:
python3 scripts/hosted.py upgrade --source /absolute/path/to/custom-release
```

Use the same selectors with `install` for a new custom instance. A registry-hosted custom image uses `--image` normally. Switching from a source/local/older managed build to a registry image, changing registry repository, or dropping/disabling an installed plugin requires explicit review and `--accept-custom-changes`. This acknowledges the intended change; it does not merge customizations, bypass retained-migration checks or delete retained plugin data. An unchanged plugin ID alone cannot prove custom code was retained: compare and test your custom source before building. Never use this acknowledgement merely to dismiss an unexplained failure.

No application SQL migration is introduced by this image workflow. Existing managed state is read in place and gains image metadata at the next successful upgrade. Older source-built installations can upgrade through `--source`/`--local-image`; switching deliberately to a stock registry image needs the acknowledgement above. Finish any pending operation with the controller that started it before changing controller versions. Older manual Compose and local installations are not automatically adopted: use their existing coordinated procedures below. A controller protocol change or PostgreSQL major upgrade requires a separately documented transition.

### Container tier

`container-build` and the five `container-rehearsal` jobs verify packaging, installation, upgrade
and recovery. They form the longest chain in the workflow after the browser shards and they gate
publication, not review, so **Decide whether container verification applies to this event** runs
them on pushes to `main`, on release tags and on manual dispatches, and skips them on an ordinary
pull request. A release therefore still passes every container gate: the tag run builds and
rehearses the candidate before `publish-release`.

Label a pull request `verify-containers` and push again to run the tier there. Do that whenever the
change can affect the image or an installation: the `Dockerfile`, Compose files, the packaging and
release scripts, `instance/` composition, a new SQL migration or anything the guided install reads.

On a deferred run `container-installation` still reports, passes and writes a **Container tier
deferred** summary, so the required check stays green without claiming the rehearsals ran. A
packaging regression that reaches `main` fails that push's run and must be fixed before the next
tag.

### Measuring container verification

In **Verify application**, open the `container-installation` summary. It uses read-only Actions metadata for the current attempt to show queue and step seconds, elapsed time from first job creation to last completion, and summed active runner minutes for the build and five parallel rehearsals. If the summary is unavailable, inspect the individual jobs. Compare matching successful first attempts, report sample size, median and p90, and record retries separately. Measure end-to-end time through the last required check independently.

Each job starts on its own clean runner. BuildKit can reuse dependencies there until a manifest, lockfile, workspace configuration or earlier layer changes. The revision enters at the web build. During initial setup, the two hosted rehearsals prepare layers for the synthetic upgrade from the same filtered source used by the required build. A miss or warm-up failure falls back to that build. No layer cache is shared across jobs or trust boundaries. Credentials, private exports, operator state and databases stay outside this context. All rehearsals still load and verify the single run-scoped candidate.

For a recovery drill, manually dispatch **Verify application** on a branch under `ci/container-profile/` (also enabled on `codex/519-container-verification`). This builds both candidate stages with `--no-cache`, disables upgrade warming and runs all five rehearsals. Two separate runners also run the [Dockerfile benchmark](../scripts/profile-container-build.sh) on identical temporary archives of the branch head. One uses the Dockerfile from the merge base with the default branch. The other uses the proposed Dockerfile. Each measures a cold build, immediate repeat, app edit with a changed revision, and lockfile comment edit at the same revision to force a fresh frozen install without changing resolved packages. The benchmark excludes export and publishes no image or layers. Include its cost separately from ordinary runs. Tags never activate this drill.

To disable overlap, remove `ATHLETE_PANEL_CI_WARM_UPGRADE` from the rehearsal step. To restore previous layer boundaries and timings, revert the container verification change. Neither action requires cache cleanup.

### Signed agent publication

Configure the protected `release` environment for trusted release tags. Store an Ed25519 PEM private key as the environment secret `ATHLETE_PANEL_AGENT_SIGNING_KEY`. Limit environment access to authorized publishers. The publication job requires the secret and fails closed if it is missing. Keep it out of builds, PR jobs, VPS configuration and local profiles. The separate public launcher is a GitHub release asset named `athlete-panel.mjs`.

The verified image contains a deterministic inventory. The [publisher](../scripts/release-ci.py) checks the selected digest and [signs](../scripts/sign-agent.mjs) the extracted files with the release identity. The workflow run number is the sequence. Keep it increasing across workflow replacements and publish in order. A resumed draft uses the existing signed sequence. An official release includes `agent-manifest.json` in the deployment archive. The normal install, upgrade and recovery commands remain the same. Keep the private hosted state, including prior controls. Recovery to a new host requires the exact matching original bundle and controls to restore automatic updates.

For planned rotation provision the next **public** PEM as `ATHLETE_PANEL_AGENT_NEXT_KEY` before switching signers. Distribute this overlapping launcher first. Retire the old key by replacing the launcher from the trusted channel. For compromise, revoke publisher access, replace the key and distribute a replacement launcher excluding the revoked key before resuming updates. Clients without that replacement still trust their pinned key. No private signing keys belong on the server.

The current entry point requires Node 22.13 or later and launcher format 1. Increase the protocol with an incompatible client change and the client version for required fixes. Update the inventory runtime floor if needed. Clients refuse older sequences or changed bytes under an existing sequence. To accept an intentional rollback, independently verify `agentReleaseId` in the target release record, run `node athlete-panel.mjs --url ORIGIN --pin-release ID`, then use `--unpin-release` after the server returns to a current trusted release. Pinning keeps the previous high-water mark. If a launcher process dies while updating, verify no launcher for that origin is running before removing only its empty `updating` directory. Preserve the private state file.

An ordinary server upgrade retains active grants. [Restoring a backup](#restore-and-owner-recovery) revokes all restored sessions and agent grants. After verifying the target release and pinning it if necessary, sign in and approve a fresh pairing. A release pin cannot reactivate a revoked credential.

Unsigned custom builds retain manual matching downloads. Never replace a signed installation with a file fetched from the instance in response to a verification failure.

### Preparing a release image and bundle

Check that the release still matches the [recorded FIT packaging decision](release-readiness.md#fit-redistribution-decision) before triggering publication.

Add user-visible changes to **Unreleased** in the [changelog](changelog.md) as they land. Before tagging a stable release, move its changes under a heading of the form `## vX.Y.Z (YYYY-MM-DD)` and leave Unreleased ready for the next change. Give each beta or release candidate its own dated entry using the full tag (for example, `v0.2.0-beta.1`). When preparing the stable entry, include changes and upgrade steps that matter to someone coming from the previous stable release.

If operators need to do anything specific to this version, add a `### Upgrade steps` subsection in that entry. Say who needs to act, what they should do and when. Link to the release and its tagged documentation; use absolute URLs so the links also work on the release page. The publisher copies the entry from the verified commit above the standard managed upgrade and fresh install instructions. A missing, empty or duplicate entry blocks publication before any image is pushed. Retrying an interrupted draft regenerates its notes; retrying an already published release leaves its notes untouched.

The existing Verify application workflow builds a Linux AMD64 candidate once, with the full commit in OCI labels and `.athlete-panel-release.json`. Build-stage/runtime exclusion checks run there, including verifying that `0600`/`0700` probe files normalized during build remain readable by a restricted non-owner UID (`cap_drop: [ALL]`) loading `scripts/restore.ts`. A run-scoped artifact carries the image tar, checksum, local image ID and metadata; every parallel container rehearsal verifies and loads that exact artifact. Quality, setup, integration and security checks retain their existing parallel jobs. The default desktop and mobile [browser shards](#browser-shard-benchmarks) have separate seeded databases and servers. The first shard of each suite also runs the public demo checks on a second database and server. The `verify` and `container-installation` aggregates reject failed, cancelled and unexpectedly skipped prerequisites. The [container tier](#container-tier) decides whether the build and rehearsals run at all. Ordinary feature-branch pushes do not run CI; superseded PR runs remain cancellable.

After an authorized version tag such as `v0.1.0` is pushed, or manual dispatch selects that existing tag, all gates run before publication. The tag must match the package version and verified commit. Only the publication job receives package/release write access. It serializes the same release, loads the tested artifact without rebuilding, publishes version and `sha-FULL_COMMIT` tags to `ghcr.io/bidulelabs/athlete-panel`, pulls the resolved digest and verifies image/metadata identity. GitHub Release assets include `athlete-panel-deploy.tgz`, its SHA-256 checksum, `release-record.json` and sanitized `verification.json` with rehearsal timings. A retry preserves existing matching assets and refuses different contents; use a new version for changed contents. An interrupted draft can be completed. Published incomplete/conflicting releases require explicit investigation, not overwrite.

Use temporary feature branches and versioned prereleases; a permanent `dev` branch is not required:

| Version tag | Source and publication behavior |
| --- | --- |
| `v0.2.0-beta.1` (also `-rc.1` or another supported suffix) | May identify a feature-branch or main commit. Published as a GitHub prerelease, explicitly excluded from Latest. |
| `v0.2.0` | Must identify a commit reachable from freshly fetched `origin/main`. Published as a normal stable release; GitHub selects Latest without forcing an older retry over a newer version. |

Create the feature branch from main containing this release tooling and open a PR. Commit the root `package.json` version as `0.2.0-beta.1` and the matching changelog entry before tagging that exact commit. An authorized releaser can then publish the example beta with:

```sh
git tag -a v0.2.0-beta.1 -m "Beta 0.2.0-beta.1"
git push origin refs/tags/v0.2.0-beta.1
```

Pushing the tag starts the full CI pipeline and gated publication; do not manually publish an empty GitHub Release first. Install the resulting digest-pinned bundle only on an explicitly selected test instance with separate database, storage, keys and synthetic data. Each further beta needs a new committed package version and new tag, such as `0.2.0-beta.2`. When ready, change the package version to `0.2.0` in the reviewed PR, merge, and tag the resulting main commit `v0.2.0`. CI tests and publishes that stable commit independently. Publishing a beta or merging a PR does not deploy either instance automatically.

The [public demo](demo-deployment.md) automatically deploys newly published stable releases. An operator can select a published beta or release candidate explicitly through the manual demo workflow.

Both channels use identical gates, image identity checks and immutable bundles. Every stable publication attempt refreshes main, including retries; an unavailable remote or failed ancestry check blocks publication. The CI checkout retains full history. An interrupted draft receives the correct prerelease/latest flags when completed. A published release whose prerelease classification conflicts with its tag is preserved and requires explicit investigation.

Repository administrators must configure an active `v*` tag ruleset restricting creation, updates and deletion, with only authorized releasers allowed to bypass it, and enable release immutability for future releases. For this repository, both the **Maintain** and **Repository admin** roles are intended releasers and belong in that bypass list. The GitHub ruleset is the authorization boundary: the stable/main check is a mistake guard in versioned code and cannot authorize an untrusted workflow. Upload all assets to the draft before publication; immutable releases cannot have their tags or assets silently replaced. Keep registry digests available separately for recovery. Source files alone cannot activate these GitHub settings.

Source and custom plugins remain in the image for matched backups. No application secret belongs in the build context. AMD64 is the current CI release architecture; custom images must match their server. Version labels are descriptive; the digest identifies the artifact. Source-only and older metadata without commit identity remain readable. Custom image builders may pass `--build-arg ATHLETE_PANEL_COMMIT=FULL_COMMIT` when it accurately identifies their reviewed source; retain source fingerprints regardless.

After a **separately authorized** image publication to the chosen registry, capture its real immutable registry digest (not `docker image inspect`’s local image ID). Create the small bundle locally:

```sh
python3 scripts/package-release.py --image registry.example.com/athlete-panel@sha256:REPLACE_WITH_REAL_DIGEST --output athlete-panel-deploy.tgz
```

The example reference is intentionally nonfunctional. The command requires a real 64-hex digest, writes a deterministic bundle and adjacent SHA-256 checksum, refuses overwrites, and never pushes or publishes anything. Add `--commit FULL_COMMIT` for a known matching image. Review/distribute that custom bundle through its trusted release channel. A checksum detects damage; it does not establish publisher identity. The CI publication command is `python3 scripts/release-ci.py publish --commit FULL_COMMIT --repository bidulelabs/athlete-panel --tag vVERSION`; it requires the candidate artifact, successful rehearsal reports and authenticated registry/GitHub access. Do not run it as an ordinary deployment command.

CI rehearses both source recovery and registry installation with `python3 scripts/rehearse-hosted.py --image athlete-panel:release-check --registry`. The registry is a disposable container bound to loopback, not a public service. Keep old published image digests available for recovery; custom users should retain a saved image as well as source and backups. Registries/base images/dependency availability remain external recovery dependencies.

### Managed integrations

The standard release bundles Garmin, Apple Health, COROS and iGPSPORT. A new database starts with all four off. In welcome setup or **Settings → Activity sources**, choose **Set up**, select an import method if offered and choose **Continue**. The plugin manager prepares storage on demand. Only after activation does the app select the source and open its setup form. **Enable** in **Plugins** prepares storage independently. No rebuild or restart is required for these choices. Source changes and new plugins still require a reviewed build.

**First upgrade.** Use the coordinated procedure with a verified pre-upgrade backup. Host migration 006 adds the activation table. Under the migration lock the host reads the last installed composition before choosing provider SQL. It carries forward enabled providers, even unused ones. Previously off, omitted and newly bundled IDs stay off. Check **Plugins** for enabled integrations and outstanding requests. Choose **Apply request** or **Withdraw**. Check any change in bundle membership before deployment. Local preflight stops if active code would be removed. After reviewing an intentional removal, append `--accept-plugin-removals` to the local migration command. The hosted controller uses its existing `--accept-custom-changes` review. An omitted provider cannot run. Keep every previously applied file in the release at its original path. If the stored composition is missing or invalid, stop and compare with the last known successful deployment and matching backup. Restore a reliable record before retrying. Never derive it from credentials or schemas.

**Operation.** The current hosted controller and `pnpm local` supervise a separate manager. For manual Compose, start it with `docker compose up -d manager` alongside web and worker. If using a previous controller, an adopted topology without the service, or a custom launcher, supervise `pnpm plugin-manager run` against the same immutable checkout and database. Give only that process the administrative URL and the installed runtime role name. It needs no web listener, owner password, provider secrets or plugin download access. Use a restricted runtime account for web and worker. Do not copy the admin environment into them.

**Pending or failed changes.** If the manager is unavailable the request remains pending. With the installed release and administrative environment, run `pnpm plugin-manager apply apple-health` or `docker compose run --rm --no-deps admin pnpm plugin-manager apply apple-health`, replacing the ID with the requested provider. This processes only a confirmed request. Maintenance and backups take precedence. While a provider finishes existing work, the manager can process unrelated requests. New tables receive backup read access in the migration transaction. A later write permission failure or withdrawal leaves the backup readable and the provider off. Check migration files and database availability for SQL failures, or role grants for permission failures. Correct the cause and choose **Retry**. The journal prevents committed migrations from running twice. Schema and data remain on disk when disabled. Disconnect before disabling to remove credentials. Re-enabling may resume already authorized sync.

**Recovery.** Verify the matching source, ordered migration hashes, active provider schemas and retained files with the release's backup and readiness checks. Rehearse restore offline. Confirm the same choices, paused jobs and connections before reopening web and worker. A disabled provider can be behind and catches up on activation. Older backups without a bundled plan retain their authenticated journal and should be restored with the matching release first. Roll back to the matching pre-upgrade archive and image when old code cannot read new state. There are no automatic down migrations.

### Advanced manual upgrades and plugin activation

Rehearse the candidate release against a restored isolated backup first. Review public contract compatibility, personal plugin source and version pins, dependency ordering, migrations, unit/integration/build/browser checks, and the recovery path. Applied migration files are immutable and must remain at their recorded paths even if a plugin is disabled or its runtime is removed from composition. Retain its migration artifacts and version provenance with the source release; removing the entire directory would make a matched backup impossible. A disabled plugin's records and migration history remain stored; a later version must remain compatible or provide explicit forward migrations.

Compatibility includes persisted JSON contracts, not just migration checksums. The week-start preference adds an optional profile field; once saved, a binary predating that field rejects it under its strict schema. Use a matched pre-change snapshot for that rollback even though no SQL migration was added.

For an existing production instance, keep the old checkout/image and use this order:

1. Prepare a separate candidate checkout, retaining reviewed personal plugins, composition pins, migration artifacts and protected deployment configuration. Choose a new image tag. Stage intended plugin changes only through the explicit process below.
2. Build the candidate image before downtime; the image build generates its registry. Keep the installed image and checkout.
3. In the installed release, enable maintenance, create and verify a matched backup, confirm its off-host presence, then stop web, worker, the manager if present and scheduled backups. Caddy can remain running during downtime.
4. From the prepared candidate, run migrations and verify schema/composition before restarting application processes.
5. Start web, worker and manager, check HTTPS and worker readiness in maintenance, then disable maintenance and restart scheduled backups. Perform a manual create/reload/undo check.

Canonical operational commands for that sequence are:

```sh
# Prepare the candidate checkout with a new release tag and copied instance configuration:
docker compose build web

# Installed release checkout/image:
docker compose run --rm --no-deps web pnpm ops maintenance on
docker compose --profile backup run --rm --no-deps backup pnpm backup
docker compose --profile backup stop web worker backup
# Also stop the manager on releases which include it.
docker compose config --services | grep -qx manager && docker compose stop manager

# Return to the prepared candidate checkout:
docker compose run --rm --no-deps admin pnpm db:migrate
docker compose run --rm --no-deps web pnpm ops verify-schema
docker compose up -d --wait web worker manager
docker compose run --rm --no-deps web pnpm ops maintenance off
docker compose --profile backup up -d backup
```

Run `pnpm plugins stage` only for deployment-based requests and the candidate host environment can reach the intended database. With the database private inside Docker, use the following before registry generation, substituting the actual installed image tag for `previous-release`. This mounts only the candidate composition file and writes it as the checkout owner while the old image supplies its compatible registry and runtime:

```sh
ATHLETE_PANEL_RELEASE=previous-release docker compose run --rm --no-deps \
  --user "$(id -u):$(id -g)" \
  -v "$PWD/instance/composition.json:/app/instance/composition.json" \
  web pnpm plugins stage
```

Alternatively transfer a reviewed composition change manually. Staging is not necessary for an ordinary upgrade with unchanged composition. The prerequisite is a reviewed candidate file, not an exposed production database port.

If build or verification fails, keep maintenance enabled. A previous image can be restarted only when its composition and all applied migration semantics remain compatible; image rollback alone never reverses a database migration. If compatibility is uncertain or a migration changed data, use the matched backup recovery below. Do not remove a database volume to make an upgrade pass.

## Restore and owner recovery

### Test restoration without changing the live installation

To test the most recent successful backup after changing storage or keys, run:

```sh
python3 scripts/hosted.py restore-test
```

To test a specific completed archive, replace the example path with its exact path in your registered backup directory:

```sh
python3 scripts/hosted.py restore-test --archive /mnt/offsite/athlete-panel/recorded-archive.fgr
```

The command authenticates the selected archive and selects its matching release, then uses the same isolated runner as upgrade preparation. It publishes no ports, uses an internal network and its own PostgreSQL volume, mounts only the selected archive/key, and leaves provider jobs paused. It validates schema, persisted data, app and worker. Cleanup verifies run-specific labels before removing resources. An interruption is resumable; `cancel` can discard an isolated test's temporary resources without altering live data. Ensure enough spare disk/memory for a second database/application and source extraction; resource contention can still affect the live VPS. No monthly scheduler is installed. Keep the resulting evidence, and separately exercise recovery on another machine with independently recovered keys to prove loss-of-VPS recovery.

### Managed recovery after a failed update

Find the final recovery snapshot in `pending.backup.file` in the status output, or in `backup.file` in the saved upgrade operation record.

```sh
python3 scripts/hosted.py status
```

Replace the example path below with that filename under your installation’s registered backup directory. Recovery returns data to that snapshot. Later writes are absent from the recovered database, and the current database is retained.

```sh
python3 scripts/hosted.py recover --archive /mnt/offsite/athlete-panel/recorded-archive.fgr --confirm-recovery
```

Recovery selects compatible tools and authenticates the archive before stopping services. It creates a uniquely named database and restores the snapshot and matching source into new locations. For image-aware archives it reuses the recorded local image or pulls the archived registry digest, verifies its source fingerprint/version, refreshes grants, checks HTTPS/worker readiness and another backup, then switches the application to the restored database. Recovery does not select the newest tag. The owner password and encrypted provider credentials survive; sessions and agent grants are revoked. Sign in again, confirm the saved workspace/history, and test a new save. The prior database is never automatically deleted.

If a custom image has no registry digest, load its saved image before recovery. If the matching image is unavailable, deliberately add `--rebuild-source` to rebuild authenticated archived source. The rebuilt source fingerprint must match; dependency/base-image availability is required. Older archives without image identity automatically use source rebuilds. If recovery tools themselves are unavailable, supply a compatible `--image`, `--local-image` or `--source`; this selects the tools, not permission to run mismatched application code against restored data.

Use `resume` for checkpointed steps. If a restore was interrupted after creating its source directory but before recording completion, the helper refuses to overwrite that ambiguous attempt: run `recover` again to allocate a new database/source location. Preserve the previous attempt for inspection. Restoring an old image alone is never presented as reversing a database migration.

### Managed recovery after losing the VPS

1. On the replacement Linux server, install Python 3, Docker Compose and Buildx, and obtain a reviewed deployment bundle containing a compatible controller (or source release for advanced recovery). For remote mode, mount the original remote backup directory at the recorded path. For local mode, recover an independently preserved archive into the recorded private directory (0700, controller-owned); this is possible only if a copy survived outside the lost server. Point the original domain at the replacement server. Public ports 80/443 must reach it.
2. Recover the protected operator kit into the chosen state location: `.env`, `.secrets/backup-key`, `installation.json` and, for remote mode, `.secrets/backup-storage.json`. Use directories mode 0700, files mode 0600, owned by the account running the controller. Keep the recorded project/database identity and backup mode. Do **not** run fresh installation or generate replacement keys.
3. Run the same `recover --archive ... --confirm-recovery` command above. It starts a fresh PostgreSQL cluster when absent; old checkout paths are not required. Missing registry images are pulled by recorded digest. For custom/legacy images, supply compatible recovery tools and either load a saved image or use the archived-source rebuild fallback.
4. Sign in, verify records and provider-credential availability, create a new record and verify a new backup. Confirm certificate renewal and retain independent recovery evidence. Only an actual second-server exercise establishes disaster recoverability.

The recovered kit must retain the original application encryption key **and** independent backup key. Archive authentication fails before a database replacement when either is missing/wrong. A changed remote-storage source fingerprint needs deliberate operator review, not bypassing the checks.

### Advanced manual restore and owner recovery

Restoration is a deliberate replacement operation. Obtain the selected `.fgr`, its backup key and its original application `ENCRYPTION_KEY` from their separate stores. Stop web, worker and backup before touching data. For an existing usable instance enable maintenance first. The restore command requires `--confirm-replace`, refuses administrative databases, requires an empty target or a recognized maintained instance with no extra tables, and always extracts source to a new directory.

Prefer recovery into a **new database** so the current state remains available for diagnosis. Against the running dedicated Compose database service, create a distinctly named database, then change `POSTGRES_DB` in the recovery checkout's protected `.env` to that name. Do not change the database password or key accidentally when selecting the target.

```sh
docker compose --profile backup stop web worker backup
# Also stop the manager on releases which include it.
docker compose config --services | grep -qx manager && docker compose stop manager
docker compose exec db createdb -U athlete_panel athlete_panel_recovery_20261024
```

After selecting `POSTGRES_DB=athlete_panel_recovery_20261024`, make a protected host recovery directory and mount it into the one-off recovery service. Substitute the recorded archive basename:

```sh
# Choose a new directory. Replace 1000:1000 with the configured backup UID:GID.
recovery_dir=$(mktemp -d "$PWD/recovery.XXXXXX") &&
  sudo chown 1000:1000 "$recovery_dir" &&
docker compose --profile backup run --rm --no-deps \
  -v "$recovery_dir:/recovery" recovery \
  pnpm restore /backups/recorded-archive.fgr \
  --confirm-replace --source-dir /recovery/matched-source
```

The entire archive authenticates before source extraction or target database modification. A missing/wrong key, tampered archive, mismatched application key or migration checksum fails before replacement. `pg_restore` applies its work in one transaction. If a later verification fails, leave services stopped and investigate. The successful restore sets maintenance on, clears sessions and previous-machine worker/backup status, revokes agent grants and requeues interrupted jobs; the original owner password and encrypted provider credentials are retained.

Use the recovered `matched-source` as the release source. The one-off recovery service writes files as the configured backup UID and GID. Keep the output directory private and transfer the recovered source to the deployment owner if it is a different account. With the shipped Caddy ingress, check that the recovered Caddyfile matches the verified, non-secret release configuration, then run `chmod 0644 "$recovery_dir/matched-source/Caddyfile"` before recreating Caddy. Leave its parent directory at 0700 and the keys and environment file at 0600. Recover `.env` and keys separately, retain the same Compose project name/volume mapping, select the recovered database, install pinned dependencies and build that source. Run `docker compose run --rm --no-deps admin pnpm db:migrate` from that matching source to restore runtime grants (dumps deliberately contain no ACLs). Verify composition/schema before serving it. Start web/worker, inspect HTTPS health and saved workspace/history in maintenance, then disable maintenance using the documented operation. Restart the backup sidecar with the recovered release. Keep the old database until the owner has verified the recovery; deleting it is a separate explicit action.

If you forget the password, lose the setup code or let it expire, use `pnpm run owner recover --password-stdin` with protected stdin through the installed `admin` service. On a local checkout, first [load your trusted configuration](#prerequisites-and-configuration) in a private shell and run the same recovery command there. Refresh the browser and sign in with the replacement password. This invalidates all sessions and grants but does not erase training data. If the application encryption key is lost, encrypted Garmin credentials cannot be recovered from the database alone; restore the matching key or deliberately reconfigure provider credentials through an authorized recovery process.

## Extension and documentation maintenance

Use [the plugin-development skill](../.agents/skills/athlete-panel-plugin-development/SKILL.md), public SDK/contracts/UI and the personal plugin directory. Source plugins are trusted application code, not a security sandbox. Review code and permissions before including it in a build; retain personal source, manifests and migration files across upgrades. The scaffold only creates files; activation follows the maintenance/build/migration procedure above.

Keep canonical skills under `.agents/skills`; regenerate and check Claude adapters after edits. Use the [feature template](templates/Feature-Template.md) for a new capability or changed persisted behavior/permission/contract, update [architecture](architecture.md) for boundary changes, and use an [ADR](templates/ADR-Template.md) for consequential decisions. Preserve the supplied framework/templates and legacy checkout. Follow [framework validation](Framework-Guide.md#validation), including semantic review beyond automated link checks. No command or passing test in this guide asserts that a real private server has already been deployed.

### Printable training week example

The standard build includes [Printable training week](features/printable-training-week.md). Open **Plugins** and turn it on to add **Printable week** to navigation. Turn it off to close its page and remove the entry. To omit the code from a custom release, remove the entry from its reviewed composition and use the coordinated deployment procedure.

Install this release through [local updates](#updating-a-local-checkout) or [coordinated upgrades](#coordinated-upgrades-and-plugin-activation), including the normal migration step. It records bundled code and initializes the saved switch from the old deployed state. Reload older browser tabs. If a request was outstanding, use **Apply request now** or **Withdraw request** in Plugins. For deployment-based plugins, withdraw requests before staging. After a successful stage, Plugins shows the staged choice. If the owner selects **Request revised build**, stage the candidate again before building. A failed stage must be retried before using its output. Keep the matched pre-upgrade backup and release for rollback.

Use the [isolated browser workflow](#verification) with the standard build and run `pnpm test:e2e tests/e2e/printable-week.spec.ts`. It switches activation through the owner interface, checks bookmarks, exercises the print views, and records desktop/phone screenshots in both themes and desktop PDFs. CI also builds a composition without the example and sets `PRINTABLE_WEEK_OMITTED=true` to verify that release.

## Runtime database access and existing installations

When reusing a login, the migration account needs `CREATEROLE` and `ADMIN OPTION` on the runtime role unless it is a superuser. PostgreSQL 17 grants that option to a non-superuser role creator automatically. Provisioning checks that the runtime role has `NOINHERIT`, no role memberships, no database or schema ownership and none of `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `REPLICATION` or `BYPASSRLS`. If this check fails, configure a dedicated restricted role before retrying. Provisioning leaves the rejected role unchanged.

Migrations and owner recovery require the administrative connection. Web/worker receive `athlete_panel_app`, which has schema usage and table read/write permissions, but cannot create roles, databases, schemas or temporary tables, truncate tables, or write directly to the owner table or migration journal. Two protected functions allow a verified legacy hash upgrade or a verified [owner password change](features/owner-sessions.md). Apply host migration 007 and refresh role grants together during the [coordinated upgrade](#coordinated-upgrades-and-plugin-activation). Grants are refreshed after every migration for new plugin tables. This is a dedicated single-application database: provisioning removes PUBLIC create/temporary privileges and must not be applied to a shared unrelated database.

For an existing installation, take a verified pre-change backup, stop application processes, add a new independent `APP_DATABASE_PASSWORD`, retain the current administrative password as `POSTGRES_PASSWORD`/`ADMIN_DATABASE_URL`, and change runtime `DATABASE_URL` to `athlete_panel_app`. Build the candidate image, run its migration command through `admin`, then start web/worker and verify login and a save. This changes permissions without migrating or deleting athlete records. The repository does not apply this transition to an already running owner instance automatically.

## Operational feedback and release rehearsal

To identify the running web app, sign in and open **Settings → App status** or **Plugins → App status**. **Application version** shows the root package version and the first 12 characters of the release commit or custom source fingerprint. In development, **Source at startup** describes the source when the web server started. See [running application version](features/application-version.md) for compatibility and verification.

The continuously running worker schedules a Garmin recent import about once per hour while connected and unpaused, refreshing the latest seven days. It checks eligibility approximately every 30 seconds between job steps. This is an interval from the latest recent job’s creation, not a fixed clock-hour appointment. Ongoing jobs, provider backoff and maintenance can delay execution. Initial history and genuinely unscanned periods remain eligible for automatic import; already scanned older history is not revisited periodically, except that a daily late upload check reads the activities of the last 30 days again (about two Garmin requests). Corrections or late uploads of activities older than 30 days, or of health data older than seven days, affecting previously scanned dates require **Refresh date range**, selecting **Activities**, **Health** or **Both**. Outstanding reconciliation jobs are retired through existing job cancellation protections, retaining their checkpoints and diagnostics. A scheduler code change requires restarting the local worker or rebuilding/redeploying the hosted image; no database migration is needed for an interval change.

App status refreshes every 30 seconds while open in Settings or Plugins. The worker records a heartbeat about every five seconds, and a heartbeat older than 90 seconds is marked unavailable. A failed scheduling/job iteration persists a sanitized failure state and count; only a successful iteration clears it. Raw exception messages are not stored. Worker health checks fail for both stale and failed states. Backup status distinguishes not configured, in progress, failed, potentially stalled (over one hour), recent and overdue (over 26 hours). A recent verified local backup is healthy, with neutral supporting text explaining that no off-server copy is configured and server loss remains unprotected. Failed, missing, stalled, overdue or unverified backups show troubleshooting advice; a previous successful local backup does not hide a newer problem. Failure status never includes keys, raw database errors or private paths. If the database itself is unavailable, status cannot be persisted; inspect container logs too. A recorded next-run time is the configured schedule, not proof the scheduler is still alive. Verified remote protection requires registered remote storage; an archive with unknown or unverified storage is labelled as unverified off-host protection.

Garmin shows a saved key as waiting for verification until a successful account-bound import. Key replacement requires new verification. Import activity shows the current stream/date window and retry time; coverage reports totals across all windows. The Garmin page provides pages of 50 windows, filters for failed/unavailable periods, and a date-range refresh action with Activities / Health / Both (default Both); the embedded workspace snapshot remains capped. A verified account with failed/unavailable history is explicitly marked as needing attention. The active job is selected independently of recent job-list limits. Missing days/measurements are explicit. It does not invent a percentage or guarantee Garmin retains all historical data.

Run `python3 scripts/rehearse-release.py` for an isolated container rehearsal. Python 3 and Docker are required. See [release checks](release-readiness.md) for its boundaries, secret scanning, final publication-tree review and actual off-host/server acceptance. Existing application data is not a test fixture.

## Hosted workflow rehearsal

```sh
python3 scripts/rehearse-hosted.py
```

The harness runs the actual controller in private temporary state with unique Compose projects/volumes, generated synthetic credentials and loopback HTTPS using Caddy’s local CA. It never loads the owner configuration. It exercises installation, repeat-install preservation, restart persistence, missing-storage rejection, a real forward migration, interruption immediately after commit and resume, old-artifact rejection, matched-source restoration with login/new saves/backups, and a replacement empty cluster with independently copied keys. Supply `--image <local-tag>` to reuse a built base image; it is retained. The ordinary managed rehearsal uses local mode; its `--registry` variant retains synthetic remote mode. The adoption rehearsal covers remote/Caddy and local/external ingress, including manual restore tests and recovery to the initially adopted image. Synthetic remote storage is available only through the imported test harness, never a public CLI flag. The container guard also requires loopback origin and a `_test` database for that fixture. This is not an actual NFS/SMB/SSHFS or physical second-server test.

## Shared UI component maintenance

The web and UI workspaces carry `components.json` files. Source is owned by `packages/ui/src/components`, exported through `@athlete-panel/ui`, and scanned by `packages/ui/src/styles/shadcn.css`. The selected generator is shadcn **4.22.1**, `radix-nova`; runtime dependency versions are exact in the UI manifest and transitive dependencies are pinned by pnpm. Generate a component from the repository root with `pnpm dlx shadcn@4.22.1 add <component> --cwd apps/web`, review all generated changes, and retain the local theme, wrapper and focus adaptations. Do not overwrite existing source without reviewing the diff.

Use `pnpm install --frozen-lockfile` to reproduce dependencies. Run `pnpm check`, `pnpm build` and the existing isolated browser workflow after shared UI changes. The browser matrix covers both themes, six calendar widths, tooltips/popovers, nested overlays, native form behavior, agent approvals and Garmin fixtures. Maintain representative screenshots across plugin pages. This migration needs no SQL migration; rollback restores the previous source and lockfile and rebuilds/restarts through the normal local or authorized deployment procedure.

## Garmin sport contract upgrade

The [sport planning specification](features/garmin-sport-planning.md) introduces contracts/training/history version 2 without a new SQL migration: optional values remain in existing JSON records. Coordinate the pinned plugin composition, regenerate references/registry with the canonical commands above, then build and deploy with a verified matching backup. Older releases may reject newly saved types or prescriptions.

Activity-only historical reimport is the supported way to enrich existing imported records with Garmin groups/subgroups, TSS/IF/normalized power, elevation loss, max heart rate and time in heart-rate zones. It retains stable activity IDs and annotations. Resolve classification conflicts through the existing UI before retrying a failed import window; never bypass link validation or infer identity from a title.
