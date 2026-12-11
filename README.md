<p align="center">
  <a href="https://athlete-panel.bidulelabs.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
      <img alt="Athlete Panel. Your training calendar. On your server. Your data stays yours." src="docs/assets/banner-light.svg" width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://athlete-panel.bidulelabs.com"><b>Live demo</b></a> ·
  <a href="#set-it-up">Set it up</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="docs/changelog.md">Changelog</a> ·
  <a href="#feedback">Feedback</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://github.com/bidulelabs/athlete-panel/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/bidulelabs/athlete-panel"></a>
  <a href="https://github.com/bidulelabs/athlete-panel/actions/workflows/verify.yml"><img alt="Verification workflow" src="https://img.shields.io/github/actions/workflow/status/bidulelabs/athlete-panel/verify.yml?branch=main&label=checks"></a>
</p>

Athlete Panel is a self-hosted training calendar and race-planning workspace built for a single athlete. Plan your weeks, compare prescriptions against what you actually did, and keep every workout, health log, and GPX course in a PostgreSQL database you own on your own computer or server.

It imports multi-sport activities and daily health from Garmin's Personal API or Apple Watch, drives indoor smart trainers directly from your browser, and lets you connect an external AI assistant of your choice — bounded to what you allow, proposing exact diffs that change nothing until you approve them.

<p align="center">
  <a href="https://athlete-panel.bidulelabs.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png">
      <img alt="The Athlete Panel training calendar in desktop view: a week of planned and completed cycling, running and strength workouts, linked recorded activities, plan phases, and overnight sleep and HRV tiles." src="docs/assets/hero-light.png" width="100%">
    </picture>
  </a>
  <br>
  <sub>The training calendar, shown with synthetic demo data. Click to open the live demo.</sub>
</p>

## Try it first

