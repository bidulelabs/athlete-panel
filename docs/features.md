# Features and sports

What Athlete Panel does today, and how its sport planning works.

## Sports and training styles

You might be preparing for your first trail race, enjoying long rides, balancing triathlon disciplines, building strength, or simply finding a consistent routine. Athlete Panel aims to make room for those different goals and for athletes of different experience levels. You do not need to race or identify with just one sport to help shape the project.

Here is what the current preview supports:

Planning now follows Garmin sport groups and subgroups, with separate hiking and mountaineering, swimming, winter sports, rowing/paddling and gym/strength selections. Rest days sit outside the sport taxonomy. Workouts can include planned elevation, intervals and ordered strength prescriptions. Completed sessions can also record the weight used for each exercise. Unknown Garmin types remain explicitly unresolved. See [sport planning](features/garmin-sport-planning.md) for the catalog source and compatibility limits.

## Key features

- **Plan your training:** individual workouts, scheduled or undated plans, structured intervals, duplication, rescheduling and explicit ordering controls. Use Garmin groups/subgroups, rest days, planned elevation and ordered strength exercises. Split a plan into phases (base, build, peak, taper, recovery) with a focus and optional weekly hours, distance and climbing targets. [Plan phases](features/plan-phases.md)
- **Keep context close:** notes, races, goals, availability, injury constraints, heart-rate zones and cycling FTP.
- **Record what happened:** completed, partial and skipped sessions; actual duration and distance; effort and notes. Manually link an imported activity to a workout without counting the pair twice.
- **Prepare a race:** upload the course for its distance, climbing, terrain sections and elevation profile, and get an estimated finish time once you add at least three reference efforts. Write a race plan with a target, pacing by section, aid stations and hourly nutrition, log fueling rehearsals, print a race card and review the result afterwards. Give each race a priority (A, B or C); with two or more races in the next year, a Season block shows them together. [Race preparation](features/race-preparation.md)
- **Understand each week:** planned versus recorded duration, running/cycling distance and elevation, sleep and HRV averages, session status and clickable details. Missing measurements remain visible.
- **See the trend:** Charts shows weekly volume and climbing against the plan, estimated training load, resting heart rate and heart-rate variability over a period you choose; Health shows sleep, Body Battery, steps and stress. [Charts](features/charts.md) · [Health history](features/health-history.md)
- **Import Apple Watch workouts:** workouts, optional routes and heart-rate readings from the Sync for Health iPhone app, in the same calendar, history and weekly totals as Garmin. [Apple Health import](features/apple-health-import.md)
- **Import Garmin history:** activity summaries and selected health data, automatic recent sync, resumable historical imports and visible coverage/errors. Garmin groups and subgroups remain distinct; unfamiliar identities are explicitly unresolved.
- **Make the calendar yours:** light/dark themes, phone layouts, configurable week starts, timezone and metric/imperial preferences, and keyboard-accessible controls.
- **Work with external agents:** approve bounded access, optionally with race plan access and proposals scoped to one race, review proposed training changes, apply them atomically and undo a batch when later edits do not conflict. [AI agents](ai-agents.md)
- **Extend your instance:** trusted source plugins, typed contracts, a scaffolder and optional bundled plugins, all off by default: a printable training week, [Cycling ZWO export](features/cycling-zwo-export.md) (Preview ride and Download ZWO) and [Smart trainer control](features/trainer-control.md) (Bluetooth FTMS trainers in Chromium browsers).
- **Operate independently:** local background jobs, console account recovery, encrypted backup/restore tools and coordinated upgrade procedures.

## Using your workspace

**Take workouts offline.** Open Athlete Panel online while signed in. It automatically saves the previous two weeks, this week and the next two, including workout details. If you add the app to your phone’s home screen, open it there once online. When the **You’re offline** banner appears, tap any saved workout to read its interval targets or strength sets. **Offline details** in the Calendar footer or offline banner shows the saved dates and lets you remove them from this device. [Offline calendar](features/offline-calendar.md)

- **Plan a week:** set your timezone, units and week preference in Settings; create workouts in Calendar or arrange a block in Training plans.
- **Record a session:** log completion, actuals and effort manually, or link a matching activity from Garmin or Apple Health.
- **Review and adjust:** expand a week header to compare planned and recorded training, inspect sleep details, then revise pending sessions yourself or review an agent's proposal.
