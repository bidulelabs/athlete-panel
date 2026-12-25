import {
  historicalScope,
  includesAgentDate,
  publishedFields,
  raceImportLimits,
  raceImportProjectionSchema,
  isRouteImport,
  garminRetrieval,
  resultDesignationSchema,
  type EntityChange,
  type GrantScope,
  type RaceImportRow,
  type ImportChoice,
  type ImportProjection,
  type ImportView,
  type HistoryScope,
  type MatchRow,
  type RaceLinkCommand,
  type RaceHistoryRow,
  type RaceResultSummary,
  type RaceReview,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { AppError, assert } from '../../packages/host/src/errors';
import { loadWorkspace } from '../../instance/services';
import { createPastRace } from '../training/public/server';
import {
  resultSummary,
  resultDiscrepancies,
  attributedChanges,
  currentEvidence,
  sourceProblem,
  todayInTimeZone,
} from '../training/public/shared';
import { inspectPastRaces } from './past-races';
import { matchingIdentity } from './past-race-matches';
import { readRaceHistory } from './race-history';
import { simulateRaceResult } from './agent-results';
import { matchCandidates } from './match-candidates';
import { permittedRaceIds, simulateSelectedLinks } from './race-links';

type Context = {
  grantId: string;
  access: GrantScope;
  owner: boolean;
  seed: string;
  frozenAt: string;
  original?: string;
};
const hash = (value: unknown) => digest(canonical(value));
const { matching: windowSize, downloads: downloadLimit } = raceImportLimits;

// A server-issued namespace, independent of user-supplied UUIDs. Review and
// Apply reconstruct the same entities, even if other rows are deselected.
function ids(seed: string, ref: string) {
  return (kind: string) => {
    const h = hash([seed, ref, kind]);
    return [
      h.slice(0, 8),
      h.slice(8, 12),
      '4' + h.slice(13, 16),
      '8' + h.slice(17, 20),
      h.slice(20, 32),
    ].join('-');
  };
}
function authorized(access: GrantScope, rows: RaceImportRow[]) {
  const history = historicalScope(access);
  const scope = history?.raceHistory;
  const matches = history?.raceMatching;
  const results = scope?.raceResults;
  const activities = history?.categories.includes('activities');
  assert(
    history && scope?.read && !('version' in access && access.planning?.logOnly),
    'forbidden',
    'Share Race history for this import.',
    403,
  );
  for (const { raceId, create, link, result } of rows) {
    assert(
      scope.raceIds === 'all' || (raceId && scope.raceIds.includes(raceId)),
      'forbidden',
      'Use only selected races.',
      403,
    );
    if (create)
      assert(
        scope.raceIds === 'all' &&
          scope.managePastRaces &&
          includesAgentDate(scope.managePastRaces, create.date) &&
          includesAgentDate(scope, create.date) &&
          includesAgentDate(history, create.date) &&
          (!create.activityId || activities),
        'forbidden',
        'Check creation dates and recording access.',
        403,
      );
    if (link)
      assert(
        activities &&
          matches?.propose &&
          (matches.raceIds === 'all' || (raceId && matches.raceIds.includes(raceId))) &&
          (!isRouteImport(link.route) || matches.importRoutes),
        'forbidden',
        'Check recording, selected races and track import permissions.',
        403,
      );
    if (result)
      assert(
        results?.structured &&
          results.propose &&
          (results.published ||
            (result.source === 'owner' &&
              !Object.keys(result.values).some((key) => Object.hasOwn(publishedFields, key)))),
        'forbidden',
        'Check structured results and published source permissions.',
        403,
      );
  }
  return history;
}

async function evidence(
  tx: Transaction,
  history: HistoryScope,
  rows: RaceImportRow[],
  grantId: string,
) {
  const raceIds = rows.flatMap((r) => (r.raceId ? [r.raceId] : []));
  const races = new Map<string, RaceHistoryRow>();
  for (let i = 0; i < raceIds.length; i += 50) {
    const read = await readRaceHistory(
      tx,
      { raceIds: raceIds.slice(i, i + 50), limit: 50 },
      history,
      grantId,
    );
    for (const race of read.rows) races.set(race.id, race);
  }
  assert(
    races.size === raceIds.length,
    'forbidden',
    'Use only races in the shared history period.',
    403,
  );
  const required = rows.flatMap((r) => (r.raceId && r.link ? [r.raceId] : []));
  const permitted = required.length ? await permittedRaceIds(tx, history) : [];
  const starts = new Set<number>();
  for (const id of required) {
    const index = permitted.indexOf(id);
    assert(index >= 0, 'forbidden', 'Use a shared race for each link.', 403);
    starts.add(index - (index % windowSize));
  }
  const matches = new Map<string, MatchRow>();
  const windows: ImportProjection['windows'] = [];
  // All windows include skipped members and are read before any mutation.
  for (const start of [...starts].sort((a, b) => a - b)) {
    const { rows: batch } = await matchCandidates(
      tx,
      { raceIds: permitted.slice(start, start + windowSize) },
      history,
    );
    windows.push({
      batch: start / windowSize + 1,
      size: batch.length,
      digest: hash({ grantId, matches: batch.map((r) => r.matchDigest) }),
    });
    for (const match of batch) matches.set(match.raceId, match);
  }
  return { races, matches, windows };
}

function flag(view: ImportView, reason: string, blocked = false) {
  view.reasons.push(reason);
  if (view.identity !== 'blocked') view.identity = blocked ? 'blocked' : 'confirm';
}
function inspectLink(view: ImportView, match: MatchRow) {
  const link = view.request.link!;
  const { recording, route, activityId, hasCourse, expectedLinkRevision } = match;
  view.recording = { recording, route, activityId, hasCourse, expectedLinkRevision };
  const candidate = match.candidates.find((c) => c.id === link.activityId);
  if (!candidate || candidate.conflict || (!activityId && recording)) {
    flag(
      view,
      'Recording unavailable or already used. Resolve the match in Races or request another recording.',
      true,
    );
    return;
  }
  view.candidate = candidate;
  view.watchSeconds = candidate.durationSeconds;
  const same = activityId === candidate.id;
  if (!same && (match.ambiguous || match.candidates[0]?.id !== candidate.id))
    flag(
      view,
      'Several possibilities or weak evidence. Check the recording and course before linking.',
    );
  if (!same && (recording || route))
    flag(view, 'Replacing this recording detaches its current track and measurements.');
  if (link.route === 'keep' && (!same || !route))
    flag(view, 'Only the current recording can keep its own route.', true);
  if (isRouteImport(link.route)) {
    const gps = garminRetrieval(link.route, candidate);
    if (
      candidate.provider === 'garmin'
        ? candidate.garminGps?.action === link.route
        : link.route === 'provider' && candidate.routeAvailable
    ) {
      view.track = gps === 'download' || gps === 'attempt' ? gps : 'local';
      if (route)
        flag(
          view,
          'This choice replaces a saved track. Clear the track option to keep the original on this recording.',
        );
      if (gps === 'attempt')
        flag(view, 'GPS is unknown. Approving a track requests the Garmin original.');
    } else {
      view.track = 'unavailable';
      flag(
        view,
        'GPS is unavailable. Confirm this recording to link without a track, or check the provider and refresh.',
      );
    }
  } else if (same && route) view.track = 'existing';
  if (!same || !expectedLinkRevision || isRouteImport(link.route)) view.operations.push('link');
}

function inspectResult(view: ImportView, baseline: RaceResultSummary, review?: RaceReview) {
  const { source, values } = view.request.result!;
  view.current = baseline;
  const published = source !== 'owner' ? source : undefined;
  const external = currentEvidence(review).filter((e) => e.source !== 'owner');
  view.changed = attributedChanges(review, values, published);
  view.conflicts = view.changed.filter((k) => review?.[k] != null);
  if (view.changed.length) view.operations.push('result');
  if (view.conflicts.length) flag(view, 'Choose which saved facts and sources to keep.');
  if (
    view.conflicts.some((k) => external.some((e) => e.values[k] !== undefined)) &&
    !baseline.evidence
  )
    flag(view, 'The saved source is withheld. Ask the owner to check it first.', true);
}

async function inspectRows(tx: Transaction, rows: RaceImportRow[], ctx: Context) {
  const { grantId, access } = ctx;
  const history = authorized(access, rows);
  const { races, matches, windows } = await evidence(tx, history, rows, grantId);
  const state = await loadWorkspace(tx, undefined, {
    records: 'linked',
    activityDates: [...new Set(rows.map((r) => r.create?.date ?? races.get(r.raceId!)!.date))],
  });
  const views: ImportView[] = [];
  const stamps: unknown[] = [];
  // The selected version also protects stored plans, courses and reviews
  // when the result is an update with an existing frozen plan. Keep these
  // owner-only revisions out of the agent's read and status projections.
  const ownerChecks: unknown[] = [];
  if (ctx.owner && races.size) {
    const courses = await tx<
      { race_id: string; revision: number }[]
    >`select race_id,revision from race_analysis.courses where race_id=any(${[...races.keys()]}::uuid[]) order by race_id`;
    const revisions = (records: { id: string; eventId: string; revision: number }[]) =>
      records
        .filter((r) => races.has(r.eventId))
        .map((r) => [r.id, r.revision])
        .sort();
    ownerChecks.push(
      courses,
      revisions(state.racePlans),
      revisions(state.raceLinks),
      revisions(state.raceReviews),
    );
  }
  const today = todayInTimeZone(state.profile?.timezone);
  for (const request of rows) {
    const { create, link, result, ref } = request;
    const raceId = request.raceId ?? ids(ctx.seed, ref)('event');
    const saved = races.get(raceId);
    const { date, title } = create ?? saved!;
    const view: ImportView = {
      request,
      date,
      title,
      group: create ? 'new' : 'matched',
      operations: [],
      dependencies: [],
      identity: 'clear',
      track: 'none',
      changed: [],
      conflicts: [],
      reasons: [],
      decision: 'selected',
    };
    let match = matches.get(raceId);
    let issue: string | undefined;
    if (create) {
      const {
        rows: [check],
        windows: permissions,
      } = await inspectPastRaces(tx, { rows: [create] }, { access, grantId });
      assert(
        permissions.create && create.date <= permissions.create.to,
        'forbidden',
        'Check the approved creation dates.',
        403,
      );
      stamps.push(check);
      view.reasons.push(...check!.reasons);
      if (check!.disposition === 'blocked' || check!.disposition === 'existing')
        flag(view, 'Correct this source or use the existing race before importing.', true);
      else if (check!.disposition === 'ambiguous')
        flag(view, 'Confirm that this is a distinct start and course.');
      if (ctx.owner) {
        // Only owner operations check identities outside the grant. These
        // details never enter an agent projection, digest or status probe.
        const {
          rows: [full],
        } = await inspectPastRaces(tx, { rows: [create] });
        if (full!.disposition === 'existing' || full!.disposition === 'blocked')
          flag(
            view,
            'Possible duplicate in Race history. Reuse the saved race or correct the source.',
            true,
          );
        else if (full!.disposition === 'ambiguous' && check!.disposition !== 'ambiguous')
          flag(view, 'Check for another start or course in Race history.');
        ownerChecks.push(full!.contextDigest);
      }
      for (const other of rows) {
        if (other === request || !other.create || other.skip) continue;
        if (matchingIdentity(create, other.create)) {
          if (rows.indexOf(other) < rows.indexOf(request))
            flag(view, 'Repeated source in this list. Use the first row.', true);
        } else if (other.create.date === date)
          flag(view, 'Another start shares this date. Check the courses.');
      }
      view.operations.push('create');
      if (link || result)
        view.dependencies.push('Excluding this creation excludes all its changes.');
      if (link && view.identity !== 'blocked') {
        if (create.activityId && create.activityId !== link.activityId)
          flag(view, 'The source and selected recording differ. Verify the activity.');
        const created = createPastRace(state, create, raceId);
        const event = created.state.events.find((e) => e.id === raceId)!;
        match = (await matchCandidates(tx, { raceIds: [raceId] }, history, [event])).rows[0];
        matches.set(raceId, match!);
      }
    }
    if (link && match) {
      inspectLink(view, match);
      if (result)
        view.dependencies.push(
          'The result uses the selected recording. Excluding the link excludes this result.',
        );
      if (rows.some((r) => r !== request && !r.skip && r.link?.activityId === link.activityId))
        flag(view, 'Choose just one race for this recording.');
    }
    if (result) {
      const baseline = create
        ? resultSummary(undefined, !!history.raceHistory?.raceResults?.published)
        : saved?.result;
      if (!baseline || (!create && !baseline.contextDigest))
        flag(view, 'Check the saved race date and review first.', true);
      else {
        const review = state.raceReviews.find((r) => r.eventId === raceId);
        inspectResult(view, baseline, review);
        if (!link && history.categories.includes('activities'))
          view.watchSeconds = saved?.recording?.durationSeconds ?? null;
        if (result.source !== 'owner') {
          const { checkedOn: _, ...designation } = result.source;
          const event = create
            ? { ...create, kind: 'race' as const, pastRace: create }
            : state.events.find((e) => e.id === raceId)!;
          issue =
            sourceProblem(
              event,
              create ? designation : baseline.designation,
              result.source,
              today,
            ) ?? undefined;
          if (issue) flag(view, issue, true);
          else if (create) {
            view.designatesSource = true;
            flag(view, 'Confirm this runner, edition and source for the new event.');
          }
        }
      }
    }
    if (request.skip) {
      view.group = 'skipped';
      view.decision = 'skipped';
    } else if (view.identity !== 'clear') {
      view.group = 'attention';
      view.decision = 'unresolved';
    } else if (!view.operations.length) {
      view.group = 'unchanged';
      view.decision = 'unchanged';
    }
    stamps.push([saved?.result?.contextDigest, link && match?.matchDigest]);
    views.push(view);
  }
  const scoped = hash({ grantId, history, windows, views, stamps });
  const contextDigest = ctx.owner ? hash({ scoped, ownerChecks }) : scoped;
  return { views, state, windows, matches, contextDigest, scoped };
}

function chooseLink(
  view: ImportView,
  match: MatchRow,
  choice: ImportChoice,
  raceId: string,
): RaceLinkCommand | undefined {
  const { activityId, route } = view.request.link!;
  const same = match.activityId === activityId;
  const keep = !!(same && match.route);
  const selected = choice.includeTrack ? route : keep ? 'keep' : 'none';
  if (same && match.expectedLinkRevision && !isRouteImport(selected)) return;
  assert(
    !choice.includeTrack || (isRouteImport(route) && view.track !== 'unavailable'),
    'no_route',
    'Clear the track option and preview again.',
    409,
  );
  return {
    action: 'raceLink.set',
    raceId,
    expectedRaceRevision: match.expectedRaceRevision,
    expectedLinkRevision: match.expectedLinkRevision,
    matchDigest: match.matchDigest,
    operation: match.recording || match.route ? 'relink' : 'link',
    activityId,
    expectedActivityRevision: view.candidate!.revision,
    route: selected,
  };
}

async function simulateRow(
  tx: Transaction,
  view: ImportView,
  choice: ImportChoice,
  state: WorkspaceState,
  match: MatchRow | undefined,
  ctx: Context,
) {
  const { grantId, access } = ctx;
  const { create, link, result, ref } = view.request;
  const id = ids(ctx.seed, ref);
  const raceId = view.request.raceId ?? id('event');
  const changes: EntityChange[] = [];
  const links: RaceLinkCommand[] = [];
  const retained = choice.keepFields;
  assert(
    retained.every((k) => view.changed.includes(k)),
    'invalid_selection',
    'Choose only proposed result fields.',
    400,
  );
  assert(
    choice.replaceFields.every((k) => view.conflicts.includes(k) && !retained.includes(k)) &&
      view.conflicts.every((k) => retained.includes(k) || choice.replaceFields.includes(k)),
    'confirmation_required',
    'Choose Keep saved or Use proposed for each conflicting field.',
    409,
  );
  const fields = view.changed.filter((k) => !retained.includes(k));
  assert(
    !fields.length || choice.confirmFacts,
    'confirmation_required',
    'Review and confirm the selected result facts.',
    409,
  );
  if (create) {
    const source = fields.length && result?.source !== 'owner' ? result?.source : undefined;
    const designation = source
      ? resultDesignationSchema.parse({
          eventName: source.eventName,
          date: source.date,
          editionRef: source.editionRef,
          runnerRef: source.runnerRef,
          variant: source.variant,
          provider: source.provider,
          url: source.url,
          kind: source.kind,
        })
      : undefined;
    const created = createPastRace(state, create, raceId, designation);
    changes.push(...created.changes);
    state = created.state;
    if (!designation) delete view.designatesSource;
  }
  if (link && match) {
    const command = chooseLink(view, match, choice, raceId);
    if (command) {
      const linked = await simulateSelectedLinks(
        tx,
        [command],
        { rows: [match], state },
        [],
        false,
        false,
        { link: id('link'), asset: id('asset') },
      );
      state = linked.state;
      changes.push(...linked.changes);
      links.push(command);
    }
    if (!choice.includeTrack)
      view.track = match.route && link.activityId === match.activityId ? 'existing' : 'none';
  }
  if (result && fields.length) {
    const values = Object.fromEntries(fields.map((k) => [k, result.values[k]]));
    const saved = state.raceReviews.find((r) => r.eventId === raceId);
    const external = currentEvidence(saved).filter((e) => e.source !== 'owner');
    const replacements = fields.filter(
      (k) =>
        saved?.[k] != null &&
        (result.source !== 'owner' || external.some((e) => e.values[k] !== undefined)),
    );
    const baseline = view.current!;
    const stamp = baseline.contextDigest ?? hash([ref, view.date]);
    const simulated = await simulateRaceResult(
      tx,
      grantId,
      access,
      {
        action: 'raceResult.patch',
        raceId,
        source: result.source,
        values,
        ...(replacements.length && { replaceFields: replacements }),
      },
      stamp,
      [],
      {
        state,
        row: { date: view.date, result: { ...baseline, contextDigest: stamp } },
        reviewId: id('review'),
        frozenAt: ctx.frozenAt,
        fuelingId: (i) => id('fueling' + i),
      },
    );
    state = simulated.state;
    changes.push(...simulated.changes);
    view.resultValues = values;
    if (simulated.resultPreview.discrepancies)
      view.discrepancies = simulated.resultPreview.discrepancies;
  } else if (view.current?.discrepancies) {
    // All proposed facts were declined, but another operation remains.
    view.discrepancies = view.current.discrepancies;
  }
  view.operations = changes.map((change) =>
    change.entity === 'event' ? 'create' : change.entity === 'raceLink' ? 'link' : 'result',
  );
  return { state, changes, links };
}

export async function simulateRaceImport(
  tx: Transaction,
  rows: RaceImportRow[],
  ctx: Context,
  selection?: ImportChoice[],
) {
  const checked = await inspectRows(tx, rows, ctx);
  const { windows, views, contextDigest } = checked;
  const requested = new Map(selection?.map((c) => [c.ref, c]));
  assert(
    !selection || requested.size === rows.filter((r) => requested.has(r.ref)).length,
    'invalid_selection',
    'Choose rows in this proposal.',
    400,
  );
  const starts = views.filter(
    (v) => !v.request.skip && (v.track === 'attempt' || v.track === 'download'),
  );
  assert(
    ctx.owner || starts.length <= downloadLimit,
    'import_too_large',
    'Request at most 20 Garmin downloads in one import. No changes were made.',
    400,
  );
  const changes: EntityChange[] = [];
  const links: RaceLinkCommand[] = [];
  let state = checked.state;
  const counts = { selected: 0, creations: 0, links: 0, downloads: 0, results: 0 };
  for (const view of views) {
    // Warnings derive from already-bound fields. Adding one must not
    // change the evidence digest or reveal a withheld published count.
    if (view.current?.discrepancies)
      view.discrepancies = resultDiscrepancies({ ...view.current, ...view.request.result?.values });
    const { ref, raceId } = view.request;
    const ready = view.group === 'new' || view.group === 'matched';
    const chosen = selection
      ? requested.get(ref)
      : ready
        ? {
            ref,
            confirmIdentity: false,
            confirmFacts: true,
            includeTrack: ['attempt', 'local', 'download'].includes(view.track),
            keepFields: [],
            replaceFields: [],
          }
        : undefined;
    if (!chosen) {
      if (ready) view.decision = 'skipped';
      continue;
    }
    assert(
      view.identity !== 'blocked' &&
        (ready || (view.group === 'attention' && chosen.confirmIdentity)),
      'invalid_selection',
      view.title + ' · Review the identity and resolve this row first.',
      409,
    );
    try {
      const simulated = await simulateRow(
        tx,
        view,
        chosen,
        state,
        checked.matches.get(raceId ?? ids(ctx.seed, ref)('event')),
        ctx,
      );
      assert(
        simulated.changes.length,
        'unchanged_result',
        'Exclude this row or select a change.',
        409,
      );
      state = simulated.state;
      changes.push(...simulated.changes);
      links.push(...simulated.links);
      if (selection) view.chosen = chosen;
      view.decision = 'selected';
      counts.selected++;
      counts.creations += Number(view.operations.includes('create'));
      counts.links += simulated.links.length;
      counts.downloads += Number(view.track === 'attempt' || view.track === 'download');
      counts.results += Number(view.operations.includes('result'));
    } catch (error) {
      if (!(error instanceof AppError) && !(error instanceof Error && error.name === 'DomainError'))
        throw error;
      if (selection)
        throw new AppError(
          error instanceof AppError ? error.code : 'invalid_selection',
          view.title +
            ' · ' +
            error.message +
            ' Refresh, correct or exclude this row and preview again.',
          409,
        );
      flag(
        view,
        'This row needs correction. Check the recording, source and saved facts before importing.',
        true,
      );
      view.decision = 'unresolved';
      view.group = 'attention';
    }
  }
  assert(
    counts.downloads <= downloadLimit,
    'import_too_large',
    'Choose at most 20 downloads before previewing.',
    400,
  );
  const projection = raceImportProjectionSchema.parse({
    contextDigest,
    windows,
    rows: views,
    counts,
    refreshed: !!ctx.original && ctx.original !== checked.scoped,
    ...(selection && {
      version: hash({
        original: ctx.original,
        seed: ctx.seed,
        contextDigest,
        selection,
        changes,
        links,
      }),
    }),
  });
  return { projection, changes, links };
}
