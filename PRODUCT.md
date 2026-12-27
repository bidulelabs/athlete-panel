# Product: Athlete Panel

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One athlete owns and uses each private instance. The owner confirmed on 2026-10-25 that the primary operating pattern is planning the week on desktop, then reviewing and logging sessions on a phone. Broader sport and experience-level ambitions are described in the [README](README.md); the structured workout editor now supports Garmin groups/subgroups, rest entries, planned elevation, intervals and ordered strength prescriptions.

## Product Purpose

Bring training plans, recorded activity and day-to-day context into one private workspace. The athlete should be able to plan a week, understand what actually happened, and adjust upcoming sessions without losing the distinction between a prescription and a recorded fact.

## Positioning

One self-hosted workspace with source plugins and optional external agents. There is no required author-operated backend or embedded model service. The owner reviews exact agent proposals before applying training changes. Garmin supplies imported facts through its Personal API.

## Operating Context

Desktop week planning needs scanable dates, planned versus recorded values, accessible workout details and efficient edits. Phone use prioritizes finding the relevant day, inspecting a session and recording completion with clear, reachable actions. Both light and dark themes are supported.

The athlete can combine workouts with notes, events and injury constraints, review factual weekly summaries, and review automatic Garmin and Apple Health links or explicitly link an imported activity. Preserve drafts on failed or stale saves. See the [training workspace specification](docs/features/training-workspace.md).

## Capabilities and Constraints

- One owner account per instance; no public signup, team account model or billing.
- Training edits use the domain services and reviewed proposal workflow. Recorded facts, permissions and provider connections retain their existing ownership.
- Missing measurements remain unknown, and known zero remains distinct. Planned volume, recorded volume, session status and data coverage are separate facts.
- Calendar dates, athlete timezone, selected week boundary and units follow the existing public contracts. Do not invent recovery scores or infer missing metrics.
- Feature behavior belongs in plugins; shared UI primitives belong in the UI package. Preserve client/server separation, immutable migrations and generated registry ownership.
- Use synthetic fixtures in isolated local previews. Production deployment and private athlete-data operations are separate actions.
- Current deferred capabilities and supported sports remain governed by the README and feature specifications, not by visual mockups.

## Brand Commitments

The product name is Athlete Panel. The owner selected a precise training notebook: compact, restrained, orange accents, and flat graphite/light surfaces. The current work refines the existing interface and its two themes. Obsolete pre-MVP AI mockups (`01-03*.png`) were retired in favor of live synthetic captures (`docs/assets/hero-*.png`), while the historical workout-details reference remains preserved under `docs/design/mockups/workout-details/`; descriptive visual rules belong in [DESIGN.md](DESIGN.md).

## Evidence on Hand

- [README](README.md) and [roadmap and current limits](docs/roadmap.md): product scope, supported capabilities and limits.
- [Architecture](docs/architecture.md) and [development guide](docs/development.md): ownership and canonical operating procedures.
- [Feature specifications](docs/README.md): behavioral authority.
- [Committed dark screenshot](docs/assets/hero-dark.png) and [light screenshot](docs/assets/hero-light.png): live synthetic calendar captures.
- Historical workout-details reference in [docs/design/mockups/workout-details/](docs/design/mockups/workout-details/): preserved visual reference, not an implemented capability claim (the obsolete pre-MVP AI mockups `01-03*.png` were retired in favor of the live synthetic captures above).
- [Browser tests](tests/e2e): synthetic interaction scenarios; their presence alone does not establish a passing run.

## Product Principles

1. **Start with an athlete decision.** A feature should help someone prepare, train, recover, evaluate performance or understand what to change next. Show planned work and actual performance together when they inform that decision.
2. **Keep the everyday path short.** Extend the relevant screen and shared components first. Show the next action and the few facts needed to take it. Reveal comparisons, advanced settings and detailed evidence on demand. A new page needs a distinct task that existing workflows cannot serve well.
3. **Ask once.** Reuse imported measurements, confirmed answers and recorded equipment within their approved scope. Ask only for context that could change the decision. Make optional feedback easy to skip and preserve drafts when a save fails.
4. **Make conclusions traceable.** Keep measurements, athlete reports, plans and interpretations distinct. Show the source, period, coverage and important uncertainty behind a comparison. Leave unsupported conclusions open.
5. **Keep calculations reproducible.** Domain services in the owning plugins calculate and validate comparable measurements. The app and Agent Workspace use the same definitions. Optional AI skills can select comparisons, interpret evidence and recommend adaptations on request. Essential planning, recording and review work without an agent.
6. **Keep the athlete in control.** The owner chooses what an agent can read. Show the rationale, supporting evidence and exact proposed changes before approval. Only the owner applies changes. Preserve recovery and undo where supported.

## Accessibility & Inclusion

Provide keyboard-operable controls, visible focus, named dialogs, readable text in both themes and reduced-motion support. Phone controls need usable touch areas and layouts that accommodate long content. Color supplements labels, icons and status text. Check empty, partial, unknown and failed-request states as part of normal UI verification.

No formal accessibility conformance certification is claimed. See the [execution record](docs/plans/mvp-execution.md) for actual verification evidence.
