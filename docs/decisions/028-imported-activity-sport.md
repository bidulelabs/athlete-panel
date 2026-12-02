# 028. Keep local sport corrections on the imported activity

## Record

Status: accepted

On 2026-12-01 the owner approved the implementation plan for a local, reversible sport correction, including explicit confirmation to unlink and manual selection of a new workout. [Task record](../plans/activity-sport-correction.md)

## Context

A watch can record Hiking on a ski tour. Each source sends its own type and can subsequently correct its facts. The same activity feeds workout links, charts and indexed historical queries. [Sport hierarchy](011-garmin-sport-hierarchy.md)

## Decision and rationale

Store the owner’s selection in the activity’s existing sport fields. While a correction is active, keep the latest normalized provider classification in an optional field named `importedSport`. The raw Apple workout type and Garmin type metadata retain their source meaning. The optional snapshot also preserves legacy resolution and indoor subgroups that cannot always be reconstructed from the stored raw type.

Both importers merge the correction before checking for identical retries and reconciling workout links. The owner edit and any confirmed Training unlink share one transaction and audit entry. Existing filters, including SQL history filters, can continue reading the indexed sport fields directly.

## Consequences

Old records can be corrected immediately. A source resend updates the reset target. Earlier binaries use strict schemas, so rollback after an edit requires the matching backup. A global Hiking alias would misclassify other hikes. Keeping the correction only in the interface would give reports and linking a different sport from the one the owner sees. [Feature and verification](../features/activity-summary.md#correct-an-activitys-sport)
