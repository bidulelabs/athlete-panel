# 030: Automatically retain five weeks of read-only workouts on the device

## Record

Status: accepted. Recorded on 2026-11-29 for the five-week retention and read-only access policy. The owner requested implementation of [issue 159](https://github.com/bidulelabs/athlete-panel/issues/159) after selecting automatic inclusion of the two previous weeks.

## Context

Both the normal page and its workspace query require the private server. A home-screen launch at the trailhead must also work after the athlete has closed the app. Workspace reads include health, agent and operational information beyond a workout prescription.

## Decision and rationale

Prepare a bounded local workout copy automatically after an authenticated read. Replace it only when the complete reader and prescriptions are available. Use the athlete’s local week independently of the dates being browsed. Keep the app’s private data on-device for the saved view and clear it on sign-out or explicit removal.

The service worker keeps a self-contained public build of the calendar, and IndexedDB holds the private workout copy. The offline build uses the same workspace shell, calendar components, workout inspector and theme styles as the live application. A connection banner identifies the saved view. This lets the calendar start with its usual interface even when the server is unreachable. The device copy uses the server session’s existing expiry as its offline access deadline.

## Consequences

[ADR 033](033-private-owner-sessions.md) supersedes the source of the offline deadline for new private sessions. The server now grants seven days of offline access on each authenticated workspace read.

The athlete gets full details of unvisited workouts without managing downloads. The device holds private workout descriptions until removal, replacement or expiry. The calendar displays its last update so a disconnected athlete can identify the age of a plan. Offline logging would require its own decisions about retries and conflicting edits. [Feature specification](../features/offline-calendar.md) · [Verification](../plans/offline-calendar.md)
