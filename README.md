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
  <a href="#set-it-up-in-three-steps">Set it up</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="docs/changelog.md">Changelog</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://github.com/bidulelabs/athlete-panel/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/bidulelabs/athlete-panel"></a>
  <a href="https://github.com/bidulelabs/athlete-panel/actions/workflows/verify.yml"><img alt="Verification workflow" src="https://img.shields.io/github/actions/workflow/status/bidulelabs/athlete-panel/verify.yml?branch=main&label=checks"></a>
</p>

Athlete Panel is a training calendar that runs on a computer or server you control. Plan your workouts, see what you really did, and look back at your week. Your training and health records stay in a database that belongs to you.

It can read your workouts from Garmin and from an Apple Watch. If you want, an AI assistant of your choice can suggest changes to your plan. It only sees what you allow, and nothing changes until you approve it.

> **Early days.** Athlete Panel is a developer preview, built for one athlete per installation. Running it means looking after a server: updates and backups are yours to do. Automated checks cover installation and recovery with made-up data. A few checks on a real server are still open, such as public HTTPS and Garmin imports from your own account. [Latest stable verification report](https://github.com/bidulelabs/athlete-panel/releases/latest/download/verification.json) · [What still needs checking on a real server](docs/release-readiness.md#operator-acceptance-on-the-intended-server)

The documentation on `main` describes the development version. Find the documentation for the release you installed, and what is coming next, in the [changelog](docs/changelog.md).

<p align="center">
  <a href="https://athlete-panel.bidulelabs.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png">
      <img alt="The Athlete Panel calendar: a week of planned rides and runs, a recorded ride imported from Garmin, and a night of sleep with its score." src="docs/assets/hero-light.png" width="100%">
    </picture>
  </a>
  <br>
  <sub>The calendar, with made-up demo data.</sub>
</p>

## Try it first

Open the [live demo](https://athlete-panel.bidulelabs.com) and press **Enter Demo**. It is a shared workspace with a made-up athlete, reset every night. Everyone who visits can see your changes, so use made-up data. Uploading race files and connecting an agent are switched off there.

## What you can do

- 📅 **Plan your weeks.** Workouts with intervals, rest days, planned climbing and strength exercises with sets, reps and weights. Group them in training plans with phases.
- ✅ **Log what happened.** Mark a session done, partly done or skipped, and write down the real time, distance and effort.
- ⌚ **Bring in your watch.** Import runs and rides, sleep and daily health from Garmin, or Apple Watch workouts through the free Sync for Health iPhone app.
- 📈 **See your week at a glance.** Planned against recorded time, distance and climbing, with sleep and heart rate variability. The Charts page shows volume, climbing and training load over a period.
- 🏁 **Prepare a race.** Upload the course to see its distance, climbing and elevation profile. Write a plan with a target and the effort for each section of the course, add nutrition and aid stations, and print a race card.
- 🤖 **Get suggestions from an AI assistant (optional).** Your assistant reads only the dates and categories you approve, then proposes changes. You read the exact differences, apply them yourself, and can undo them if later edits do not conflict.
- 📱 **Use it on your phone.** Phone layouts, light and dark themes. The previous two weeks, this week and the next two are saved on your phone, so you can read a workout without a connection.
- 🧩 **Add what you need.** Optional plugins include a printable training week and a Zwift workout export.

<table>
  <tr>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/proposal-review/desktop-dark-after.png">
        <img alt="A list of changes proposed by an assistant, to read before applying them." src="docs/images/proposal-review/desktop-light-after.png" width="100%">
      </picture>
      <br><sub>Read every change an assistant proposes before you apply it.</sub>
    </td>
    <td width="50%" valign="top">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/race-analysis/desktop-dark.png">
        <img alt="A race page with an estimated finish time and the elevation profile of the course." src="docs/images/race-analysis/desktop-light.png" width="100%">
      </picture>
      <br><sub>A race course, its elevation profile and an estimated finish time.</sub>
    </td>
  </tr>
</table>

<sub>Screenshots use made-up athletes and training records.</sub>

## Why it is different

- **It lives on your server.** Your records sit in your own database. There is no account with the project and no subscription to pay.
- **You decide what an AI sees and does.** Access is limited to the dates and categories you pick, and it ends on its own. The assistant proposes, you apply.
- **It is made for one athlete.** There are no team accounts, public sign-up or billing. That keeps it small and private.
- **The trade-off is yours to carry.** You choose where it runs and when to update, and you are responsible for keeping that server safe and backed up.

## Set it up in three steps

This runs Athlete Panel on your own computer. You need a terminal, [Node.js](https://nodejs.org) 22 (22.13 or newer), [pnpm](https://pnpm.io) 11.28.8 and [Docker](https://docs.docker.com/get-started/get-docker/) with Compose. On Windows, use WSL2 with Docker.

1. **Get the code.** [Download](https://github.com/bidulelabs/athlete-panel/archive/refs/heads/main.zip) or clone this repository, and open a terminal in its folder.
2. **Set it up.** This installs the app, creates your private settings and database, and asks you to choose a password:

   ```sh
   pnpm install --frozen-lockfile
   pnpm run setup
   ```

3. **Start it.** Then open [http://127.0.0.1:3000](http://127.0.0.1:3000) and sign in:

   ```sh
   pnpm run local
   ```

You can start planning right away. Garmin and AI are optional and can be added later. To run it on a Linux server with your own domain, follow the [server install guide](docs/development.md#private-server-installation). More options are in [Install and run](docs/install.md).

## Your data stays yours

- **Your server, your database.** Training and health records are stored in PostgreSQL on the computer or server you choose. The app needs no account with the project and no hosted model service.
- **Garmin, the official way.** Athlete Panel uses Garmin's Personal API with a key you create. It never asks for your Garmin password and does not scrape Garmin Connect. It only reads from Garmin. Disconnecting removes the key and keeps what you already imported.
- **Secrets are protected.** Garmin keys are encrypted in the database. Your login password is stored as a salted hash.
- **An AI only sees what you approve.** You pick the dates and categories, and access ends after one week by default, or up to 30 days. Private notes are off by default. You can revoke access at any time. Whatever you share goes to the model provider of the assistant you chose, so check its terms first.
- **Backups are built in.** The tools make encrypted backups of your database. A backup kept on the same server will not help if that server is lost, so keep one copy elsewhere.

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

Garmin, through its Personal API, and Apple Watch workouts, through the Sync for Health iPhone app. Nothing else is supported yet. Imports are read-only: nothing is sent back to Garmin. See [Garmin and Apple Health](docs/integrations.md).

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

[Open an issue](https://github.com/bidulelabs/athlete-panel/issues) with the steps to reproduce, using made-up data only. Please report security problems privately through the [security policy](SECURITY.md#reporting-a-vulnerability).

</details>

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

Athlete Panel is available under the [MIT License](LICENSE). Garmin supplies the Personal API, and Garmin and Body Battery names belong to their owners. This independent project makes no claim of Garmin endorsement.
