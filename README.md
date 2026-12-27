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

**Athlete Panel is a self-hosted training calendar for one athlete.** Plan a week, compare it with what you actually did and use past efforts to prepare for a race. Your records live in PostgreSQL on your computer or server. You can start with manual entries alone.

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

> **The [live demo](https://athlete-panel.bidulelabs.com) is shared. Use fictional data only.** Other visitors can see edits. The workspace [resets regularly](docs/features/public-demo.md).

1. Choose **Enter Demo** and open **Calendar**. Find the most recent **past** cycling workout called **Threshold intervals** marked **Partial**. On Monday or Tuesday in the demo’s Paris timezone, go back two weeks to Wednesday.
2. Compare **48 minutes recorded** with **60 planned**. Can you tell why the ride ended early?
3. Choose **View imported activity** to inspect the sample Garmin recording. [Tell us what was clear or hard to find](https://github.com/bidulelabs/athlete-panel/issues/new?template=feedback.yml).

In **Agent workspace**, inspect a read-only sample or [connect your own agent](docs/ai-agents.md#try-the-public-demo). You can review, apply or reject your agent’s proposals in the browser session that approved it. Everyone can see changes you apply. Provider setup, file uploads and plugin changes stay disabled.

## What you can do

- **Plan and log.** Schedule intervals, strength sets and rest days. Compare weekly volume and climbing with your targets alongside sleep, heart rate and HRV. Review five weeks of saved workouts offline on your phone.
- **Connect a watch.** Optional read-only imports support [Garmin Personal API](https://developer.garmin.com/gc-developer-program/personal/personal-api/) and Apple Health through [Sync for Health](https://apps.apple.com/app/sync-for-health/id6819742018) on iOS 26+ over HTTPS. [Import guide](docs/integrations.md)
- **Prepare for race day.** Combine a GPX course with past GPX or FIT efforts to estimate moving time, compare pacing scenarios and print a race card.
- **Ride indoors.** Enable optional plugins to export Zwift `.zwo` workouts or control a Bluetooth FTMS trainer from a compatible Chromium browser.
- **Review suggestions.** Connect an [external AI assistant](docs/ai-agents.md#connect-an-agent) without cloning this repository. Choose what to share and how long the connection lasts. Inspect each proposed change before you apply it.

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

## Set it up

### Local checkout (macOS, Linux, WSL2)

[Download](https://github.com/bidulelabs/athlete-panel/archive/refs/heads/main.zip) or clone the repo. Use [Node.js](https://nodejs.org) 22 (22.13+), [pnpm](https://pnpm.io) 11.28.8 and running [Docker](https://docs.docker.com/get-started/get-docker/) with Compose v2. Open a terminal in the repository root.

Use a private terminal. **Setup displays a one-time code** for creating your password in the browser. For automation, pass a protected file or password-manager pipe to [`pnpm run setup --password-stdin`](docs/development.md#local-development).

```sh
pnpm install --frozen-lockfile
pnpm run setup
pnpm run local
```

Open the **printed URL** (default `http://127.0.0.1:3000`) and paste the code within 24 hours. Choose and confirm a password of 12–256 characters to continue to welcome setup. For an existing installation, sign in as usual. Change your password later in **Settings → Change password**. **Ctrl+C** stops the web app and worker. PostgreSQL keeps running and its Docker volume retains your data. Next time, run `pnpm run local`.

Keep a separate private recovery copy of the generated `.env`. If storage exists and that file goes missing, restore the matching file including its encryption key. [Setup and troubleshooting](docs/development.md#local-setup-troubleshooting) · [Local updates](docs/development.md#updating-a-local-checkout)

### On a Linux AMD64 server (Docker, no Node or pnpm)

The [release bundle](docs/development.md#download-the-release-bundle) targets Linux AMD64. The [guided install](docs/development.md#private-server-installation) needs Python 3.10+, Docker with Compose v2 and Buildx, a domain and ports 80 and 443 for Caddy. ARM64 needs a [custom source build](docs/development.md#custom-images-and-source-upgrades) outside the verified image path. Use `--ingress external` when [adopting an existing Compose installation](docs/development.md#adopting-an-existing-compose-installation) with its own HTTPS proxy.

## Limits and privacy

Each installation has one owner. There are no teams or public signups. Offline access is read-only. Connected assistants send the data you approve to your chosen provider. Check its terms before granting access.

You operate the server. Keep HTTPS and software current, store encrypted backups and recovery keys separately off-host and test restoration. Guided server installs schedule backups. Local and manual installs need separate backup configuration. [Privacy and security](docs/privacy-and-security.md) · [Operator checklist](docs/release-readiness.md#operator-acceptance-on-the-intended-server)

## Feedback

**Where did the plan and recording become hard to compare?** If you tried self-hosting, which setup step needed more explanation? [Share feedback](https://github.com/bidulelabs/athlete-panel/issues/new?template=feedback.yml) or [report a bug or request a feature](https://github.com/bidulelabs/athlete-panel/issues/new/choose) with made-up examples. [Report security concerns privately](SECURITY.md#reporting-a-vulnerability).

## Documentation

- [Install and run](docs/install.md) · [Server upgrades](docs/development.md#coordinated-upgrades-and-plugin-activation) · [Latest stable verification report](https://github.com/bidulelabs/athlete-panel/releases/latest/download/verification.json)
- [Features and sports](docs/features.md) · [How it works](docs/how-it-works.md) · [Roadmap and limits](docs/roadmap.md)
- [All documentation](docs/README.md) · [Contributing](CONTRIBUTING.md) · [Changelog](docs/changelog.md) for differences between `main` and your installed release

## License

Athlete Panel is available under the [MIT License](LICENSE). Third-party notices, vendored data attributions, optional external map tile attribution, and notable dependency license terms (including Garmin's FIT SDK) are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Garmin, FIT, and Body Battery are trademarks of Garmin Ltd. or its subsidiaries. Apple, Apple Watch, Apple Health, and iPhone are trademarks of Apple Inc. Zwift and Zwift Cog are trademarks of Zwift, Inc. Wahoo and KICKR CORE are trademarks of Wahoo Fitness L.L.C. Sync for Health and IGN belong to their respective owners. Athlete Panel is an independent project and is not affiliated with or endorsed by any of these organizations.
