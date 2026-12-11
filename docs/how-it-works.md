# Why Athlete Panel, and how it works

## Why Athlete Panel?

Training plans, activity history and day-to-day context belong together. Athlete Panel brings them into a private workspace you can run on your own infrastructure, with no required author-operated backend, hosted database or model subscription.

Self-hosting lets you choose where records are stored, when to upgrade, how to back up, and which integrations receive access. You also take responsibility for maintaining the server and protecting its data. Garmin supplies activity and daily health records. The Sync for Health iPhone app sends Apple Watch workouts to your instance. An optional external agent uses the model service you choose.

## How it works

The browser connects to your Athlete Panel web application. A separate worker processes durable PostgreSQL-backed jobs, including Garmin synchronization. The same domain validation powers manual edits and reviewed agent proposals.

For a private server, the supplied Compose configuration runs **Caddy → web app**, alongside the **worker**, **PostgreSQL** and an optional **scheduled backup service**. Caddy handles HTTPS and reverse proxying. PostgreSQL has no published port in this production configuration.

| Layer                | Technology and role                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------- |
| Web interface        | TypeScript, React, Next.js, Tailwind CSS, shared shadcn/Radix primitives and Lucide icons              |
| Data and validation  | PostgreSQL 17, postgres.js, explicit SQL transactions and Zod runtime contracts              |
| Background work      | Database-backed jobs with leases, retries and persistent checkpoints                         |
| Extensions           | Build-time plugin composition with validated dependencies and separate client/server entries, plus instant live toggling (`activation: "live"`) in **Plugins** for bundled optional client plugins ([ADR 029](decisions/029-live-plugin-pages.md), [ADR 035](decisions/035-live-workout-actions.md)) |
| Agent access         | Local TypeScript CLI and scoped JSON HTTP API; owner approval in the browser                 |
| Packaging and checks | pnpm, Docker Compose, Caddy, Vitest, Playwright and a GitHub Actions verification workflow   |

The architecture targets a single owner on a private instance. Team accounts, public signup, billing and a plugin marketplace are outside the current scope. See [architecture](architecture.md) for boundaries and data ownership.
