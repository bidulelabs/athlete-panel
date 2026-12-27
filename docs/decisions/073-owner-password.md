# 073: Let the private owner set and change a password in the browser

## Record

Status: proposed. Recorded on 2026-12-27. The owner requested password creation during onboarding and password changes in Settings. The [session specification](../features/owner-sessions.md) records the scope. The credential format, expiry and revocation choices are implementation decisions for review.

## Context

The welcome dialog requires an authenticated session. A public first-visitor signup could let a stranger claim the instance. [ADR 010](010-runtime-password-upgrade.md) allows a narrow legacy hash upgrade. Its function deliberately refuses replacements of current hashes.

## Decision and rationale

The installer reserves the single owner using a random 32-byte code. It shows the code in the private terminal and stores a tagged scrypt hash in the existing credential field. The tag prevents ordinary login. The web service verifies the code for setup or a live session and current password for changes. It shares the sign-in limits and hashes outside the transaction lock.

A separate [restricted function](../../packages/host/migrations/007-owner-password.sql) replaces only the expected hash. For setup it checks the reserved format and a 24-hour limit from owner creation. For changes it locks and checks the caller’s session. The host checks maintenance under the recovery lock, replaces the hash, revokes old sessions and creates a fresh session in one transaction. Console recovery remains the only option when the owner lacks the current credential. Direct owner-table writes remain administrative.

[Workspace reads](../../packages/ui/src/workspace-read.ts) request cookie renewal under a shared Web Lock. Password setup and changes take it exclusively. This keeps a slow response in another tab from overwriting the new cookie with the revoked token. Browsers without Web Locks skip renewal and keep the original cookie lifetime.

## Consequences

The database trusts the application to verify the credential. The runtime role gains indirect replacement authority and trusted server plugins share that boundary. The database function cannot independently verify the plaintext. Review both functions when changing password formats. Backups made before password creation contain the pending hash and its original deadline. After restoring one, use console recovery to invalidate the old code and set the password. Existing installations require the standard migration and permission refresh. Backups omit privileges and preserve the migration journal. Each [runtime role refresh](../../packages/host/src/database-access.ts) therefore revokes public execution on both functions before granting execution to that role in the same transaction.

[Restricted-role and concurrency tests](../../tests/integration/password-upgrade.test.ts) · [Local rehearsal](../../scripts/rehearse-local.py) · [Browser tests](../../tests/e2e/owner-password.spec.ts)
