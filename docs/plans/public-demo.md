# Public demo implementation record

[Issue 202](https://github.com/bidulelabs/athlete-panel/issues/202) · [Feature specification](../features/public-demo.md) · [Setup and recovery](../demo-deployment.md)

## Local verification

| Check | Result |
| --- | --- |
| Repository checks | `pnpm check` passed, including 1,222 unit tests and the local link check across 100 documentation files. The regression tests reject unrelated remote databases for reset and seed, check the six restricted operations against the real contract registry, and verify a blocked upload leaves the request body unread. |
| Database | `pnpm test:integration` passed all 449 tests on a temporary loopback PostgreSQL 17.7 cluster. Public enrollment returned 403 with the body unread and zero connection or request-budget rows. Private enrollment still created a request. The reset test migrated and seeded twice, removed a visitor edit and a schema with a dot in its name, invalidated the old session and signed in again. |
| Production build | `pnpm build` built the web and worker targets for the existing distribution. |
| Vercel packaging | `vercel@68.5.0 build --prod` on a clean local source copy with synthetic project settings produced the web-only Build Output API artifact with Node 22 functions. |
| Browser | Eight public-demo and ten flag-off private-instance checks passed across desktop and phone Chromium. The demo warned visitors to use made-up data and explained the blocked GPS upload. Private users uploaded and inspected a synthetic course in both themes. Light/dark workout creation, edits, completion and reload worked in both modes. The demo displayed a Garmin restriction notice. The visitor probe failed on simulated login HTTP 503 with health HTTP 200 and passed against the working calendar. |
| Release and security | The Python security suite ran 132 tests with two skips. Synthetic releases covered stable, beta and RC publication, draft resumption, publication retries, explicit manual prerelease deployment and a nightly reset of a manually selected prerelease. Synthetic provider responses also exercised failed builds and deployment identity checks. The public browser checks run once per desktop and mobile project alongside the sharded private browser suite. |

## Activation

The public workflow is opt-in. The live Neon reset duration, GitHub release handoff, Vercel promotion, DNS and public-domain smoke require an activated deployment. Scheduled resets resolve the deployed tag and SHA through the production alias. Operators recover by rerunning a supported published tag.

## Changed files

- `.github/workflows/demo-deploy.yml`
- `.github/workflows/verify.yml`
- `README.md`
- `apps/web/app/api/agent/[operation]/route.ts`
- `apps/web/app/api/plugins/[id]/[operation]/route.ts`
- `apps/web/app/api/plugins/[id]/uploads/[operation]/route.ts`
- `apps/web/app/login/login-form.tsx`
- `apps/web/app/login/page.tsx`
- `apps/web/package.json`
- `apps/web/vercel.json`
- `docs/architecture.md`
- `docs/changelog.md`
- `docs/decisions/032-public-demo.md`
- `docs/demo-deployment.md`
- `docs/development.md`
- `docs/features/agent-training.md`
- `docs/features/public-demo.md`
- `docs/plans/public-demo.md`
- `instance/public-demo.ts`
- `package.json`
- `packages/host/src/auth.ts`
- `packages/host/src/public-demo.ts`
- `pnpm-lock.yaml`
- `scripts/check-docs.ts`
- `scripts/demo-release.py`
- `scripts/lib/check-public-demo.ts`
- `scripts/lib/demo-database.ts`
- `scripts/release-ci.py`
- `scripts/reset-demo-db.ts`
- `scripts/seed-demo.ts`
- `scripts/smoke-public-demo.ts`
- `tests/e2e/workspace.spec.ts`
- `tests/integration/agent-boundaries.test.ts`
- `tests/integration/public-demo.test.ts`
- `tests/security/test_demo_release.py`
- `tests/security/test_deployment_recovery.py`
- `tests/unit/public-demo-route.test.ts`
- `tests/unit/public-demo.test.ts`
- `tests/unit/upload-route.test.ts`
