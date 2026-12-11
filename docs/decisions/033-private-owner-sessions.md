# 033: Keep private owner sessions valid until revocation

## Record

Status: accepted. On 2026-12-06 the owner explicitly requested that private login sessions stop expiring. This decision updates the source of the offline deadline described in [ADR 030](030-offline-calendar.md).

## Context

The private owner previously had to sign in every seven days. The saved calendar used the same deadline to limit how long workout details could be read without contacting the server.

## Decision and rationale

Issue open-ended, revocable sessions for the private owner. Renew the browser cookie when the workspace opens. Keep offline access bounded to seven days from a verified workspace read, so a disconnected device still has a deadline for removing private workout data. Honor existing finite deadlines for older sessions and the public demo. [Session specification](../features/owner-sessions.md)

## Consequences

The athlete can use the app regularly without a scheduled password prompt. A copied session token also stays valid until revoked. Sign-out revokes one token, **Sign out other devices** in Settings revokes every token but the caller's, and console password recovery revokes them all. Browsers can drop cookies independently of the server.
