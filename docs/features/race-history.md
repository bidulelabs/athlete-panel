# Race history

## Purpose and scope

Find past races, understand yearly totals and identify missing results and recordings from **Races → Race history** or **Season planner → Past → Open race history**. Use [Record result](race-results.md) for missing outcomes, and [recording links](race-matching.md) for activities.

## Intended behavior

Draft for review against [issue #450](https://github.com/bidulelabs/athlete-panel/issues/450). A season starts on January 1 in the profile timezone. Race history opens on this year and includes today. The Past shortcut opens all years. Choose a season or custom dates, type, outcome, recorded distance, missing information and search text, then apply the filters. Use **Dates, distance and sorting** to change the order or show best times. On a phone expand **Filters** to edit the selection. Times, distances and ascent use seconds and metres over the wire. The owner sees local units.

- Event count includes all matching races. Starts count confirmed finishes and DNFs. Stopping at a station or missing a cutoff is a DNF. DNS and unknown outcomes never count as confirmed starts. A watch recording alone cannot establish a finish. A missing result means an unknown outcome.
- The recording link takes precedence over a historical review snapshot, including after an explicit unlink. Distance and ascent count each recording once, including partial DNFs. DNS contributes no volume. The count beneath each measurement shows coverage. No measurement displays a dash, while a known zero displays zero. The planned course never supplies recorded distance.
- A confirmed finish can use elapsed time from the review clocks. Matching minute-rounded watch clocks retain the original watch precision. Ambiguous local times do not produce an elapsed duration. A shared official time takes precedence over review clocks and recording durations. Partial DNF distance can supply a missing recording distance. Only a duration and distance from one recording produce pace. Totals keep official, owner, watch and manual times separate.
- Expand **Editions** and confirm the same series name on each event. **Use an existing edition** copies suggested values for explicit confirmation. A normalized title can suggest another year but cannot confirm the association. Bests require two or more confirmed finishes with the same confirmed series, variant, nominal distance, road/trail type and timing source. All tied bests qualify. The comparison uses the whole authorized selection so previous years remain available when viewing one year.
- Selecting a race opens [Overview](race-overview.md). Opening the race or Review stores the filters, page, position and focus for return. **Link activity** and **Add route** open the existing owner matching flow. Editing a series uses revision-checked Training event updates and supports undo.
- The matching picker lists the most recent races first. After a sport edit or **Reload saved data**, the open recording refreshes from the race date, including its linked workout. **Edit sport** waits for that refresh before another edit can start.

## Acceptance scenarios

| Scenario | Expected behavior | Evidence |
| --- | --- | --- |
| Two finishes, a DNF, a DNS and an unreviewed race | Five events, three starts, two finishes, partial distance counted once | [Domain tests](../../tests/unit/race-history.test.ts) |
| One-row pages, unavailable elevation and imperial input | Totals use every match, coverage distinguishes missing and zero, distances convert to metres | [Domain tests](../../tests/unit/race-history.test.ts) |
| Legacy reviews share a recording with different timing sources | An owner time and a watch time both contribute to their respective totals. Sorting leaves totals unchanged | [Domain tests](../../tests/unit/race-history.test.ts) |
| Race moves outside the approved dates or becomes a goal during a read | The in-flight result contains only the approved snapshot. The next read omits the changed event. Revocation before delivery blocks the response | [Database tests](../../tests/integration/race-history.test.ts) |
| Correct the sport twice on a past recording | Reopening the editor uses the saved revision. Reloading after a conflict preserves the draft until the owner chooses how to proceed | [Browser tests](../../tests/e2e/race-history.spec.ts) |
| Two authorized races out of five | No hidden race affects totals, related editions, bests or the owner link | [Database tests](../../tests/integration/race-history.test.ts) |
| A race-only, expired, old or revoked grant | Reads and writes require their own permissions. Stale credentials fail | [Database tests](../../tests/integration/race-history.test.ts) |
| Combined matching and history grant | Only the permitted race is eligible. A proposed recording stays absent until owner Apply. Undo removes the link without setting an outcome | [Database tests](../../tests/integration/race-history.test.ts) |
| Keyboard navigation, failed read, owner confirmation and undo | Retry restores the list and returning from Review restores focus in both themes | [Browser tests](../../tests/e2e/race-history.spec.ts) |

## Observed implementation

Training projects [eligible events and associated records](../../plugins/training/race-events.ts) and shares [review timing and outcomes](../../plugins/training/race-result.ts) with the [year recap](year-recap.md). Activity Records supplies visible imported activities. Race analysis uses [one evaluator](../../plugins/race-analysis/race-history.ts) for the [owner page](../../plugins/race-analysis/history-page.tsx) and [Agent Bridge](../../plugins/agent-bridge/service.ts). It orders equal values by date then ID and places nulls last. It returns 20 rows by default, up to 50. Related editions and title suggestions each show up to ten entries.

## Contracts and constraints

[Public schemas](../../packages/contracts/src/race-history.ts) define the query, result, permissions and edition. New private Full coaching connections with Race analysis preselect the [five race permissions](agent-training.md#race-result-proposals) from January 1 through approval. The owner can share an inclusive period or up to 100 races inside that period. Selected IDs, historical dates, today and optional query restrictions intersect before aggregation. The separate results switch covers reviewed times and confirmed series. Activities access enables watch measurements and route presence. Manual completions additionally require training. A null indicator means unshared and false means missing. The owner path carries the visible filters and restrictions, never a credential.

History uses `distanceMeters` for totals, including the reported partial distance when a recording lacks one. For a shared recording, `recordedDistanceMeters` holds the recording’s own distance or null if unknown. Rows without a visible recording omit this field.

`seasonTotals` covers all races in the selection for the requested year or date range. `totals` applies the other filters too. Neither changes with pagination. The agent response lists only matching-authorized race IDs on the current page in `proposals.linkRaceIds`. `proposals.results` requires explicit [result proposal access](agent-training.md#race-result-proposals). For any proposed link use the [recording approval workflow](race-matching.md) with its own scope, current context, owner review, rejection or application and audited undo.

The [agent read](../ai-agents.md#read-race-history) is local and read-only. Training selects eligible race data by kind, date and authorized IDs in one query. Events, reviews, links and measurements share one consistent snapshot. Agent Bridge checks live credentials and maintenance status before and after the snapshot. A read cannot grant matching, import, editing or application rights. The [decision](../decisions/055-race-history.md) records the original defaults and the [architecture](../architecture.md#race-course-analysis) describes ownership.

## Verification and release details

Use the [coordinated upgrade](../development.md#race-history-upgrade). See the [verification record](../plans/race-history.md) for the synthetic checks.
