# Running application version

## Purpose and scope

An owner can identify the web application serving their workspace, including custom builds that share a release number. Worker versions and update checks are outside this feature.

## Intended behavior

The owner approved this behavior on 2026-12-11 in the implementation request for “Show the running application version in Instance status.”

Both **Settings → App status** and **Plugins → App status** show **Application version**. The number comes from the root package, including any prerelease suffix. The adjacent identifier shows the first 12 characters of the full revision. Each request uses the identity embedded in the running web server. The public readiness response is unchanged. With Agent Bridge enabled, the [public setup files](agent-training.md#standalone-agent-setup) include the package version so agents can identify the CLI release. They omit the commit and source fingerprint.

On 2026-12-11 the owner selected the Settings list design and the name **App status**. The Settings landing page lists **Athlete profile**, [**Coaching**](adaptive-coaching.md), **App status**, **Activity sources** and **Plugins** in that order. If onboarding is unfinished, a **Welcome setup** prompt appears above **Athlete profile**. Its button changes from **Start setup** to **Finish setup** once the wizard has begun. The **App status** row shows the version alongside **Backups and recovery**. It opens `/settings?tab=app-status`, with the full build identity, worker and backup status, migrations, and recovery help. The workspace sidebar stays available. A Settings link returns to the list. Existing profile and activity-source sections keep their bookmarked tab addresses.

## Acceptance scenarios

| Running instance | Expected display or behavior | Verification |
| --- | --- | --- |
| Published release or staged demo | For example, `v1.2.3-beta.1 · Commit a1b2c3d4e5f6`. The commit identifies the released source. | [Build identity tests](../../tests/unit/web-version.test.ts) and [demo staging tests](../../tests/security/test_demo_release.py) |
| Signed-in public demo | App status shows the running version and explains that automatic imports and backups are disabled. Recovery instructions and the welcome setup prompt are available only on private instances. | [Public demo UI tests](../../tests/unit/public-demo-ui.test.ts) |
| Custom build without a supplied commit | **Source** shows the release fingerprint. Consecutive production builds of the same source keep the same fingerprint. Source edits can be distinguished at the same package version. | [Production image rehearsal](../../scripts/rehearse-release.py) and [browser tests](../../tests/e2e/application-version.spec.ts) |
| Keyboard navigation | Opening a Settings section focuses its heading. Returning to the list restores focus to the originating row, even after switching tabs. | [Settings history tests](../../tests/e2e/tab-in-address.spec.ts) |
| First workspace read fails on Plugins or the App status link in Settings | While signed in, the open page retries after 30 seconds and shows the status panel when the request succeeds. | [Browser tests](../../tests/e2e/application-version.spec.ts) |
| Browser Back from a profile editor | Returning to the Settings list closes the editor. Opening another section does not reopen it. | [Settings history tests](../../tests/e2e/tab-in-address.spec.ts) |
| Long athlete name or prerelease version | The description wraps within the Settings row and the navigation arrow remains visible on narrow phones. The sidebar and phone menu shorten long names to leave room for the theme button. | [Browser tests](../../tests/e2e/application-version.spec.ts) |
| Athlete plugin omitted | Garmin directs the owner to **Plugins → App status**. Charts and Apple Health explain missing profile measurements without linking to Settings. | [Garmin UI](../../tests/unit/public-demo-ui.test.ts), [Charts](../../tests/e2e/charts.spec.ts) and [Apple Health](../../tests/e2e/apple-health.spec.ts) |
| Local development | **Source at startup** identifies the initial source. Restart the dev server to capture later edits. | [Build identity tests](../../tests/unit/web-version.test.ts) |
| Older workspace response | **Version unavailable** appears and the other status rows remain usable. | [Browser tests](../../tests/e2e/application-version.spec.ts) |
| Signed-out visitor | Workspace access requires sign-in. Public health reports readiness without disclosing the build identity. | [Production image rehearsal](../../scripts/rehearse-release.py) |

The fingerprint must be stable across development and production route generation. The generated `apps/web/next-env.d.ts` is excluded from new source archives and fingerprints. Older archives still verify every recorded member. [Source identity tests](../../tests/unit/release-metadata.test.ts) · [Legacy archive test](../../tests/unit/legacy-backup.test.ts)

## Observed implementation

The [server build reader](../../apps/web/app/api/application-version.ts) supplies both the owner workspace and [optional agent troubleshooting](agent-training.md#optional-troubleshooting). The authenticated agent response includes the commit for a commit build and omits the fingerprint for a source build. Public setup files still contain only the package version as build identity.

The [web build](../../apps/web/package.json) generates Next.js route types before the production build captures the source fingerprint. This lets Next.js finish updating its TypeScript inputs before both the server and release metadata read them. Image and backup verification use the same source checksums.

The [web build configuration](../../apps/web/next.config.ts) embeds a server-only value using the same root package version and source digest as the [release metadata](../../scripts/release-metadata.ts). Release builds receive the selected commit during compilation. The [workspace route](../../apps/web/app/api/workspace/route.ts) returns the optional `applicationVersion` field with the version, revision kind and full revision. The shared [App status panel](../../packages/ui/src/workspace.tsx) abbreviates it for display. No database rows store this value.

Use the normal [local update](../development.md#updating-a-local-checkout) or [hosted upgrade](../development.md#coordinated-upgrades-and-plugin-activation) procedure. This feature adds no SQL migration or operator setting. Verification results are in the [task record](../plans/application-version.md).
