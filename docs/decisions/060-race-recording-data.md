# 060: Retain normalized race measurements with immutable recording versions

## Record

Status: proposed. Recorded on 2026-12-23 for [issue #453](https://github.com/bidulelabs/athlete-panel/issues/453). The issue assigns sample ownership to Activity Records. The retention, encoding and gap policy in the [feature specification](../features/race-recording-data.md) await review.

## Context

The [existing recorded GPX](051-race-recordings.md) preserves track geometry but loses device timers and sensor readings. Repeated downloads consume the provider request budget. Retaining original archives would also keep device information unrelated to analysis.

## Decision and rationale

Store a compressed, versioned array of normalized measurements in Activity Records with separate bounded metadata. Deduplicate identical payloads by content. Bind each immutable asset or GPS-free upload to one payload. The Training link selects the current version. A separate cache key identifies the Garmin activity, exact saved GPX and processing version. Only a confirmed original populates this cache. A new read exposes metadata through explicit nested history grants.

## Consequences

Replacement and undo select a complete version atomically. Old measurements remain in private backups and count against a separate 512 MiB limit. Unlinking or deleting a race retains the immutable binding and payload for undo and reuse. Any future cleanup must account for prior revisions, undo history and cache references before removing measurements. New processing that needs discarded fields requires another owner decision. The [Full coaching rule](050-full-coaching-defaults.md) applies to new approvals only.

## Alternatives

Keeping the full FIT indefinitely would simplify reprocessing at the cost of storing additional private fields. Building a series from the simplified map would remove stationary samples, gaps and sensor dropout evidence.
