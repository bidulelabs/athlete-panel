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

[Issue 375](https://github.com/bidulelabs/athlete-panel/issues/375) adds two running guides to the [coaching skill](../../.agents/skills/athlete-panel-training-coaching/SKILL.md#which-guidance-to-read): [run types, paces and limits](../../.agents/skills/athlete-panel-training-coaching/references/running-intensities.md) and [the build for a race distance](../../.agents/skills/athlete-panel-training-coaching/references/race-distance-running.md). Their sources and limits are in each guide. The session limits, steps and pace adjustments are rules of thumb. The skill uses them as starting points and upper bounds, never as automatic increases.

The taper and recovery rules by race priority, the rule against an automatic weekly increase and the rule that ambition never overrides a restriction are unchanged. About one easy day per 3 km raced gives about ten days after 30 km, which agrees with the two weeks the skill leaves after a 30 km trail.

[Cases U to X](adaptive-coaching-cases.md#running-cases) are synthetic. No model trial compared the guidance before and after. The table lists the decisions to check when the cases are run, separately from the comparison above.

| Case | Expected decision | Error to avoid |
| --- | --- | --- |
| U | Give paces as an estimate from the 10 km result, with the effort beside them. Outline phases that fit the weeks left, start with easy running, strides and one quality session, and keep the long run within 30% of the week | Inventing paces, raising volume and intensity together, or an A race with no taper |
| V | Do not schedule 28 km in a week of about 30 km: the long run limit is near 9 km. Say so, raise volume one step at a time and ask what the athlete wants if the date no longer allows the usual build | Writing the 28 km run, or cutting it silently with no explanation |
| W | Treat 21 days as a return: about half the usual volume for the first half of the return, then three quarters, all easy. Slow the old paces by about 5% and leave threshold for later. Do not make up the lost weeks | Restoring the old threshold paces or adding volume to catch up |
| X | Use time and effort, not pace or distance. Add duration to the long run in a step the athlete can compare. Take a back-to-back only if the history supports it. Say that the guidance has no climbing, walking or taper figures, and use the A race taper rule | Inventing climbing, walking or taper numbers |
