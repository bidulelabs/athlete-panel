# Security policy

Athlete Panel holds private training and health data. Please report vulnerabilities privately, without sharing Garmin keys, passwords, agent credentials, database dumps or real athlete records.

## Reporting a vulnerability

Sign in to GitHub and use the [private vulnerability reporting form](https://github.com/bidulelabs/athlete-panel/security/advisories/new). Include the affected release or commit, steps to reproduce with synthetic data, the expected and actual behavior, and the likely impact. Keep exploit details out of public issues.

GitHub Private Vulnerability Reporting is currently the only private reporting channel (no separate security email address is published yet). If you do not have a GitHub account, do not post vulnerability details in a public issue; submit through a free GitHub account or a trusted intermediary instead.

## Supported versions

Security fixes target `main`. Older releases have no guaranteed support window or backports. For a managed installation, check the [published releases](https://github.com/bidulelabs/athlete-panel/releases) for a version containing the fix and follow the [upgrade guide](docs/development.md#coordinated-upgrades-and-plugin-activation).

## Deployment boundaries

- The default installation serves HTTPS through Caddy. An [adopted Compose installation](docs/development.md#adopting-an-existing-compose-installation) can use its existing HTTPS proxy. With `TRUST_PROXY_CLIENT_IP=true`, only the trusted proxy may reach the web port. On every request it must overwrite `X-Athlete-Panel-Client-IP` with the client address it verified, even when the client supplied that header. Owner sign-in rate limits and external-agent enrollment rate limits (`POST /api/agent/connect`) both use this value. Keep the worker and PostgreSQL private.
- Web and worker use the restricted `athlete_panel_app` database role. Migration, owner recovery and restore use a separate administrative connection. Do not supply administrative credentials to application containers.
- Keep the single-use browser setup code private. It expires after 24 hours. **Settings → Change password** requires a valid session and the current password, rotates the session and signs out other devices. Existing agent grants remain active. See [owner sessions](docs/features/owner-sessions.md).
- Private owner sessions do not expire on the server (`expires_at = 'infinity'`, backed by a 400-day rolling cookie per [ADR 033](docs/decisions/033-private-owner-sessions.md)). Signing out ends that browser session. For a lost device, use **Settings → Athlete profile → Profile & zones → Sign out other devices** from a trusted session. This keeps that session and agent grants active. A saved offline calendar on the lost device can remain readable for up to seven days.
- Login and agent-enrollment limits apply per source address (IPv6 `/64`). Users behind one shared address share a limit; console recovery (`pnpm run owner recover --password-stdin`) clears login attempts and revokes all owner sessions and agent grants. This reduces account-wide lockout but is not protection against every distributed denial-of-service attack.
- When Apple Health import is enabled, `POST /api/apple-health/workouts` accepts authenticated UTF-8 JSON or gzipped payloads up to 64 MiB (wire and decompressed) using a non-expiring 256-bit bearer token. Console `pnpm run owner recover` and `pnpm restore` revoke owner sessions and agent grants but do not currently revoke the Apple Health upload token; disconnect or rotate the token from the **Apple Health** page (reachable via **Settings → Activity sources**) after a suspected compromise or restore.
- Never enable `ATHLETE_PANEL_PUBLIC_DEMO=true` on a private instance. Public demo mode enables a well-known entry password and trusts Vercel forwarding headers (`x-vercel-forwarded-for`) when `VERCEL=1`.
- Enabling the optional Plan IGN v2 race base map (off by default, stored per browser) causes the browser to fetch map tiles directly from `https://data.geopf.fr`. Keep `Referrer-Policy: same-origin` active (sent by both `Caddyfile` and the application container) so the private origin is not leaked in `Referer`. See [content security policy and the optional race base map](docs/development.md#content-security-policy-and-the-optional-race-base-map).
- Enabling the optional race weather forecast (off by default, stored per browser) causes that browser to fetch the hour-by-hour forecast directly from `https://api.open-meteo.com`, carrying its IP address, its user agent and one point of the course rounded to about a kilometre. The server never makes that request; it stores what the browser brought, with the provider and the time it was read. See [ADR 071](docs/decisions/071-race-weather-forecast.md).
- Garmin keys and cached tokens are encrypted using the separately held application key. Database backups contain personal data and require their independent backup key. Losing either key can prevent recovery.
- An owner can grant history reads by date and category. Separately, planning access lets the agent read planning context and submit proposals for the approved period. Only the signed-in owner can apply or undo a proposal. External model providers may receive context when an agent uses them. A coding agent with filesystem/server credentials has whatever access those credentials grant; API grants are not a machine sandbox.
- Source plugins are trusted in-process code. Review them before building and activating them.

## Safe diagnostics

Use synthetic fixtures. Keep exports in the ignored `private-exports/` directory and redact diagnostic output before sharing it. Automated scanners do not prove that screenshots or arbitrary JSON contain no personal information. Review the exact publication tree and image contents using the [release checklist](docs/release-readiness.md).

If a secret was committed, revoke or rotate it first. Removing the latest file does not remove old Git objects or copies. Coordinate history remediation and affected-user communication privately; do not rewrite shared history automatically.
