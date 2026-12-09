# Athlete Panel

**A self-hosted home for your training, your progress, and the sports you love.**

Athlete Panel brings training plans, activity history and everyday context into one private workspace. The project is growing toward support for **endurance, multisport and strength training**—from trail running and cycling to triathlon and gym sessions.

Plan your sessions, import what you actually did, review your week, and adjust what comes next. Your instance stores your training and health records in PostgreSQL under your control.

Start with manual planning and add workouts from Garmin or Apple Health. Connect an external AI agent to propose changes that **you review and apply**.

**[Fresh install on Linux AMD64](docs/development.md#private-server-installation)** · [Try it locally](#try-it-locally) · [Upgrade an existing server](docs/development.md#coordinated-upgrades-and-plugin-activation) · [Garmin](#garmin-integration) · [Apple Health](#apple-health-integration) · [AI agents](#ai-agent-integration) · [Contributing](#development-and-contributions) · [Documentation](#documentation)

The docs on `main` describe the development version. Find the docs for your installed release and see what’s coming next in the [changelog](docs/changelog.md).

> **Developer preview · One athlete per instance.** The release report records automated installation and recovery checks with synthetic data. Public HTTPS on your domain, recovery on another machine from an off-host backup, and imports from your Garmin account still need checks on the intended installation. [Latest stable verification report](https://github.com/bidulelabs/athlete-panel/releases/latest/download/verification.json) · [Operator checklist](docs/release-readiness.md#operator-acceptance-on-the-intended-server)

## Why Athlete Panel?

Training plans, activity history and day-to-day context belong together. Athlete Panel brings them into a private workspace you can run on your own infrastructure, with no required author-operated backend, hosted database or model subscription.

Self-hosting lets you choose where records are stored, when to upgrade, how to back up, and which integrations receive access. You also take responsibility for maintaining the server and protecting its data. Garmin supplies activity and daily health records. The Sync for Health iPhone app sends Apple Watch workouts to your instance. An optional external agent uses the model service you choose.

## Sports and training styles

You might be preparing for your first trail race, enjoying long rides, balancing triathlon disciplines, building strength, or simply finding a consistent routine. Athlete Panel aims to make room for those different goals and for athletes of different experience levels. You do not need to race or identify with just one sport to help shape the project.

Here is what the current preview supports:

Planning now follows Garmin sport groups and subgroups, with separate hiking and mountaineering, swimming, winter sports, rowing/paddling and gym/strength selections. Rest days sit outside the sport taxonomy. Workouts can include planned elevation, intervals and ordered strength prescriptions. Completed sessions can also record the weight used for each exercise. Unknown Garmin types remain explicitly unresolved. See [sport planning](docs/features/garmin-sport-planning.md) for the catalog source and compatibility limits.

## Key features

- **Plan your training:** individual workouts, scheduled or undated plans, structured intervals, duplication, rescheduling and explicit ordering controls. Use Garmin groups/subgroups, rest days, planned elevation and ordered strength exercises.
- **Keep context close:** notes, races, goals, availability, injury constraints, heart-rate zones and cycling FTP.
- **Record what happened:** completed, partial and skipped sessions; actual duration and distance; effort and notes. Manually link an imported activity to a workout without counting the pair twice.
- **Understand each week:** planned versus recorded duration, running/cycling distance and elevation, sleep and HRV averages, session status and clickable details. Missing measurements remain visible.
- **Import Garmin history:** activity summaries and selected health data, automatic recent sync, resumable historical imports and visible coverage/errors. Garmin groups and subgroups remain distinct; unfamiliar identities are explicitly unresolved.
- **Make the calendar yours:** light/dark themes, phone layouts, configurable week starts, timezone and metric/imperial preferences, and keyboard-accessible controls.
- **Work with external agents:** approve bounded access, review proposed training changes, apply them atomically and undo a batch when later edits do not conflict.
- **Extend your instance:** trusted source plugins, typed contracts, a scaffolder and an opt-in printable training week example (disabled by default).
- **Operate independently:** local background jobs, console account recovery, encrypted backup/restore tools and coordinated upgrade procedures.

## Preview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/calendar-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/calendar-light.png">
  <img src="docs/images/calendar-dark.png" alt="Athlete Panel calendar with an expanded weekly summary showing planned and recorded training, session status, elevation, sleep, HRV and workout cards." width="100%">
</picture>

_Actual application screenshots using synthetic training and health records, captured during local browser verification. [Light view](docs/images/calendar-light.png) · [Dark view](docs/images/calendar-dark.png)._ To run your own instance, follow the [fresh install guide](docs/development.md#private-server-installation) for the [latest stable release](https://github.com/bidulelabs/athlete-panel/releases/latest).

## How it works

The browser connects to your Athlete Panel web application. A separate worker processes durable PostgreSQL-backed jobs, including Garmin synchronization. The same domain validation powers manual edits and reviewed agent proposals.

For a private server, the supplied Compose configuration runs **Caddy → web app**, alongside the **worker**, **PostgreSQL** and an optional **scheduled backup service**. Caddy handles HTTPS and reverse proxying. PostgreSQL has no published port in this production configuration.

| Layer                | Technology and role                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------- |
| Web interface        | TypeScript, React, Next.js, Tailwind CSS, shared shadcn/Radix primitives and Lucide icons              |
| Data and validation  | PostgreSQL 17, postgres.js, explicit SQL transactions and Zod runtime contracts              |
| Background work      | Database-backed jobs with leases, retries and persistent checkpoints                         |
| Extensions           | Build-time plugin composition with validated dependencies and separate client/server entries |
| Agent access         | Local TypeScript CLI and scoped JSON HTTP API; owner approval in the browser                 |
| Packaging and checks | pnpm, Docker Compose, Caddy, Vitest, Playwright and a GitHub Actions verification workflow   |

The architecture targets a single owner on a private instance. Team accounts, public signup, billing and a plugin marketplace are outside the current scope. See [architecture](docs/architecture.md) for boundaries and data ownership.

## Quick start

| Goal | Start here |
| --- | --- |
| Install on a new Linux AMD64 server | [Download the release bundle and install](docs/development.md#private-server-installation) |
| Run on your computer or contribute | [Start from a local checkout](#try-it-locally) |
| Upgrade a managed private server | [Deploy a new release](docs/development.md#coordinated-upgrades-and-plugin-activation) |
| Test a backup on a running installation | [Test restoration without changing live data](docs/development.md#test-restoration-without-changing-the-live-installation) |
| Update an existing local checkout | [Local update and recovery](docs/development.md#updating-a-local-checkout) |

### Try it locally

This route runs the web app and worker on your computer, with PostgreSQL in Docker. It needs no Garmin or AI credentials. The shell examples assume a Unix-like terminal.

**Prerequisites:** a maintained Node.js **22** release (minimum **22.13**, use current security patches), pnpm **11.28.8**, and a running Docker Engine/Desktop with Compose v2. If pnpm is missing, install the version pinned in `package.json`: `npm install --global pnpm@11.28.8`.

#### 1. Install and set up

Clone or download this repository, open a terminal in its root, and run:

```sh
pnpm install --frozen-lockfile
pnpm run setup
```

Setup checks your tools, generates private database passwords and an encryption key, starts PostgreSQL in Docker, and initializes the database. **You only choose and confirm your login password** (12–256 characters). Your password is visible in the terminal while you type and confirm it.

There is no need to copy `.env.example`, generate keys, construct database URLs or load environment variables manually. Generated settings are saved in an owner-readable `.env` file excluded from Git. Keep a separate private recovery copy: its encryption key is needed to recover encrypted Garmin credentials. Backups are configured separately.

Setup can resume an interrupted fresh installation. Running it again preserves existing credentials, data and your account. It does not automatically upgrade an existing database. If storage exists but `.env` is missing, it stops and explains how to recover the configuration.

#### 2. Run Athlete Panel

```sh
pnpm run local
```

This loads the saved configuration, ensures PostgreSQL is running, and starts **the web app and background worker together in one terminal**. Administrative credentials are kept out of both application processes.

Open **[http://127.0.0.1:3000](http://127.0.0.1:3000)** and sign in with your chosen password. `http://localhost:3000` also works locally; use the same address consistently because login cookies belong to that hostname. You can start planning immediately; Garmin and AI connections are optional.

Press **Ctrl+C** to stop the web app and worker. PostgreSQL stays running and its Docker volume retains your data. Run `pnpm run local` again next time; you do not need to repeat setup. The worker must stay running for imports and automatic synchronization; the browser tab can be closed.

After your first sign-in, welcome setup confirms your timezone, units and first day of the week. Choose Garmin, Apple Health, both, or skip to the calendar. Manage providers later under **Settings → Activity sources**.

These commands target macOS/Linux terminals; Windows users need WSL2 with Docker integration. See [local setup troubleshooting](docs/development.md#local-setup-troubleshooting) for existing configuration, occupied ports and interrupted startup. The [development and operations guide](docs/development.md) owns advanced commands and recovery procedures.

## Installation and configuration

### Hosting on your server

For a new **Linux AMD64** server, use the published deployment bundle. It pins the tested container image and includes the installer. You need Python 3.10+, Docker Engine with Compose v2 and Buildx, a domain pointing to the server, and ports 80 and 443 reachable. The default backup stays on the server. You can choose a mounted remote destination during installation. [Fresh install and first sign-in](docs/development.md#private-server-installation) · [Latest stable release](https://github.com/bidulelabs/athlete-panel/releases/latest)

If Athlete Panel is already running, choose the guide for your installation. [Upgrade a managed server](docs/development.md#coordinated-upgrades-and-plugin-activation) · [Adopt an existing manual Compose installation](docs/development.md#adopting-an-existing-compose-installation) · [Update a custom image or source build](docs/development.md#custom-images-and-source-upgrades)

The following configuration reference is for advanced/manual deployments; the guided workflow generates these values:

| Setting                                                    | Purpose                                                                                                                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                             | Host-side database connection; production Compose builds its internal URL from the PostgreSQL settings                                                                                |
| `ADMIN_DATABASE_URL`, `POSTGRES_PASSWORD`                  | Administrative access for console setup/migrations/recovery; generated by local setup                                                                                                 |
| `APP_DATABASE_PASSWORD`                                    | Separate restricted application password, generated by local setup; changing a file alone does not rotate an initialized database password                                            |
| `ENCRYPTION_KEY`                                           | Application key for encrypting provider credentials; retain a separate recovery copy                                                                                                  |
| `APP_ORIGIN`, `COOKIE_SECURE`                              | Canonical browser origin and session-cookie policy; local HTTP permits the two loopback names described above, while production Compose uses an exact HTTPS origin and secure cookies |
| `ATHLETE_PANEL_DOMAIN`, `ATHLETE_PANEL_RELEASE`            | Server hostname and distinct local image tag for a deployment                                                                                                                         |
| `BACKUP_DESTINATION`, `BACKUP_KEY_FILE`, `BACKUP_HOUR_UTC` | Backup storage, separate encryption-key file and UTC schedule                                                                                                                         |

[`.env.example`](.env.example) lists the settings. The [configuration reference](docs/development.md#prerequisites-and-configuration) explains defaults, key requirements and test-only variables. `pnpm run setup` and `pnpm run local` load configuration themselves. Advanced standalone administrative scripts need the explicit environment loading described in the guide; Compose reads `.env` itself.

### Backups, updates and recovery

Backup tooling creates encrypted archives containing the database and matching source/composition/configuration metadata. Secret files and encryption keys are excluded. Guided hosted installation enables the backup service automatically; manual Compose installations enable its profile explicitly; storing an archive on the same server is not off-host recovery.

Before an upgrade, enter maintenance, create and verify a matched backup, stop the application processes, validate the candidate composition, apply migrations and check readiness before reopening writes. Code rollback requires compatible persisted contracts and schema; otherwise restore the matched snapshot. Follow the [upgrade procedure](docs/development.md#coordinated-upgrades-and-plugin-activation) and [backup policy](docs/development.md#backup-policy-and-monitoring).

## Garmin integration

Athlete Panel uses **Garmin's official Garmin Connect Personal API**, which Garmin provides for individuals accessing their own data. This is distinct from Garmin's commercial, multi-user developer integrations. The application uses a personal API key; it does not scrape Garmin Connect or ask for your Garmin password. See [Garmin's Personal API documentation](https://developer.garmin.com/gc-developer-program/personal/personal-api/) and [Personal API FAQ](https://developer.garmin.com/gc-developer-program/personal/personal-faq/).

1. Create a Personal API key in Garmin Connect using Garmin's instructions and terms.
2. Choose **Add Garmin** during welcome setup or in **Settings → Activity sources**, then enter the key. You can enter the expiry date shown in Garmin Connect here or add it later in **Garmin import**. Calendar and Garmin import remind you starting seven days before that date.
3. Keep the worker running. Recent data imports first, followed by historical traversal; watch progress and coverage in the application.

The server exchanges the key for a short-lived bearer token and obtains a new token when needed. Garmin documents a maximum token lifetime of 24 hours, bounded by key expiry, with no refresh token. [Authentication details](https://developer.garmin.com/gc-developer-program/personal/personal-faq/).

| Imported data | Available in Athlete Panel                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------- |
| Activities    | Sport, recorded date/time, duration, distance, elevation and available summary heart-rate data |
| Sleep         | Total duration, Deep/Light/REM/Awake durations and sleep score                                 |
| Daily health  | Resting heart rate, overnight HRV, steps, stress and Body Battery                              |

With automatic synchronization enabled, the worker schedules a recent import about every hour and refreshes the latest seven days to catch corrections. Initial history imports and recovery of unscanned periods are duplicate-safe and resumable. Already scanned older history is not rescanned automatically. Corrections or late uploads affecting previously scanned dates older than seven days require **Refresh date range**, with **Activities**, **Health** or **Both** (the default). Activity-only refresh does not fetch health data. Activity pagination has no application start-date cutoff; health scans use an internal January 1, 2000 boundary and continue through empty windows. Long scans can take time, especially under rate limits.

**Coverage depends on Garmin, the account and the device.** Completing traversal does not prove that every historical record or metric was available. Missing values, unsupported streams and failures are surfaced. Disconnecting removes credentials and stops sync while retaining imported history.

Garmin imports are read-only: there is no Garmin workout/plan export or automatic FIT/GPS-track import. The separate optional [Race analysis plugin](docs/features/race-analysis.md) accepts owner-uploaded GPX courses and GPX/FIT reference efforts. Using an official API does not imply Garmin endorsement of Athlete Panel. Field mappings, failure behavior and verification limits are documented in [Garmin import and health](docs/features/garmin-import.md).

## Apple Health integration

Choose **Add Apple Health** under **Settings → Activity sources** or during welcome setup to connect the free Sync for Health iPhone app. Apple Watch workouts appear in Calendar and Activities alongside Garmin rides. A new recording links automatically when there is one compatible workout and one compatible recording on that day. If a route is included, download its GPX from the activity details. [iPhone setup and import behavior](docs/features/apple-health-import.md)

## AI agent integration

Athlete Panel separates **training assistance** from **application development**. Both use an external agent of your choice; the application has no embedded chat, model SDK or required AI subscription.

### Propose training changes

From a local checkout with dependencies installed:

```sh
pnpm agent connect --url http://127.0.0.1:3000
```

Ask your AI agent to run the command in your conversation, or run it in your terminal. It opens the approval page. Sign in and enter the code from the same conversation or terminal. For a remote instance, supply its HTTPS address. Use `--no-open` to print the approval link.

The approval form starts with the past year of history and the next 12 weeks for proposals. You choose which history dates and categories the agent may read. You can grant history alone for analysis. If you also allow suggestions, choose a separate planning period: the agent can read training context for those dates and submit proposed changes. Private notes are off by default and have separate controls for history and planning. Access defaults to one week. Choose an expiry of up to one month (30 days), then approve.

After approval, the permission receipt shows what you shared and when access expires. When the command saves your credential, it prints **Connected.** in the AI conversation or terminal where you started. If the command timed out, run it again there. While access is active, you can reopen the receipt from the original approval link.

For example, you can share the past four weeks and allow suggestions for the next two. The agent can review those weeks and suggest moving Tuesday’s run to Thursday. The calendar changes only when you review and apply the proposal in **Agent workspace**.

Then ask your agent:

> Read the training-planning skill linked in AGENTS.md. Review my recent training and availability, and propose adjustments to next week's pending workouts. Explain the changes for my review.

The training skill loads the [coaching workflow](.agents/skills/athlete-panel-training-coaching/SKILL.md) for program creation and workout adjustments. The agent reads your context first, asks brief questions only when missing answers would materially change the plan, and proceeds directly when it has enough information. For a request such as “Generate a three-month trail-running program,” it clarifies unresolved goals, dates, availability, terrain and constraints, then prepares the requested program. Essential questions wait for your answer; minor assumptions are stated. This conversation happens in your agent, without requiring a special planning mode. Your answers do not apply calendar changes.

With history access, the agent can read the approved period:

```sh
pnpm agent history summary --period week --out private-exports/history.json
```

With planning access, it can read the planning context and submit a proposal it has prepared:

```sh
pnpm agent context --out private-exports/context.json
pnpm agent propose --file private-exports/proposal.json
```

The agent prepares the proposal file using the [training skill](.agents/skills/athlete-panel-training-planning/SKILL.md) and shared schemas. You review the exact diff in **Agent workspace** and apply it yourself. Validation, scope and freshness checks run again at application time; a stale or invalid batch writes nothing.

New planning connections also allow proposals to create races and dated goals by default. Uncheck **Allow proposals to create races and goals** during approval to disable this. Existing connections keep their original permissions; reconnect to enable event creation. Events use the same proposal dates and notes permission, and can be reviewed/applied together with a training plan. Agents cannot edit or delete existing events. Obvious duplicates are blocked, including when an event is added while a proposal is awaiting review.

They also allow proposals to change [plan phases](docs/features/plan-phases.md) by default: phases with a focus and optional weekly hours, distance and climbing targets, within the proposal dates. Uncheck **Allow proposals to change plan phases** during approval to disable this; existing connections need to reconnect.

Tell your agent how a workout went, including any weights, sets and reps. For example, “I did 35 minutes, effort 7/10, and three sets of split squats for 8, 8 and 6 reps per side with two 6 kg kettlebells.” If you need a new connection, the agent can request the workout’s performed date. Choosing **Yes, for me to review** includes workout logging for the approved dates. Review the proposed log before saving it. Garmin and Apple Health supply the measurements for linked sessions. [Workout log proposals](docs/features/agent-training.md#workout-log-proposals)

The CLI saves its credential in `~/.config/athlete-panel/agent.json` with owner-only file permissions. It is **not encrypted on disk**. Grants expire, and you can revoke them in the app. The agent may read or propose only within the access you approved. Context and proposal files can contain personal data; keep them private and out of version control.

### Build a personal extension

Ask a coding agent to read the [plugin-development skill](.agents/skills/athlete-panel-plugin-development/SKILL.md), then describe the feature you want. For example:

> Add a printable training week with planned sessions, intervals and strength exercises. Use public contracts, make notes optional, and preview it with synthetic data.

The [printable training week example](personal-plugins/printable-training-week) demonstrates this architecture. It ships off by default. Turn it on in **Plugins** to print immediately. The [activation and preview guide](docs/development.md#printable-training-week-example) covers upgrades and custom builds. New code requires review, composition validation, a build and restart. Installed features continue working after the agent exits.

### Supported interfaces

| Interface         | Current support                                                                        |
| ----------------- | -------------------------------------------------------------------------------------- |
| CLI               | Browser approval, scoped history reads, planning context and proposal submission                     |
| HTTP API          | History grants allow `POST /api/agent/history-{discover,summary,records,context}`. Planning grants allow `GET /api/agent/context` and `POST /api/agent/propose`. |
| Repository skills | Canonical `.agents/skills/` instructions and generated `.claude/skills/` adapters      |
| MCP               | Not implemented                                                                        |

Skill files can be read by other harnesses; automatic discovery depends on the installed harness and has separate verification gates. This is a documented CLI/HTTP workflow, not a claim of universal agent compatibility. See [agent training](docs/features/agent-training.md) and the [CLI reference](docs/development.md#external-agent-cli).

## Using your workspace

**Take workouts offline.** Open Athlete Panel online while signed in. It automatically saves the previous two weeks, this week and the next two, including workout details. If you add the app to your phone’s home screen, open it there once online. When the **You’re offline** banner appears, tap any saved workout to read its interval targets or strength sets. **Offline details** in the Calendar footer or offline banner shows the saved dates and lets you remove them from this device. [Offline calendar](docs/features/offline-calendar.md)

- **Plan a week:** set your timezone, units and week preference in Settings; create workouts in Calendar or arrange a block in Training plans.
- **Record a session:** log completion, actuals and effort manually, or link a matching activity from Garmin or Apple Health.
- **Review and adjust:** expand a week header to compare planned and recorded training, inspect sleep details, then revise pending sessions yourself or review an agent's proposal.

## Privacy and security

Your database runs on your infrastructure. The application does not require an author-hosted account service or model backend. Self-hosting gives you control over storage and access; it does not automatically secure a server.

- **Credentials:** Garmin keys and cached tokens are encrypted at rest with AES-256-GCM using the server-held application key. Owner passwords use salted scrypt hashes; session and grant tokens are hashed in storage.
- **Access:** your private login stays valid until you sign out or the session is revoked. Console password recovery signs out all devices and revokes agent grants. Login throttling and browser-origin checks protect the application. Use HTTPS for remote access. [Owner sessions](docs/features/owner-sessions.md)
- **Agent sharing:** selected context may be sent to the external agent's model provider. Private narrative notes are excluded by default; applicable goals and injury constraints are still shared. Review the scope before approval.
- **Host authority:** API grants constrain the HTTP workflow. They do not sandbox an agent that also has access to server files, database credentials or your operating-system account. Source plugins likewise run as trusted code.
- **Recovery:** protect `.env`, local agent configuration and exported context. Keep application and backup keys separately recoverable, enable off-host backups, and test restoration.

Report suspected vulnerabilities privately using the [GitHub reporting form](https://github.com/bidulelabs/athlete-panel/security/advisories/new). Include a synthetic example and the affected version. Keep credentials and real athlete records out of reports.

## Development and contributions

Athletes and developers are both welcome to contribute. Share how you train, where the current workflow falls short, or what would make the application easier to use. Feedback from trail runners, cyclists, triathletes, strength athletes and people combining disciplines will help shape broader sport support.

Bug reports, documentation improvements, accessibility work and focused feature contributions are welcome under the [MIT license](LICENSE). For a substantial change, start with an issue describing the problem and proposed scope. Include reproducible steps and synthetic examples in bug reports. Keep personal records out of attachments and report suspected vulnerabilities privately through the [security policy](SECURITY.md#reporting-a-vulnerability).

Use the quick start for local development and read [AGENTS.md](AGENTS.md), the [architecture](docs/architecture.md) and the relevant feature specification before changing behavior.

```text
apps/web/              Next.js web entry point
apps/worker/           Durable job runner
packages/host/         Authentication, jobs, migrations and infrastructure
packages/contracts/    Shared runtime schemas and TypeScript types
packages/plugin-sdk/   Plugin metadata and composition validation
packages/ui/           Shared components and workspace interfaces
plugins/               Bundled application features
personal-plugins/      Owner-maintained extensions
instance/              Pinned composition and generated registries
scripts/               Development and operational tooling
tests/                 Unit, PostgreSQL integration and browser checks
```

Keep feature behavior in plugins and public contracts in the shared package. Use synthetic fixtures, preserve immutable migrations, and update the relevant documentation. The [plugin guide](docs/features/plugins.md) covers extension boundaries, scaffolding and activation.

Run the standard checks from the repository root:

```sh
pnpm check
pnpm build
```

`pnpm check` covers generated-file drift, import boundaries, types, unit tests and documentation. Database integration and browser tests are separate: follow the [verification guide](docs/development.md#verification) to create isolated test storage. Never point tests or demo seeding at a personal instance. The [CI workflow](.github/workflows/verify.yml) defines checks for pushes to `main` and pull requests; its presence is not evidence of a successful hosted CI run.

## Roadmap and current limits

You can already plan swims, rides, runs and strength workouts, including exercises with sets, reps and loads. Log the total weight and equipment used for each prescribed exercise under **Edit completion**. Combined-session planning and richer trail-running workflows remain areas for development. See [sport planning](docs/features/garmin-sport-planning.md).

The [operator checklist](docs/release-readiness.md#operator-acceptance-on-the-intended-server) covers deployment checks. Remaining verification work includes:

- Verify public HTTPS, off-host backup delivery and recovery on a replacement server.
- Expand account/device-specific Garmin conformance and historical-coverage checks.
- Verify an outdoor Apple Watch workout and route with Sync for Health on the intended iPhone and server.
- Record real harness discovery and browser-launch behavior on supported environments.
- Measure representative history performance and restore times.

Workout libraries, advanced training-load/recovery calculations, automatic Garmin FIT/GPS import, offline editing, native notifications and MCP remain deferred. They are not release commitments. The English-language workspace supports one athlete, with online planning and logging and a read-only saved calendar.

## Documentation

- [Public demo](docs/features/public-demo.md) and [deployment setup](docs/demo-deployment.md)

| Guide                                                           | What you will find                                                                                   |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [Development and operations](docs/development.md)               | Setup, configuration, canonical commands, verification, installation, backups, upgrades and recovery |
| [Guided VPS operations](docs/features/hosted-operations.md)     | Installation, verified backups, checkpointed upgrades and matched recovery                           |
| [Guided local setup](docs/features/local-setup.md)              | Generated credentials, password prompts, combined startup and existing-data protections              |
| [First-time onboarding](docs/features/first-time-onboarding.md) | Welcome setup, preferences, activity source choices and saved progress |
| [Architecture](docs/architecture.md)                            | Processes, ownership, contracts, data boundaries and trust                                           |
| [Shared interface](docs/features/shared-ui.md) | Component ownership, themes, modal behavior and migration constraints |
| [Garmin sport planning](docs/features/garmin-sport-planning.md) | Sport hierarchy, rest, elevation, strength, notes and recorded metrics |
| [Training workspace](docs/features/training-workspace.md)       | Planning, calendar, completion, linking, cards and weekly summaries                                  |
| [Offline calendar](docs/features/offline-calendar.md) | Phone installation, five weeks of saved workouts and offline access |
| [Plan phases](docs/features/plan-phases.md) | Phases inside training plans, with a focus and optional weekly hours, distance and climbing targets |
| [Race preparation](docs/features/race-preparation.md) | One plan per race: target, briefing and pacing by course section, proposed by an agent and reviewed by the owner |
| [Garmin import and health](docs/features/garmin-import.md)      | Authentication, normalized records, history traversal, coverage and limits                           |
| [Apple Health workout import](docs/features/apple-health-import.md) | iPhone pairing, workout sync, source selection and GPX download |
| [Activity summary and details](docs/features/activity-summary.md) | Correct a recording’s sport, review recorded duration/distance and see filtered totals |
| [Health history](docs/features/health-history.md) | Recent health review, date presets and independent Calendar navigation |
| [Charts](docs/features/charts.md) | Volume and climbing against the plan, training load and recovery over one period, with exact values |
| [Race course analysis](docs/features/race-analysis.md) | GPX route/profile, terrain and personal finish estimates from uploaded efforts |
| [Reviewed agent training](docs/features/agent-training.md)      | History reads, planning permissions, owner review, apply and undo                                              |
| [Printable training week](docs/features/printable-training-week.md) | Optional read-only weekly print preview and browser PDF export, disabled by default |
| [Cycling ZWO export](docs/features/cycling-zwo-export.md) | Zwift ride preview, download and proposal checks for fixed power, FTP ramps and rider-controlled watt ranges |
| [Smart trainer control](docs/features/trainer-control.md) | Control-only Web Bluetooth FTMS trainer cockpit (ERG, ramps, slope, Quick ERG) for Chromium desktop and Android |
| [Plugins and skills](docs/features/plugins.md)                  | Source extensions, templates, compatibility and agent workflows                                      |
| [Runtime contract reference](docs/reference/contracts.json)     | Generated command and data schemas                                                                   |
| [Execution record](docs/plans/mvp-execution.md)                 | Implementation progress, actual verification and deployment gates                                    |

Contributor instructions live in [AGENTS.md](AGENTS.md). Architectural decisions cover [private persistence](docs/decisions/001-private-instance.md), [plugin composition](docs/decisions/002-source-plugins.md) and [agent mutations](docs/decisions/003-reviewed-proposals.md). The [framework](docs/Framework-Guide.md), guides, templates and design references remain available.

## License and acknowledgments

Athlete Panel is available under the [MIT License](LICENSE). You may use, modify and redistribute it, including commercially, provided you retain the copyright and license notice. See the [licensing decision](docs/decisions/004-mit-license.md) for its scope and rationale.

Third-party dependencies and separately licensed materials retain their own licenses. Athlete Panel builds on the open-source tools listed above. Garmin supplies the Personal API and its documentation. Garmin and Body Battery names belong to their respective owners; this independent project makes no Garmin endorsement claim.

For focused contributions, read [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities privately using [SECURITY.md](SECURITY.md). Maintainers should complete the [public release checks](docs/release-readiness.md) before publishing a release.
