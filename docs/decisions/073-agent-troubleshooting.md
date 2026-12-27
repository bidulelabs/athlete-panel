# 073. Identify the running web build on demand

## Record

Status: proposed

Recorded on 2026-12-27. The [owner request](../plans/standalone-agent.md#optional-troubleshooting) covers source inspection and issue drafting. The authenticated metadata interface is an implementation choice under review.

## Context

The v0.20.0 tag and later commits carry the same package version while offering different CLI commands. Pairing can also outlive a web upgrade. Neither a saved CLI nor a freshly cloned default branch identifies the running code.

## Decision and rationale

Use the [web build identity](../features/application-version.md) already shown in App status. Check a current grant before serving the build kind, version and available commit. Leave local fingerprints out of this response because they cannot identify a Git object. Keep all revisions out of the public setup files.

The external agent may consult a matching local object or public source on demand. Pairing stays independent of GitHub. Report preparation ends with a private draft.

## Consequences

Any active connection can learn the web commit, including a commit supplied by a custom builder. A builder can supply an incorrect revision. Source comparison depends on the accuracy of that metadata and on access to the matching files. Reconsider how to establish provenance if installations need to verify private forks or locally modified builds.

## Relationships

[Standalone agent setup](042-standalone-agent.md) · [Troubleshooting specification](../features/agent-training.md#optional-troubleshooting) · [Agent command reference](../development.md#troubleshooting-an-installed-build) · [Grant checks](../../tests/integration/agent-boundaries.test.ts)
