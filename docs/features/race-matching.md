# Matching past races to recordings

## Purpose and scope

Find the recording of a race even when a warm-up, a second race or several watches produced sessions on the same day. Keep the route actually taken alongside the organizer's course. Linking is independent of starting a review, finishing the event, logging a workout and choosing prediction references. [Race history](race-history.md) uses confirmed links for its totals. Result editing, splits, comparisons and multi-stage events are separate features.

## Intended behavior

Draft for review against [issue #449](https://github.com/bidulelabs/athlete-panel/issues/449). The issue requests explicit owner decisions, scoped agent access and independent course and recording roles. The limits and ranking weights below are implementation choices proposed for review.

### Owner workflow

1. Open a race dated today or earlier in **Races → Find matching activities**. Keep this race or select up to 20 past races. Choose **Find recordings**. Search reads local records and cached evidence. It does not contact a watch provider.
2. Compare the provider, start, duration, distance, ascent, route availability and reasons. A saved link appears first as the current decision. Each row defaults to **Skip this race**. Choose a candidate deliberately, including when scores tie. A recording already in use elsewhere must be released first.
3. Choose link only, keep the same activity's route or request the provider track. For a single race, a [GPX or compatible FIT](race-recording-data.md) can accompany a recording or stand alone. To recover measurements for a legacy Garmin track, select the current activity and choose **Enrich recording from Garmin** if available. An existing course becomes a recorded copy only by explicit selection. This reuses the immutable asset and leaves the active course in place.
4. **Review changes** shows each old and new link and route, including skipped races. Go back to change the selection or confirm all changes. A missing route, invalid file, stale selection or conflict cancels the entire save. Retry or deliberately review a link-only choice. **View recorded route** opens the saved geometry. The official course, plan and prediction inputs stay independent.
5. To detach a recording, choose **Unlink recording and detach its route**. Refreshing the same activity with no route keeps any attached FIT measurements. Switching activities, replacing the recording or unlinking detaches those measurements and the review shows that change. The original activity, manual measurements, training totals, plan, result and frozen review are preserved. History can undo a decision while its affected records still match. Detached assets are retained to support undo.

### Garmin track retention

**Save GPS track with this race** starts checked for a selected recording with a saved track or a positive Garmin hint when it would leave existing assets intact. Clear it to opt out for this race. Selecting a different activity never automatically replaces an existing attachment. The picker identifies a local copy, a positive hint, an indoor run, an explicit negative summary, a missing hint and a temporary connection or rate limit separately. A summary with no hint leaves GPS unknown. Choose **Try Garmin for this recording** explicitly, including on an already linked run. The picker and review show expected download counts.

Only owner confirmation or Apply for the selected action can start retrieval. A race label on a watch activity alone never starts a download. The server checks the [original activity archive](garmin-import.md) and saves a GPX with the activity in the same transaction as the immutable race copy. An existing activity route remains available when sync is paused, after a refresh drops the GPS flag or when the Garmin plugin is disabled. Downloading a missing track or enriching a saved track requires an enabled Garmin plugin and verified, unpaused sync. Disabled and paused providers are identified separately. Local reuse and manual uploads require zero Garmin downloads. A pending disable prevents new requests and blocks a batch in progress before it can commit. Unlink and undo change the association and retain the saved track. Manual uploads bind to this race only. Course copies supply no measured series.

A missing track, unsupported original format or rate limit stops the batch. Retry after the indicated delay or use **Change selection** to refresh local evidence. Unchanged choices are retained. Select changed recordings again and review **Link only, no route** or a GPX or FIT upload for one race. Both options work during a download cooldown. Agents can use saved tracks for authorized past effort analysis without receiving GPS coordinates.

### Matching evidence

Use a run or hike's recorded local start day, including overnight efforts. Compare the planned start with the recorded instant in the athlete's time zone. A manual completion uses the day performed and has no inferred start time. Skipped sessions and incompatible sports are excluded. Candidates show differences even when evidence conflicts. Unknown measurements contribute no points.

| Evidence | Proposed score |
| --- | --- |
| Start time | Up to 40, decreasing to zero at two hours difference |
| Distance and positive ascent | Up to 40 and 15 respectively, decreasing to zero at 50% difference against a positive course measurement |
| Start point already available locally | Plus 10 within 500 m of the course start, minus 10 outside that radius |

A tied best eligible score, a nonpositive best score or no available candidate leaves the race unresolved. Stable display ordering does not break ties. Agents can propose a new link only to a unique, eligible leader. An owner can choose a lower-ranked available recording. No score commits a change.

### Agent workspace

With [proposal status](race-overview.md#proposal-status) enabled, matching rows include actionable pending hints. Use `race-proposals` to page through decisions beyond the recent 50, including older links. A multi-race draft stays hidden if any affected race is outside the grant. These hints never enter the matching digest. A changed batch requires a fresh read and a deliberate revision.

New private Full coaching connections with Race analysis include all three rights under the [role policy](adaptive-coaching.md#intended-behavior). Each read is limited by the approved history dates, the activity category and the chosen races. Manually logged workouts also require training history. Matching is unavailable in the public demo and workout-only connections.

| Right | Stored under `history.raceMatching` | Effect |
| --- | --- | --- |
| `raceHistory.read` | `raceIds` set to `"all"` or 1–20 distinct IDs | Read summaries, opaque IDs, revisions, availability, conflicts and reasons for selected races |
| `raceLinks.propose` | `propose` | Check and submit a standalone link, relink or unlink proposal for those races, independently of planning access |
| `raceRoutes.import` | `importRoutes` | Include provider retrieval in a link proposal, requiring proposal rights and a separate owner Apply |

Analyse and Plan exclude matching. Existing grants retain their exact permissions. Under **Access boundaries → Race history**, selecting individual races restricts both history and matching. Sharing all races in a date range keeps matching available for past races in shared activity history.

All-race access includes races added later inside the approved dates and excludes future events. Reads use `race-matches --batch N` (default 1), newest dates first with IDs breaking ties, and return `nextBatch` or `null`. Explicit selections preserve their approved order. Proposals use up to 20 races from one read and its digest.

At submission, owner review and application, the server verifies permissions and the [entire ordered batch](../../plugins/agent-bridge/race-match-context.ts), including skipped races. If a race enters or leaves the batch or its matching evidence changes, the proposal is blocked before any track download. The assistant must refresh the batch and submit a new proposal.

The owner sees the selected races, rights and expiry in Connect, the receipt and Connected agents. A grant can allow this workflow with no future training access. Read-only access never allows submission. A race outside the permitted dates, an expired or revoked grant or disabled Race analysis prevents discovery. A conflict with another race reveals no identifying details about that race. Agent responses exclude provider identifiers, filenames, coordinates, credentials and file contents.

The [agent instructions](../ai-agents.md#match-past-races) cover the standalone search digest, command fields, preflight, submission and decisions. The owner sees omitted and unresolved races alongside the before and after decisions. Only the owner can acknowledge and apply the whole batch, reject it or undo a saved change. A grant's expiry ends agent requests. A provider import requires an active grant at review, immediately before each token exchange and download (including retries) and at commit. A grant that expires or is revoked while the request waits in the Garmin queue blocks dispatch. Link-only decisions retain the seven-day owner review window. Revocation blocks pending application.

Each Garmin candidate carries `garminGps` evidence, availability, a safe reason and a permitted action or null. A retry time is an absolute instant. `withheld` means the import was not shared. Only propose the exact requested action on an eligible row. Use `provider` for a local copy or positive hint and `tryGarmin` only for an explicitly requested attempt with unknown GPS. Never infer consent from the hint. Decisions include an owner review path. The owner can match recordings with Agent Bridge disabled.

### Coordinated matching

A [race import](agent-training.md#coordinated-race-import) can use several ordered 20-race windows. Read every member of each affected window from the same unmodified snapshot, including skipped races. A backdated insertion can change membership even when the chosen activity is unchanged. Refresh the selection before another preview. Recompute the same evidence for a prospective event after validating its draft. The owner must explicitly verify an ambiguous run, a different recording or course variant. Reuse an existing entry when the identity is already known.

Only the owner can approve a selected track. A cached track needs no remote request. An unknown Garmin track requires the explicit try option. A missing or unavailable file can be omitted without dropping an otherwise valid link. A failed retrieval never silently reduces an approved set. Save all selected changes only after validating the full decision again. Original single-purpose commands keep their one-window limit and strict matching rules.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| Missing list flag, positive and negative flags, indoor, paused and cached | Distinct explanations and choices, with deliberate opt-in for missing evidence and offline reuse after refresh | [Matching](../../tests/unit/race-matching.test.ts) and [Garmin](../../tests/integration/garmin.test.ts) |
| Request waiting behind another archive, token exchange or 401 retry | Expiry, revocation or a paused connection prevents the pending download. Continued approval allows one retry | [Synthetic client tests](../../tests/integration/garmin.test.ts), [dispatch checks](../../tests/unit/garmin.test.ts) |
| Concurrent confirmations, expired grant or replacement account | Coalesce identical concurrent requests, revalidate before each download and save nothing on changed evidence | [Recording integration](../../tests/integration/race-matching.test.ts) |
| Role approval and legacy exclusions | Full coaching includes all three rights while Analyse, Plan, demo and workout-only access keep their limits | [Policy tests](../../tests/unit/coaching-access.test.ts) and [approval workflow](../../tests/e2e/agent-connect.spec.ts) |
| More than 20 races and late entries | Only shared dates are read. Separate digests protect each batch and only owner application downloads a track | [Integration tests](../../tests/integration/race-matching.test.ts) |
| Morning and evening starts, a warm-up, a duplicate and missing measurements | Separate rankings, no automatic tie selection and no invented zero values | [Scoring tests](../../tests/unit/race-matching.test.ts) and [integration tests](../../tests/integration/race-matching.test.ts) |
| Two same-day reviews claim one watch recording | Creation, edits and undo reject new conflicts. Older duplicates can be repaired | [Recording tests](../../tests/integration/race-matching.test.ts) |
| Garmin refresh loses the GPS flag after import | Matching and past efforts reuse the saved route without another download | [Garmin](../../tests/integration/garmin.test.ts) and [past efforts](../../tests/integration/agent-race-efforts.test.ts) |
| An open Review tab during a link, late upload, relink or unlink | The selector follows the latest decision until the owner saves the review | [Browser workflow](../../tests/e2e/race-matching.spec.ts) |
| Preexisting course and review, invalid GPX, replacement and unlink | Old snapshots and course survive. A failed upload writes nothing. Undo restores the previous route | [Legacy fixture](../../tests/integration/race-matching.test.ts) |
| Read-only, hidden race, restricted manual history or disallowed import | No out-of-scope candidate details or provider request. Matching works without planning rights | [Grant checks](../../tests/integration/race-matching.test.ts) |
| Rejection, stale selection, duplicate Apply, failed second track or revocation during retrieval | Neither partial writes nor duplicate activities. Both changes undo together | [Proposal tests](../../tests/integration/race-matching.test.ts) |
| Keyboard selection, a failed request and retry, GPX upload and agent unlink | The owner can review the change and still open the course on desktop and phone in both themes | [Browser workflow](../../tests/e2e/race-matching.spec.ts) |

## Observed implementation

[Matching](../../plugins/race-analysis/match-candidates.ts) reads the selected dates and reuses a saved review activity until the owner records an explicit choice. An empty decision suppresses that fallback after unlinking. [Race links](../../plugins/race-analysis/race-links.ts) store provenance, source revision, label and optional asset reference. A deleted or inaccessible activity is shown as unavailable. An open, unsaved review reloads the race-day activities and follows the latest link, including a late upload or an unlink. Creating, editing or restoring a review cannot give two races the same recording. Older duplicate review links remain readable and can be corrected. An existing review retains its snapshot and displays a discrepancy when its activity differs.

[Agent Bridge](../../plugins/agent-bridge/service.ts) checks scoped reads and submissions. [Review](../../plugins/agent-bridge/proposal-review.ts) repeats validation under the application lock. [Provider retrieval](../../instance/recorded-route.ts) reuses the local Apple Health or cached Garmin route, or reads Garmin through its existing Personal API. Uncached requests run outside the write lock and the entire action is validated again before commit. No provider writes or browser sign-ins are required.

## Contracts and constraints

See [public types](../../packages/contracts/src/race-matching.ts), [generated schemas](../reference/contracts.json), [architecture](../architecture.md#race-course-analysis) and [ADR 051](../decisions/051-race-recordings.md). The existing GPX parser, 10 MiB upload cap, point limit and 512 MiB total race asset limit apply. A manual GPX or FIT upload alone creates no session in Activity Records. A watch route advertised in a prior sync may no longer be retrievable. Links do not make a new provider connection.

## Verification and release details

Use [isolated browser checks](../development.md#isolated-browser-checks) and the [coordinated upgrade](../development.md#race-recording-upgrade). Evidence is limited to synthetic data and mocked provider responses. See the [implementation record](../plans/race-recordings.md) for results.
