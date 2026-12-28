# Trust for automatic agent updates

## Record

Status: accepted on 28 December 2026 for the launcher, signature and manual hosting boundaries in the [approved plan](../plans/agent-roles-and-updates.md#package-and-sign). Production key provisioning remains a publisher task.

## Context

An agent must learn about a new analysis after the operator upgrades the selected instance. The previous [standalone download](042-standalone-agent.md) requires a manual refresh. A checksum delivered alongside executable code cannot identify its publisher.

## Decision and rationale

Publish an independently obtained launcher with pinned Ed25519 public keys. After the release checks, extract the inventory and the matching bytes from the verified image. Sign their release identity and sequence. Deliver the manifest in the operator archive. The hosted installer retains it and exposes public metadata only to the matching web service. An extra filesystem mount would change the recorded topology of adopted installations.

The launcher verifies the signature, version, runtime, file names, sizes and digests before activating the set. It loads the verified client bytes directly. The signed catalog contains data for bounded JSON requests. Authenticated discovery is independent and never authorizes an operation.

## Consequences

The [publisher and recovery procedures](../development.md#signed-agent-publication) cover rotation, revoked keys, version floors and deliberate rollback. The first launcher installation and emergency trust replacement require a trusted channel. The sequence prevents silent rollback after observing a newer release. A first installation cannot determine whether a valid older release is the latest. An offline instance cannot provide live authorization. The launcher stops on update failure and retains prior tools.

The [rehearsal](../../tests/unit/agent-launcher.test.ts) tests signed builds and isolated origins. Reconsider the trust model if the project needs delegated signing, independent expiry guarantees or unattended root-key revocation.
