# Install and run

## Quick start

| Goal | Start here |
| --- | --- |
| Install on a new Linux AMD64 server | [Download the release bundle and install](development.md#private-server-installation) |
| Run on your computer or contribute | [Start from a local checkout](#try-it-locally) |
| Upgrade a managed private server | [Deploy a new release](development.md#coordinated-upgrades-and-plugin-activation) |
| Test a backup on a running installation | [Test restoration without changing live data](development.md#test-restoration-without-changing-the-live-installation) |
| Update an existing local checkout | [Local update and recovery](development.md#updating-a-local-checkout) |

### Try it locally

This route runs the web app and worker on your computer, with PostgreSQL in Docker. It needs no Garmin or AI credentials. The shell examples assume a Unix-like terminal.

**Prerequisites:** a maintained Node.js **22** release (minimum **22.13**, use current security patches), pnpm **11.28.8**, and a running Docker Engine/Desktop with Compose v2. If pnpm is missing, install the version pinned in `package.json`: `npm install --global pnpm@11.28.8`.

#### 1. Install and set up

Use a private terminal. Keep the **one-time setup code** private until you’ve used it. For automation use [protected stdin](development.md#local-development) with `pnpm run setup --password-stdin`.

Clone or download this repository, open a terminal in its root, and run these commands.

```sh
pnpm install --frozen-lockfile
pnpm run setup
```

Setup checks your tools, generates private database passwords and an encryption key, starts PostgreSQL in Docker, and initializes the database.

There is no need to copy `.env.example`, generate keys, construct database URLs or load environment variables manually. Generated settings are saved in an owner-readable `.env` file excluded from Git. Keep a separate private recovery copy: its encryption key is needed to recover encrypted Garmin credentials. Backups are configured separately.

Setup can resume an interrupted fresh installation. Running it again preserves existing credentials, data and your account. It does not automatically upgrade an existing database. If storage exists but `.env` is missing, it stops and explains how to recover the configuration.

#### 2. Run Athlete Panel

```sh
pnpm run local
```

This loads the saved configuration, ensures PostgreSQL is running, and starts **the web app and background worker together in one terminal**. Administrative credentials are kept out of both application processes.

Open the URL printed at startup (default `http://127.0.0.1:3000`) and paste the setup code within 24 hours. Choose and confirm your password (12–256 characters). If you already have a password, sign in as usual. The [recovery instructions](development.md#restore-and-owner-recovery) cover a lost password or expired code.

To change your password later, open **Settings → Change password** and enter your current password. This signs out your other devices.

`http://localhost:3000` also works locally; use the same address consistently because login cookies belong to that hostname. You can start planning immediately; Garmin and AI connections are optional.

Press **Ctrl+C** to stop the web app and worker. PostgreSQL stays running and its Docker volume retains your data. Run `pnpm run local` again next time; you do not need to repeat setup. The worker must stay running for imports and automatic synchronization; the browser tab can be closed.

After your first sign-in, welcome setup confirms your timezone, units and first day of the week. Choose Garmin, Apple Health, both, or skip to the calendar. Manage providers later under **Settings → Activity sources**.

These commands target macOS/Linux terminals; Windows users need WSL2 with Docker integration. See [local setup troubleshooting](development.md#local-setup-troubleshooting) for existing configuration, occupied ports and interrupted startup. The [development and operations guide](development.md) owns advanced commands and recovery procedures.

## Installation and configuration

### Hosting on your server

For a new **Linux AMD64** server, use the published deployment bundle. It pins the tested container image and includes the installer. You need Python 3.10+, Docker Engine with Compose v2 and Buildx, a domain pointing to the server, and ports 80 and 443 reachable. The default backup stays on the server. You can choose a mounted remote destination during installation. [Fresh install and first sign-in](development.md#private-server-installation) · [Latest stable release](https://github.com/bidulelabs/athlete-panel/releases/latest)

If Athlete Panel is already running, choose the guide for your installation. [Upgrade a managed server](development.md#coordinated-upgrades-and-plugin-activation) · [Adopt an existing manual Compose installation](development.md#adopting-an-existing-compose-installation) · [Update a custom image or source build](development.md#custom-images-and-source-upgrades)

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

[`.env.example`](../.env.example) lists the settings. The [configuration reference](development.md#prerequisites-and-configuration) explains defaults, key requirements and test-only variables. `pnpm run setup` and `pnpm run local` load configuration themselves. Advanced standalone administrative scripts need the explicit environment loading described in the guide; Compose reads `.env` itself.

### Backups, updates and recovery

Backup tooling creates encrypted archives containing the database and matching source/composition/configuration metadata. Secret files and encryption keys are excluded. Guided hosted installation enables the backup service automatically; manual Compose installations enable its profile explicitly; storing an archive on the same server is not off-host recovery.

Before an upgrade, enter maintenance, create and verify a matched backup, stop the application processes, validate the candidate composition, apply migrations and check readiness before reopening writes. Code rollback requires compatible persisted contracts and schema; otherwise restore the matched snapshot. Follow the [upgrade procedure](development.md#coordinated-upgrades-and-plugin-activation) and [backup policy](development.md#backup-policy-and-monitoring).
