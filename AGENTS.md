# Working in Athlete Panel

Read [the development guide](docs/development.md), [architecture](docs/architecture.md), and the relevant [feature specification](docs/README.md) before changing behavior. Use pnpm. This is a self-hosted single-athlete application.

Use the canonical [plugin-development skill](.agents/skills/athlete-panel-plugin-development/SKILL.md) for extensions and [training-planning skill](.agents/skills/athlete-panel-training-planning/SKILL.md) for scoped proposals. Training planning uses the [training-coaching skill](.agents/skills/athlete-panel-training-coaching/SKILL.md) to clarify material gaps before creating programs or adapting workouts. Claude adapters are generated from those sources.

For UI work, read [product context](PRODUCT.md) and the [design system](DESIGN.md). Keep feature specifications authoritative for behavior; update the design record when shared visual conventions change. Verify the desktop planning and phone review/logging paths in both themes using synthetic data.

### UI pull requests

Follow [Visual review](docs/development.md#visual-review) for every UI change, including agent-authored PRs. For a major UI feature, get the mockups reviewed before implementation. Run the visual check on the committed changes to list affected routes. Prepare one review folder per screen, including consumers of shared code. For each interaction and empty state, add `ui-comparisons.json` beside the review. Pair existing workflows with the equivalent base state. Use `new` only for genuinely new views and `unchanged` only for unaffected empty states. Before opening or updating the PR, run the Playwright capture command on the isolated synthetic builds, inspect all four theme and viewport combinations for each required state, and commit the review files and PNGs. Run the visual check against the PR base. Inspect the small-change warnings for meaningful changes to text or controls. Use `--focus` to restrict the visible and folded images to the one or two workflows under review. Replace the previous Visual review section with the generated Markdown. Keep at most six screenshots visible across the entire description, keep related views collapsed and preserve the single All captures link. If capture fails, fix the fixture or report the blocker. Never use private data, substitute a mockup for a working screen or mark a UI change as backend-only.

## Boundaries

- Preserve the framework guides, templates, and retained visual references (`docs/design/mockups/workout-details/` and the live synthetic captures in `docs/assets/hero-*.png`; the obsolete pre-MVP AI mockups `01-03*.png` were retired).
- Feature code belongs in plugins. Public runtime schemas/types belong in `packages/contracts`; host services contain no training rules. Plugins are trusted code, not sandboxes.
- Keep client entry points free of server imports/secrets. Use domain services for training edits; no agent SQL workflow.
- Garmin is Personal API import only. Use synthetic fixtures for routine tests; never production credentials/data by default.
- For every new Agent Workspace permission, enable it by default on new **Full coaching** approvals when available, including after profile selection and reset. Respect plugin, demo, date and owner selection limits. Preserve opt-outs, existing grants, narrower presets and owner confirmation. Update the [preset](packages/contracts/src/coaching-access.ts), approval summary, receipt and [permission tests](tests/unit/coaching-access.test.ts). See [Full coaching defaults](docs/features/adaptive-coaching.md#intended-behavior).
- Coordinate changes to manifests, contracts, registry and migrations with the integration owner. Do not rewrite applied migrations.

## Documentation and verification

- If a PR changes what a user sees or what a server operator must do, add or update a short entry under [Unreleased](docs/changelog.md#unreleased) in the same PR. Describe the effect and any steps needed to upgrade. Skip entries for internal refactors, test-only changes and typo fixes. The release maintainer assigns the version and date before tagging.
- Create/update a feature spec for a new capability or changed persisted behavior, permission or public contract, following [the feature template](docs/templates/Feature-Template.md).
- Update architecture when ownership or interactions change. Record consequential decisions with [the ADR template](docs/templates/ADR-Template.md); acceptance requires evidence.
- Keep commands canonical in the development guide. The everyday loop is in [Verification](docs/development.md#verification): `pnpm test:db:start`, export `TEST_DATABASE_URL`, then `pnpm check`, `pnpm test:integration` and `pnpm build`; every other command is in the [command reference](docs/development.md#command-reference). Keep progress and individual results in the execution/task record.
- Run relevant type/build/domain/integration/browser checks. Distinguish implementation, actual verification and deployment. Apply [framework validation](docs/Framework-Guide.md#validation) to affected docs.
- Continue authorized implementation and reversible local verification. Deployment to a real private server, destructive data operations and external communications need authorization for that action.
