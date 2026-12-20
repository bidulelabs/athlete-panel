# Astra V2 visual comparisons

Each image in the table pairs the original workspace (`be143c1f`, left) with Astra V2 (right). Both halves show desktop at 1440 × 1000 and phone at 390 × 844. The top row uses the light theme and the bottom row uses dark. Open an image at full size to compare labels, controls and measurements.

Playwright captured the same synthetic records on both builds at noon UTC on 19 December 2026 with Europe/Paris time, en-GB formatting, metric units and a Monday week start. The public demo shows the shared account. The completed workout uses a private test instance. The zones example supplements the demo with synthetic activity samples for the comparison only.

| View | What to compare |
| --- | --- |
| [Calendar](calendar.webp) | Three consecutive weeks, weekly totals, today's position and the two levels of navigation |
| [Activities](activities.webp) | Independent range, filters, partial totals and source shortcuts |
| [Training plans](plans.webp) | Timeline, phases and weekly targets under Season |
| [Races](races.webp) | Race selection and the race workspace within Season |
| [Training](charts.webp) | Period controls, section shortcuts, volume and climbing |
| [Heart rate zones](zones.webp) | Stacked zone durations, legends and coverage |
| [Health & Recovery](health.webp) | Latest values, historical measurements and coverage |
| [Assistant](agent.webp) | The existing Agent workspace and review controls |
| [Settings](settings.webp) | The directory with Plugins immediately below Activity sources |
| [Plugins](plugins.webp) | Return link, search and plugin management controls |
| [Account](account.webp) | Deployment identity, appearance, sign-out and phone shortcuts |
| [Completed workout](completed.webp) | Inspector actions and room for the bottom controls |

## Enlarged text on a narrow phone

The [320 × 800 comparison at 200% text size](large-text.webp) shows the first Astra V2 build above the revised one. From left to right, compare the day label and phone navigation, both month arrows in the date picker, and the Training period and chart shortcuts. The revised layout gives labels a second row when they need more room.

See the [workspace navigation specification](../../features/sidebar-facts.md) for behavior with fewer enabled pages, missing measurements or a lost connection.
