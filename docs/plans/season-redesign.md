# Season workspace implementation

The combined Plans and Races mockups guided the layout. The application keeps its existing sidebar and mobile navigation. The [training workspace](../features/training-workspace.md#training-plan-overview-and-review), [phases](../features/plan-phases.md), [course analysis](../features/race-analysis.md) and [race preparation](../features/race-preparation.md#season-block) specifications define the workflows. The [eleven race audit findings](races-workflows.md) remain regression requirements.

## Implementation

- Training owns the plan switcher, volume chart, weekly schedule and phase comparisons. It reuses the plan dialog, workout inspector, revision checks, log and undo actions. Calendar targets remain separate when plan and calendar weeks differ.
- Race analysis owns the overview, station controls, course selection and season browser. It supplies the plan-week race summary through its existing optional contribution. The route and profile keep the same selected course position. Legacy calendar links open Course or Preparation.
- The [design record](../../DESIGN.md#season-workspace) covers the common layout. The changes use existing services and persistence. No schema, migration, manifest, navigation or deployment changes are needed.

## Verification

All interactive checks use synthetic data. Database integration checks and browser tests use separate isolated local test databases. There was no private server deployment.

| Area | Evidence |
| --- | --- |
| Weekly arithmetic | [Unit coverage](../../tests/unit/plan-volume.test.ts) for performed dates, partial and skipped sessions, missing durations, gaps, unscheduled plans and phase boundaries |
| Combined path | [Season browser coverage](../../tests/e2e/season-workspace.spec.ts) in light and dark on desktop and phone, including a confirmed move on desktop, completion and undo, plan day prefilling, phase navigation, course selection and return to the correct week |
| Existing race protections | [Workflow tests](../../tests/e2e/races-workflows.spec.ts) include navigating to Upcoming while a save is in flight, plus same-day pin focus and all prior audit workflows |
| Local integration | `pnpm test:integration` passed 861 tests in 51 files |
| Layout review | Synthetic screenshots of all six views at 320, 412, 768, 1024 and 1440 CSS pixels in both themes. The first tablet pass revealed word breaks in narrow columns, leading to a row layout when seven columns cannot fit. |
| Repository | `pnpm check` passed including 2,393 unit tests and documentation checks. ESLint reported 461 warnings and no errors. |
| Production build | `pnpm build` passed for web and worker. |
| Browser regressions | 374 targeted Playwright cases passed across desktop and phone projects. After the responsive layout adjustment, 10 cases passed again on the final build, including explicit checks for the tablet week layout and the weekly target editor. |
| Final responsive review | All 60 combinations of six views, five viewport widths and two themes fit without page-level horizontal overflow in Chromium. Mobile checks used emulation. |
