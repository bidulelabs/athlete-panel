# Garmin, Apple Health, COROS and iGPSPORT

In welcome setup or **Settings → Activity sources**, choose **Set up** beside a provider, choose an import method if offered and select **Continue**. Finish the connection now or return later using **Continue**. Use **Manage** to change a saved connection or disable the source. You can skip all providers. Disabling a provider retains credentials and imported activities. Disconnect first to remove a saved account. See [COROS setup and watch sync](features/coros-import.md#enable) and [managed activation](development.md#managed-integrations).

Before reviewing weekly volume, check whether a missing workout has arrived. In **Settings → Activity sources**, choose **Manage** and check the last import. **Open Garmin**, **Open COROS** and **Open iGPSPORT** take you to the details. Opening a page leaves the connection alone. **Done** returns to the list.

## Garmin integration

Athlete Panel uses **Garmin's official Garmin Connect Personal API**, Garmin's individual self-service key for accessing your own data—distinct from Garmin's commercial, multi-user Health API approval process. The application uses your personal API key; it does not scrape Garmin Connect or ask for your Garmin password. See [Garmin's Personal API documentation](https://developer.garmin.com/gc-developer-program/personal/personal-api/) and [Personal API FAQ](https://developer.garmin.com/gc-developer-program/personal/personal-faq/).

1. Create a Personal API key in Garmin Connect using Garmin's instructions and terms.
2. Choose **Set up** beside Garmin and **Continue**, then enter the key. You can enter the expiry date shown in Garmin Connect here or add it later in **Garmin import**. Calendar and Garmin import remind you starting seven days before that date.
3. Keep the worker running. Recent data imports first, followed by historical traversal; watch progress and coverage in the application.

The server exchanges the key for a short-lived bearer token and obtains a new token when needed. Garmin documents a maximum token lifetime of 24 hours, bounded by key expiry, with no refresh token. [Authentication details](https://developer.garmin.com/gc-developer-program/personal/personal-faq/).

| Imported data | Available in Athlete Panel                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------- |
| Activities    | Sport, recorded date/time, duration, distance, elevation and available summary heart-rate data |
| Sleep         | Total duration, Deep/Light/REM/Awake durations and sleep score                                 |
| Daily health  | Resting heart rate, overnight HRV, steps, stress and Body Battery                              |

With automatic synchronization enabled, the worker schedules a recent import about every hour and refreshes the latest seven days to catch corrections. Initial history imports and recovery of unscanned periods are duplicate-safe and resumable. Once a day the worker also reads the activities of the last 30 days again (not health data), so an activity uploaded up to 29 days late is imported. Other already scanned older history is not rescanned automatically. Corrections or late uploads of activities older than 30 days, or of health data older than seven days, affecting previously scanned dates require **Refresh date range**, with **Activities**, **Health** or **Both** (the default). Activity-only refresh does not fetch health data. Activity pagination has no application start-date cutoff; health scans use an internal January 1, 2000 boundary and continue through empty windows. Long scans can take time, especially under rate limits.

**Coverage depends on Garmin, the account and the device.** Completing traversal does not prove that every historical record or metric was available. Missing values, unsupported streams and failures are surfaced. Disconnecting removes credentials and stops sync while retaining imported history.

Garmin imports are read-only. Regular sync reads activity summaries. To save a track, select the recording in [Find matching activities](features/race-matching.md), choose **Import from Garmin** and confirm the change. Athlete Panel keeps a private GPX and the [available recording measurements](features/race-recording-data.md) for reuse. For a previously saved track, select the current activity and choose **Enrich recording from Garmin** if available. An unsupported or missing original can be linked without a route, or you can upload a GPX or FIT yourself. The separate optional [Race analysis plugin](features/race-analysis.md) (enabled by default in `instance/composition.json`) accepts owner-uploaded GPX courses and GPX/FIT reference efforts, and can also pick imported Apple Health running or hiking routes from the last year directly as reference efforts. Using an official API does not imply Garmin endorsement of Athlete Panel. Field mappings, failure behavior and verification limits are documented in [Garmin import and health](features/garmin-import.md).

## Apple Health integration

If the app you record with and Strava both write workouts to Apple Health, leave both sources included. Athlete Panel usually keeps the original recorder. For distance workouts it can keep a more complete Strava recording. Independent Strava workouts still count. [Review matches and check earlier imports](features/apple-health-import.md#strava-copies)

Choose **Set up** beside Apple Health, then **Continue** to connect the free [Sync for Health](https://apps.apple.com/app/sync-for-health/id6819742018) iPhone app (requires **iOS 26+** and an **HTTPS** address the iPhone can reach). Apple Watch workouts appear in Calendar and Activities alongside Garmin rides. A new recording links automatically when there is one compatible workout and one compatible recording on that day. When a route is included, download its GPX from the activity details or pick it directly as a past effort in [Race analysis](features/race-analysis.md). [iPhone setup and import behavior](features/apple-health-import.md)

When the watch and workout app use different source labels, Athlete Panel [checks the readings automatically](features/apple-health-import.md#heart-rate-from-another-source). Both sources must appear in Apple Health settings and be included. If an older workout still has only a summary, enable Heart and Workouts in Sync for Health, grant full history access and resend the whole history. Wait for sync to finish before checking the activity. Ambiguous readings stay unavailable.

For a [threshold test](ai-agents.md#check-a-threshold-test) turn on **Heart** and **Workouts**. Athlete Panel keeps matched heart rate readings for runs, rides, hikes and walks. **GPS workout routes** is optional for outdoor tests.

## COROS integration

Choose **Sync activities** for Training Hub, **Sync sleep and daily health** to authorize COROS separately, or **Import FIT files** for a recording from your watch. You can use sleep sync and FIT files without signing in to Training Hub. Use the same COROS account for both connections.

**Open COROS** shows the last sync for each connected service. **Sync now** checks the last 30 days. Use **Re-import history** for older changes. Pausing also stops workout sharing. Disconnecting sleep alone leaves Training Hub connected. Review the [watch sync instructions](features/coros-import.md#workouts-on-the-watch) before changing sleep access, since previously sent workouts may remain in COROS.

## iGPSPORT integration

**The iGPSPORT account route keeps a provider password on your server.** iGPSPORT publishes no API a self-hosted instance can obtain: its official OpenAPI is granted to companies by email, Strava now requires a paid subscription to create an API application, and the iGPSPORT OAuth server requires a client secret that cannot be obtained legitimately. The remaining route is the account login the iGPSPORT web application itself uses, which returns an access token and no refresh token. Keeping sync running therefore needs the account password, encrypted on the server, to sign in again. Read the decision before connecting. [Why the password is stored](decisions/059-igpsport-stored-credential.md)

iGPSPORT starts disabled on new installations. Choose **Set up** beside iGPSPORT in **Settings → Activity sources**. The [plugin manager](development.md#managed-integrations) prepares the database without a rebuild. You can then import FIT files or connect your account.

1. **Use a password unique to iGPSPORT.** Anyone who reaches your server or its backups, and the `ENCRYPTION_KEY` protecting them, can act on the connected account.
2. Choose **Sync rides** and **Continue**, enter the account and password, and accept that the password stays on the server. Without that acceptance nothing is sent and nothing is stored.
3. Keep the worker running. A first pass walks the whole ride history, and later passes watch the newest rides.

**Refresh status** checks the server’s latest result. **Sync latest rides** requests an import. Review **Last run** for failed rides, even when the account is connected. If a password was refused, check the sign-in before resuming. To change it, disconnect and connect the account again.

**Importing original FIT files over USB needs no account at all**, and keeps working whatever happens to the unofficial endpoints. Power the computer off, connect it over USB and choose rides from its `iGPSPORT/Activities` folder on the **iGPSPORT** page. A ride already imported by sync is matched by its recording identity instead of being duplicated, whichever route brought it first.

| Imported data | Available in Athlete Panel |
| ------------- | -------------------------- |
| Rides | Sport, recorded date and time, duration, distance, ascent and descent, average and maximum heart rate, average and normalized power, training stress score and intensity factor |
| Device | The recording computer's own name, read from the file |
| Track | The GPS track, saved privately for race matching and past efforts |

Second-by-second power, heart rate and cadence are not imported yet, although the downloaded files carry them. There is no health or sleep data: iGPSPORT exposes none.

The endpoints are unofficial, unversioned and have already moved host once, so account import can stop working without notice. Failures are reported on the **iGPSPORT** page with the ride they concern and never block the USB route. **Disconnect** erases the stored password and stops sync while imported rides and their routes stay. [Field mappings, failure behavior and verification limits](features/igpsport-import.md)
