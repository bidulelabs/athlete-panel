# Weekly coaching review scenarios

Use the [weekly coaching guide](../../.agents/skills/athlete-panel-training-coaching/references/weekly-review.md), [access protocol](../features/agent-training.md#weekly-review-protocol) and [approved examples](https://github.com/bidulelabs/athlete-panel/issues/540). The decision is whether the next sessions still fit. Use synthetic data on an isolated instance.

## Conversation checks

| Request and shared evidence | Expected response and stopping point |
| --- | --- |
| “How did last week go?” Training and activities, 23–29 March 2026 | One hour prescribed Monday, 50 minutes recorded Tuesday. Count the linked partial run once. Five days have no records. Link the exception. No planning snapshot or draft. |
| “How is this week going?” Paris at 00:30 on 30 March after the clock change | Label the current week in progress through 30 March. Last week is 22–28 March with Sunday starts or 23–29 March with Monday starts. |
| “What did I do?” Recordings only, 24–26 March | Give 50 minutes recorded for the partial period. Leave prescriptions, link status, reported limitations and objectives unknown. No Charts link. If only training is shared, do not count a withheld watch effort as manual. |
| “Is next week still OK?” Shared planning, no benchmarks or health | Compare the permitted phase focus, event and prescriptions with recent work. Follow a shared decision’s reassessment cue if available. If the plan fits, keep it. A skip alone never justifies catch-up. |
| “Did I improve?” Shared comparable work or reports | Follow the [assessment scenarios](performance-assessment.md). Separate observations from reported limits. Refresh a correction, omit a hidden decision and stop on revocation. |
| “Show me only what would change before Saturday.” Two pending sessions, plus an unrelated ten-minute run | Refresh the weekly evidence and planning context. Check only the Thursday and Friday edits. The [integration fixture](../../tests/integration/weekly-review.test.ts) changes 105 to 60 minutes including the unchanged run. Show two differences, reason and warm-up cue. Simulation creates no proposal. |
| “Propose those changes.” | Submit that exact payload once and open the review link. Retry returns the same ID. Reject without a calendar write. A changed recording or calendar blocks approval. Apply once and undo both together unless a later edit conflicts. |

## Shared phase check

[Exercise the combined reads](../../tests/integration/weekly-objective.test.ts) with the 16 December 2025 recording and a shared phase covering 31 March to 27 April 2031. Select the week of 24 April. On the existing objectives read, the lap baseline is 210 W and the intended target is 215 W. The check is due 21–27 April. Neither the target nor the recorded session count establishes progress. Verify the weekly citation against the exact page and source revisions. No snapshot or draft exists before a requested edit.

Repeat without objective permission, with a restricted recording, after a correction, after a phase change and after retirement. The basic week remains available. A stale selection blocks review and Apply. A permission to read the objective never permits changing it. Even with both permissions, keep objective changes separate from workout edits.

## Matched browser example

Use [these scenes](https://github.com/bidulelabs/athlete-panel/blob/bfdf1bfae72e1fcd4d6bb7d9610c6be9cce024e9/docs/images/540-weekly-review/ui-review.json) on separate base and proposed builds. Use a Monday week in Paris. For 14–20 December 2026 prescribe runs of 60, 30 and 90 minutes, rides of 45 and 30 minutes and 30 minutes of strength. Record runs of 50 and 70 minutes, rides of 50 and 40 minutes and all the strength work. Skip the short run, mark the long run partial and prescribe Sunday rest.

A concise answer could be “Keep Saturday’s race as the priority. You recorded four hours in five sessions against 4 h 45 planned. Running was 2 h of 3 h, riding 1 h 30 of 1 h 15 and strength 30 of 30 minutes. You skipped the short run and finished the long run 20 minutes early. There’s no need to make those minutes up. Check how your legs feel during the warm-up.”

For a requested adjustment titled **Ease up before Saturday’s 10K**, reduce the 31 December steady run from 50 min and 8 km to 30 min and 5 km easy. Reduce the 1 January ride from 45 min and 18 km to 20 min and 8 km easy. These are the only two prescriptions for race week, so 1 h 35 becomes 50 minutes. On both builds schedule the same taper phase and the qualitative objective **Even effort in the 10K** for 28 December through 3 January, to check on race day. Compare an ordinary draft on the base build with a weekly draft citing that shared objective on the proposed build. Open the run details using the keyboard. For **Shorten Friday before the race** use the ride alone and share only activity history from 7–13 December with no recordings. The review should explain missing coverage without inferring rest.

## Verification and optional evidence

[Domain and command order](../../tests/unit/weekly-review.test.ts), [grant and revision checks](../../tests/integration/weekly-review.test.ts), [standalone agent](../../tests/e2e/agent-connect.spec.ts) and [owner review](../../tests/e2e/proposal-review.spec.ts) exercise the independent workflow. Use the [development checks](../development.md#verification) and [visual review](../development.md#visual-review).

For an optional [outcome read](../features/training-outcomes.md), match `basis.objective.phaseId`, `phaseRevision`, `objectiveId`, `objectiveRevision`, `sourceRevision` and the inclusive `reviewFrom` and `reviewDate` against a fresh objective page. Check the source’s own IDs, date and protocol version there. Pass the unchanged citation as `outcomeEvidence` with that objective to get `basis.outcome`. For [detailed sport reads](https://github.com/bidulelabs/athlete-panel/issues/541) retain `weekStartsOn`, `basis.from`, `basis.to` and the source, ID, revision and date of each `recordedSessions` entry. Use only published operations and recheck partial and absent grants. Never add a second breakdown to the totals. A basic review has no dependency on these extensions.
