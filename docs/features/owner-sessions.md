# Private owner login sessions

## Purpose and scope

An athlete can create a password before planning the first week, change it later in Settings, and return to a signed-in browser or installed phone app without entering the password every week.

## Intended behavior

On 2026-12-06 the owner requested private logins with no automatic expiry. Each new login stays valid on the server until sign-out or revocation. Signing out ends that device’s session. **Sign out other devices**, in **Settings → Athlete profile** under **Profile & zones**, ends every other browser session after a confirmation and keeps the current one. Console password recovery revokes every session.

### Password setup and changes

The owner requested browser password creation on new instances and password changes in Settings on 2026-12-27. The code lifetime, session rotation and installer compatibility choices are described in [proposed ADR 073](../decisions/073-owner-password.md).

- The [local](local-setup.md) and [hosted](hosted-operations.md) installers issue a one-time code on new private instances. Enter it on **Create your password**, then enter and confirm a password of 12–256 characters without trailing whitespace or control characters. A code is valid for 24 hours. Successful setup opens [welcome preferences](first-time-onboarding.md) in a signed-in session. An empty database with no issued code stays closed to browser setup.
- **Settings → Change password** asks for the current password and a different new password twice. Cancel discards the form. Success replaces the session on this device and revokes every previous session. Agent grants, training records and provider credentials stay unchanged. Offline calendars on other devices can remain readable for up to seven days.
- A lost code, expired code or forgotten password requires [console recovery](../development.md#restore-and-owner-recovery). Recovery revokes sessions and grants. Repeating installation never resets a password. The shared demo has neither action.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| Set a first password and plan the first week | A code cannot sign in alone. A valid exchange opens the preference step. Expired, wrong and repeated codes fail. Only one concurrent request succeeds. | [Browser flow](../../tests/e2e/owner-password.spec.ts) and [restricted-role tests](../../tests/integration/password-upgrade.test.ts) |
| Change a password while a phone is signed in and another tab is loading the calendar | The old password and both old cookies stop working. A late calendar response cannot replace the new cookie. This browser can reload Settings and the new password works. Grants survive. | [Browser flow](../../tests/e2e/owner-password.spec.ts) and [domain tests](../../tests/integration/domain.test.ts) |
| Mismatched entries, wrong current password, stale session, cross-origin request or public demo | No password or session change | [Browser flow](../../tests/e2e/owner-password.spec.ts), [route tests](../../tests/unit/owner-password-route.test.ts) and [race tests](../../tests/integration/password-upgrade.test.ts) |
| Sign in to a private instance and reopen the workspace | The server records an open-ended session and the browser refreshes its persistent cookie | [Integration tests](../../tests/integration/domain.test.ts) and [browser tests](../../tests/e2e/workspace.spec.ts) |
| Use a cookie issued before the upgrade | It works until its original deadline. The next login gets the new policy | [Integration tests](../../tests/integration/domain.test.ts) |
| Sign out or recover the password | The server rejects the revoked token | [Integration tests](../../tests/integration/domain.test.ts) |
| Choose **Sign out other devices** in Settings | Every other session is rejected, this device stays signed in, agent access grants are unchanged and a saved offline calendar on another device stays readable for up to seven days | [Integration tests](../../tests/integration/domain.test.ts), [route tests](../../tests/unit/logout-others-route.test.ts) and [browser test](../../tests/e2e/sign-out-other-devices.spec.ts) |
| Call the operation without a session, from another origin or on the public demo | It is refused (401 without a session, 403 from another origin or on the public demo) and ends no session | [Integration tests](../../tests/integration/domain.test.ts) and [route tests](../../tests/unit/logout-others-route.test.ts) |
| Stay offline more than seven days | Reopening Calendar online refreshes the saved workouts if the browser still holds a valid login | [Offline calendar](offline-calendar.md) |

## Observed implementation

[Owner status](../../apps/web/app/api/auth/status/route.ts) adds optional `setupRequired: true` only for a reserved private owner. [POST /api/auth/password](../../apps/web/app/api/auth/password/route.ts) accepts [one of two inputs](../../packages/contracts/src/owner-password.ts), either `setupCode` or `currentPassword` plus `newPassword`. The latter requires an active session. Both use the login origin check, source limits and bounded password verification. The [shared form](../../packages/ui/src/components/owner-password-form.tsx) checks confirmation locally. A successful response contains only `ok: true` and sets the private session cookie.

The host stores a token hash and uses PostgreSQL’s unbounded timestamp for new private sessions. Public demo sessions and their cookies last up to 12 hours and demo resets revoke them. [Host authentication](../../packages/host/src/auth.ts) The sign-out-others operation deletes every stored session except the caller's token, requires the same browser-origin check as sign-out and refuses on the public demo, where one shared login serves every visitor. [Route](../../apps/web/app/api/auth/logout-others/route.ts)

Private login sets an HTTP-only cookie for 400 days. The [workspace reader](../../packages/ui/src/workspace-read.ts) requests another 400 days using `X-Athlete-Renew-Session: 1` while holding a shared [Web Lock](../../packages/ui/src/session-cookie.ts). The password form takes the same lock exclusively so other tabs finish receiving any cookie updates before the password changes. Browsers without Web Locks can still open the workspace and change the password. They keep the original cookie expiry. Reads without this header and finite sessions never renew the cookie. A browser that clears the cookie, or lets it expire between visits, will ask the owner to sign in again. [Login](../../apps/web/app/api/auth/login/route.ts) and [workspace](../../apps/web/app/api/workspace/route.ts)

See the [verification record](../plans/owner-password.md) for the synthetic checks and their limits.

## Upgrade and rollback

Apply [host migration 007](../../packages/host/migrations/007-owner-password.sql) with the normal runtime grant refresh, rebuild and restart together. Existing passwords, sessions and welcome progress are preserved. After a restore, [role provisioning](../../packages/host/src/database-access.ts) revokes public execution on both password functions before granting execution to the runtime role. The [permissions test](../../tests/integration/database-access.test.ts) checks both grants after a simulated reset. For rollback, restore the previous release with its matched backup so the older application receives compatible session data. [Upgrade and recovery](../development.md#coordinated-upgrades-and-plugin-activation)
