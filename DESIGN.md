---
name: Athlete Panel
description: A precise training notebook for one athlete, with paired light and dark themes.
colors:
  accent-dark: "#ff751f"
  accent-light: "#e85a0c"
  accent-ink-dark: "#ff751f"
  accent-ink-light: "#b74200"
  faint-dark: "#8b949e"
  faint-light: "#66717b"
  on-danger-dark: "#211111"
  on-danger-light: "#ffffff"
  background-dark: "#111315"
  background-light: "#fbfbfa"
  surface-dark: "#1a1d20"
  surface-light: "#ffffff"
  raised-dark: "#202428"
  raised-light: "#f3f4f2"
  text-dark: "#f4f3ef"
  text-light: "#172028"
  muted-dark: "#939ba5"
  muted-light: "#59636e"
  line-dark: "#2b3035"
  line-light: "#e2e5e3"
  success-dark: "#8eaa8e"
  success-light: "#356c40"
  danger-dark: "#f29187"
  danger-light: "#bc443a"
typography:
  headline:
    fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "34px"
    fontWeight: 620
    lineHeight: 1.15
  title:
    fontSize: "19px"
    fontWeight: 600
  body:
    fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "14px"
    lineHeight: 1.5
  plan-title:
    fontSize: "16px"
    fontWeight: 600
  phone-dialog-title:
    fontSize: "20px"
    fontWeight: 600
  inspector-title:
    fontSize: "26px"
    fontWeight: 600
  phone-headline:
    fontSize: "29px"
  section-label:
    fontSize: "15px"
    fontWeight: 600
  compact-body:
    fontSize: "13px"
    lineHeight: 1.7
  metadata:
    fontSize: "11px"
  control:
    fontSize: "12px"
    fontWeight: 500
rounded:
  sheet-top: "12px"
  workout: "5px"
  card: "6px"
  control: "7px"
spacing:
  compact: "8px"
  control: "12px"
  group: "16px"
  section: "24px"
  workspace: "32px"
components:
  button-primary-dark:
    backgroundColor: "{colors.accent-dark}"
    textColor: "#141515"
    rounded: "{rounded.control}"
    padding: "10px 14px"
  button-primary-light:
    backgroundColor: "{colors.accent-light}"
    textColor: "#141515"
    rounded: "{rounded.control}"
    padding: "10px 14px"
  field:
    rounded: "{rounded.control}"
    padding: "10px 12px"
---

# Design System: Athlete Panel

## Overview

**Creative North Star: "Precise training notebook"**

The owner confirmed this direction on 2026-10-25: compact, restrained, orange accents and flat graphite/light surfaces. The interface serves repeated planning and review. Dates, session titles, measured values and actions establish hierarchy; decorative treatments should not compete with them.

This record captures the existing visual system and is maintained with refinements. [PRODUCT.md](PRODUCT.md) owns audience and product principles; [feature specifications](docs/README.md) own behavior. Live synthetic captures ([dark](docs/assets/hero-dark.png) and [light](docs/assets/hero-light.png)) replace the retired pre-MVP AI mockups (`01-03*.png`), while the [workout-details visual reference](docs/design/mockups/workout-details/) remains preserved. The [execution record](docs/plans/mvp-execution.md) owns individual results and verification.

**Key Characteristics:**
- Compact weekly structure with a clear date rhythm.
- Orange reserved for primary actions, current selection and the current day.
- Flat surfaces distinguished by restrained borders and tonal changes.
- Equivalent light and dark themes with consistent semantic meaning.
- Familiar controls, explicit labels, and factual measurements.

## Colors

The palette combines orange with graphite or near-white neutral surfaces. Frontmatter records paired values; runtime custom properties in [global CSS](apps/web/app/globals.css) select the theme through `data-theme`.

### Primary

The `accent-dark` and `accent-light` tokens identify the same orange role. Use the existing `--accent`, `--accent-hover`, `--accent-soft` and `--accent-line` properties in application CSS. Keep a distinction between an orange action and a recorded training outcome.

