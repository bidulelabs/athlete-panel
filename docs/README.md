# Documentation

## Start here

| Guide | What you will find |
| --- | --- |
| [Install and run](install.md) | Run it on your computer, install it on a Linux server, configuration, backups |
| [Garmin, Apple Health and iGPSPORT](integrations.md) | Connect your Garmin account, your Apple Watch workouts or an iGPSPORT bike computer |
| [AI agents](ai-agents.md) | Let an agent propose changes that you review and apply |
| [Features and sports](features.md) | Everything the app does today, and how sport planning works |
| [Privacy and security](privacy-and-security.md) | Where your data lives, what is encrypted, what an agent can see |
| [How it works](how-it-works.md) | The parts of an installation and the technology behind them |
| [Roadmap and current limits](roadmap.md) | What is still to be verified, and what is not planned |
| [Changelog](changelog.md) | What changed in each release |

## Specifications, decisions and operations

- [Public demo](features/public-demo.md) and [deployment setup](demo-deployment.md)

| Guide                                                           | What you will find                                                                                   |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [CI cleanup execution](plans/ci-cleanup-execution.md) | Verification baseline, merge checks and rollout evidence |
| [Development and operations](development.md)               | Setup, configuration, canonical commands, verification, installation, backups, upgrades and recovery |
| [Guided VPS operations](features/hosted-operations.md)     | Installation, verified backups, checkpointed upgrades and matched recovery                           |
| [Guided local setup](features/local-setup.md)              | Generated credentials, one-time setup codes, combined startup and existing-data protections              |
| [Private owner login sessions](features/owner-sessions.md) | Password setup and changes, persistent logins, browser sessions and recovery |
| [Release readiness](release-readiness.md)                  | Release verification gates, asset provenance and operator acceptance checklist                       |
| [First-time onboarding](features/first-time-onboarding.md) | Welcome setup, preferences, activity source choices and saved progress |
| [Architecture](architecture.md)                            | Processes, ownership, contracts, data boundaries and trust                                           |
| [Shared interface](features/shared-ui.md) | Component ownership, themes, modal behavior and migration constraints |
| [Workspace navigation](features/sidebar-facts.md) | Destinations, phone bar, plugin facts, shortcuts and the account menu |
| [Running application version](features/application-version.md) | Where to find the running web version and how to identify a release or custom build |
| [Garmin sport planning](features/garmin-sport-planning.md) | Sport hierarchy, rest, elevation, strength, notes and recorded metrics |
| [Repeatable workout benchmarks](features/workout-benchmarks.md) | Compare measured power, a confirmed climb or a performed set and schedule the next test from details. |
| [Comparable strength history](features/strength-history.md) | Review recorded sets, enter per-item loads and check a proposed dose against its evidence |
| [Training workspace](features/training-workspace.md)       | Planning, calendar, completion, linking, cards and weekly summaries                                  |
| [Workout files](features/workout-files.md) | Private library, exercise attachments, workout logs and offline PDF and image review |
| [Offline calendar](features/offline-calendar.md) | Phone installation, five weeks of saved workouts and offline access |
| [Training outcomes](features/training-outcomes.md) | Compare eligible follow-ups with an accepted objective and inspect exclusions |
| [Phase objectives](features/phase-objectives.md) | Set a measurable or qualitative check, preserve the baseline and review a proposed revision |
| [Plan phases](features/plan-phases.md) | Phases inside training plans, with a focus and optional weekly hours, distance and climbing targets |
| [Race overview](features/race-overview.md) | Check preparation, race-day actions, saved outcomes and proposals for one race |
| [Race results](features/race-results.md) | Record official times, DNF distance, placings and lessons, and approve scoped result drafts |
| [Race history](features/race-history.md) | Search results, confirm comparable editions and share a scoped read with an assistant |
| [Race comparisons](features/race-comparisons.md) | Compare official finishes, watch times and matched sections across editions |
| [Recorded race splits](features/race-splits.md) | Compare measured kilometres, halves, terrain and linked coaching evidence |
| [Recorded race measurements](features/race-recording-data.md) | Explore a recorded race, compare sections and review an assistant’s interval evidence |
| [Race recordings](features/race-matching.md) | Match past races to recordings, compare suggestions and keep the recorded GPX separate from the course |
| [Race preparation](features/race-preparation.md) | One plan per race: target, briefing and pacing by course section, proposed by an agent and reviewed by the owner |
| [Garmin import and health](features/garmin-import.md)      | Authentication, normalized records, history traversal, coverage and limits                           |
| [Apple Health workout import](features/apple-health-import.md) | iPhone pairing, workout sync, source selection and GPX download |
| [iGPSPORT ride import](features/igpsport-import.md) | Account sync and USB FIT import for an iGPSPORT bike computer, the stored credential and its limits |
| [Fueling rehearsals and race conditions](features/fueling-rehearsals.md) | Compare confirmed intake and comfort, then review a separate trial before a selected race. |
| [Effort conditions](features/effort-conditions.md) | Compare reports, estimated air and watch readings across recorded efforts |
| [Individual heart rate and GPS](features/activity-samples.md) | Share single-workout readings with an agent and evaluate aerobic or anaerobic threshold tests |
| [Compare recorded activities](features/activity-comparisons.md) | Check time gained, stops and sensor coverage over a common interval |
| [Activity summary and details](features/activity-summary.md) | Correct a recording’s sport, review recorded duration/distance and see filtered totals |
| [Health history](features/health-history.md) | Recent health review, date presets and independent Calendar navigation |
| [Weekly training by sport](features/multisport-load.md) | Endurance time, running descent, effort coverage and reviewed substitutions |
| [Charts](features/charts.md) | Volume and climbing against the plan, training load and recovery over one period, with exact values |
| [Your year recap](features/year-recap.md) | A recap of the year on the Calendar in December and January: totals, sports, every day, highlights and races |
| [Race course analysis](features/race-analysis.md) | GPX route/profile, terrain and personal finish estimates from uploaded efforts |
| [Cycling race pacing](features/cycling-race-pacing.md) | Power targets per course section for a cycling race, from your own recorded power |
| [Cycling power](features/cycling-power.md) | Your mean-maximal power curve, the critical-power model and a predicted power with its range |
| [Activity track charts](features/activity-track-charts.md) | Draft: the recording behind one activity — speed, heart rate, cadence, power and laps per sample, stored at import |
| [Reported limitations](features/reported-feedback.md) | Optional workout and race answers, linked references, coverage and owner-approved corrections |
| [Adaptive coaching](features/adaptive-coaching.md) | Connection profiles, injury progress and workout feedback |
| [Reviewed agent training](features/agent-training.md)      | History reads, planning permissions, owner review, apply and undo                                              |
| [Agent roles and automatic client updates](plans/agent-roles-and-updates.md) | Technical plan for three roles, existing connections and signed client updates after manual VPS upgrades |
| [Phase 6 cleanup plan](plans/agent-role-cleanup.md) and [unused code audit](plans/agent-role-cleanup-audit.md) | [One-time reconnection decision](decisions/agent-connection-reset.md), removal of old grant paths and [verification record](plans/agent-role-cleanup-execution.md) |
| [Printable training week](features/printable-training-week.md) | Optional read-only weekly print preview and browser PDF export, disabled by default |
| [Cycling ZWO export](features/cycling-zwo-export.md) | Zwift ride preview, download and proposal checks for fixed power, FTP ramps and rider-controlled watt ranges |
| [Smart trainer control](features/trainer-control.md) | Live power profile, Bluetooth heart rate, ride recording and watch matching on compatible computers and Android |
| [Plugins and skills](features/plugins.md)                  | Source extensions, templates, compatibility and agent workflows                                      |
| [Runtime contract reference](reference/contracts.json)     | Generated command and data schemas                                                                   |
| [Execution record](plans/mvp-execution.md)                 | Implementation progress, actual verification and deployment gates                                    |

Contributor instructions live in [AGENTS.md](../AGENTS.md). Architectural decisions cover [private persistence](decisions/001-private-instance.md), [plugin composition](decisions/002-source-plugins.md) and [agent mutations](decisions/003-reviewed-proposals.md). Historical execution, verification and release logs live in `docs/plans/` (starting with the [MVP execution record](plans/mvp-execution.md)). The [framework](Framework-Guide.md), guides, templates and design references remain available.
