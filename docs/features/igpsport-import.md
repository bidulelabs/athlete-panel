# Feature: iGPSPORT ride import

## Purpose and scope

Bring rides recorded on an iGPSPORT bike computer into the same private calendar, activity history and weekly totals as Garmin and Apple Health recordings, so they can be linked to a planned workout and reused as a past effort in race analysis. Two routes share one FIT parsing and persistence core: account sync, scheduled by the worker, and import of original FIT files copied from the computer over USB. [Issue #461](https://github.com/bidulelabs/athlete-panel/issues/461)

Outside scope: writing anything back to iGPSPORT, health or sleep data (the provider exposes none), route planning, and the second-by-second power, heart-rate and cadence streams the downloaded files already carry. A stream store belongs beside the trainer heart-rate samples in Activity Records rather than in this plugin's schema, and needs its own decision on the sample bound; issue #461 records that follow-up.

## Intended behavior

For [elapsed benchmarks](workout-benchmarks.md), retain the FIT elapsed clock separately from the timer fallback. Check the original one-second timestamps before gap filling or thinning. A session average needs matching timer and elapsed times. Reimporting an older file refreshes these facts even when the file bytes are unchanged.

Specification status: proposed. The requirements come from issue #461, but that issue carries no written agreement, the stored-credential decision is still proposed, and the account route's live behavior is unverified.
Requirement source: [Issue #461](https://github.com/bidulelabs/athlete-panel/issues/461), which records the scope, the endpoints and the mitigations. The stored-credential decision is recorded separately and needs the maintainer's yes. [Decision](../decisions/059-igpsport-stored-credential.md)

iGPSPORT publishes no self-service API. The official OpenAPI is granted to a company by email, Strava now requires a paid subscription to create an API application, TrainerDay's activities API excludes activities imported from other services, and the iGPSPORT OAuth server mandates client authentication that no self-hosted instance can obtain. Issue #461 records each check. What remains is the account route the iGPSPORT web application itself uses, which returns an access token and no refresh token.

### Connect the account

1. Choose **Set up** beside iGPSPORT during welcome setup or in **Settings → Activity sources**. Select **Sync rides** or **Import FIT files**, then **Continue**. [Managed integrations](../development.md#managed-integrations)
2. For **Sync rides**, enter the account and its password. The form states that the password stays on the server, encrypted, and the owner must accept that before it will submit. Without that acceptance the operation is refused before any request reaches iGPSPORT.
3. Keep the worker running. A first pass walks the whole ride history; later passes watch the newest page.

Because the account route issues no refresh token, there is no credential that could replace the password: keeping sync running requires the password at rest, encrypted with `ENCRYPTION_KEY` through `encrypt()`, exactly as the Garmin Personal API key is stored. The page states plainly what is kept. **Disconnect** asks for confirmation. Canceling keeps the connection. Confirming erases the credential and stops sync while imported rides, their routes and their links stay. Use a password unique to iGPSPORT: anyone who reaches the server or its backups can act on the connected account.

The password and the access token are never logged, never returned to a client and never included in an error. Provider failures are reported by code with the plugin's own wording; no response body, URL or token reaches the owner.

### Check ride imports

Choose **Manage → Open iGPSPORT** in [Activity sources](first-time-onboarding.md#settings-and-existing-installations). The [page](../../plugins/igpsport/client.tsx) shows the saved account separately from the latest run with ride results. **No rides read yet** means there is no recorded run. Saved rides include file imports. Account import dates describe the dates reported by sync. **Refresh status** reads the latest result. **Sync latest rides** queues work. **Pause import** and **Resume import** keep the credential. If a later status read fails, the page keeps the confirmed pause or resume state. Use **Refresh status** to retry the read. USB import remains available while paused.

Review imported, updated, unchanged and failed counts together. A disclosure shows available issues and indicates when the list is partial. Outstanding rides are a separate count and may come from earlier runs. This count stays visible after disconnecting, even if no rides were saved. Recover them with the USB picker.

### Import rides from the account

Sync lists the owner's rides a page at a time, asks for each ride's original FIT link, downloads the file with no credentials attached and imports it. A run is bounded to a few pages and a dozen rides and resumes from a stored cursor, which advances only over pages whose rides were all attempted, so a run stopped by its own budget starts again on the page it stopped in rather than stepping over it. A page shorter than the page size ends the history, after which the cursor watches the newest page. A rate limit, a timeout or an unreachable provider stops the run and leaves it queued; one unreadable ride does not.

A ride the provider will not hand over is listed on the page with the reason and is retried a bounded number of times, then left alone so it cannot hold up the rest of the history. Every such ride can still be imported over USB.

### Import original FIT files over USB

Power the bike computer off, connect it over USB and choose rides from its `iGPSPORT/Activities` folder, the officially documented export. This route needs no account and no credential, so it survives any change to the unofficial endpoints. Each file is reported individually as imported, updated, already imported or refused.

A recording imported by one route and then the other resolves to one activity. The device writes its serial number and the moment it created the file, and both copies of a ride carry them; a file without a serial number is identified by the recording's start instant instead. Once sync learns the provider's own ride id, the ride is re-keyed to it and the interim key is dropped, keeping the same activity. Re-importing identical bytes changes nothing.

### Recorded facts

An imported ride records the start time, duration, distance, ascent and descent, average and maximum heart rate, average and normalized power, training stress score, intensity factor, the recording device and the GPS track. A measurement the device never recorded stays unknown rather than becoming zero. FIT stores the device's own UTC offset beside the UTC timestamp, so the rider's calendar day comes from the recording itself; without it the athlete profile timezone supplies an inferred date, and a provider date is never downgraded to a guess on a later import.

The FIT sport and sub-sport pair maps to the pinned sport catalog. An unmapped sub-sport of a known sport keeps that sport's group, which states what the device recorded without inventing a subgroup. A sport the catalog does not name stays unresolved for the owner to correct, and an unresolved recording cannot complete a planned workout. An owner's sport correction survives a later import of the same ride. [Correct an activity's sport](activity-summary.md#correct-an-activitys-sport) · [Imported activity sport](../decisions/028-imported-activity-sport.md)

A ride links automatically to a planned workout of its day under the shared rules, and the saved GPX is available through the shared route contract: a recording with a saved track is offered as a provider track when matching a race, a running or hiking recording is offered as a past effort, on the same terms as a Garmin recording, and the activity offers the owner the same **Download GPX** button as an Apple Health workout with a route. The ride states a route as available only when its GPX was kept, never because the device recorded positions: an oversized track is dropped rather than losing the ride, and nothing may offer a file that was never stored. A replacement recording that carries no usable track takes the saved one away with it, because race matching and past efforts read the saved track itself rather than the ride's statement about it. [Shared matching rules](training-workspace.md#calendar-state-clarity-and-automatic-garmin-linking) · [Automatic activity linking](../decisions/021-automatic-activity-linking.md)

Copies of a recording are matched **within** iGPSPORT, never between sources. A ride recorded at the same time on the computer and on a Garmin or Apple watch arrives as two activities and counts twice in weekly totals; cross-provider reconciliation is out of scope here. Activity sources says so when iGPSPORT is selected beside another source, and the remedy is to import such a ride from one source only.

A sync run stops on a failure that is about the connection rather than one ride — a refused credential, a denied request, a download host the allowlist refuses, an invalid configuration — because it would repeat for every ride; those cost no ride attempt. What a response is allowed to say depends on which request it answers: the sign-in route speaks for the password, an authenticated call speaks for the session, and the file host is handed a link with no credentials at all, so a link it refuses or has expired is this ride's problem and the run carries on with the next ride. A refused credential also pauses the import, as a refused Garmin key does, instead of offering the password again on every scheduled run. A ride that is genuinely unreadable is attempted a bounded number of times, and connecting the account again gives every unimported ride its attempts back. The history walk keeps its place: a pass stopped by a failure resumes at the page it stopped on rather than watching only the newest page. While any ride still holds retries, a pass over the newest pages reads past a page that needs nothing instead of stopping there, so a ride that failed on an older page is reached again before its attempts lapse. A pass that reads the listing from its first page to its last has seen every ride the account still holds, so the retry record of a ride it did not list is dropped: a ride deleted at iGPSPORT before its attempts ran out would otherwise keep every later pass walking the whole history. A history longer than one run may read holds its last page in a later run than its first, so the walk carries an identifier with its cursor and each listed ride is stamped with it; what the whole walk never listed is what is forgotten, however many runs it took. Such a ride listed again starts over with its attempts, and an imported ride keeps its identity, so nothing is ever fetched twice.

Connecting a different account cancels the run in flight along with the jobs waiting, and the replacement starts its own history at the first page: a checkpoint belongs to the account it was read for, and a job enqueued for a credential that has since been replaced starts over rather than resuming someone else's position.

## Acceptance scenarios

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| Saved account before the first ride | Open the page without syncing, see no ride timestamp and zero saved rides, and cancel disconnect without losing access | [Browser checks](../../tests/e2e/source-disconnect.spec.ts) |
| Connect with the stored-password acceptance withheld | Refused with `password_required` before any provider request; nothing is stored | [Integration](../../tests/integration/igpsport.test.ts) |
| Connect with the acceptance given | The password is readable only through `decrypt`; neither it nor the token appears in the stored setting | [Integration](../../tests/integration/igpsport.test.ts) |
| Disconnect | The credential setting is gone; imported rides, routes and links stay | [Integration](../../tests/integration/igpsport.test.ts) |
| A page of listed rides | Each ride imports once with its session facts, device and track; the cursor ends on the newest page | [Integration](../../tests/integration/igpsport.test.ts) |
| The same recording over USB and then by sync, in either order | One activity, re-keyed to the provider ride id; identical bytes again report unchanged | [Integration](../../tests/integration/igpsport.test.ts) |
| A ride imported over USB after a sync attempt for it failed | The later attempt recognizes the recording and keeps the one activity | [Integration](../../tests/integration/igpsport.test.ts) |
| A ride the provider never hands over | Reported on the page, retried a bounded number of times, then left alone | [Integration](../../tests/integration/igpsport.test.ts) |
| An imported ride on a planned day | The planned workout completes with the recorded measurements | [Integration](../../tests/integration/igpsport.test.ts) |
| An imported ride whose track was saved | Listed among the activities with a route, so race matching and past efforts can use it | [Integration](../../tests/integration/igpsport.test.ts) |
| A recording with positions whose GPX was dropped for its size | The ride imports, states no route and is offered no download | [Unit](../../tests/unit/igpsport-fit.test.ts) |
| A replacement recording for a ride whose track was saved, carrying none | The saved track is removed, so nothing offers it to race matching or a past effort | [Integration](../../tests/integration/igpsport.test.ts) |
| A rate limit or an unreachable provider | The run stops, the job waits for the provider's own delay before it may be claimed again, and the failure count escalates the schedule | [Integration](../../tests/integration/igpsport.test.ts) |
| Disconnect while a ride is downloading | The ride already in flight finishes; no further ride is fetched or imported | [Integration](../../tests/integration/igpsport.test.ts) |
| A fault that is about the connection, not the ride | The run stops, no ride attempt is spent, and the rides import once it is repaired | [Integration](../../tests/integration/igpsport.test.ts) |
| The account connected again after rides were written off | Every unimported ride gets its attempts back | [Integration](../../tests/integration/igpsport.test.ts) |
| A history pass stopped by a failure | The next scheduled run resumes at that page, not at the newest | [Integration](../../tests/integration/igpsport.test.ts) |
| A credential iGPSPORT refuses | The import pauses and schedules nothing until the owner connects again | [Integration](../../tests/integration/igpsport.test.ts) |
| The file host refuses a link with 400, 401 or 403 | That ride fails and the next one imports; the account is not put in doubt | [Unit](../../tests/unit/igpsport-transport.test.ts) · [Integration](../../tests/integration/igpsport.test.ts) |
| An authenticated call answering 400 | Reported as a request this plugin got wrong, with no further sign-in | [Unit](../../tests/unit/igpsport-transport.test.ts) |
| A ride that failed on an older page | A later pass reads past the quiet newest page and retries it | [Integration](../../tests/integration/igpsport.test.ts) |
| A ride the account stops listing before its attempts ran out | Its retry record is dropped once a pass has read the whole listing, and later passes stop at the newest page | [Integration](../../tests/integration/igpsport.test.ts) |
| The same, over a history longer than one run may read | The walk's own identifier spans its runs, so the ride is forgotten when its last page is reached | [Integration](../../tests/integration/igpsport.test.ts) |
| A different account connected while a run holds its lease | That run is cancelled and the replacement starts at page one | [Integration](../../tests/integration/igpsport.test.ts) |
| An iGPSPORT recording with a saved track, when matching a race | Offered as a provider track and saved with `igpsport` as its source | [Integration](../../tests/integration/race-matching.test.ts) |
| An iGPSPORT run with a saved track, for a past effort | Listed among the route activities and accepted for the effort | [Integration](../../tests/integration/agent-race-efforts.test.ts) |
| iGPSPORT enabled on the public demo | Connect, sync, pause, disconnect and the FIT upload are refused | [Unit](../../tests/unit/public-demo-hardening.test.ts) |
| A FIT whose activity message carries a local timestamp | The calendar day follows the device's offset, including across midnight | [Unit](../../tests/unit/igpsport-fit.test.ts) |
| A FIT with no local timestamp | The date is inferred from the profile timezone and labelled as inferred | [Unit](../../tests/unit/igpsport-fit.test.ts) |
| A damaged, empty, session-less or multi-session FIT | Refused with a legible message naming what to do | [Unit](../../tests/unit/igpsport-fit.test.ts) |
| A sport or sub-sport pair the catalog does not name | Left unresolved rather than guessed | [Unit](../../tests/unit/igpsport-fit.test.ts) |
| A rejected sign-in, a rate limit, a 403 or a 5xx | An `IgpsportError` by code whose message and serialized form contain neither password nor token | [Unit](../../tests/unit/igpsport-transport.test.ts) |
| A session the provider stops accepting, by HTTP 401 or by `code: 401` in the envelope | One sign-in with the stored password, then the call again | [Unit](../../tests/unit/igpsport-transport.test.ts) |
| A download link on an unexpected host, over plain HTTP, carrying credentials, or redirecting | Refused, pointing at the USB route; no request leaves for that host | [Unit](../../tests/unit/igpsport-transport.test.ts) |
| A ride list whose shape changed | Reported rather than treated as an empty history | [Unit](../../tests/unit/igpsport-transport.test.ts) |
| Any path other than the four the plugin calls | Refused by the allowlist before a request is built | [Unit](../../tests/unit/igpsport-transport.test.ts) |
| Empty, unknown and failed page states, both themes | Not connected, unknown measurements, failed rides and the reason are all legible | Owner review of `/igpsport` in light and dark; the labels are asserted in [unit tests](../../tests/unit/igpsport-page-status.test.ts) |

## Observed implementation

The release bundles `plugins/igpsport` with `enabled: false`. Activation applies its missing SQL and checks permissions. Disable stops account imports and file uploads, retaining credentials, progress and ride history. Disconnect first to remove the stored password.

- Transport: one origin, an allowlist of the four paths, request spacing, per-request deadlines that also cover reading the body, a bounded response reader, a download-host allowlist that refuses a redirect, and errors that carry no response body, URL or secret. [`transport.ts`](../../plugins/igpsport/transport.ts)
- Sign-in posts the published `appId` constant with the account and password to `/service/auth/account/login` and reads `data.access_token`. There is no refresh token, so the stored password mints each new session.
- Ride list, ride detail and download link parsing, the resumable cursor and the per-ride attempt bound. [`sync.ts`](../../plugins/igpsport/sync.ts)
- FIT decoding with `@garmin/fitsdk`, the local-timestamp offset, the recording identity and the track as GPX. [`fit.ts`](../../plugins/igpsport/fit.ts)
- Sport mapping to the pinned catalog. [`normalize.ts`](../../plugins/igpsport/normalize.ts)
- Duplicate-safe persistence through the Activity Records and Training public contracts. [`import.ts`](../../plugins/igpsport/import.ts)
- A run holds its claim: ownership and the credential generation are re-read before every download, so Disconnect stops the run rather than only suppressing the status it would have written. A provider failure settles the job with an attempt count and a wait — the provider's own `Retry-After` when it gave one, the host's escalating delay otherwise — instead of requeueing it for immediate reclaim. [`service.ts`](../../plugins/igpsport/service.ts)
- The public demo refuses the account operations and the FIT upload: the instance is shared, a visitor's password would be readable by the next visitor, and a FIT carries a GPS track. [`public-demo.ts`](../../instance/public-demo.ts)
- Connection state and the ride identity map in the owned `igpsport` schema; the credential lives only in the encrypted host setting, so a dump of that schema carries no secret. [`migrations/001-initial.sql`](../../plugins/igpsport/migrations/001-initial.sql)

Three behaviors are implementation decisions rather than requirements issue #461 states, and are open to change: the bound of three attempts per ride, identifying a serial-less file by its recording start instant, and treating `code: 401` inside the gateway envelope as a session the provider has stopped accepting.

Evidence: [unit](../../tests/unit/igpsport-fit.test.ts), [transport and parsing](../../tests/unit/igpsport-transport.test.ts), [page states](../../tests/unit/igpsport-page-status.test.ts) and [integration](../../tests/integration/igpsport.test.ts) checks, all against synthetic FIT fixtures and synthetic responses. [`tests/fixtures/igpsport.ts`](../../tests/fixtures/igpsport.ts)

Limits: static inspection and synthetic fixtures only. No test reaches iGPSPORT, and the integration fixtures explicitly enable the provider. The endpoint shapes come from the site's own front-end bundle and a community implementation, not from documentation; the login response's envelope, whether it reports `expires_in`, and the host that serves `data.fitUrl` are all unverified against the live service. The session lifetime falls back to one hour when the provider reports none.

## Discrepancies and open questions

- Expected behavior and source: issue #461 states the endpoints and their payload fields.
- Observed behavior and evidence: the plugin reads exactly those fields, but no execution against iGPSPORT exists; every check uses synthetic responses shaped from the issue.
- Impact: a live connection may fail on a detail the issue does not record — most plausibly an envelope field name, the download host, or an `appId` the service no longer accepts. The USB route is unaffected by any of these.
- Resolution: the owner's first live connection decides it. Failures are reported on the page with the plugin's own wording, and the page and this document both direct the owner to the USB route meanwhile.

## Contracts and constraints

- Contract: [iGPSPORT status and operations](../../packages/contracts/src/igpsport.ts) and the `igpsport` block on the activity schema.
- Architecture: [plugins and ownership](../architecture.md).
- Rationale: [the stored credential](../decisions/059-igpsport-stored-credential.md) and [source plugins](../decisions/002-source-plugins.md).

The endpoints are unofficial and unversioned, and the login host has already moved once. Every failure must stay legible and must never block the USB route. Plugin code is trusted server code; the manifest's `network:` capabilities are review metadata naming the hosts actually called, not a sandbox. [Plugin contract](plugins.md)

## Verification and release details

[Development and verification guide](../development.md#verification)

The account route cannot be exercised in CI and is verified only by a live connection by the owner. Everything else uses synthetic FIT fixtures built with the FIT SDK's encoder; no production credential or real ride data belongs in a test.

Enabling the plugin applies `001-initial.sql`, which creates the `igpsport` schema. Rolling back to the previous code leaves that schema in place with no reader; rolling back further than the migration needs its matching database backup. Disabling the plugin again stops sync and leaves imported rides in Activity Records, which owns them.
