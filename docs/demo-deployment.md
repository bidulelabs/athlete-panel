# Deploy the public demo

Use a dedicated Neon PostgreSQL 17 database named exactly `athlete_panel_demo`. Every refresh erases it. Everyone shares the synthetic athlete. [Public demo decision](decisions/032-public-demo.md)

[Agent connections](features/public-demo.md#agent-connections) use the existing public demo flag. Deploy the web build and seed from the same release through the workflow below. The seed identifies the shared example. A previous release’s seed lacks that marker, so the example stays hidden until the next matching refresh. No separate agent service, model credentials or migration are required.

1. Create a Vercel Hobby Next.js project with Root Directory `apps/web`, Node.js **22.x**, and **Include source files outside the Root Directory** enabled. Leave Git auto-deployment disconnected. Actions uploads the release from the monorepo root.
2. Add `athlete-panel.bidulelabs.com` as its production domain and configure the DNS record Vercel displays. Allow public access on that domain.
3. Set these **Vercel Production** environment variables:

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | Neon connection to `athlete_panel_demo`. Recommended: connect as the restricted `athlete_panel_app` role using the password generated for `DEMO_APP_DATABASE_PASSWORD` (`openssl rand -hex 32`) once Actions has run `pnpm db:migrate` at least once with that secret set. A pooled URL works here. Fall back to the database owner role only if `DEMO_APP_DATABASE_PASSWORD` is omitted. |
   | `ENCRYPTION_KEY` | Dedicated key from `openssl rand -base64 32` |
   | `APP_ORIGIN` | `https://athlete-panel.bidulelabs.com` |
   | `COOKIE_SECURE` | `true` |
   | `TRUST_PROXY_CLIENT_IP` | `true` (enable Vercel system environment variables) |
   | `ATHLETE_PANEL_PUBLIC_DEMO` | `true` |

4. Under **GitHub → Settings → Secrets and variables → Actions**, add the repository secrets:

   | Name | Value |
   | --- | --- |
   | `DEMO_DATABASE_URL` | Direct (unpooled) Neon URL for the role that owns the demo database and its application schemas. Reset recreates `public` under `pg_database_owner`. |
   | `DEMO_APP_DATABASE_PASSWORD` | Optional (recommended). Dedicated runtime password for `athlete_panel_app` generated with `openssl rand -hex 32` (32–128 lowercase hexadecimal characters). |
   | `VERCEL_TOKEN` | Token for the demo project's Vercel team |
   | `VERCEL_ORG_ID` | Project's Vercel team ID |
   | `VERCEL_PROJECT_ID` | Vercel project ID |

   When `DEMO_APP_DATABASE_PASSWORD` is configured, the workflow checks its format before resetting the database. It then passes it as `APP_DATABASE_PASSWORD` to `pnpm db:migrate` (and unsets it before `pnpm demo:seed`), so `pnpm db:migrate` automatically provisions `athlete_panel_app` and refreshes its grants on the recreated schemas, tables and sequences on every reset and release while keeping `host.owner` and `host.migrations` read-only. Do **not** pre-create `athlete_panel_app` in the Neon Console: Neon Console roles inherit `neon_superuser`, and `provisionApplicationRole()` requires a dedicated non-inheriting role that owns no schemas or databases. Add `DEMO_APP_DATABASE_PASSWORD` and run a reset or release before switching Vercel's `DATABASE_URL` to `athlete_panel_app`. If `DEMO_APP_DATABASE_PASSWORD` is omitted, migrations skip provisioning `athlete_panel_app` and Vercel connects as the database owner unless you maintain a separate role's grants yourself.

5. Add the Actions **variable** `ATHLETE_PANEL_PUBLIC_DEMO=true` to enable the workflow. For a manual deployment, open **Actions → Public demo → Run workflow**, select **redeploy_app** and enter a published tag containing demo support. This can be a prerelease.
6. After seeding, Actions promotes the staged build through the Vercel API and verifies the public domain serves its deployment ID before checking health and visitor sign-in. Only newly published stable releases deploy automatically. Every 4 hours (UTC) and on a manual reset-only run, Actions refreshes the release serving the domain, including a manually deployed prerelease (the cron cadence in `.github/workflows/demo-deploy.yml` can be adjusted back to daily post-launch).
7. If only promotion fails after seeding succeeds, open the Vercel deployment staged by that run, verify its commit matches the seeded release, and choose **Promote**. Check **Production Deployment** and **Enter Demo**. If the build or refresh failed, fix the cause and redeploy a supported published tag to rebuild matching data.

If a reset on v0.12.0 stopped after migrations committed and before seeding, deploy a published release containing the runtime role fix. A reset-only run uses the version still serving the domain. Keep the existing restricted role and password. The fixed release refreshes grants on the rebuilt schemas. Verify **Enter Demo** again after the next scheduled reset.
