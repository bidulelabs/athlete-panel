# Running application version

## Purpose and scope

An owner can identify the web application serving their workspace, including custom builds that share a release number. Worker versions and update checks are outside this feature.

## Intended behavior

The owner approved this behavior on 2026-12-11 in the implementation request for “Show the running application version in Instance status.”

Both **Settings → App status** and **Plugins → App status** show **Application version**. The number comes from the root package, including any prerelease suffix. The adjacent identifier shows the first 12 characters of the full revision. Each request uses the identity embedded in the running web server. The public readiness response is unchanged.

On 2026-12-11 the owner selected the Settings list design and the name **App status**. The Settings landing page lists **Athlete profile**, **App status**, and **Activity sources** in that order. If onboarding is unfinished, a **Welcome setup** prompt appears above **Athlete profile**. Its button changes from **Start setup** to **Finish setup** once the wizard has begun. The **App status** row shows the version alongside **Backups and recovery**. It opens `/settings?tab=app-status`, with the full build identity, worker and backup status, migrations, and recovery help. The workspace sidebar stays available. A Settings link returns to the list. Existing profile and activity-source sections keep their bookmarked tab addresses.

## Acceptance scenarios

| Running instance | Expected display or behavior | Verification |
| --- | --- | --- |
| Published release or staged demo | For example, `v1.2.3-beta.1 · Commit a1b2c3d4e5f6`. The commit identifies the released source. | [Build identity tests](../../tests/unit/web-version.test.ts) and [demo staging tests](../../tests/security/test_demo_release.py) |
| Signed-in public demo | App status shows the running version and explains that automatic imports and backups are disabled. Recovery instructions and the welcome setup prompt are available only on private instances. | [Public demo UI tests](../../tests/unit/public-demo-ui.test.ts) |
| Custom build without a supplied commit | **Source** shows the release fingerprint. Different source can be distinguished at the same package version. | [Production image rehearsal](../../scripts/rehearse-release.py) |
| Local development | **Source at startup** identifies the initial source. Restart the dev server to capture later edits. | [Build identity tests](../../tests/unit/web-version.test.ts) |
| Older workspace response | **Version unavailable** appears and the other status rows remain usable. | [Browser tests](../../tests/e2e/application-version.spec.ts) |
| Signed-out visitor | Workspace access requires sign-in. Public health reports readiness without disclosing the build identity. | [Production image rehearsal](../../scripts/rehearse-release.py) |

## Observed implementation

The [web build configuration](../../apps/web/next.config.ts) embeds a server-only value using the same root package version and source digest as the [release metadata](../../scripts/release-metadata.ts). Release builds receive the selected commit during compilation. The [workspace route](../../apps/web/app/api/workspace/route.ts) returns the optional `applicationVersion` field with the version, revision kind and full revision. The shared [App status panel](../../packages/ui/src/workspace.tsx) abbreviates it for display. No database rows store this value.

Use the normal [local update](../development.md#updating-a-local-checkout) or [hosted upgrade](../development.md#coordinated-upgrades-and-plugin-activation) procedure. This feature adds no SQL migration or operator setting. Verification results are in the [task record](../plans/application-version.md).