### Neutral

Use `--bg`, `--sidebar`, `--surface`, `--surface-raised`, `--hover`, `--text`, `--muted`, `--faint` and `--line` according to their existing roles. Chart and sleep axis labels use the muted text token with at least 4.5 to 1 contrast against their surface. Keep the first date column opaque and fixed during horizontal chart table scrolling. Essential labels require readable contrast; faint styling is not a substitute for hierarchy.

### Semantic facts

Calendar cards use the Sea glass palette: completed workouts and imported activities use teal, partial sessions and events use apricot, planned workouts and goals use slate blue, notes use lavender, sleep uses periwinkle, and injury context uses rose. Skipped and rest cards stay neutral. Paired card fills and inks belong to [calendar card CSS](plugins/calendar/cards.css). Proposal review retains its shared `--fact-workout`, `--fact-race`, `--fact-goal` and `--fact-note` tokens: slate workouts with sport icons, amber races with flags, blue goals with targets, and olive notes with notebooks. Icons and words carry the same meaning so color is supplementary. Destructive buttons pair `--danger` with `--on-danger`; small orange text uses `--accent-ink`, which darkens in the light theme independently of orange button fills. Above-plan volume is not automatically a success state.

## Typography

Use the existing Inter/system sans-serif stack. Inter is a preference in the stack, not a bundled font asset; the platform fallback is expected when it is absent. Keep the same family for headings, measurements and controls.

The page heading is 34px, reducing to 29px on phones; section titles are 19px, and the body base is 14px. Calendar titles and key values use 12–13px; supporting summary labels use 11–12px. Prescription text uses 13px. Assess density at the actual viewport and preserve readable wrapping. Use stronger weight and position to distinguish primary recorded values from supporting planned values.

Weekly comparisons use tabular numerals. Units remain adjacent to their values, with missing values represented explicitly. Long workout names wrap in cards and detail views; truncated session previews retain an accessible full name.

## Layout

The desktop shell has a fixed 218px sidebar and 32px workspace padding. The sidebar reduces to 190px below 1250px. Use seven Calendar columns above 1000px and a date rail with vertical days on narrower screens. A contextual fact uses 11px secondary text on up to two lines, without a score or verdict. Omit empty facts. Keep Settings, other tools and the compact account row at the foot of the sidebar.

The phone shell uses a 56px sticky header with the brand, theme control and avatar. At widths through 760px and on short landscape phones the primary navigation stays at the bottom. Allow 56px plus the device safe area. When enlarged labels need more room, arrange the four links in two rows with the icons beside their labels. Keep navigation and Calendar controls at least 44px across on touch screens. Reserve the measured space below content and focused controls. Settings, tools and fact shortcuts live in the account popover. Keep dialogs and workout actions above navigation.

The workout inspector sits beside the calendar at wide widths and becomes a shared Radix modal Sheet at 1535px and below. Calendar detail dialogs become bottom sheets below 600px. Weekly headers use container queries so they respond to the available calendar width, including when the inspector is open.

The calendar heading keeps the title, seasonal year recap and primary **Add workout** action on one line. The desktop title is 29px. On phones the title scales down to 20px when space is tight. The trophy and plus keep their accessible labels and 44px touch targets. Below it, an opaque sticky band groups the week arrows and Today beside a bordered **Go to date** button. It opens an anchored month grid on desktop and a bottom sheet on phones. Desktop weekday labels align with the seven day columns, including beside the inspector. Each week has one date range with the year in its summary heading. That heading sticks below the controls until the following week takes its place. On narrow screens the metrics scroll with the week and the pinned row contains the date and disclosure. The phone app bar sits above the controls. Use the highlighted day and its existing workout cards for today's sessions. Keep recording actions inside workout details. A day chosen in the picker clears the toolbar and its week heading, receives focus, and carries an outline and a **Selected** label. Week arrows and Today keep focus on the toolbar. Phones use a day list with add controls in the 44px date rail. [Calendar layout](plugins/calendar/layout.css)

