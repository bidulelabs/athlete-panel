# 058: Keep the iGPSPORT account password on the server

## Record

Status: proposed

Recorded on 2026-12-21, moved to proposed on 2026-12-23. The route and its mitigations were settled while preparing the work, but [issue #461](https://github.com/bidulelabs/athlete-panel/issues/461) carries no written agreement, and this departs from the project's stated posture. It needs the maintainer's explicit yes on the pull request before it is accepted. Two questions are open with it:

- **iGPSPORT's terms of use have not been reviewed.** Whether they permit a third-party client on the account route, with the published `igpsport-web` `appId`, is unestablished. Nothing here should be read as a finding that they do.
- **Who the owner is.** This document says "the owner" for the person running the instance. The decision to keep a provider password is theirs to take, not one a contributor can record on their behalf.

## Context

Rides recorded on the owner's iGPSPORT bike computer never reach Athlete Panel, so they are invisible in Calendar, Activities and weekly totals and cannot be linked to a planned workout or reused as a past effort.

Athlete Panel's posture so far has been that it uses official APIs and never asks for a provider password: Garmin is Personal API only, and Apple Health arrives through a revocable upload token the owner can rotate. Every route that would preserve that posture was checked and none is available to a single self-hosted instance.

- The official iGPSPORT OpenAPI is not self-service. Access is requested by email with a developer profile, a company legal entity, a logo and a public callback URL.
- Strava, which iGPSPORT syncs to officially, has required an active paid subscription to create an API application since 1 June 2026, with an exemption only for approved Extended Access applications.
- TrainerDay's activities API deliberately excludes activities imported from other services. Verified against the owner's live account: only TrainerDay-recorded sessions are listed individually.
- The iGPSPORT OAuth server at `oauth.en.igpsport.com` supports `refresh_token` and `offline_access`, but its `token_endpoint_auth_methods_supported` is `["client_secret_basic","client_secret_post"]` with no `none`. Client authentication is mandatory and no client secret can be obtained legitimately. Extracting one from the mobile application was considered and declined.

What remains is the account route the iGPSPORT web application itself uses, read from its public front-end bundle and independently confirmed by a community implementation. It returns an access token and **no refresh token**. The alternative to using it is no account import at all.

Importing original FIT files over USB from the computer's documented `iGPSPORT/Activities` export needs no credential and was never in question. It covers the same rides; it just needs the owner present at a cable.

## Decision and rationale

Keep the iGPSPORT account password at rest on the server, encrypted with `ENCRYPTION_KEY` through `encrypt()` in `packages/host/src/crypto.ts`, and use it to sign in again whenever the access token expires. This is a deliberate, scoped departure from the project's stated posture, limited to this one provider and recorded here rather than left implicit in the code.

The rationale is that the session this route issues cannot be renewed any other way. Without the password, sync would stop at the first token expiry and the owner would reconnect by hand, which is worse than the USB route it would be competing with and gives the feature no reason to exist. The password is the only credential iGPSPORT will give a self-hosted instance, and storing it encrypted beside the Garmin Personal API key uses machinery the instance already depends on rather than introducing new secret handling.

The credential is held to the same rules as every other secret here. It lives only in the encrypted host setting, never in the plugin's own schema, so a dump of `igpsport.*` carries no secret. It is never logged, never returned to a client and never included in an error message; provider failures are reported by code with the plugin's own wording, carrying no response body, URL or token.

Scope: this decision covers the iGPSPORT account password only. It establishes no general permission to ask for a provider password, and no permission to extract a client secret from a vendor's application.

## Consequences

- Benefits (predicted): rides reach the calendar, totals, automatic linking and race analysis without the owner connecting a cable, with the same facts and the same track as a manual import.
- Costs and risks: anyone who reaches the server or a backup, and the `ENCRYPTION_KEY` that protects it, can act on the iGPSPORT account rather than only read rides from it. The blast radius is the account, not the device. Mitigations, all implemented: the connect form requires the owner to accept the stored password before it will submit and tells them to use a password unique to iGPSPORT; **Disconnect** erases the credential while keeping imported rides; and the USB route works with no credential at all, so the owner can decline the account route entirely and lose no capability except unattended import.
- Costs and risks: the endpoints are unofficial and unversioned, and the login host already moved once within eight months. A change can stop account import without notice. Mitigation: failures stay legible on the page, name the ride they concern, and never block the USB route.
- Costs and risks (predicted): a stored password is a standing authorization the provider cannot see or revoke per application, unlike the Garmin key's expiry or the Apple Health token's rotation. The owner's own password change at iGPSPORT is the only revocation, and it also stops sync.
- Reconsider when: iGPSPORT grants this instance official API access or publishes a public OAuth client with `none` authentication; or Strava's or another intermediary's terms change so that an official route becomes available; or the account route stops working. Any of those replaces the stored password with a revocable credential and supersedes this record.

## Alternatives

- **USB import only.** Keeps the posture intact and was shipped alongside this decision, not instead of it. Rejected as the sole route because unattended import is the point of a connector; it remains the fallback and the reason the risk is bounded.
- **Store only the access token.** Avoids the password but stops at the first expiry, since the route issues no refresh token. It is the behavior the owner would be left with if the stored password were ever unreadable, and the plugin reports exactly that rather than looping.
- **Extract a client secret from the iGPSPORT mobile application** to use the OAuth server and its refresh tokens. Explicitly declined: it circumvents the vendor's client authentication, and a secret taken that way is neither ours to hold nor stable.
- **Ask the owner to re-enter the password at each expiry.** No secret at rest, but it makes the account route worse than the cable it replaces and still exposes the password to the server on every entry.

## Relationships

- Related requirements: [iGPSPORT ride import](../features/igpsport-import.md).
- Related decisions: [source plugins](002-source-plugins.md), [imported activity sport](028-imported-activity-sport.md).
- Implementation tracking: [Issue #461](https://github.com/bidulelabs/athlete-panel/issues/461).
