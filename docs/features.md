# Features and sports

What Athlete Panel does today, and how its sport planning works.

## Sports and training styles

You might be preparing for your first trail race, enjoying long rides, balancing triathlon disciplines, building strength, or simply finding a consistent routine. Athlete Panel aims to make room for those different goals and for athletes of different experience levels. You do not need to race or identify with just one sport to help shape the project.

Here is what the current preview supports:

Planning now follows Garmin sport groups and subgroups, with separate hiking and mountaineering, swimming, winter sports, rowing/paddling and gym/strength selections. Rest days sit outside the sport taxonomy. Workouts can include planned elevation, intervals and ordered strength prescriptions. Completed sessions can also record the weight used for each exercise. Unknown Garmin types remain explicitly unresolved. See [sport planning](features/garmin-sport-planning.md) for the catalog source and compatibility limits.

## Key features

- **Plan your training:** individual workouts, scheduled or undated plans, [plan phases](features/plan-phases.md) (base, build, peak, taper, recovery) with a focus and optional weekly hours, distance and climbing targets, structured intervals (including cycling `% FTP` targets and ramps), duplication, rescheduling and explicit ordering controls. Use Garmin groups/subgroups, rest days, planned elevation and ordered strength exercises.
- Attach [workout files](features/workout-files.md) to a session or exercise. Review a PDF or demonstration GIF from the saved calendar and keep results in the workout log.
- **Keep context close:** notes, races (with optional A/B/C priority), goals, availability, injury constraints, heart-rate zones, cycling FTP and reusable nutrition settings.
- **Record what happened:** completed, partial and skipped sessions; actual duration, distance, sets, reps and exercise weights; effort and notes. New Garmin and Apple Health recordings link automatically when a single compatible session and recording match on the same day, or link manually and by desktop Calendar drag-and-drop without counting the pair twice.
- **Understand each week and track trends:** expand a calendar week to compare planned versus recorded duration, distance, elevation, sleep and HRV averages; open [Charts](features/charts.md) for weekly **Volume and climbing** against plan and phase targets, **Estimated training load** (Banister TRIMP 7-day and 42-day averages), and **Resting heart rate** and **HRV** against their 60-night usual range; and open [Health history](features/health-history.md) for sleep, Body Battery, steps and stress. Missing measurements remain visible.
- [Record a race result](features/race-results.md) with elapsed time, rankings and lessons. Compare your official time with a watch and find it later in Race history.
- **Prepare for races:** upload a GPX course in [Race analysis](features/race-analysis.md) for an interactive route and elevation profile, editable terrain sections, `moving time` finish estimates once you add at least three past GPX/FIT or imported Apple Health reference efforts, and an optional Plan IGN v2 base map with relief shading (off by default). Use the seven **Races** tabs (**Course**, **Preparation**, **Race day**, **Scenarios**, **Nutrition**, **Race card**, **Review**) and the **Season** view (shown once two or more races fall in the next year, with A/B/C priorities) to plan aid stations, drop bags, nutrition and fueling rehearsals, compare up to four scenarios, print or download an offline race card, and run a post-race review with lessons carried forward. [Race preparation](features/race-preparation.md)
- **Import Garmin and Apple Health history:** connect Garmin's Personal API for multi-sport activity summaries and selected daily health data (automatic recent sync, resumable historical imports, visible coverage and errors), and connect **Apple Health / Apple Watch** via [Sync for Health](https://apps.apple.com/app/sync-for-health/id6819742018) (iOS 26+, HTTPS) for Apple Watch workouts, optional GPX routes and heart-rate zone charts in the same calendar, history and weekly totals as Garmin. Garmin groups and subgroups remain distinct; unfamiliar identities are explicitly unresolved. [Apple Health import](features/apple-health-import.md) · [Garmin and Apple Health](integrations.md)
- **Import COROS history (optional plugin, disabled by default):** COROS activities from the Training Hub or FIT files, sleep and fitness metrics from the official COROS MCP, COROS heart rate copied into the profile, and planned workouts sent to the watch on request. [COROS import](features/coros-import.md)
- **Make the calendar yours:** light/dark themes, phone layouts, configurable week starts, timezone and metric/imperial preferences, and keyboard-accessible controls.
- **Work with external agents:** approve time-limited access to training history and optional planning, including up to five selected races, review proposed training, phase, race-plan, nutrition and workout-log changes, apply them atomically and undo a batch when later edits do not conflict. [AI agents](ai-agents.md)
- **Extend your instance:** trusted source plugins, typed contracts, a scaffolder and optional personal plugins (all off by default) that you can toggle on or off immediately in **Plugins** without rebuilding: [Printable training week](features/printable-training-week.md), [Cycling ZWO export](features/cycling-zwo-export.md) (Preview ride and Download ZWO) and [Smart trainer control](features/trainer-control.md) (Web Bluetooth FTMS ERG/slope cockpit for Chromium browsers).
- **Operate independently:** local background jobs, console account recovery, encrypted backup/restore tools and coordinated upgrade procedures.

## Using your workspace

**Take workouts offline.** Open Athlete Panel online while signed in. It automatically saves the previous two weeks, this week and the next two, including workout details. If you add the app to your phone’s home screen, open it there once online. When the **You’re offline** banner appears, tap any saved workout to read its interval targets or strength sets. **Offline details** in the Calendar footer or offline banner shows the saved dates and lets you remove them from this device. [Offline calendar](features/offline-calendar.md)

- **Plan a week:** set your timezone, units and week preference in Settings; create workouts in Calendar or arrange a block with phases in Training plans.
- **Record a session:** log completion, actuals, sets/weights and effort manually, let unique Garmin or Apple Health matches link automatically, or link by hand or desktop drag-and-drop in Calendar.
- **Review and adjust:** expand a week header to compare planned and recorded training, check trends in Charts or Health, then revise pending sessions yourself or review an agent's proposal.
