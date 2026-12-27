# 026. Automatically link unique Apple Health workouts after each upload

## Record

Status: accepted

On 2026-11-30 the owner requested Garmin-style linking when a new Apple Health recording has one matching workout that day. This updates the linking decision in [ADR 025](025-apple-health-workout-ingestion.md). [Task record](../plans/apple-health-workout-import.md#automatic-workout-linking)

## Context

A watch can record 26 minutes against a 30-minute strength session. The sport and local day can identify the session even when its duration differs. The iPhone acknowledges each upload independently and can send more workouts for the same day later.

## Decision and rationale

Evaluate first-time imports after saving all workouts and deletions in the upload transaction. Use Training’s existing rules to check every compatible unlinked workout and recording on those dates, including earlier Apple and Garmin recordings. A rejected workout can hide a competing recording, so that batch leaves linking to the owner. Route and heart-rate details are independent of workout matching. [Garmin matching decision](021-automatic-activity-linking.md)

## Consequences

[Proposed ADR 074](074-apple-workout-copies.md) adds an exception for an automatic link to a Strava copy when a matching recording arrives later from another app.

An unambiguous pair can appear linked as soon as the upload succeeds. Later uploads can reveal another possible match. The owner can review and undo the original link in Recent changes. Retrying, correcting or restoring an existing recording preserves an explicit unlink. Previously imported recordings remain available for manual selection. Revisit the timing if the phone gains a signal that a full history scan has finished. [Feature and verification](../features/apple-health-import.md#review-and-link-workouts)
