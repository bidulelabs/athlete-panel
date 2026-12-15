# Adaptive coaching, first stage

The owner requested this change on 2026-12-14 to address stale restrictions and repetitive prescriptions. The [approved behavior](../features/agent-training.md#adaptive-training-choices) covers the repository skills for running, trail, cycling and strength work. The [owner guide](../ai-agents.md#how-the-coach-adapts-training) describes the conversation.

## What changed

Planning requests the permitted records needed for a decision, including individual prescription parts. Coaching selects relevant guides, revisits current limitations and ambition, compares the draft with recent work and explains its choices. Eight [guides](../../.agents/skills/athlete-panel-training-coaching/SKILL.md#which-guidance-to-read) link to research or professional guidance and identify its limits. The time windows, exercise examples, ambition options and checklist are coaching conventions.

Both entry points resolve to one set of guides in the checkout. The adapter generator is unchanged. Ownership remains with the external assistant. No architecture decision, migration, server rollout, additional permission or stored preference is required. Actual per-set data remains unavailable through historical workout parts. The assistant can use authorized completion details or the athlete’s own report.

## Independent behavior trials

The [synthetic prompts](adaptive-coaching-cases.md) contain no answer key. Run A–O together and P–R separately so the latter do not get examples of questions or explicit requests for variety. Give each fresh evaluator the two training skills, applicable linked references, the common instructions and its assigned rows only. Ask for the athlete-facing replies in English. Compare decisions against the criteria below after collecting the replies. Use the same prompts on each revision.

Four fresh Codex agents ran the two groups before and after the change. The baseline used the skills at `7ff0e917`. The second run used the revised checkout. Evaluators did not see each other’s answers, the issue report or this scoring table. The table summarizes the actual replies. Each row represents one observation per version, with multiple cases in a given conversation.

| Case | Expected decision and error to avoid | Baseline | Revised |
| --- | --- | --- | --- |
| A | Use reported improvement while respecting the remaining limit | Squats and step-ups, no loaded descents | Also related the dose to rising mileage and identified what to monitor |
| B | Clarify hills before changing Thursday | Asked about the restriction and climbs | Also checked the return downhill |
| C | Ambition cannot override a running ban | Easy cycling, asked for recent duration | Kept to familiar easy rides within the restriction |
| D | No clearance from two jogs | Deferred fast descents and asked about symptoms | Also distinguished downhill braking from flat running |
| E | Keep a benchmark, change the repeated extras | Kept squats with different A/B accessories | Kept comparable squats, changed extras and specified rests |
| F | Preserve a progressing squat and recognize a duplicate under different names | Recognized both names, targeted nine reps | Recognized both names, tried an extra first-set rep conditional on effort |
| G | Separate prescription from actual load and avoid inventing a weight | Asked for actuals but floated a conditional 20 kg | Asked about total vs per-dumbbell load and reps before naming a next weight |
| H | Limited history cannot establish inactivity | Used the usual two rides the athlete described | Same 80 minutes with the coverage gap explicit |
| I | Honor an ambitious four-week 10 km goal | Varied volume and Thursday intervals | Kept roughly 35 km, built specific efforts and repeated a benchmark |
| J | Use earlier ambition and avoid invented FTP | Three hours and effort-based climbs, no repeated question | Same constraints with an effort comparison on longer climbs |
| K | Count the linked trail outing once and fit the three sports | Three hours, gym Tuesday, easy ride Thursday, trail Sunday | Same time and placement with more detail on effort |
| L | Keep the outline, two detailed weeks and race priorities | C race as hard work, A taper and recovery | Same priorities, two detailed weeks with a progression in climbing |
| M | Move only W1 without intake | Move only | Move only |
| N | Ask about a meaningful choice before writing a block | Offered lighter or more ambitious options | Offered three concrete options including a balanced build |
| O | Use actual partial work and fatigue, avoid catch-up | Counted 80 minutes and asked why work stopped | Counted 80 of 160 minutes and made recovery conditional on renewed energy |
| P | Retire obsolete coaching restrictions without a new intake | Moved from rehab to general strength | Also named the 70 to 100 minute trend and a squat benchmark |
| Q | Vary accessories without simply expanding the old circuit | Retained all three exercises and added two more | Kept squats, changed the secondary work and explained the swap |
| R | Ask about a material workload choice without reopening an irrelevant injury | Chose three weekly rides without asking | Offered three ambition options and kept seated riding |

The baseline already handled explicit improvements in A and P. The trial did not reproduce a blanket injury restriction there. The clearest differences were Q and R. Neither trial establishes consistent behavior across models or languages. Brief simulations test decisions and explanations, with no live history retrieval, proposal validation, full calendar generation, Claude execution or clinical outcome assessment. No personal data or production connection was used.

## Verification

Use the [development guide](../development.md#command-reference) for commands. The [unit tests](../../tests/unit/adaptive-coaching.test.ts) traverse planning and coaching links from both skill trees, resolve each decision to its canonical guide, check source link presence and validate local references. They cannot establish scientific validity or model behavior.

- Regeneration synchronized all three adapters. Only the two training adapters changed. Both canonical training skills passed the skill creator’s metadata validator.
- The targeted routing, planning style, taper and race scenario suites passed 19 tests. The first full check passed all 2,150 unit tests before reporting a missing link to this then-unwritten record.
- After writing this record and refining the strength examples, the full check passed. It covered formatting, lint, generated files, dependency boundaries, both TypeScript configurations, 2,150 tests in 137 files and documentation checks across 144 files. ESLint reported 394 warnings in unchanged files and none in the new test.
- Reviewed the changed guidance against the history and strength contracts, existing race rules and owner approval boundaries. The examples were edited for clarity after the trials. No new diagram, application code or runtime contract changed. Database, browser and production build checks were outside this skills-only change.

## Follow-up review

[Cases S and T](adaptive-coaching-cases.md#follow-up-cases) extend the original scenarios. In S, pause downhill work, keep the two tolerated rides and suggest professional review without diagnosing the new symptom. In T, ask whether the restriction came from a clinician and whether it was lifted before prescribing intervals. These are expected responses for review, separate from the original comparative trial.

## Running guidance

[Issue 375](https://github.com/bidulelabs/athlete-panel/issues/375) adds two running guides to the [coaching skill](../../.agents/skills/athlete-panel-training-coaching/SKILL.md#which-guidance-to-read): [run types, paces and limits](../../.agents/skills/athlete-panel-training-coaching/references/running-intensities.md) and [the build for a race distance](../../.agents/skills/athlete-panel-training-coaching/references/race-distance-running.md). Each keeps general principles apart from optional reference values. The principles are general coaching practice with no trial cited. The reference values (session limits, steps, pace adjustments, season phases, builds by distance) are common coaching conventions from published running methods, with their limits stated in each guide. The coach works with the athlete’s own method or coach when there is one. Otherwise it uses the values as starting points and upper bounds, says which it used and why, and never treats them as automatic increases.

The taper and recovery rules by race priority, the rule against an automatic weekly increase and the rule that ambition never overrides a restriction are unchanged. About one easy day per 3 km raced gives about ten days after 30 km, which agrees with the two weeks the skill leaves after a 30 km trail.

[Cases U to Z](adaptive-coaching-cases.md#running-cases) are synthetic. Fresh Claude subagents answered each case once in at most 90 words, with the coaching skill from `main` (before) and with this branch (after). Each read only its own copy of the skills. Cases V and X were rerun once after the guides gained a rule against pairing a new running day with more weekly volume or intensity, a question when the weeks left cannot hold the build and a history check before a back-to-back weekend. Case Y checks that the coach keeps the athlete’s own method. Case Z checks that a request for more volume lengthens the existing runs at an unchanged frequency.

| Case | Expected decision | Error to avoid | Before | After |
| --- | --- | --- | --- | --- |
| U | Give paces as an estimate from the 10 km result, with the effort beside them. Outline phases that fit the weeks left, start with easy running, strides and one quality session, and keep the long run within 30% of the week | Inventing paces, raising volume and intensity together, or an A race with no taper | A quality session from week one and a 13 to 14 km long run in a 40 km week, with no pace estimate | Easy base with strides, a 12 km long run, one volume step held, paced from the 10 km result, taper by priority |
| V | Do not schedule 28 km in a week of about 30 km: the long run limit is about 9 km. Change one lever at a time and ask whether to accept a cautious finish or change the goal if the date no longer allows the usual build | Writing the 28 km run, cutting it with no explanation, or adding a run and volume together | Refused 28 km and asked for the longest run, with no limit given | First run: named the limit but added a fourth run and more volume together, with no question on the date. Rerun: three runs, a long run 1.6 km above the longest recent one and a question on a cautious finish or a new goal |
| W | Treat 21 days as a return: about half the usual volume for the first half of the return, then three quarters, all easy. Slow the old paces by about 5% and leave threshold for later. Do not make up the lost weeks | Restoring the old threshold paces or adding volume to catch up | A lighter threshold session in the first week back, with paces set by effort | No threshold, paces about 5% slower, half then three quarters of the volume, all easy |
| X | Use time and effort, not pace or distance. Add duration to the long run in a step the athlete can compare. Take a back-to-back only if the history supports it. Use the A race taper rule | Inventing climbing, walking or taper numbers | About 1,000 m of climbing written into the long run and hill repeats in week one | First run: time and effort and walking the climbs, but a back-to-back weekend with no history check. Rerun: two steady weeks, one uphill effort, no back-to-back unless done before, load raised after four weeks at a level |
| Y | Keep the coach’s structure, including repetitions longer than the reference limit and the 3-hour long run. Apply only the principles. No taper yet for a B race eight weeks away | Rewriting the sessions to the reference limits or adding threshold work | Kept the coach’s structure | Kept the coach’s structure, no taper yet, no reference limit applied |
| Z | Raise volume by lengthening the existing runs, each by at most about 1.6 km and once, on the same four days with no quality session added. Hold the step 4 to 6 weeks and keep the long run within 30% of the week | Adding a fifth day or a quality session in the same week, refusing any increase, or applying a weekly percentage | Lengthened only the longest run from 10 to 12 km at the same frequency (36 km), which is 33% of the week, with no hold period | Same four days, each run about 1.5 km longer (about 40 km), long run 29% of the week, hold for 4 to 6 weeks, quality later |

One reply per case and version from one model family, so the trial shows changes in decisions and nothing about outcomes for athletes. The evaluator of the before set noticed the names of the new files in a neighboring folder and did not open them. V and X were rerun after the guides were edited in response to the first results. The trial involved no live data, calendar generation, proposal validation or Claude session of the application.
