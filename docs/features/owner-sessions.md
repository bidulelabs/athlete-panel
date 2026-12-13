# Private owner login sessions

## Purpose and scope

An athlete can return to a signed-in browser or installed phone app without entering the password every week.

## Intended behavior

On 2026-12-06 the owner requested private logins with no automatic expiry. Each new login stays valid on the server until sign-out or revocation. Signing out ends that device’s session. **Sign out other devices**, in **Settings → Athlete profile** under **Profile & zones**, ends every other browser session after a confirmation and keeps the current one. Console password recovery revokes every session.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| Sign in to a private instance and reopen the workspace | The server records an open-ended session and the browser refreshes its persistent cookie | [Integration tests](../../tests/integration/domain.test.ts) and [browser tests](../../tests/e2e/workspace.spec.ts) |
| Use a cookie issued before the upgrade | It works until its original deadline. The next login gets the new policy | [Integration tests](../../tests/integration/domain.test.ts) |
| Sign out or recover the password | The server rejects the revoked token | [Integration tests](../../tests/integration/domain.test.ts) |
| Choose **Sign out other devices** in Settings | Every other session is rejected, this device stays signed in, agent access grants are unchanged and a saved offline calendar on another device stays readable for up to seven days | [Integration tests](../../tests/integration/domain.test.ts), [route tests](../../tests/unit/logout-others-route.test.ts) and [browser test](../../tests/e2e/sign-out-other-devices.spec.ts) |
| Call the operation without a session, from another origin or on the public demo | It is refused (401 without a session, 403 from another origin or on the public demo) and ends no session | [Integration tests](../../tests/integration/domain.test.ts) and [route tests](../../tests/unit/logout-others-route.test.ts) |
| Stay offline more than seven days | Reopening Calendar online refreshes the saved workouts if the browser still holds a valid login | [Offline calendar](offline-calendar.md) |

## Observed implementation

The host stores a token hash and uses PostgreSQL’s unbounded timestamp for new private sessions. Public demo sessions and their cookies last up to 12 hours and demo resets revoke them. [Host authentication](../../packages/host/src/auth.ts) The sign-out-others operation deletes every stored session except the caller's token, requires the same browser-origin check as sign-out and refuses on the public demo, where one shared login serves every visitor. [Route](../../apps/web/app/api/auth/logout-others/route.ts)

Private login sets an HTTP-only cookie for 400 days. A successful authenticated workspace read renews it for another 400 days. A browser that clears the cookie, or lets it expire between visits, will ask the owner to sign in again. [Login](../../apps/web/app/api/auth/login/route.ts) and [workspace](../../apps/web/app/api/workspace/route.ts)

## Upgrade and rollback

Deploy the rebuilt application and sign in once on each device. The existing session table supports open-ended timestamps without a migration. For rollback, restore the previous release with its matched backup so the older application receives compatible session data. [Upgrade and recovery](../development.md#coordinated-upgrades-and-plugin-activation)
