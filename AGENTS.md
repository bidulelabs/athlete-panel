# Working in Athlete Panel

Read [the development guide](docs/development.md), [architecture](docs/architecture.md), and the relevant [feature specification](docs/README.md) before changing behavior. Use pnpm. This is a self-hosted single-athlete application.

Use the canonical [plugin-development skill](.agents/skills/athlete-panel-plugin-development/SKILL.md) for extensions and [training-planning skill](.agents/skills/athlete-panel-training-planning/SKILL.md) for scoped proposals. Training planning uses the [training-coaching skill](.agents/skills/athlete-panel-training-coaching/SKILL.md) to clarify material gaps before creating programs or adapting workouts. Claude adapters are generated from those sources.

For UI work, read [product context](PRODUCT.md) and the [design system](DESIGN.md). Keep feature specifications authoritative for behavior; update the design record when shared visual conventions change. Verify the desktop planning and phone review/logging paths in both themes using synthetic data.

## Performance-focused product design

Apply the [product principles](PRODUCT.md#product-principles) when scoping a feature or reviewing a change.

- Name the performance, training, recovery or preparation decision the feature helps an athlete make. Verify that decision with a concrete acceptance scenario.
- Extend the existing workflow and shared UI first. Keep essentials visible and details available on demand. Explain the unmet task before adding a screen, dashboard or navigation item. Check that the ordinary phone flow stays short when the new option is unused.
- Reuse authorized records and confirmed answers. Ask only for missing context that changes the recommendation. Keep optional input skippable and distinguish unknown values from zero.
- Implement measurements, comparisons and validation once in the owning plugin's domain services. Expose typed, scoped results to the UI and Agent Workspace with units, sources, coverage and limitations. Use optional AI skills for deeper analysis and recommendations. Keep core workflows usable without AI.
- Separate read-only analysis from changes. Enforce grants before computing results, cite the supporting evidence and show the exact proposed changes. Require owner approval and revalidate permissions and source revisions before applying. Test denied access and stale evidence.

### UI pull requests

Follow [Visual review](docs/development.md#visual-review) for UI changes. Get major feature mockups reviewed first. Verify the affected desktop and phone flows in both themes on isolated builds. Note the flows checked and any gaps in the PR. Only share synthetic captures when useful and authorized. Keep generated PNGs out of Git.

## Boundaries

- Extend or replace an existing path when simpler. Avoid competing feature standards, parallel formats and unnecessary abstractions.
- Before adding a legacy adapter, compatibility fallback or upgrade exception, confirm with the owner that a persisted format or actual production state requires it.
- Keep `packages/host` and shared host UI plugin-agnostic. Enforce generic manifest and contract invariants. Never hardcode plugin IDs for behavior or upgrade exceptions.
- Before finalizing an implementation plan, review backward-compatibility code, architectural complexity, reuse versus new abstractions, migration reversibility, boundaries and dependencies. Propose concrete simplifications.
- Preserve the framework guides, templates, and retained visual references (`docs/design/mockups/workout-details/` and the live synthetic captures in `docs/assets/hero-*.png`; the obsolete pre-MVP AI mockups `01-03*.png` were retired).
- Feature code belongs in plugins. Public runtime schemas/types belong in `packages/contracts`; host services contain no training rules. Plugins are trusted code, not sandboxes.
- Keep client entry points free of server imports/secrets. Use domain services for training edits; no agent SQL workflow.
- Garmin is Personal API import only. Use synthetic fixtures for routine tests; never production credentials/data by default.
- Register Agent Workspace JSON operations in the [catalog](packages/contracts/src/agent-operations.ts) and bind the handler. Declare role coverage, including nested proposal actions. Follow the [role rules](docs/features/adaptive-coaching.md#intended-behavior). Test Full coaching, Analyse and Plan, discovery and the approval summary, denied data and stale evidence. Respect plugin, demo, date and freshly approved resource limits. Only a new browser pairing issues access. Never recover permissions from historical grants, opt-outs or proposal snapshots. New access outside approved terms requires a fresh owner decision. Never apply a proposal for the owner.
- Coordinate changes to manifests, contracts, registry and migrations with the integration owner. Do not rewrite applied migrations.

## Documentation and verification

- Identify the failure to prevent. Extend an existing unit, component or integration test when it can observe the entire behavior. Explain which interaction, browser API or layout risk needs a new browser case, device or theme. Keep critical journeys in the [smoke selection](docs/development.md#isolated-browser-checks).
- Run focused tests while editing. Before publishing, verify generated files, run [preflight](docs/development.md#local-pr-preflight) against the intended changes and summarize observed results and gaps. Avoid automatic PR description edits after pushes. Each edit starts fresh verification.
- Start failure investigation with the job, test ID and first failing assertion. Give the relevant location, safe expected and actual values, attempt number and trace link when available. Reproduce without retries, then run the file and applicable group. Report recovered retries. Use job summaries and targeted log excerpts.
- If a PR changes what a user sees or what a server operator must do, add or update a short entry under [Unreleased](docs/changelog.md#unreleased) in the same PR. Describe the effect and any steps needed to upgrade. Skip entries for internal refactors, test-only changes and typo fixes. The release maintainer assigns the version and date before tagging.
- Create/update a feature spec for a new capability or changed persisted behavior, permission or public contract, following [the feature template](docs/templates/Feature-Template.md).
- Update architecture when ownership or interactions change. Record consequential decisions with [the ADR template](docs/templates/ADR-Template.md); acceptance requires evidence.
- Keep commands canonical in the development guide. The everyday loop is in [Verification](docs/development.md#verification): `pnpm test:db:start`, export `TEST_DATABASE_URL`, then `pnpm check`, `pnpm test:integration` and `pnpm build`; every other command is in the [command reference](docs/development.md#command-reference). Keep progress and individual results in the execution/task record.
- Run relevant type/build/domain/integration/browser checks. Distinguish implementation, actual verification and deployment. Apply [framework validation](docs/Framework-Guide.md#validation) to affected docs.
- Continue authorized implementation and reversible local verification. Deployment to a real private server, destructive data operations and external communications need authorization for that action.
