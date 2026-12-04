# Deploy the public demo

Use a dedicated Neon PostgreSQL 17 database named exactly `athlete_panel_demo`. Every refresh erases it. Everyone shares the synthetic athlete. [Public demo decision](decisions/032-public-demo.md)

1. Create a Vercel Hobby Next.js project with Root Directory `apps/web`, Node.js **22.x**, and **Include source files outside the Root Directory** enabled. Leave Git auto-deployment disconnected. Actions uploads the release from the monorepo root.
2. Add `athlete-panel.bidulelabs.com` as its production domain and configure the DNS record Vercel displays. Allow public access on that domain.
3. Set these **Vercel Production** environment variables:

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | Neon connection to `athlete_panel_demo`. For the standard setup, use the same database owner as Actions. A pooled URL works here. |
   | `ENCRYPTION_KEY` | Dedicated key from `openssl rand -base64 32` |
   | `APP_ORIGIN` | `https://athlete-panel.bidulelabs.com` |
   | `COOKIE_SECURE` | `true` |
   | `TRUST_PROXY_CLIENT_IP` | `true` (enable Vercel system environment variables) |
   | `ATHLETE_PANEL_PUBLIC_DEMO` | `true` |

4. Under **GitHub → Settings → Secrets and variables → Actions**, add the four repository secrets:

   | Name | Value |
   | --- | --- |
   | `DEMO_DATABASE_URL` | Direct (unpooled) Neon URL for the role that owns the demo database and its application schemas. Reset recreates `public` under `pg_database_owner`. |
   | `VERCEL_TOKEN` | Token for the demo project's Vercel team |
   | `VERCEL_ORG_ID` | Project's Vercel team ID |
   | `VERCEL_PROJECT_ID` | Vercel project ID |

   The workflow leaves `APP_DATABASE_PASSWORD` unset, so migrations skip provisioning the runtime role. If you choose a separate Vercel role, arrange for its required grants on the recreated schemas, tables and sequences after every migration, before promotion and on nightly resets.

5. Add the Actions **variable** `ATHLETE_PANEL_PUBLIC_DEMO=true` to enable the workflow. For a manual deployment, open **Actions → Public demo → Run workflow**, select **redeploy_app** and enter a published tag containing demo support. This can be a prerelease.
6. Confirm the job passes health and browser sign-in. Only newly published stable releases automatically stage a build and refresh the database. At 04:00 UTC and on a manual reset-only run, Actions refreshes the release serving the domain, including a manually deployed prerelease.
7. For a failed build, fix and publish a release or retry the tag. A failure during refresh or promotion can leave the demo unavailable. Rerun a manual redeploy with the same or previous supported published tag to rebuild matching data.
