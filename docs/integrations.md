# Garmin and Apple Health

## Garmin integration

Athlete Panel uses **Garmin's official Garmin Connect Personal API**, Garmin's individual self-service key for accessing your own data—distinct from Garmin's commercial, multi-user Health API approval process. The application uses your personal API key; it does not scrape Garmin Connect or ask for your Garmin password. See [Garmin's Personal API documentation](https://developer.garmin.com/gc-developer-program/personal/personal-api/) and [Personal API FAQ](https://developer.garmin.com/gc-developer-program/personal/personal-faq/).

1. Create a Personal API key in Garmin Connect using Garmin's instructions and terms.
2. Choose **Add Garmin** during welcome setup or in **Settings → Activity sources**, then enter the key. You can enter the expiry date shown in Garmin Connect here or add it later in **Garmin import**. Calendar and Garmin import remind you starting seven days before that date.
3. Keep the worker running. Recent data imports first, followed by historical traversal; watch progress and coverage in the application.

The server exchanges the key for a short-lived bearer token and obtains a new token when needed. Garmin documents a maximum token lifetime of 24 hours, bounded by key expiry, with no refresh token. [Authentication details](https://developer.garmin.com/gc-developer-program/personal/personal-faq/).

| Imported data | Available in Athlete Panel                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------- |
| Activities    | Sport, recorded date/time, duration, distance, elevation and available summary heart-rate data |
| Sleep         | Total duration, Deep/Light/REM/Awake durations and sleep score                                 |
| Daily health  | Resting heart rate, overnight HRV, steps, stress and Body Battery                              |

With automatic synchronization enabled, the worker schedules a recent import about every hour and refreshes the latest seven days to catch corrections. Initial history imports and recovery of unscanned periods are duplicate-safe and resumable. Once a day the worker also reads the activities of the last 30 days again (not health data), so an activity uploaded up to 29 days late is imported. Other already scanned older history is not rescanned automatically. Corrections or late uploads of activities older than 30 days, or of health data older than seven days, affecting previously scanned dates require **Refresh date range**, with **Activities**, **Health** or **Both** (the default). Activity-only refresh does not fetch health data. Activity pagination has no application start-date cutoff; health scans use an internal January 1, 2000 boundary and continue through empty windows. Long scans can take time, especially under rate limits.

**Coverage depends on Garmin, the account and the device.** Completing traversal does not prove that every historical record or metric was available. Missing values, unsupported streams and failures are surfaced. Disconnecting removes credentials and stops sync while retaining imported history.

Garmin imports are read-only. Regular sync reads activity summaries. To save a track, select the recording in [Find matching activities](features/race-matching.md), choose **Import from Garmin** and confirm the change. Athlete Panel keeps a private GPX for reuse. An unsupported or missing original can be linked without a route, or you can upload a GPX yourself. The separate optional [Race analysis plugin](features/race-analysis.md) (enabled by default in `instance/composition.json`) accepts owner-uploaded GPX courses and GPX/FIT reference efforts, and can also pick imported Apple Health running or hiking routes from the last year directly as reference efforts. Using an official API does not imply Garmin endorsement of Athlete Panel. Field mappings, failure behavior and verification limits are documented in [Garmin import and health](features/garmin-import.md).

## Apple Health integration

Choose **Add Apple Health** under **Settings → Activity sources** or during welcome setup to connect the free [Sync for Health](https://apps.apple.com/app/sync-for-health/id6819742018) iPhone app (requires **iOS 26+** and an **HTTPS** address the iPhone can reach). Apple Watch workouts appear in Calendar and Activities alongside Garmin rides. A new recording links automatically when there is one compatible workout and one compatible recording on that day. When a route is included, download its GPX from the activity details or pick it directly as a past effort in [Race analysis](features/race-analysis.md). [iPhone setup and import behavior](features/apple-health-import.md)
