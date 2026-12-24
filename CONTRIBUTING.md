# Contributing to Athlete Panel

Contributions that make private training easier to plan, understand and maintain are welcome: bug reports, documentation, accessibility improvements, tests and focused features.

## Start here

Read the [README](README.md), [development guide](docs/development.md), [architecture](docs/architecture.md) and [working instructions](AGENTS.md). The development guide is the command authority. Use Node.js 22.13 or newer in the Node 22 line, pnpm 11.28.8, Docker Compose v2 and isolated PostgreSQL 17 test storage. No Garmin key or model subscription is needed for normal development or CI.

Discuss a substantial feature in an issue before implementing it. For a major UI feature, share desktop and phone mockups there for review before writing the implementation. Explain the user problem and a small first version. Use synthetic athletes and measurements; never attach real health exports, credentials or an unredacted `.env` file. Report vulnerabilities through [SECURITY.md](SECURITY.md), not ordinary issues.

Generate synthetic activity files in test code, as in the [GPX fixture builder](tests/fixtures/race-analysis.ts). Raw GPX, FIT, TCX and ZWO files are excluded from Git publication, images and source backups, including under `tests/fixtures`, because their filenames cannot distinguish made-up routes from real athlete data.

## Before your first commit

**Both author and committer email must pass the [publication allowlist](scripts/publication-check.py) on every reachable commit.** Use your forge’s no-reply address (for example, your GitHub address under `users.noreply.github.com`). Pseudonyms are welcome. Set the repository email with `git config --local user.email "YOUR_GITHUB_NOREPLY_ADDRESS"` after substituting your actual address. Check `git var GIT_AUTHOR_IDENT` and `git var GIT_COMMITTER_IDENT` locally before committing.

`python3 scripts/publication-check.py --staged` checks the exact staged files. After committing, `python3 scripts/publication-check.py --ref HEAD` checks committed files and reachable commit identities. Changing Git configuration affects future commits only. Coordinate any earlier findings with a maintainer before publishing.

## Making a change

1. Create a focused branch. Keep existing local data and private instance configuration out of the change.
2. Put domain behavior in its owning plugin. Use the public contracts and SDK for extensions. Applied migrations are immutable; add a new migration when necessary.
3. Update the relevant feature specification when behavior, stored data or permissions change. Record consequential architecture decisions separately.
4. If the PR changes what an athlete sees or what a server operator must do, add a short note to [Unreleased](docs/changelog.md#unreleased) in the same PR. Describe the change and any required upgrade steps. Internal refactors, test-only changes and typo fixes can skip this step.
5. Run the relevant checks from the development guide. Use the disposable test database, not your daily instance. For UI changes by people or agents, follow [Visual review](docs/development.md#visual-review). Commit the reviewed synthetic screenshots. Replace the PR's Visual review section with the compact gallery from the check. Inspect small-change warnings and choose one or two workflows with `--focus`. Keep at most six images visible, collapse related states and retain the single link to the original captures. Include desktop and phone views in both themes. For interactive changes, add `ui-comparisons.json` and pair existing actions, dialogs and changed empty states with their base captures. Label genuinely new views as new. Keep unaffected empty states in the full evidence only. Keep exploratory captures under `.runtime/`.
6. Review the exact staged publication scan and diff. Open a pull request explaining the problem, the behavior after the change, verification performed and any limits.

Do not claim a Garmin live check, deployment or recovery test unless it actually ran. CI uses synthetic data and cannot establish a particular Garmin account’s historical coverage.

## Development setup and checks

Athletes and developers are both welcome to contribute. Share how you train, where the current workflow falls short, or what would make the application easier to use. Feedback from trail runners, cyclists, triathletes, strength athletes and people combining disciplines will help shape broader sport support.

Use the [verification guide](docs/development.md#verification) for disposable checks or the [quick start](docs/install.md#try-it-locally) for a persistent local installation and read [AGENTS.md](AGENTS.md), the [architecture](docs/architecture.md) and the relevant feature specification before changing behavior.

```text
apps/web/              Next.js web entry point
apps/worker/           Durable job runner
packages/host/         Authentication, jobs, migrations and infrastructure
packages/contracts/    Shared runtime schemas and TypeScript types
packages/plugin-sdk/   Plugin metadata and composition validation
packages/ui/           Shared components and workspace interfaces
plugins/               Bundled application features
personal-plugins/      Owner-maintained extensions
instance/              Pinned composition and generated registries
scripts/               Development and operational tooling
tests/                 Unit, PostgreSQL integration and browser checks
```

Keep feature behavior in plugins and public contracts in the shared package. Use synthetic fixtures, preserve immutable migrations, and update the relevant documentation. The [plugin guide](docs/features/plugins.md) covers extension boundaries, scaffolding and activation.

Run the standard checks from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
```

`pnpm check` covers generated-file drift, import boundaries, types, unit tests and documentation. Database integration and browser tests are separate: follow the [verification guide](docs/development.md#verification) to create isolated test storage. Never point tests or demo seeding at a personal instance. The [CI workflow](.github/workflows/verify.yml) defines checks for pushes to `main` and pull requests; its presence is not evidence of a successful hosted CI run.

## License and attribution

Contributions are provided under the project’s [MIT license](LICENSE). Only contribute code, text and assets you have the right to redistribute. Identify copied third-party material and its license in the pull request; keep required notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Third-party dependencies and separately licensed materials retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for vendored data notices, optional map tile attribution and notable dependency license terms. Athlete Panel builds on the open-source tools listed in [How it works](docs/how-it-works.md). Garmin supplies the Personal API and its documentation. Garmin and Body Battery names belong to their respective owners; this independent project makes no Garmin endorsement claim.
