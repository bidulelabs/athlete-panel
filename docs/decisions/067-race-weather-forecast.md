# ADR 067: Read the race forecast in the browser, off by default

## Record

Status: proposed.
Recorded on: 2026-12-22.
Status basis: implemented with the per-section weather of [issue 464](https://github.com/bidulelabs/athlete-panel/issues/464). Acceptance needs the owner's explicit agreement to the second outbound host, and a check of the shipped ingress on a real installation. Nothing was verified in a browser.

## Context

The pacing plan of a cycling race adjusts for air density, and a race plan carries a weather percentage and a note the owner types by hand. Neither is a forecast: the density is a 15 °C standard atmosphere and the percentage is a guess. [Issue 464](https://github.com/bidulelabs/athlete-panel/issues/464) asks for the wind projected onto each section's bearing, the temperature and the rain probability at the hour of passage, and calls the privacy question a blocking decision before any code, to be answered the way [ADR 037](037-race-course-base-map.md) answered it for map tiles.

A forecast request tells its host the IP address of whoever makes it, the user agent of the client, and a point. A point of the course, within a kilometre, says where the athlete intends to ride on a stated day. That is more than a tile coordinate says, and a course this application holds is a private plan.

Open-Meteo answers `https://api.open-meteo.com/v1/forecast` without a key, allows cross-origin requests, and publishes its data under CC BY 4.0 with non-commercial use free and no account. It gives hour-by-hour temperature, wind speed, wind direction and precipitation probability about 16 days ahead.

## Decision and rationale

Read the forecast **in the browser, directly from the provider, only after the owner ticks a checkbox on the Pacing tab of that browser**, exactly as the base map is read.

- The choice is kept in that browser's local storage, never in the database, so an instance holds no record of a preference and nothing changes for a browser that was never asked.
- The sentence beside the checkbox names the host, the three things the request carries (IP address, user agent, one point of the course), what it does not carry (no cookie of this application, no name, no date), and the four figures asked for.
- **One request for the whole course**, for its middle point rounded to two decimals — about a kilometre. A per-section request would draw the shape of the route for the host; a rounded single point does not.
- **The server makes no outbound request.** It stores what the browser brings, with its provider and the time it was read, so the plan can say when the forecast was read and mark itself stale after 12 hours. The stored row is weather, not a preference: any browser of the owner then sees the same plan.
- The shipped `Caddyfile` and the application container gain `connect-src 'self' https://api.open-meteo.com`, and `Referrer-Policy` stays `same-origin`.
- Off, nothing is requested, nothing is stored, and the plan is the still-air plan it was before.

Reading in the browser keeps the privacy cost where the owner chose it and keeps the server unable to talk to the internet on its own, which is worth more here than the tidiness of a server-side fetch. Storing the reading, rather than keeping it in the browser too, is what lets the plan state its age and its provider on every device, which the requirement asks for.

## Consequences

- Benefits: the plan replaces a typed weather percentage with figures, per section, with the hour each section is met and the finish with and without the forecast side by side. Nothing changes for an owner who leaves it off.
- Costs and risks: while it is on, the provider sees the IP address and user agent of that browser and one point of the course, on the days the owner asks. The `connect-src` entry lets the application's pages reach that host for anything, not only forecasts. The stored reading is whatever the browser sent: on a single-athlete instance behind an owner session that is the owner's own browser, but the server does not verify it against the provider. A forecast more than a few days out is weather, not fact, and the figures move; the plan says when it was read and marks it stale rather than quietly reusing it. Open-Meteo has no availability commitment, and a failed read leaves the still-air plan in place.
- Reconsider when: the owner wants the server to fetch it, the course needs more than one point (a long point-to-point crossing several valleys), a provider needs a key, or the application gains a second outbound host and the policy deserves one list rather than two entries.

## Alternatives

1. Browser request, off by default, one point, stored (selected above).
2. Keep the reading in the browser only. No migration and nothing stored, but the plan cannot say on a phone what a desktop read, and the stale mark would be per browser. Rejected: the requirement asks the plan to carry the read time and provider.
3. Server-side fetch. One request from one place, and the provider never sees the owner's address — but the instance's own address instead, and the server would gain outbound access it does not otherwise have. Rejected for now; it can replace option 1 by moving the same request, and the stored shape does not change.
4. One request per section, for the exact hour each is met. The most faithful figures, and the clearest disclosure of the route's shape to the host. Rejected.
5. Typed figures only, as today. No new host, no new disclosure, and a guess that the plan then presents in watts. Rejected: the issue asks for the forecast.

## Relationships

- Related requirements: [Cycling race pacing](../features/cycling-race-pacing.md), [ADR 063](063-cycling-pacing-model.md), [ADR 037](037-race-course-base-map.md), [Content security policy and the optional race base map](../development.md#content-security-policy-and-the-optional-race-base-map).
