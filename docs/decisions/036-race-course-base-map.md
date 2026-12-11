# ADR 036: Offer an optional Plan IGN base map on the race route

## Record

Status: proposed.
Recorded on: 2026-12-05.
Status basis: The optional map shipped in [v0.9.0](../changelog.md#v090-2026-12-07). Acceptance of the privacy exception remains pending until this record cites the owner’s explicit agreement to relax the [self-hosted tile requirement](https://github.com/bidulelabs/athlete-panel/issues/113) and a successful check of the shipped ingress on a real installation. This decision was originally numbered 033 and was renumbered to distinguish it from [ADR 033](033-private-owner-sessions.md).

## Context

[Issue 113](https://github.com/bidulelabs/athlete-panel/issues/113) kept the course route without a base map, and said that a base map wanted later should use self-hosted tiles so that the browser makes no third-party request ([ADR 022](022-race-course-analysis.md), [race analysis specification](../features/race-analysis.md)). Before the map shipped, the `Caddyfile` enforced the rule: `default-src 'self'` had no third-party `img-src`, and `Referrer-Policy` was `same-origin`.

A route drawn alone shows no road, path, ridge or valley, so the owner cannot place it on the ground. The Plan IGN v2 layer (`GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2` on `data.geopf.fr`) answers tile requests without a key, allows cross-origin image use, and is published under the Licence Ouverte with no use constraint in its metadata. It covers France and a border margin and answers 404 elsewhere. The cartes.gouv.fr terms of use state no attribution wording and defer to the licence attached to each layer, which asks for the source to be named, so the credit `© IGN` is used.

A tile request tells its host the browser's IP address, its user agent and the tile coordinates, which show the area of the course to the size of a tile (3 to 7 km across at zoom 12 or 13). An image request carries no cookie of this app. Without a `Referrer-Policy` the browser also sends the origin of the app; checked in Chromium on a synthetic instance, the origin is sent by default and nothing is sent under `same-origin`.

## Decision and rationale

Relax the rule of issue 113 for one option that is off by default, and keep it everywhere else. The browser loads Plan IGN v2 tiles directly from `data.geopf.fr` only after the owner ticks a checkbox under the route. The sentence beside the checkbox says what leaves the browser. The choice is kept in that browser's local storage, so it needs no migration or contract change. The picture is a fixed mosaic of at most 4 × 4 tiles drawn under the existing route, with no zoom or pan and no map library. The shipped `Caddyfile` gains `img-src 'self' https://data.geopf.fr`. A second checkbox, shown only once the map is on, adds the IGN relief shading layer from the same host: it adds no recipient and nothing more than tile coordinates to what leaves the browser. The tile URLs, layer names and attribution are set in one place in code so an operator can point to another provider that needs no key. No account is created, no key is stored, and SCAN 25 and the shared `ign_scan_ws` key are not used.

Direct loading is the smallest change that gives the owner the map. It adds no server code, no storage and no dependency, it fails soft (a missing tile leaves the route as it was), and the privacy cost exists only while the owner chooses it.

## Consequences

- Benefits: the route is placed on roads, paths and relief. Nothing changes for an owner who leaves the option off: no request is made to the map host.
- Costs and risks: while the option is on, IGN sees the IP address, user agent and area of the course of that browser. The `img-src` entry lets the app load any image from that host. The service has no availability commitment, so the map can be blank, and the route is still drawn. An installation with its own ingress must add the host to its policy and keep a strict `Referrer-Policy`, or the map stays blank or discloses the address of the server. The Plan IGN layer is light, so in the dark theme it is a light picture; a white outline keeps the route readable.
- Reconsider when: the owner prefers that the server fetch the tiles or that they be self-hosted, IGN adds a key or changes its terms, or the figure needs zoom or pan (a map library and a new privacy review).

## Alternatives

1. Direct loading, off by default (selected above).
2. Same-origin proxy: the instance's server fetches the tile and the browser talks only to the instance. The rule of issue 113 holds, and the IP address and user agent no longer reach IGN, but the tile coordinates still do. It needs a GET route authenticated by the owner session for `<img src>` (plugin operations are JSON POSTs, so this requires a coordinated host SDK change), a review of server-side request forgery (fixed host, bounded integer zoom and tile numbers), outbound access from the server and a cache decision. It could replace option 1 later by changing only the tile URL.
3. Self-hosted tiles (vector tiles in a PMTiles archive served by the instance): no third-party request at run time. It costs storage (a country extract is gigabytes, an estimate not a measurement), extraction work, a map library and a style, and gives no contour lines or shading without an elevation layer. The weight is out of proportion to a preview.

Rejected sources: SCAN 25 (needs a key tied to an organisation and is not under the Licence Ouverte), standard OpenStreetMap tiles (their policy asks for a valid `Referer`, which the shipped policy removes, and the style has no relief), and keyed commercial providers (the key would be visible in every browser).

## Relationships

- Related requirements: [Race course analysis](../features/race-analysis.md), [ADR 022](022-race-course-analysis.md), [Content security policy and the optional race base map](../development.md#content-security-policy-and-the-optional-race-base-map).