Desktop days reserve a compact, full-width dashed **+ Add** control after the final card. Its 36px minimum height stays in the layout while hidden: this deliberately adds space to populated days so revealing the control neither moves cards nor changes week height. Populated days reveal it on hover or focus within the day; empty days and touch devices keep creation discoverable without hover. Phones retain the always-visible date-rail action without reserving a second add row. Both entry points use the existing dated chooser and return focus/position when creation is cancelled. Date navigation positions the destination below its week heading once its range loads; Today also works within an already loaded week.

Keep related labels, values and actions close. Separate weeks and detail sections with space or a single restrained boundary. Preserve compact planning density while making essential text and phone actions usable. The recurring spacing values in the frontmatter are observed conventions, not an exhaustive enforced scale.

The Calendar header can host a compact notice between the heading and sticky date navigation. A notice scrolls with the heading and its action wraps on phones. The Garmin key reminder uses this space only when a saved expiry date needs attention. [Garmin reminder behavior](docs/features/garmin-import.md#personal-api-key-expiry-reminders)

## Elevation & Depth

Workspace surfaces and calendar cards are flat at rest. Tonal layers and borders establish their relationship. The existing broad shadow is reserved for dialogs and the overlay inspector; the exact paired values are recorded in the Impeccable sidecar. Focus indicators identify interaction, not decorative elevation.

## Shapes

The frontmatter is a compact role-based subset of existing values, not an exhaustive ban on other established sizes or radii. Calendar fact tints and sleep-stage colors remain defined in their linked feature stylesheet.

Calendar workout cards use 5px corners, fact cards and icon controls use 6px, and general buttons/fields use 7px. These compact proportions belong to this established application. Preserve them during refinement. Circular shapes identify the current day and avatar; a phone detail sheet uses rounded top corners.

## Components

### Buttons and inputs

Activity sources uses the same rows and setup dialog in Settings and welcome setup. Show **Your sources** first when present and align a single action with each provider name, status and short description. In **Manage**, put the connection status under the title and routine controls above **Disconnect** and **Disable**. In Settings, show **Open** with the provider name after **Done** in the footer. Use the primary style in **Manage** and an outline during setup so the connection form keeps its primary action. On phones use a bottom sheet with a scrollable body and reachable footer. The Settings back link and page title replace the tab strip on this screen.

On import pages, separate the connection label from the last recorded import. Use the shared [import summary](packages/ui/src/import-status.tsx) for available dates and results. Keep absent timestamps explicit and retain known zero counts. Use compact columns on desktop and wrap facts and actions on phones. Show specific recovery steps beside the affected import. Separate credential removal from routine sync controls with a divider and explain what stays.

Use the shared confirmation dialog before removing a saved connection or replacing an active upload token. Name the action and explain what will change. On phones, give both confirmation buttons at least 44px of height and let them wrap if needed.

Plugins follows the grouped rows of Activity sources in a column up to 920px wide. Keep **Create with agent** as a secondary outline action. Put search above the status and sport filters. Show the selected filters with pressed state and keep counts visible. Pair the route icon and name with a text status and subtle sport badges. Keep descriptions readable at 13–14px. Align the control to the right, moving it below the description on narrow screens. Reserve 44px touch targets on phones. Put version, activation and dependencies behind **Details**. Collapse **Core workspace** until a search matches a foundation or only Core remains. Keep **App status** below the catalog.

For Calendar, Season and Progress, use a short row of underlined page links above the plugin heading when more than one sibling is available. Settings opens a directory with **Plugins** directly below **Activity sources**. Omit the workspace tabs there. Put a return link above the heading on detail pages. On phones, Calendar keeps these links above its sticky date controls. Training has a second, sticky row of chart shortcuts. Keep all sections available while scrolling. Reload controls appear with errors when recovery is needed. Garmin pairs primary **Sync latest data** with secondary **Refresh date range**.

After a workout revision conflict, show the saved value alongside the draft and require an explicit choice for competing changes to the same field. Save recovery uses a secondary **Reload saved data** button within the form's error message, including inside dialogs. Keep it reachable with a 44px minimum height, disable it during the read, and show the reload result nearby. Preserve the draft and dialog while refreshing stored data; reserve **Try again** for the existing workspace-load error action.

A button is named for its gesture: **Add X** creates (**Create plan** for a plan), **Save X** confirms an edit with the name of what is edited and never says **Save changes**, **Link a workout** or **Link an activity** links, according to what is chosen, **Open X** shows an item or goes to another page, and **Edit** opens the editor of the item in view. A window keeps its title; only its buttons follow this.

Primary actions use orange with a contrasting dark foreground. Secondary actions use a neutral surface and border. Destructive actions must remain legible in both themes. Every icon-only action has an accessible name and a visible focus treatment. Phone calendar navigation, day creation, detail controls, logging actions, the **Your year** button, the plugin switches and the disclosure lines under App status have at least 44px hit areas; a switch keeps its look and extends its hit area beyond it. Inputs use the shared label, hint and error patterns from [UI primitives](packages/ui/src/primitives.tsx).

### Calendar cards

Use the same calendar layout and workout inspector in both connection states. Online, routine saves happen silently. Keep saved dates and device storage controls under **Offline details** in the Calendar footer. Show a notice near the title if saving fails. The saved view places a compact **You’re offline** banner between the title and date navigation. If reception drops mid-edit, keep the open form and its fields in place. Show a short connection notice inside the form and disable its save button until the workspace reconnects.

Workout cards present sport, title, status (except Planned), recorded results and supporting planned values, followed by a separate source footer. A subtle 2px inset edge supplements completed and partial status text. Recorded values use stronger weight with a small label above on desktop and an inline label on phones; phone values increase to 14px. A thin divider separates Garmin linked or Logged manually from the measurements and any cross-date label. Completed uses a check and teal; Partial uses a dashed circle and apricot; Skipped and Rest use distinct neutral icons and text; Planned, the usual state, shows no badge and is read from the **Planned** line and the accessible description. The Sea glass fills, readable secondary text and subtle tinted dividers follow both themes without changing the card structure. Garmin linked and Logged manually are separate from completion status. Same-day linked pairs share one card. Cross-date entries identify the performed or planned day. Essential state labels wrap, and accessible descriptions include states and measurements. Selection uses an orange outline while retaining the status fill; hover strengthens the semantic border. Completion and selection remain independent. The inspector uses a modal Sheet below 1536px, leaving the seven-column calendar readable; at larger widths it sits beside the calendar. Full details remain one action away. Empty days offer an identifiable creation control.

During a desktop drag, outline the hovered valid day in the accent color. Reserve the thin accent insertion line for placements that change the date or order, including the gap between two scheduled cards. Strike through an unavailable date and, on hover, show a dashed outline and a written reason. These cues use the same shapes in both themes.

### Weekly summary

The compact header stays attached to its week. Keep dates/This week, five icon/value metric groups and a separate 44px toggle. Target 44–48px where the available calendar width permits; wrap whole groups on smaller screens, preserving all metrics. Recorded values precede planned values. Explain labels, units, ordering and coverage through hover/focus tooltips and tap/click popovers. Use a small missing-data indicator beside affected values. On phones, opening the disclosure brings the metrics below the sticky controls and closing it returns to the visible day. The first disclosure shows eight flat metric cells, session counts and the comparison legend. A second “Show details” disclosure contains the comparison table, statuses, session links and one closed line, **Sleep, HRV and elevation coverage**, for the elevation, sleep and HRV coverage; it resets when the week closes. Warnings about possible duplicates remain visible. Follow [the training specification](docs/features/training-workspace.md).

Within an expanded week, Calendar and the Volume and climbing readout share **Summary** and **By sport** tabs. Keep recorded time before planned time. Use a common time scale for bars, wrap rows with explicit measurement labels on narrow screens and open a sport in the shared dialog. Return focus to the row on dismissal.

### Workout inspector and dialogs

Keep the common file strip near the workout overview and movement files beside their exercise. Use a still thumbnail for every image, a GIF label for animations and a document icon for PDFs. Show the filename and distinguish preparation from the workout log. The preview opens over the current view with explicit playback or page controls and zoom. Closing returns focus to the selected file.

Keep wide Calendar usable next to a single narrow inspector from 1536 CSS pixels. Present details in a centered overlay at 761–1535 and a bottom sheet below that range. Pair facts and next actions on the wider overlay. Stack them in a side panel or on a phone. Keep a compact identity row, visible focus, wrapping titles and tabular digits. Keep **More actions** (ellipsis) beside Close for each record, including strength drafts. Give secondary views a Back control and a Done action. Cancelling a nested edit returns focus to its trigger. Saving a workout edit, sport correction or link returns to the updated record without an extra Done action.

Lead with the numbers that inform this sport. Recorded measurements come first, followed by planned totals and the main target. Reserve the accent for selection and the primary action. Keep the full prescription, instructions, original units and parent plan accessible. Keep repeats grouped. Show elapsed ranges for a continuous timed power prescription and distinguish the session total from any individual target. Place available ride preparation tools before completion actions on a plan. Keep them secondary after recording. A preview includes a keyboard-accessible ordered segment list.

Reserve the measured height of the sticky action row and the phone safe area. Use targets at least 44px high. Keep **Complete as planned** distinct from **Log workout**. Emphasize logging unless the session is simple mobility or a trainer action leads. A skipped session gives priority to **Edit completion**. Offer **Edit completion** or **Edit log** to correct an outcome and **Save feedback** for the editable effort and personal note on performed workouts. Put receipts, errors and Undo directly above these actions. Separate personal feedback from read-only imported facts. Review unlinking consequences with **Keep linked** focused first.

Present strength as a list with one selected exercise. Pair its details with the list when there is room. On narrow surfaces open them within the row. Distinguish prescription, previous performance, staged and stored sets. A completed session can contain unlogged movements. Keep the active exercise, next set and review action reachable during logging. Dock a strength draft at the right edge from 1536px and keep the calendar visible. Protect the draft from accidental navigation. Preserve it during inspection, correction and return. Include the workout title in the log review.

Calendar and Activities share the recording summary, source and local start. Show inference near matching choices and UTC in **Source & time**. Give each plausible same-day plan a separate review action. Show replacement consequences before confirming. Keep secondary measurements and sport actions accessible. Zone bars retain durations, coverage and available ranges. Show shares only when supported by the data.

### Season workspace

Keep the existing sidebar, mobile navigation and Training plans / Races links. The plan title opens **Your plans** in a popover or phone bottom sheet. Keep switching separate from opening plan details. Put secondary tools under **Plan actions**.

Lead with the week number, dates, current phase and previous, Today and next controls. Show recorded and planned time, a thin progress bar when comparable, and session status in text. Place today’s workouts and the primary Calendar link on one raised row. Stack the link below the sessions on phones. Keep **Week workouts** and **Phases & targets** collapsed until requested. The expanded schedule uses seven columns where space allows and seven day buttons with the selected day’s list on a phone.

Use one **Training timeline** with an orange planned line, teal recorded bars and a fixed scale across pages. Align race dates and phase bands to the same axis. Highlight the selected column, mark the current week with a dot and make the entire column through the numeral one keyboard and pointer target. Leave gaps where data is missing. Provide selected dates and totals in text.

Races keeps its native selector, visible Season and Race card labels, dates, distinct plan and calendar links, an orange primary action and wrapping tabs. Four facts wrap to two columns on phones. Divide related panels with rules and stack them when they become too narrow. Keep the selected aid station above the course with the same route position after editing.

### Training plan review

Use compact, full-width plan rows for discovery, with bounded description previews and wrapping metadata. A shared dialog contains the complete plan: a distinct action toolbar, rendered Markdown at 14px/1.7 with a 70ch maximum measure, and flat week/day groups. Every week is a band with a **Week N** toggle and only the week holding today starts open. Week bands use the raised surface; dates occupy a small desktop rail and move above sessions on phones. Workout titles lead, factual summaries support, and Edit stays separate from inspection. Phone plan dialogs use a scrollable bottom sheet with a fixed title/close region and 44px controls. The existing workout Sheet can layer over a plan at every viewport; calendar inspector behavior remains responsive as before.

Use blue for build, orange for taper and teal for recovery. In the full season dates view and Season planner use a 30px band, a framed accent column for **Today** and a separate underline for the selected week. Place race pins at their dates with a visible priority, a short date on hover or focus and 44px targets. Stack nearby pins in up to three rows and keep the selected race visible. Offer every date and phase in an expandable list with full-size actions. Apply the same spacing to course pins and retain the station table.

Recent changes is a secondary header action. Use the shared `HistorySheet` also used by Agent Bridge, full width on phones, with a persistent title/close region and a scrolling flat list. Each entry leads with its action and item name, followed by timestamp and count. Details expand in place; Undo sits separately and requires confirmation. Undo errors stay below the fixed header while entries scroll. Each plugin supplies its final description; the shared panel does not infer a history limit. Controls keep 44px touch targets and use the paired surface, text and border tokens.

### Operational feedback

A recent verified local backup is a healthy supported state. Keep its off-server limitation visible as plain supporting text, without warning styling or an alert role. Use the existing status/warning treatment for failed, missing, stalled, overdue or unverified backups. [Hosted operations](docs/features/hosted-operations.md) owns these state definitions.

### Navigation and motion

Pair Lucide icons with visible labels for Calendar, Season, Progress and Assistant. Use the accent tint for the active destination, an underline for its selected page and `aria-current="page"` in each navigation landmark. Preserve the first Tab stop, **Skip to main content**, as an orange button with a dark label on focus. Waiting dots mark Settings and Plugins for pending plugin changes and Assistant for proposals. Expose status as a description so the link name stays stable. Give facts that lead elsewhere a separate focusable link. Respect reduced motion, including the 180ms weekly reveal.

## Do's and Don'ts

### Do

- Do preserve the paired themes and semantic color roles.
- Do prioritize legible dates, session names, recorded values and actions.
- Do verify desktop planning and phone review/logging with realistic synthetic data.
- Do use shared primitives for shared interaction patterns and plugin-local styles for feature-specific composition.
- Do distinguish missing measurements from zero and planned training from recorded facts.

### Don't

- Don't replace the compact calendar with decorative dashboard tiles.
- Don't use color alone to communicate completion, injury or missing data.
- Don't hide essential phone actions behind hover.
- Don't add arbitrary scores, unsupported capabilities or factual claims as decoration.
- Don't let a CSS override make a destructive action or focus indicator unreadable.

### Shared controls

Use Radix-backed shadcn source exported by `@athlete-panel/ui`. `packages/ui` owns control styles and `--ui-` semantic mappings; `data-theme` remains the theme switch. Use shared Dialog/AlertDialog/Sheet for modal interaction, Native Select and native date fields for those form behaviors, and one shared Tooltip provider. Preserve the orange/graphite palette, compact spacing and restrained dividers. Plugin CSS owns domain layout, prescriptions and charts. Do not add global button/input styles that override shared components. See [shared UI](docs/features/shared-ui.md).

Keep tab labels and their selected state visible without scrolling the tab list. Only the line variant draws a separate indicator. Workspace tabs use the active border. On narrow screens, the four race nutrition phases use two rows with at least 44px per touch target. Stack the phases when enlarged text would split individual words.

### Markdown content

Supported narrative fields use shared read-only Markdown typography at 14px/1.7 and a 70ch maximum measure. Content headings stay below page/dialog and field headings, with restrained 16/15/14px sizes. Lists retain visible markers, links use underlined accent ink with focus rings, and quotes use a thin divider. Code and tables scroll within their own keyboard-focusable regions. Footnotes and disabled task-list checkboxes remain legible in both themes. Plugin prose selectors target their own direct children so they do not override shared Markdown.

Editors retain the existing textarea and Save actions with a “Markdown supported” hint; no toolbar or preview button is added. Compact clickable cards show plain-text excerpts. Full descriptions and additional injury notes remain separate readable sections. [Training behavior](docs/features/training-workspace.md#markdown-descriptions-and-notes) owns field scope, storage and safety rules.

Markdown that cannot be processed safely falls back to the source in the same typography, with preserved line breaks and wrapping long text. Keep surrounding edit/delete actions available; do not replace the page with an error or show the source as an unwrapped code block.

### Assistant access and proposal review

Show **Full coaching**, **Analyse** and **Plan** as radio choices. Select Full coaching initially. Keep **Access duration** visible and group optional workout dates, injury dates, recordings, files and races under **Access boundaries**. Pair these controls with the server preview on desktop. On phones keep the action row visible and let **Review access** jump to the summary. Use 44px disclosure targets. Block confirmation while the selection is invalid or the preview is stale.

Use the same order for history, proposals and expiry on the approval, receipt and **Connected agents**. Make notes, files, individual heart rate, exact GPS and future access visible when shared. Group detailed capabilities under one disclosure. Show the role for active connections. **Renew** extends expiry only. For a role change, disconnect and pair again. Inactive rows show only identity, status, expiry and reconnection guidance. Keep **Edit workout dates** under **Access details** with a preview and an explicit save. Cancel restores the saved selection.

After approval, the receipt leads with the saved assistant name and moves keyboard focus to the confirmation heading. History, proposal dates and access expiry have separate rows. Expiry uses a named month and the athlete’s time zone. Place the instruction to return to the original AI conversation or terminal beside the permissions on desktop and before them on a phone. When pairing closes, update that instruction in place so the owner can check whether the command saved the credential. Keep shared data details expandable and link directly to **Connected agents**.

Proposal review leads with the full agent-provided summary, visible without a disclosure on desktop and phones, alongside the dates and application deadline. A persistent title/close region and approval footer frame scrolling content on desktop and phones. Rows show a tinted type/icon, readable title, date and facts, then a separate action and disclosure control. Long proposals disclose months, then weeks and exact records; small proposals keep direct week access. Group summaries include type counts and explicit deletion counts. Month rows use restrained dividers; week bands reuse the raised surface. New/deleted items show one value column; updates show before/after values. For up to five edits, preview a short before → after difference and count any remaining fields. Opening a row shows every changed field and gives access to complete technical records. Existing calendar changes use a separate context section with past-tense actions and “When the agent read it” / “Now” columns. Search and type/action filters only affect visibility; the Apply button names the full change count and the footer counts hidden edits and offers Show all. Completion shows the saved types with calendar and whole-proposal undo actions. Disclosure controls retain visible focus and 44px touch areas, and closing returns focus to the invoking Review button.


Recorded sport corrections keep the current and proposed sport together, with the date, completion state, plan, measured result and source visible in the row. Show a withheld reason as private and unchanged. Use disclosures for intervals and preserved details. Count logical actions across the whole proposal even when two rows refer to one workout. Label sport subtotals with the set they cover.

### Agent workspace density

The owner selected [Quick scan V1+](docs/design/mockups/proposal-review/v1-plus.html) for the review refinements. Keep the overview short. Show the change count and week count together, with actions on the rows and training totals in each week. Show both duration and distance in workout edits. A change of sport pairs Current and Proposed with separate distances. Expanded strength sessions keep the exercise, sets × reps or time, and load columns readable together. Keep the complete field comparison and technical records available.

Use the [Quick scan layout](docs/design/mockups/proposal-review/index.html) in the overview for one short, dated week and within each affected week for multi-week proposals. Keep the summary and planned totals visible on desktop and phones. Omit the chart and its control for single-day proposals. For proposals spanning multiple days, keep **Daily chart** closed by default and let users open each week’s chart independently. Keep a common scale across weeks. Start all weeks collapsed for multi-week proposals on desktop and phones. Show the planned duration comparison in closed week headings and the change in time for open weeks with complete data. Place slate current bars before orange proposed bars, label the series and expose day values on focus or tap. Use a single raised band for weekly totals. Align dates, type icons, titles, differences and actions in columns, moving the date and comparison under the title on a phone. Keep the final approval count visible during filtering and expansion. [Proposal review](docs/features/agent-training.md#proposal-review-presentation) defines the grouping and coverage rules.

The agent page uses two tabs, Proposals and Connected agents, with Change history in a secondary header action opening a right-side Sheet (full-width on phones). Keep one Connect action in the orange primary style in every workspace state, place header actions below the phone title, and keep the tabs on one row without vertical scrolling. Setup instructions belong in the connect dialog; the privacy explanation belongs in About shared data.

Proposal rows start with affected dates, a short title, change count and submission time. Keep the full summary in review. Group earlier linked revisions under a disclosure, show the selection scope beside the checkbox and list each target in the rejection confirmation. Expired, superseded and past proposals start collapsed. Connected-agent rows lead with name and access status, then capability/expiry and inline Access details. Show a Private notes shared label when applicable. Active access leads; inactive connections and past proposals start collapsed. Use 14px row titles, supporting text of at least 12px, paired theme tokens, compact desktop buttons and 44px phone touch targets.

Review keeps the title and approval controls fixed around scrolling content. Up to 20 edits start with expanded weeks; larger proposals start collapsed and mount rows on expansion, retaining the existing month grouping threshold. Active search/type/action filters open matching months and weeks only when at most 200 changes match. Broader results retain collapsed groups and lazy row rendering; clearing filters restores the initial grouping. Context-change warnings stay visible while their record list starts collapsed. For ready ordinary edits, use a single **Apply 1 change** or **Apply all N changes** beside **Reject proposal** and **Review later**. Keep extra acknowledgements for changed context, destructive actions and specialized reviews. Keep errors and retry beside the actions. Offer **View changes** on the ordinary receipt to reopen all reviewed edits.

## Assistant consent and athlete reports

Use three labeled radio rows with a short description, a live summary and optional disclosures for access details. Keep destructive confirmation beside the named record in proposal review. Workout feedback uses wrapping, toggleable text buttons with a pressed state. Injury status always has a text label and date.

Coaching preferences use one radio group per decision with the existing form spacing, a full text label and a visible save acknowledgement.

Decision summaries use labeled text in proposal review and dated disclosures in Coaching history. Show visibility and undo state in words. Keep the link to the original proposal beside the visibility action.

### Training equipment

Use the Coaching form's save acknowledgement and draft guard. Each location has a text summary, a visible default label and an expandable editor. Keep quantity beside per-item weight where space allows. Label every weight with its unit and let fields wrap on a phone. Icons supplement text.

In workout forms, show the selected location above Exercises. Put per-item input beside quantity and expose the calculated external total as text. Display actionable availability messages beside the exercise and in the proposal summary. Keep save and apply available for an intentional exception. Logging separates prescriptions from editable results.

Describe equipment access in the role’s detailed summary. Describe read and proposal access separately using the current role. Show location names, item quantities and general or local preferences in the review, with availability warnings visible before expansion.
