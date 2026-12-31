# Feature: Garmin sport planning and recorded detail

## Purpose and scope

Use Garmin groups and subgroups consistently across planning, imported history, activity selection and existing weekly summaries. Extend the same workout flow with rest days, planned elevation, strength prescriptions and separate completion notes.

Outside scope: automatic matching, per-set results, exercise libraries, inferred duration or load, planned TSS/IF and new trends pages.

## Intended behavior

Specification status: approved. Requirement source: the owner's request to implement Garmin group/subgroup planning and expanded workout prescriptions on 2026-10-28, in the implementation conversation. No durable conversation URL is available. This supersedes the two-sport planning limit and the proposed combined hike category in [issue 41](https://github.com/bidulelabs/athlete-panel/issues/41); rest and elevation address [issue 40](https://github.com/bidulelabs/athlete-panel/issues/40).

### Classification and linking

For owner-corrected activities, the selected sport is the classification used to match planned workouts. The latest imported classification and raw provider identifiers are retained. The owner can restore the imported sport, including its original resolution status. [Correct an activity’s sport](activity-summary.md#correct-an-activitys-sport)

`sport` stores the Garmin root group key; optional `sportSubgroup` stores the specific descendant key. The pinned catalog holds type IDs, type keys and parent IDs. Root groups have parent ID 17; the “all” filter sentinel is not a sport. Labels never determine identity. Imported activities retain the exact original `garminActivityType` metadata and a resolved/unresolved marker. A missing or conflicting catalog identity remains unresolved with its raw key and IDs. Titles do not classify sports.

Hiking is Garmin group `hiking` (3). Mountaineering is `mountaineering` (37), under group `other` (4). They remain distinct in storage, controls, detail, filtering and summaries. Swimming, gym/strength, climbing, winter sports, rowing and paddling use the same catalog. Opening an editor makes no provider call.

A workout accepts a recording in the [same main sport](../decisions/workout-main-sport.md). Each subgroup must be valid for its own group when present. A missing or different subgroup is eligible even when the workout prescribes one. Garmin's verified `other` group can match its known descendants; legacy catch-all `other` records and unfamiliar identities cannot serve as wildcard matches. Existing running/cycling activities remain usable as group-only records. Old generic history is explicitly unresolved until activity reimport supplies authoritative identity. Linking, workspace validation and provider corrections share these rules.

Linking retains completed/partial status, RPE, reason and completion notes, including repeated links to the same activity. An unrecorded workout defaults to completed. Skipped workouts cannot link; one imported activity can belong to only one workout. Garmin supplies actual date, duration, distance and imported measurements. A conflicting provider correction rolls its transaction back and remains retryable for owner reconciliation.

Garmin and Apple use the same Training rule to update a linked session’s recorded day, duration and distance. A Garmin activity arriving on the same day as an Apple-linked session leaves that link in place. Both importers use Training’s shared local-date formatter. Garmin prefers the local day it receives and reports an invalid profile timezone if it must infer the day. Apple uses a valid watch timezone first and otherwise uses the profile.

When the [owner corrects a recorded workout](training-workspace.md#correct-a-recorded-workout-sport), the final workout must share the recording’s main sport. A Trail running recording remains linked if the corrected workout uses Running or Road running. A Cycling selection conflicts and leaves both records unchanged. Correcting a workout never changes the imported classification or measurements.

### Default sport of a new workout

**Add workout** opens on the sport group of most of the non-rest workouts scheduled in the eight weeks up to today (today included) among those the page has loaded, with the subgroup left on the group only. Ties keep the sport met first. With none, it opens on cycling. Editing a workout keeps its own sport. The owner can still choose any group.

### Prescriptions and narrative

Ordinary sessions may omit `kind`; rest uses `kind: rest`, null sport and no subgroup, volume, intervals, exercises, completion or imported link. Rest entries retain schedule, title, description and order. They appear in plans/calendar and are excluded from training-session and completion totals.

`plannedElevationGainMeters` is optional and nullable. Missing is unknown; zero is recorded zero. Display/edit follows profile meters/feet. Structured agent context includes this value even without narrative access.

Ordered exercises have a name, optional sets, free-text repetitions/hold target, optional numeric `weightKg`, descriptive load, rest seconds and instructions. Numeric loads display/edit in kg/lb. Bodyweight, equipment settings and ambiguous/per-hand prescriptions remain explicit descriptions. Status and perceived effort apply to the session. Exercise loads can be logged separately on its completion.

The workout's existing `notes` is labeled **Workout description**. Plan descriptions, workout descriptions, calendar-note bodies and completion reasons/notes accept 20,000 characters of source text. The [Markdown refinement](training-workspace.md#markdown-descriptions-and-notes) renders plan/workout descriptions, calendar-note bodies and completion notes as Markdown; completion reasons, interval notes and exercise instructions remain plain text. `completion.notes` is optional; historical `reason` stays visible for all statuses. Omitted fields preserve content; explicit empty text clears it. Agents need specific permission to propose recorded exercise loads. Completion narrative is owner-editable. Without notes access, descriptions, step notes, exercise instructions and completion narrative are redacted; structural prescriptions remain available. Replacing exercises with hidden instructions, and duplicating hidden narrative, require notes access.

### Recorded strength loads

See [comparable strength history](strength-history.md) for individual equipment, timed holds, assistance and stable movement identity. The following shared-load convention remains available on older records and simple logs.

In **Edit completion**, enter reps in set order, for example `8, 8, 6`. Select **Reps counted per side** for unilateral exercises when that is how the athlete counted. An unknown set count is left blank. A known set with unknown reps is entered as `?`. Reps can be recorded without a weight and weight can be recorded without reps. Athlete-reported sets and weights share the stable exercise IDs in the completion log. [Workout log proposals](agent-training.md#workout-log-proposals)

The owner requested per-exercise logging and reviewed agent proposals in [issue #194](https://github.com/bidulelabs/athlete-panel/issues/194). In **Log workout** or **Edit completion**, a completed or partial session accepts total added weight and optional equipment for each prescribed exercise. A pair of 8 kg kettlebells is 16 kg total. Bodyweight is zero added and a blank entry is unknown. The inspector compares planned and recorded loads in the athlete’s preferred units.

Training stores athlete-reported loads under the completion, keyed by exercise ID. Earlier prescriptions use one-based slot IDs until an edit gives a row an explicit ID. Reordering exercises in the editor carries their IDs. Removing a prescribed exercise keeps its recorded name and weight in the log. Linking and provider corrections preserve the log. Clearing completion, unlinking or marking a manual session skipped clears its recorded loads under the usual undo rules. A duplicated session starts with the prescription.

When an older client edits exercises by name alone, a row keeps its previous ID only if the match is unique in both prescriptions. Ambiguous replacements get fresh IDs, and the original logged weights stay in the completion history.

A weight-only edit and its undo appear under the performed date in change history. When the athlete edits both weight and perceived effort in one save, the change and its undo use the scheduled date.

[Strength log proposals](agent-training.md#strength-log-proposals) use the same Training command as manual logging. [Domain scenarios](../../tests/unit/strength-loads.test.ts) cover legacy rows, duplicate names, clear, zero and unit conversion. [Integration scenarios](../../tests/integration/agent-strength-logs.test.ts) exercise scoped review, concurrent edits, linked imports and undo. [Browser scenarios](../../tests/e2e/strength-log-proposal.spec.ts) exercise the review and the resulting workout detail.

### Recorded measurements and summaries

Activity-list `trainingStressScore`, `intensityFactor` and `normPower` map to optional nullable activity TSS, IF and normalized power in watts. IF is already a ratio and may exceed one. Zero is preserved; missing values are not calculated. Activity details and linked-workout review show all three.

Existing activity-only historical import enriches identity and metrics in place, retaining destination IDs and links. It preserves owner annotations and advances revisions on corrections. There is no extra per-activity provider call.

Existing running/cycling totals remain. Weekly details add group totals with subgroup rows for sessions, duration, distance and planned/recorded elevation. A group row includes its subgroup rows; the UI says so. Unknown measurements have coverage counts. Unresolved classifications are labeled separately, including old generic history. Rest is excluded. Manual actual elevation is the elevation gain entered on the completion, and unknown when none is entered.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| Hiking and mountaineering import | Different group/subgroup identities and separate selections | `sport-planning.test.ts`, browser sport-planning scenarios |
| Unknown key or mismatched parent | Original metadata retained; unresolved, cannot link | Contract/domain fixtures |
| Workout with or without a subgroup | Accept a different or absent subgroup in the same sport. Reject a different group, invalid subgroup or unresolved activity. | [Sport tests](../../tests/unit/sport-planning.test.ts) and [workspace validation](../../tests/integration/domain.test.ts) |
| Partial completion linked twice | Status, RPE and both narrative fields retained | Domain and PostgreSQL import tests |
| Provider correction | Stable activity ID, updated actuals, retained annotations; invalid sport change rolls back | PostgreSQL Garmin suite |
| Rest entry | Calendar-visible, excluded totals, completion and volume rejected | Domain and browser tests |
| Elevation zero versus absent | Zero remains zero; absent stays unknown | Summary fixtures |
| Strength in metric/imperial | Free-text targets and descriptive loads retained, numeric kg/lb displayed correctly | Domain and browser tests |
| Long text / hidden instructions | 20,000 accepted, excess rejected; no hidden narrative in agent context or unauthorized duplication | Contract/privacy tests |
| Old workout/audit | Missing optional fields remain readable; undo checks current revisions | Existing recovery and new domain tests |

## Observed implementation

The [shared catalog and helpers](../../packages/contracts/src/sports.ts), [contracts](../../packages/contracts/src/domain.ts), training engine/editor, Garmin normalizer, activity records and calendar summaries implement this capability. [Unit scenarios](../../tests/unit/sport-planning.test.ts) and [PostgreSQL reimport tests](../../tests/integration/garmin.test.ts) exercise persisted behavior. Individual results belong in the [execution record](../plans/garmin-sport-planning.md).

The provider field contract is documented in [Garmin Personal API Swagger](https://developer.garmin.com/gc-developer-program/personal/swagger-docs/). The catalog is a pinned recorded Garmin response from [this source revision](https://github.com/pe-st/garmin-connect-export/blob/5f2e287af7abef2f70cc71e9da69d5be9b795378/json/activityTypes.json), retrieved 2026-10-28, not a new authenticated live-catalog request. Original IDs/parents are checked against it during import. Future catalog drift is surfaced as unresolved rather than guessed.

## Contracts and constraints

Contracts and affected training/history plugins advance to version 2. Optional fields are stored in existing JSON records and audit snapshots; there is no new SQL migration. Existing history is not rewritten on deployment: explicit historical activity reimport is the persisted transformation. Running/cycling workouts remain group-only until the owner selects a subgroup. Unknown provider identities remain recoverable.

Older validators can reject newer sports, rest entries, fields and links between different subgroups. Follow the [upgrade and rollback instructions](../development.md#workout-matching-by-main-sport).
