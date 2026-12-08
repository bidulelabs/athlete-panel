# 034. Share workout compatibility checks across authoring and export

## Record

Status: accepted. Recorded for the owner-approved Zwift authoring implementation, 2026-12-05.

## Context

A cycling prescription can be edited interactively or proposed by an external agent. The athlete expects the reviewed segments and cues to match the downloaded file. The export plugin is optional.

## Decision and rationale

Training stores explicit percentage targets and ramps. The composition generates a typed registry of enabled, browser-safe validators. The Zwift plugin analyzes the draft, expands repeat occurrences and computes rounded segment boundaries once per evaluation. Preview and XML consume that representation. Agent Bridge evaluates marked workouts after simulating the complete bounded batch and again at approval.

## Consequences

Disabling the export plugin removes the validator and inspector actions. Stored prescriptions stay editable, while pending proposals that require the validator wait for it to become available. Older releases need a matching backup after new target types or marked proposals are saved. [ADR 035](035-live-workout-actions.md) extends this mechanism so bundled live-activated validators follow the installation's runtime plugin state. [Feature and acceptance scenarios](../features/cycling-zwo-export.md)
