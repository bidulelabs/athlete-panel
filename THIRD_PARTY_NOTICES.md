# Third-Party Notices

Athlete Panel is licensed under the MIT License (see [LICENSE](LICENSE)). Third-party data snapshots, optional external services and software dependencies remain under their own licenses and terms.

## Vendored third-party data

### `pe-st/garmin-connect-export` (`packages/contracts/src/garmin-activity-types.json`)

The recorded Garmin activity-type catalog in [packages/contracts/src/garmin-activity-types.json](packages/contracts/src/garmin-activity-types.json) was retrieved on `2026-10-28` from `json/activityTypes.json` in [`pe-st/garmin-connect-export`](https://github.com/pe-st/garmin-connect-export) at commit `5f2e287af7abef2f70cc71e9da69d5be9b795378`.

The upstream repository is distributed under the MIT License. Its verbatim `LICENSE` file at that revision is reproduced below:

```text
The MIT License (MIT)

Copyright (c) 2015 Kyle Krafka

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Shared UI primitives (`packages/ui/src/components`)

Component source files under [packages/ui/src/components](packages/ui/src/components) were generated with the MIT-licensed shadcn CLI (`4.22.1`, `radix-nova`, see [docs/features/shared-ui.md](docs/features/shared-ui.md)) and adapted for Athlete Panel.

## Optional external map tiles (not bundled)

### IGN — Plan IGN v2 and relief shading (`plugins/activity-records/base-map.ts`)

When the user explicitly enables the optional race course base map (off by default), the browser requests WMTS map tiles directly from `https://data.geopf.fr/wmts` as configured in [plugins/activity-records/base-map.ts](plugins/activity-records/base-map.ts):

- **Plan IGN v2** (`GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2`, style `normal`)
- **Relief shading** (`ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW`, style `estompage_grayscale`)

- **Attribution:** `© IGN`
- **Licence:** [Licence Ouverte / Open Licence 2.0 (Etalab)](https://www.etalab.gouv.fr/licence-ouverte-open-licence/)
- **Dataset metadata:** [IGNF_PLAN-IGN on cartes.gouv.fr](https://cartes.gouv.fr/rechercher-une-donnee/dataset/IGNF_PLAN-IGN)

No IGN map tiles or cartographic data are stored in or redistributed by this repository.

## Optional external weather forecast (not bundled)

### Open-Meteo — hour-by-hour forecast (`plugins/race-analysis/forecast-source.ts`)

When the user explicitly enables the optional race weather forecast (off by default), the browser requests the hour-by-hour forecast directly from `https://api.open-meteo.com/v1/forecast` as configured in [plugins/race-analysis/forecast-source.ts](plugins/race-analysis/forecast-source.ts), for one point of the course rounded to about a kilometre:

- **Figures requested:** `temperature_2m`, `wind_speed_10m`, `wind_direction_10m`, `precipitation_probability`
- **Attribution:** `Open-Meteo`
- **Licence:** [CC BY 4.0](https://open-meteo.com/en/license)

No forecast data is stored in or redistributed by this repository; a forecast the owner reads is stored only in that instance's own database, with the provider and the time it was read.

## Production npm dependencies

This Git repository does not vendor `node_modules`; users and build pipelines install npm packages directly from the npm registry according to `package.json` and `pnpm-lock.yaml`. Built artifacts and container images produced with [Dockerfile](Dockerfile) include installed production `node_modules`, whose full license texts remain in each package directory.

The summary below records notable license terms and notices observed in installed dependency files and build outputs (`pnpm-lock.yaml` / `node_modules`):

### `@garmin/fitsdk@21.223.0` (proprietary — Garmin FIT Protocol License Agreement)

- **Role:** Direct production dependency used to decode `.fit` activity files in [plugins/race-analysis/parse.ts](plugins/race-analysis/parse.ts) (and encode synthetic fixtures in FIT unit tests).
- **Author / upstream:** Garmin International, Inc. ([`garmin/fit-javascript-sdk`](https://github.com/garmin/fit-javascript-sdk)).
- **Declared license (`package.json`):** `SEE LICENSE IN LICENSE.txt`.
- **Observed license (`node_modules/@garmin/fitsdk/LICENSE.txt`):** **Flexible and Interoperable Data Transfer (FIT) Protocol License Agreement** (Last updated: October 12, 2022). This is a **proprietary, non-open-source** license agreement — it is not MIT or OSI-approved open source.
- **Key observed obligations and restrictions:**
  - Grants a non-exclusive, royalty-free, non-transferable, non-sublicensable limited license for the Licensee's internal business purposes, including using the FIT protocol in software created by the Licensee (Section 1).
  - Prohibits removing, altering or obscuring Garmin trademarks, proprietary marks, notices or symbols (Section 2(a)).
  - Prohibits renting, leasing, lending, selling, sublicensing, assigning, distributing, publishing, transferring or otherwise making the Licensed Technology available to any third party except as set forth in the agreement (Section 2(c)), and prohibits distributing it under licenses requiring source-code disclosure or modification rights (Section 2(d)).
  - Prohibits competitive benchmarking, safety-critical or hazardous use, and deviating from FIT protocol standards (Sections 2(f)–(h) and 3).
- **Distribution notice:** Athlete Panel's source repository does not redistribute `@garmin/fitsdk`; each user or build environment obtains it directly from npm under Garmin's license terms. Anyone redistributing prebuilt container images (such as images built from [Dockerfile](Dockerfile)) or binary bundles that contain `node_modules/@garmin/fitsdk` must review compliance with Garmin's FIT Protocol License Agreement (especially Section 2(c)) before public redistribution.
- The [project owner's decision](docs/decisions/039-garmin-fit-distribution.md) keeps the SDK and its license in the runtime image published to GHCR. The [release checklist](docs/release-readiness.md#fit-redistribution-decision) covers the package version, notices and distribution paths. Garmin's license continues to apply.

### `cn@0.5.2` (MIT)

- **Role:** Direct production dependency of `@athlete-panel/ui` ([`shadcn-ui/cn`](https://github.com/shadcn-ui/cn), `packages/cn`).
- **Observed license (`node_modules/.pnpm/cn@0.5.2/node_modules/cn/LICENSE`):** Standard **MIT License** (`Copyright (c) 2026 shadcn`).

### `lucide-react@1.73.0` (ISC and MIT)

- **Role:** Direct production dependency.
- **Observed license (`node_modules/lucide-react/LICENSE`):** **ISC License** (`Copyright (c) 2026 Lucide Icons and Contributors`), with icons derived from the Feather project licensed under the **MIT License** (`Copyright (c) 2013-present Cole Bemis`).

### Workout attachments

The private workout reader bundles PDF.js from `pdfjs-dist@5.4.624` (Apache-2.0) and serves its worker locally. The server validates PDFs with `pdf-lib@1.17.1` (MIT, copyright 2019 Andrew Dillon) and creates image thumbnails with `sharp@0.35.5` (Apache-2.0). Their license texts ship in the installed packages.

### Other packaged dependencies and explicit `NOTICE` files

- **`postgres@4.1.1`** (direct): **Unlicense** (public domain dedication).
- **`class-variance-authority@0.7.1`** (direct, `@athlete-panel/ui`) and **`sharp@0.35.5`** (direct), plus transitive packages **`@img/sharp-*@0.35.5`**, **`@swc/helpers@0.5.23`**, **`baseline-browser-mapping@2.11.31`**, **`detect-libc@2.1.2`**: **Apache-2.0**.
- **`caniuse-lite@1.0.30001819`** (transitive via `next@16.4.6`): **CC-BY-4.0** (Creative Commons Attribution 4.0 International; browser compatibility dataset derived from caniuse.com / `caniuse-db`, packaged by Ben Briggs / Browserslist at [`browserslist/caniuse-lite`](https://github.com/browserslist/caniuse-lite)).
- **`lightningcss@1.33.0`** and matching `lightningcss-*` platform packages are **MPL-2.0** ([upstream source](https://github.com/parcel-bundler/lightningcss/tree/v1.33.0)). Build tools use them for CSS processing. The Linux AMD64 runtime inspected after the in-place `pnpm install --prod` includes both `lightningcss` and `lightningcss-linux-x64-musl` under `node_modules/.pnpm`, including the native binary and both license files. Check the files in the exact image when assessing distribution.
- **`@img/sharp-libvips-*@1.3.4`** (optional platform-specific transitive dependency via `next@16.4.6` → `sharp@0.35.5`): **LGPL-3.0-or-later** (prebuilt `libvips` native dynamic libraries; source at [`lovell/sharp-libvips`](https://github.com/lovell/sharp-libvips) and [`libvips/libvips`](https://github.com/libvips/libvips)). Operators redistributing container images containing installed `node_modules` should account for LGPL-3.0-or-later terms for these shared libraries.
- **`es-toolkit@1.53.1`** (transitive via `recharts@3.10.1`): **MIT**, includes a `NOTICE` file acknowledging parts of `es-toolkit/compat` derived from Lodash (`Copyright OpenJS Foundation and other contributors`, MIT) and Underscore.js (`copyright Jeremy Ashkenas, DocumentCloud and Investigative Reporters & Editors`).
- **`d3-ease@3.0.2`** and **`source-map-js@1.2.2`**: **BSD-3-Clause**; **`victory-vendor@37.4.1`** (transitive via `recharts@3.10.1`): **MIT AND ISC AND BSD-3-Clause**; **`tslib@2.8.1`**: **0BSD**.
- All other direct and transitive production npm dependencies observed in `node_modules` are licensed under **MIT** or **ISC**.

## Trademarks

Garmin, FIT, and Body Battery are trademarks of Garmin Ltd. or its subsidiaries. Apple, Apple Watch, Apple Health, and iPhone are trademarks of Apple Inc. Zwift and Zwift Cog are trademarks of Zwift, Inc. Wahoo and KICKR CORE are trademarks of Wahoo Fitness L.L.C. Sync for Health and IGN belong to their respective owners. Athlete Panel is an independent project and is not affiliated with or endorsed by any of these organizations.
