# Agent connection dates · 2026-12-16

## Scope and authority

The owner requested that Agent workspace remove both date selectors and allow all prior history and future proposal dates by default, including dates beyond the previous server limits. [Decision](../decisions/044-open-agent-dates.md) · [Feature](../features/agent-training.md#simpler-assistant-workflow)

Implementation choices include the shared approval day, nullable endpoints, calendar-aligned history scans and keeping the injury management default and specific workout requests separate. Agent Bridge 2.30 and contracts 2.47 update the composition, generated reference and downloadable instructions together. No migration rewrites stored grants or proposals.

## Local verification

Followed the [local verification guide](../development.md#verification) on 2026-12-16 with synthetic fixtures only. No private instance or deployment.

- `pnpm check` passed, including 2,187 unit tests, both type checks, generated files, skill adapters, package boundaries and documentation. ESLint reported 419 warnings and no errors. The first run exposed a coaching guide assertion that assumed approval always ended on race day. The updated test covers open dates and older grants ending on race day.
- The history integration fixture starts empty, imports records as far back as February 2012 after approval and checks 179 distinct months through December 2026. A prior-day proposal is refused. A January 2041 workout stays pending until the owner reviews and applies it.
- `pnpm test:integration` passed all 733 cases across 46 files. `pnpm build` succeeded for the web app, downloadable CLI and worker.
- Playwright passed 82 desktop and phone cases on the private test fixture, covering approval, legacy grants, race preparation, review and logging in both themes. After consolidating history availability queries, the rebuilt app passed all six history cases again and four additional public demo cases with the one-hour lifetime.
- Inspected the [light desktop](../images/open-agent-dates/desktop-light.png) and [dark phone](../images/open-agent-dates/phone-dark.png) captures. The general approval form has one duration selector, shows the history and proposal periods in words, and retains exact dates in the details and receipt.