Open the [live demo](https://athlete-panel.bidulelabs.com) and press **Enter Demo** to explore a preloaded synthetic workspace:

- **Calendar:** planned, completed, and linked cycling, running, and strength workouts, plan phases, and overnight health tiles.
- **Charts:** 56 days of synthetic history with weekly volume & climbing, Banister TRIMP (7-day / 42-day) estimated training load, and resting heart rate / HRV against their usual ranges.
- **Races:** 7-tab race preparation for the synthetic **Ridge Trail 28 km** GPX course, including reference efforts, terrain sections, pacing scenarios, nutrition, and a printable race card.
- **Agent workspace:** a read-only sample AI proposal diff ready to inspect.
- **Indoor cycling:** **Cycling ZWO export** and **Smart trainer control** are pre-enabled so you can preview rides, download `.zwo` files, or open the `/trainer` cockpit.

The live demo is a shared workspace with fictional data — anyone visiting can see edits, so use made-up entries only. It **resets automatically every 4 hours**. In demo mode, **Plugins** toggles are read-only, Garmin and Apple Health configuration are disabled, race GPX/FIT file uploads and connecting or applying AI agents are switched off, and external Markdown links render as plain text.

> **Project maturity.** Athlete Panel is under active development and built for one athlete per installation. Automated CI tests installation, migrations, HTTPS container startup, and encrypted backup/restore with synthetic fixtures; when self-hosting, verify TLS renewal on your domain, off-host backup restoration, and Garmin Personal API coverage for your own account on your server. The documentation on `main` describes the development version — see the [changelog](docs/changelog.md) for the release you installed. [Latest stable verification report](https://github.com/bidulelabs/athlete-panel/releases/latest/download/verification.json) · [Operator server checklist](docs/release-readiness.md#operator-acceptance-on-the-intended-server)

## What you can do

- 📅 **Plan your weeks.** Structured workouts with intervals, rest days, planned climbing, and ordered strength exercises (sets, reps, weights), grouped into training plans with phases.
- ✅ **Log what happened.** Mark sessions done, partly done, or skipped and record real duration, distance, and effort while keeping planned prescriptions separate from recorded facts.
- ⌚ **Bring in your watch.** Read-only import of multi-sport Garmin activities, sleep, and daily health metrics (resting heart rate, overnight HRV, steps, stress, Body Battery) via [Garmin's Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api/) (an individual self-service key — no commercial Health API approval needed), or Apple Watch workouts, GPS routes, and heart-rate zones via the free [Sync for Health](https://apps.apple.com/app/sync-for-health/id6819742018) iPhone app (requires **iOS 26+** and **HTTPS**).
- 📈 **See your week and trends at a glance.** Planned against recorded duration, distance, and climbing alongside sleep and HRV. **Charts** tracks weekly volume and climbing against phase targets, 7-day / 42-day Banister TRIMP estimated training load, and resting heart rate / HRV against their 60-night usual ranges.
- 🏁 **Prepare a race.** Upload a GPX course to inspect distance, smoothed climbing, terrain sections, elevation profile with slope strip, optional Plan IGN v2 base map, and a moving-time finish estimate calibrated from your own past GPX/FIT efforts. Plan aid stations, drop bags, nutrition, pacing scenarios, post-race review, and a printable race card across 7 tabs.
- 🚴 **Ride indoors & export workouts.** Optional **Smart trainer control** drives Web Bluetooth FTMS trainers (such as Wahoo KICKR CORE) in ERG or virtual-slope mode directly from Chromium browsers — control-only, so your Garmin watch/head unit or Apple Watch remains the single recording source with no duplicates. Also export structured cycling workouts to Zwift (`.zwo`) or print your training week.
- 🤖 **Get suggestions from an AI assistant (optional).** Connect an external assistant of your choice through date- and category-scoped grants that expire automatically. Review every proposed change as an exact diff, apply it yourself, and undo it when later edits do not conflict.
- 📱 **Use it on your phone, even offline.** Responsive phone layouts in light and dark themes. A rolling five-week window (the previous two weeks, this week, and the next two) is cached on your phone so you can read saved workouts without a connection.
- 🧩 **Toggle optional plugins live.** Turn bundled optional plugins (**Smart trainer control**, **Cycling ZWO export**, **Printable training week**) on or off immediately in **Plugins** without rebuilding or restarting, or write your own local TypeScript source plugins.

<table>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/proposal-review/desktop-dark-after.png">
        <img alt="A list of changes proposed by an external AI assistant, showing exact creations and edits to inspect before applying." src="docs/images/proposal-review/desktop-light-after.png" width="100%">
      </picture>
      <br><sub>Inspect every change an external assistant proposes before applying it.</sub>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/race-analysis/desktop-dark.png">
        <img alt="7-tab race preparation page for Ridge Trail 28 km showing moving-time finish estimate from past efforts, course route, neutral elevation profile, and slope strip." src="docs/images/race-analysis/desktop-light.png" width="100%">
      </picture>
      <br><sub>7-tab race preparation: course route, neutral elevation profile with slope strip, and moving-time finish estimate.</sub>
    </td>
  </tr>
</table>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/offline-calendar/phone-dark.png">
    <img alt="Athlete Panel on a phone while offline: read-only offline banner above a planned strength workout and a completed running workout." src="docs/images/offline-calendar/phone-light.png" width="280">
  </picture>
  <br>
  <sub>Phone view with a five-week rolling offline read-only cache.</sub>
</p>

<sub>Screenshots use fictional athletes, synthetic GPS tracks, and made-up training records.</sub>

## Why it is different

- **Your PostgreSQL database — no subscription or cloud lock-in.** Unlike hosted platforms such as **TrainingPeaks**, **Intervals.icu**, **Strava**, or **Garmin Connect**, every workout, health record, GPX course, and note lives in PostgreSQL on your own machine or server. There is no account with the project, no recurring fee, and no cloud lock-in.
- **Bring-your-own AI with exact reviewable diffs.** There is no embedded LLM, chat box, or opaque coaching algorithm. When you want AI help, connect an external assistant of your choice: access is scoped to the dates and categories you pick, expires on its own, and every edit arrives as an exact diff you approve before it touches your calendar.
- **Weekly training, trail race prep, and indoor control together.** Combines structured multi-sport planning, 7-tab GPX race preparation, and control-only Web Bluetooth FTMS indoor trainer support in one focused self-hosted workspace.
- **Made for one athlete — with honest trade-offs.** Skipping team accounts, social feeds, public sign-up, and billing keeps the application small and private. The trade-off is yours to carry: you choose where it runs and when to upgrade, and you are responsible for keeping your server secured and backed up.

## Set it up

Choose either the Docker server bundle or a local checkout on your own computer. Garmin, Apple Health, and AI assistants are optional and can be added after first sign-in.

### On a Linux AMD64 server (Docker, no Node or pnpm)

Prebuilt GHCR container images target **Linux AMD64 (`x86-64`)**; ARM64 / Raspberry Pi hosts build from source using the included `Dockerfile` ([custom images and source upgrades](docs/development.md#custom-images-and-source-upgrades)).

**Prerequisites:** Python 3.10+, Docker Engine with Compose v2 and Buildx, and a domain pointing at the server (TCP ports 80 and 443 open for built-in Caddy HTTPS). No Node, pnpm, or Git checkout is needed on the server.

```sh
release_url="https://github.com/bidulelabs/athlete-panel/releases/latest/download"
curl -fLO "$release_url/athlete-panel-deploy.tgz" && curl -fLO "$release_url/athlete-panel-deploy.tgz.sha256"
sha256sum -c athlete-panel-deploy.tgz.sha256 && tar -xzf athlete-panel-deploy.tgz
python3 scripts/hosted.py install --domain training.example.com --backup-directory "$HOME/athlete-panel-backups"
```

Already running **Traefik**, **Nginx Proxy Manager**, or your own **Caddy**? You can run behind an existing reverse proxy and manage upgrades through [adopted Compose installations](docs/development.md#adopting-an-existing-compose-installation) (`--ingress external`). Full options, off-host backups, and upgrades are in [Install and run](docs/install.md) and the [private-server install guide](docs/development.md#private-server-installation).

### Local checkout (macOS, Linux, WSL2)

**Prerequisites:** [Node.js](https://nodejs.org) 22 (`22.13+`), [pnpm](https://pnpm.io) `11.28.8` (`npm install --global pnpm@11.28.8`, or enable via Corepack), and [Docker](https://docs.docker.com/get-started/get-docker/) with Compose v2. On Windows, use WSL2 with Docker integration.

1. **Get the code.** [Download](https://github.com/bidulelabs/athlete-panel/archive/refs/heads/main.zip) or clone this repository, and open a terminal in its folder.
2. **Set it up.** Installs dependencies, generates private local settings and PostgreSQL storage, and asks you to choose your login password:

   ```sh
   pnpm install --frozen-lockfile
   pnpm run setup
   ```

3. **Start it.** Launches the web app and background worker together, then open [http://127.0.0.1:3000](http://127.0.0.1:3000) and sign in:

   ```sh
   pnpm run local
   ```

## Your data stays yours

- **Your server, your database.** Training and health records are stored in PostgreSQL on the computer or server you choose. The app needs no account with the project and no hosted model service.
- **Garmin, the official way.** Athlete Panel uses [Garmin's Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api/) with an individual self-service key you create in Garmin Connect. It never asks for your Garmin password, does not scrape Garmin Connect, and only reads from Garmin. Disconnecting deletes the key and keeps what you already imported.
- **Secrets are protected.** Garmin keys and cached tokens are encrypted at rest in PostgreSQL (AES-256-GCM). Your login password uses a salted scrypt hash, and session, agent grant, and Apple Health upload tokens are stored hashed.
- **An AI only sees what you approve.** You pick the dates and categories, and access ends after one week by default (up to 30 days). Private notes are off by default, and you can revoke access at any time. Whatever you share goes to the model provider of the assistant you chose, so check its terms first.
- **Encrypted backups included.** Guided server installations enable scheduled encrypted database backups automatically (with optional remote off-host mount verification); manual Compose setups and local checkouts configure backups separately. A backup kept only on the same server will not survive losing that server, so keep a copy and your separate recovery keys elsewhere.

[Privacy and security in detail](docs/privacy-and-security.md)

## Questions

<details>
<summary><b>Do I need a Garmin watch?</b></summary>

No. You can plan and log everything by hand. Garmin and Apple Health are optional imports, and the local setup needs no Garmin or AI credentials.

</details>

<details>
<summary><b>Do I need an AI assistant?</b></summary>

No. Athlete Panel has no chat or model built in and needs no AI subscription. If you connect an assistant, it works through your own account with the provider you chose.

</details>

<details>
<summary><b>What can it import today?</b></summary>

Multi-sport activities, sleep, and daily health from Garmin through its [Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api/); Apple Watch workouts, GPS routes, and heart-rate readings through the free [Sync for Health](https://apps.apple.com/app/sync-for-health/id6819742018) iPhone app (requires iOS 26+ and HTTPS); and manual GPX race courses plus GPX/FIT reference efforts in Race analysis. Watch imports are read-only: nothing is written back to Garmin or Apple Health. For indoor cycling, you can export structured workouts as Zwift `.zwo` files or drive a Bluetooth FTMS smart trainer directly from a Chromium browser. See [Garmin and Apple Health](docs/integrations.md).

</details>

<details>
<summary><b>Can my coach or my team use it?</b></summary>

Not at the moment. Each installation belongs to one athlete. Team accounts are outside the current scope.

</details>

<details>
<summary><b>What does it cost?</b></summary>

The software is free under the MIT license. If you rent a server to run it, that server has its own cost.

</details>

<details>
<summary><b>Is it safe to put on the internet?</b></summary>

Use HTTPS if you reach it from outside your home. Self-hosting gives you control over your data, but it does not secure a server by itself, so keep the system updated and test your backups. See [Privacy and security](docs/privacy-and-security.md).

</details>

<details>
<summary><b>How do I update it?</b></summary>

Take a verified backup first, then follow the guide for your installation: [update a server](docs/development.md#coordinated-upgrades-and-plugin-activation) or [update a local copy](docs/development.md#updating-a-local-checkout). The [changelog](docs/changelog.md) lists what changed in each release.

</details>

<details>
<summary><b>Something went wrong. Where do I ask?</b></summary>

[Open an issue](https://github.com/bidulelabs/athlete-panel/issues) with steps to reproduce using made-up data only, or ask general questions in [GitHub Discussions](https://github.com/bidulelabs/athlete-panel/discussions). Please report security problems privately through the [security policy](SECURITY.md#reporting-a-vulnerability).

</details>

## Feedback

Real-world feedback is especially welcome right now — whether you kick the tires on the live demo or run your own instance:

- **Self-hosters:** installation ergonomics, reverse-proxy setups (`--ingress external` with Traefik, Nginx Proxy Manager, or Caddy), ARM64 source builds, backup/restore friction, and security review.
- **Runners, trail runners, cyclists, and multi-sport athletes:** weekly calendar ergonomics, Garmin Personal API or Apple Watch import gaps, race course analysis and moving-time estimates, and Bluetooth FTMS trainer compatibility.

Share general feedback, workflow ideas, or questions in [GitHub Discussions](https://github.com/bidulelabs/athlete-panel/discussions), or file reproducible bug reports and focused feature requests in [GitHub Issues](https://github.com/bidulelabs/athlete-panel/issues) (synthetic data only — please report security issues privately via [GitHub Security Advisories](https://github.com/bidulelabs/athlete-panel/security/advisories/new)).

## How it works

1. Your browser talks to the Athlete Panel web app, running on your computer or server.
2. A background worker fetches your Garmin data and runs scheduled jobs. Both keep everything in one PostgreSQL database.
3. An AI assistant can only send proposals. You review them, and the app applies them with the same checks as your own edits.

More in [How it works](docs/how-it-works.md).

## Documentation

- [Install and run](docs/install.md): on your computer or on a Linux server, settings, backups
- [Garmin and Apple Health](docs/integrations.md): connect your watch data
- [AI agents](docs/ai-agents.md): let an assistant propose changes
- [Features and sports](docs/features.md): everything the app does today
- [Privacy and security](docs/privacy-and-security.md): what is stored, encrypted and shared
- [Roadmap and current limits](docs/roadmap.md): what is not done yet
- [Changelog](docs/changelog.md): what changed in each release
- [All documentation](docs/README.md): specifications, decisions and operations
- [Contributing](CONTRIBUTING.md): set up the code, run the checks, send a change

## License

Athlete Panel is available under the [MIT License](LICENSE). Third-party notices, vendored data attributions, optional external map tile attribution, and notable dependency license terms (including Garmin's FIT SDK) are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Garmin, FIT, and Body Battery are trademarks of Garmin Ltd. or its subsidiaries. Apple, Apple Watch, Apple Health, and iPhone are trademarks of Apple Inc. Zwift and Zwift Cog are trademarks of Zwift, Inc. Wahoo and KICKR CORE are trademarks of Wahoo Fitness L.L.C. Sync for Health and IGN belong to their respective owners. Athlete Panel is an independent project and is not affiliated with or endorsed by any of these organizations.
