# ADR 039 — Keep the current Garmin FIT packaging

## Record

Status: accepted
Recorded on: 2026-12-13
Status basis: The project owner explicitly chose to continue distributing the Garmin FIT SDK as packaged during the [community readiness review](../plans/community-readiness.md). This records the owner's decision. Garmin has not provided Docker-specific approval in the evidence reviewed.

## Context

[Race analysis](../../plugins/race-analysis/parse.ts) uses `@garmin/fitsdk@21.221.0` to read FIT files. The SDK retains its [own license](../../THIRD_PARTY_NOTICES.md) under the project's [MIT licensing policy](004-mit-license.md). The local AMD64 runtime inspection confirmed that the package and its license file ship together.

## Decision and rationale

Keep the existing distribution paths. Source users obtain the SDK from npm. The [runtime image](../../Dockerfile) published to GHCR includes the SDK with its license and notices. The [deployment bundle](../../scripts/package-release.py) points to that image by digest.

This keeps FIT import available without a separate installation step. The decision covers the current application packaging only. It leaves the Garmin Personal API integration unchanged.

## Consequences

- The existing installation and upgrade process stays the same.
- The interpretation of the FIT agreement for public Docker images remains uncertain. The decision confers no additional rights on downstream distributors.
- Revisit the [release checklist](../release-readiness.md#fit-redistribution-decision) if the SDK version, license, packaging or distribution channels change, or if Garmin provides new guidance.
