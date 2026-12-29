# 042: Ship the agent tools with each instance

## Record

Status: accepted for distribution from the instance and separate credentials per instance. Recorded on 2026-12-14.

Extended by [agent release trust](agent-release-trust.md). Existing standalone clients remain supported. Automatic updates start with a separately trusted release launcher.

The owner requested implementation of [issue #373](https://github.com/bidulelabs/athlete-panel/issues/373) for both the demo and self-hosted application. The filenames, build tooling and profile key are implementation choices.

## Context

The checkout CLI depends on project packages and repository links. Connecting a second instance with the same configuration can replace a working connection. A separate package release would require coordination with each installed server and its supported schemas.

## Decision and rationale

Ship a single Node.js download, setup guide, training skills and schemas with the web release when Agent Bridge is enabled. Keep the existing checkout workflow for development. Require the origin on each standalone command and select a private profile by that origin. Reuse browser approval, scoped proposals and human review.

## Consequences

The CLI release number, skills and schemas become public. There is no separate npm publication. The agent needs a compatible runtime, network access and a trusted source for executable code. A checksum supplied by that same instance can detect a mismatched file but cannot establish trust in the publisher. A changed hostname or port requires a new pairing. Existing checkout credentials remain in place.

## Relationships

[Agent setup](../features/agent-training.md#standalone-agent-setup) · [Demo ownership](043-demo-agent-access.md) · [Application version](../features/application-version.md) · [Execution record](../plans/standalone-agent.md)

[Signed agent updates](agent-release-trust.md) extend this distribution. Existing standalone downloads remain available for the transition and unsigned builds.
