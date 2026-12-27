import { runHistoryCli } from './agent-history';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import {
  planningWindowSchema,
  agentAccessStatusSchema,
  includesAgentDate,
  workoutProposalDates,
  outcomeQuerySchema,
  weeklyReviewQuerySchema,
  fuelingQuerySchema,
  workoutFileLimit,
  workoutFileTypes,
  libraryRevisionSchema,
  agentConnectionStartedSchema,
  describeAgentAccess,
  agentConnectionStatusSchema,
  dateSchema,
  historicalScope,
  isRaceMatchBatch,
  planningScope,
  type RequestedWorkoutLog,
} from '../../packages/contracts/src';
import { agentSourceInfoSchema } from '../../packages/contracts/src/agent-source-info';

const configSchema = z.object({
  url: z.string(),
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  grantId: z.uuid().optional(),
  expiresAt: z.string().optional(),
});
type AgentConfig = z.infer<typeof configSchema>;

// Set only in the downloadable build. The checkout CLI retains its existing default profile.
declare const ATHLETE_PANEL_AGENT_RELEASE: string;
const release =
  typeof ATHLETE_PANEL_AGENT_RELEASE === 'string' ? ATHLETE_PANEL_AGENT_RELEASE : null;
const command = release ? 'node athlete-panel.mjs --url <origin>' : 'pnpm agent';

export function instanceOrigin(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error('Use a valid Athlete Panel URL, such as http://127.0.0.1:3000.');
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/')
    throw new Error('Use the instance origin without credentials, a path, query, or fragment.');
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  ) {
    throw new Error('Remote agent access requires HTTPS. HTTP is allowed only on loopback.');
  }
  return url.origin;
}

export async function savePrivateFile(file: string, contents: string) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(file), `.athlete-panel-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function readConfig(file: string): Promise<AgentConfig | null> {
  try {
    // Node reports 0o666 or 0o444 for every file on Windows, where access is governed by ACLs.
    const { mode } = await stat(file);
    if (process.platform !== 'win32' && mode & 0o077)
      throw new Error(
        'Agent configuration must be private. Restrict its permissions to your account before continuing (chmod 600).',
      );
    const config = configSchema.parse(JSON.parse(await readFile(file, 'utf8')));
    return { ...config, url: instanceOrigin(config.url) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      // eslint-disable-next-line preserve-caught-error -- Parser errors may contain stored credentials.
      throw new Error(
        `The saved agent configuration is invalid. Remove it and run ${command} connect again.`,
      );
    throw error;
  }
}

class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

// A proxy can omit Content-Length or report the compressed transfer length.
async function readLibraryBytes(response: Response) {
  const reader = response.body?.getReader();
  if (!reader || !workoutFileTypes.some((type) => type === response.headers.get('content-type')))
    throw new Error('Invalid library download.');
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > workoutFileLimit) {
      await reader.cancel();
      throw new Error('Library download exceeds 20 MiB.');
    }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks);
  if (
    !size ||
    createHash('sha256').update(bytes).digest('hex') !== response.headers.get('x-file-sha256')
  )
    throw new Error('Incomplete library download.');
  return bytes;
}

async function request(
  origin: string,
  path: string,
  options: { token?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<unknown> {
  let response: Response;
  try {
    const timeout = AbortSignal.timeout(
      path.startsWith('history-') || path.startsWith('propose') || path.startsWith('file-')
        ? 60_000
        : 10_000,
    );
    response = await fetch(`${origin}/api/agent/${path}`, {
      method: options.body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      headers: {
        ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body:
        options.body instanceof FormData
          ? options.body
          : options.body === undefined
            ? undefined
            : JSON.stringify(options.body),
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
  } catch {
    if (options.signal?.aborted) throw new Error('Connection cancelled.');
    throw new RequestError(
      `Cannot reach Athlete Panel at ${origin}. Check that it is running, then retry.`,
      0,
    );
  }
  if (response.ok && path === 'file-download') return readLibraryBytes(response);
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (body?.error?.code === 'invalid_grant')
      throw new RequestError(
        `Agent access expired or was disconnected. Run ${command} connect to approve fresh access.`,
        response.status,
        'invalid_grant',
      );
    const issues: { path: (string | number)[]; message: string }[] = [
      'validation',
      'zwift_incompatible',
    ].includes(body?.error?.code)
      ? body.error.details
      : [];
    throw new RequestError(
      [
        body?.error?.message ?? `Athlete Panel returned HTTP ${response.status}.`,
        ...issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`),
      ].join('\n'),
      response.status,
      body?.error?.code,
    );
  }
  return body;
}

async function openBrowser(url: string) {
  const command =
    process.platform === 'darwin'
      ? 'open'
      : process.platform === 'win32'
        ? 'rundll32.exe'
        : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  await new Promise<void>((resolve) => {
    const child = spawn(command, args, { shell: false, detached: true, stdio: 'ignore' });
    child.once('error', () => {
      console.log('Could not open a browser automatically. Open the approval link above.');
      resolve();
    });
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function describeLogAccess(
  grant: z.infer<typeof agentAccessStatusSchema>['grant'],
  requestedLog: RequestedWorkoutLog,
) {
  const scope = planningScope(grant);
  if (
    !scope ||
    !(
      scope.allowWorkoutLogs ||
      (requestedLog.action === 'workout.logStrengthLoads' && scope.allowStrengthLogs)
    ) ||
    !includesAgentDate(workoutProposalDates(scope), requestedLog.performedDate)
  ) {
    console.log(
      `The approved access excludes the requested workout log for ${requestedLog.performedDate}. Explain this to the athlete and wait for direction before requesting another connection.`,
    );
    return false;
  }
  return true;
}

async function reuse(config: AgentConfig, requestedLog?: RequestedWorkoutLog) {
  // The local expiry is only a receipt. The owner may have renewed on this instance.
  let response;
  try {
    response = await request(config.url, 'access', { token: config.token });
  } catch (error) {
    if (error instanceof RequestError && error.status === 401 && error.code === 'invalid_grant')
      return false;
    throw error;
  }
  const access = agentAccessStatusSchema.safeParse(response);
  if (!access.success || (config.grantId && access.data.grant.id !== config.grantId))
    throw new Error(
      'Cannot verify the saved connection. Check Connected agents before trying again.',
    );
  const { grant, today } = access.data;
  console.log(
    `Already connected to ${config.url}.\n${describeAgentAccess(grant, {}, today).join('\n')}\nExpires: ${new Date(grant.expiresAt).toLocaleString()}.`,
  );
  if (requestedLog) describeLogAccess(grant, requestedLog);
  console.log(`Use ${command} connect --new only if the athlete asks for a separate approval.`);
  return true;
}

async function connect(
  origin: string,
  configPath: string,
  label: string,
  noOpen: boolean,
  requestedLog?: RequestedWorkoutLog,
) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  let token: string | undefined,
    saved = false;
  try {
    console.log(`Connecting to ${origin}${release ? ' with Athlete Panel v' + release : ''}…`);
    const started = agentConnectionStartedSchema.parse(
      await request(origin, 'connect', {
        body: { label, requestedLog },
        signal: controller.signal,
      }),
    );
    token = started.token;
    const approvalUrl = `${origin}/agent?connect=${encodeURIComponent(started.id)}#code=${started.code}`;
    console.log(
      `\nApproval code: ${started.code}\nOpen: ${approvalUrl}\n\nCheck that the code in your browser matches before approving. If the field is empty, enter the code above.\nWaiting for approval (up to 10 minutes). Press Ctrl+C to cancel.`,
    );
    if (!noOpen) await openBrowser(approvalUrl);
    const deadline = Date.now() + 10 * 60 * 1000;
    let interval = started.pollIntervalSeconds * 1000,
      failures = 0;
    while (Date.now() < deadline) {
      await delay(interval, undefined, { signal: controller.signal });
      let result: unknown;
      try {
        result = await request(origin, 'connect', { token, signal: controller.signal });
        failures = 0;
      } catch (error) {
        if (
          error instanceof RequestError &&
          (error.status === 0 || error.status >= 500) &&
          ++failures <= 3
        ) {
          console.log('Athlete Panel is temporarily unavailable; retrying the connection…');
          continue;
        }
        throw error;
      }
      if ((result as { status?: string })?.status === 'slow_down') {
        interval += 2000;
        continue;
      }
      const status = agentConnectionStatusSchema.parse(result);
      if (status.status === 'pending') continue;
      if (status.status === 'denied')
        throw new Error('Connection declined in the browser. No agent access was saved.');
      if (status.status === 'cancelled')
        throw new Error(
          `This connection was cancelled or disconnected. Run ${command} connect again.`,
        );
      if (status.status === 'expired')
        throw new Error(`This connection request expired. Run ${command} connect again.`);
      if (!status.grant)
        throw new Error('The approved connection did not include a grant. Please reconnect.');
      controller.signal.throwIfAborted();
      await savePrivateFile(
        configPath,
        JSON.stringify({
          url: origin,
          token,
          grantId: status.grant.id,
          expiresAt: status.grant.expiresAt,
        }) + '\n',
      );
      saved = true;
      console.log(
        `\nConnected. Your credential was saved privately.\n${describeAgentAccess(status.grant).join('\n')}\nExpires: ${new Date(status.grant.expiresAt).toLocaleString()}.`,
      );
      if (planningScope(status.grant)?.allowWorkoutActivityLinks)
        console.log(
          'For Garmin matches read the shared workout dates, then propose --check with workoutMatches and commands: [] or authorized workout.correctSport and separate workout.update edits. Only the owner can choose and apply links.',
        );
      if (planningScope(status.grant)?.includeCoachingHistory)
        console.log('Use coaching-history to read shared decisions without starting a proposal.');
      if (planningScope(status.grant)?.workoutFiles?.library)
        console.log(
          'Use file-library to find active files and file-download to read a specific revision. Include libraryRevisions for existing files in proposals.',
        );
      if ('version' in status.grant && status.grant.raceProposalStatus)
        console.log(
          'Use race-proposals to check your scoped decisions. Pass nextBefore as before to continue. Prefer an existing ownerPath. Refresh stale evidence. Ask before using replaces for a revision or retryRejected with a rejection ID.',
        );
      if (planningScope(status.grant)?.raceIds || historicalScope(status.grant)?.raceHistory)
        console.log(
          'Use race-overview <race-id> for shared facts and next actions. Omitted fields are not evidence of missing data.',
        );
      if (historicalScope(status.grant)?.raceHistory?.raceAnalysis?.splits)
        console.log(
          'Use race-splits --file <splits.json> with raceId, stamp from race-recording splitAccess, and preset km, 5km, mile, halves or terrain. Only request includeSensors with split sensor approval. Follow nextPage and cite ownerPath and timing limitations.',
        );
      if (historicalScope(status.grant)?.raceHistory?.raceAnalysis?.intervals)
        console.log(
          'Use race-intervals --file <intervals.json> with raceId, stamp from race-recording intervalAccess, and intervals [{axis: "seconds" or "meters", from, to}]. Only request includeSensors with interval sensor approval. Return the ownerPath for each section.',
        );
      if (historicalScope(status.grant)?.raceHistory?.raceAnalysis)
        console.log(
          'Use race-recording <race-id> to check timing, gaps and available series. Hidden sensors are unknown.',
        );
      if (planningScope(status.grant)?.objectives)
        console.log(
          'Use objectives --file query.json for one shared phaseId. Check evidence and proposal permission separately.',
        );
      if (historicalScope(status.grant)?.benchmarks)
        console.log(
          'Use benchmarks --file query.json with {} for definitions or benchmarkId for shared results. Read the selected source before proposing any changes.',
        );
      const history = historicalScope(status.grant);
      if (history?.raceHistory?.raceIntake || planningScope(status.grant)?.includeRehearsals)
        console.log(
          'Use fueling-review --file <query.json> with a shared raceId. Cite fuelingEvidence for one separately requested change. Rehearsal logging is owner-only.',
        );
      if (history?.conditions)
        console.log(
          'Use effort-conditions --file <query.json> for one shared effort. Use conditions in activity-comparison only with separate comparison access.',
        );
      if (history?.activityComparisons && history.categories.includes('activities'))
        console.log(
          'Use activity-comparison-options and activity-comparison --file <query.json> under shared activity comparisons. Cite activityEvidence only for a requested future workout or matching benchmark draft.',
        );
      if (history?.includePerformedExercises && history.categories.includes('training'))
        console.log(
          'Use strength-history --file <query.json> to compare performed sets. Cite strengthEvidence only for a requested future dose change.',
        );
      if (historicalScope(status.grant)?.raceHistory)
        console.log(
          'Use race-history with a raceHistoryQuery JSON file for filtered results, totals.recorded, coverage and missingPaths for the owner. Compare only shared fields with race-comparison --file <query.json>. Set raceIds, baselineId and metric.',
        );
      if (requestedLog && !describeLogAccess(status.grant, requestedLog)) return;
      if (historicalScope(status.grant)?.raceMatching)
        console.log(
          'Use race-matches to inspect approved past races, permissions and decisions. Follow nextBatch with --batch N. Use each batch’s contextDigest for a separate raceLink.set proposal. On stale_context, read the batch again and rebuild the proposal.',
        );
      if (historicalScope(status.grant)?.raceHistory)
        console.log(
          'Use past-races --file <rows.json> for source checks and authorized date windows. Submit pastRace.create only for a new row with a current contextDigest and Manage past races. Owner review checks for additional private duplicates.',
        );
      if (historicalScope(status.grant)?.raceHistory?.raceFeedback)
        console.log(
          'Use race-history for reported feedback, dated sources, revisions and totals.limitations. With feedback proposal access, submit one raceFeedback.patch using feedback.contextDigest. Confirm only supplied answers, then propose --check.',
        );
      if (historicalScope(status.grant)?.raceHistory?.raceResults?.propose)
        console.log(
          'Use the selected race-history row’s result.contextDigest to propose one raceResult.patch. Confirm differences with the athlete first. With access.published, use only the selected result.designation plus checkedOn as the external source. Ask before adding replaceFields and verify the source and exact diff with propose --check.',
        );
      if (
        planningScope(status.grant) ||
        historicalScope(status.grant)?.raceMatching ||
        historicalScope(status.grant)?.raceHistory?.managePastRaces ||
        historicalScope(status.grant)?.raceHistory?.raceFeedback?.propose ||
        historicalScope(status.grant)?.raceHistory?.raceResults?.propose
      )
        console.log(
          release
            ? `Read ${origin}/agent-setup/planning.md before proposing changes. Use --url ${origin} for every command.`
            : 'Read the training-planning skill linked in AGENTS.md, refresh the context and submit the requested proposal for athlete review.',
        );
      return;
    }
    throw new Error(`Approval timed out. Run ${command} connect again.`);
  } catch (error) {
    // eslint-disable-next-line preserve-caught-error -- Transport errors may contain connection credentials.
    if (controller.signal.aborted) throw new Error('Connection cancelled.');
    if (error instanceof z.ZodError)
      // eslint-disable-next-line preserve-caught-error -- Validation details may contain connection credentials.
      throw new Error(
        'Incompatible connection response. Use the CLI supplied by the running instance.',
      );
    throw error;
  } finally {
    if (token && !saved)
      await request(origin, 'connect-cancel', { token, body: {} }).catch(() => {});
    process.removeListener('SIGINT', cancel);
    process.removeListener('SIGTERM', cancel);
  }
}

export async function agentConfigPath(
  environment: Record<string, string | undefined> = process.env,
  home = homedir(),
) {
  const override = environment.ATHLETE_PANEL_AGENT_CONFIG;
  if (override) return resolve(override);
  return join(home, '.config/athlete-panel/agent.json');
}

export function instanceConfigPath(url: string, home = homedir()) {
  const key = createHash('sha256').update(instanceOrigin(url)).digest('hex');
  return join(home, '.config/athlete-panel/instances', key + '.json');
}

function printHelp() {
  if (release)
    console.log(`Athlete Panel v${release}. Use the same instance origin for each command.`);
  console.log(
    [
      `${command} connect${release ? '' : ' [--url <instance>]'} [--label <name>] [--new] [--no-open] [--log-workout YYYY-MM-DD | --log-weights YYYY-MM-DD]`,
      `${command} source-info [--out <file>] (read the running web version and available commit for troubleshooting)`,
      `${command} context [--from YYYY-MM-DD --to YYYY-MM-DD] --out <file>`,
      `${command} weekly-review --file <week.json> [--out <file>] (weeklyReviewQuery, read-only, week last/current/date and optional planningWeek current/next/date, optional objective reference from objectives with separately authorized outcomeEvidence, multisport true for sport load and the previous matching dates)`,
      `${command} coaching-history [--out <file>] (read up to ten visible applied decisions with includeCoachingHistory, no planning snapshot)`,
      `${command} file-library [--file <filters.json>] [--out <file>] (use agentLibraryQuery, follow nextOffset)`,
      `${command} file-download --id <uuid> --revision <number> --out <new-file>`,
      `${command} race-comparison-options --file <query.json> [--out <file>] (raceId, optional search and page)`,
      `${command} race-comparison --file <query.json> [--out <file>] (raceIds, baselineId, metric, optional detail and includeSensors)`,
      `${command} race-splits --file <splits.json> [--out <file>] (raceSplitsQuery, preset km, 5km, mile, halves or terrain, use splitAccess.stamp from race-recording)`,
      `${command} race-intervals --file <intervals.json> [--out <file>] (raceIntervalsQuery, up to 4 sections in seconds or meters, use intervalAccess.stamp from race-recording)`,
      `${command} race-recording <race-id> [--out <file>] (read existing coverage only, requires race analysis and activity history)`,
      `${command} race-overview <race-id> [--out <file>] (read a selected planning or history race under its existing grant)`,
      `${command} past-races --file <rows.json> [--out <file>] (pastRaceQuery, up to 25 rows, read only. Use each new row contextDigest for one reviewed pastRace.create proposal.)`,
      `${command} race-import-check --file <rows.json> [--out <file>] (raceImportCheck, up to 60 rows and 20 downloads. Simulates only. Check capabilities, scoped evidence, exceptions and contextDigest.)`,
      `${command} race-import --file <proposal.json> [--out <file>] (raceImportSubmit, same rows plus contextDigest, summary and UUID idempotencyKey. Only the owner can select, confirm and apply.)`,
      `${command} race-import-status --file <query.json> [--out <file>] (raceImportStatusQuery, proposalId and optional page. Use nextPage and follow recovery. Check race-proposals before retrying.)`,
      `${command} race-proposals [--file <filters.json>] [--out <file>] (raceProposalsQuery, own approved races only. Use nextBefore as before, pending is never a saved result.)`,
      `${command} fueling-review --file <query.json> [--out <file>] (shared raceId, optional focusId, temperature and untested trial)`,
      `${command} effort-conditions --file <query.json> [--out <file>] (kind and id of a shared activity, workout or race)`,
      `${command} activity-comparison-options --file <query.json> [--out <file>] (shared recordings and revisions)`,
      `${command} activity-comparison --file <query.json> [--out <file>] (2–6 sources with bounds, or ordered benchmark attempts with the baseline first)`,
      `${command} training-outcome --file <query.json> [--out <file>] (outcomeQuery version 1 with phaseId, objectiveId and objectiveRevision, read-only)`,
      `${command} objectives --file <query.json> [--out <file>] (objectiveQuery with phaseId and optional candidate)`,
      `${command} benchmarks --file <query.json> [--out <file>] (benchmarkQuery, use {} for protocols and benchmarkId for history)`,
      `${command} strength-history --file <query.json> [--out <file>] (strengthHistoryQuery, limit 1–10, pass next as after, requires training history and performed sets)`,
      `${command} race-history [--file <filters.json>] [--out <file>] (read after owner approval, raceHistoryQuery, page starts at 1, totals.recorded and coverage span all pages, missingPaths open owner lists, access.published enables classifications and approved source evidence, never fetch a results URL automatically)`,
      `${command} race-matches [--batch N] [--out <file>] (up to 20 approved past races per batch, follow nextBatch until null)`,
      '  Check garminGps.action and importRoutes. Use tryGarmin only for explicitly requested unknown GPS. Downloads require owner Apply.',
      `${command} propose [--check] --file <file> [--attach <path> ...]`,
      `${command} history --out <overview.json> (monthly overview, all pages with automatic review tracking)`,
      `${command} history discover|summary|records|context [--from YYYY-MM-DD --to YYYY-MM-DD] [--period month|week] [--category activities|health|workouts|plans|notes|events|injuries|coverage] [--sport <group> --subgroup <type>] [--metric <metric>] [--review-file <file>] [--after-file <file>] [--limit 1..200] [--record-id <uuid> --section steps|exercises|performedExercises] [--page | --all] [--restart] [--out <file>]`,
      release
        ? `${command} disconnect`
        : 'Advanced: pnpm agent configure --url <instance> --token-stdin',
    ].join('\n'),
  );
}

function parseAgentArgs(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      url: { type: 'string' },
      label: { type: 'string' },
      new: { type: 'boolean' },
      'no-open': { type: 'boolean' },
      'log-workout': { type: 'string' },
      'log-weights': { type: 'string' },
      'token-stdin': { type: 'boolean' },
      out: { type: 'string' },
      file: { type: 'string' },
      id: { type: 'string' },
      revision: { type: 'string' },
      attach: { type: 'string', multiple: true },
      help: { type: 'boolean' },
      from: { type: 'string' },
      to: { type: 'string' },
      category: { type: 'string' },
      sport: { type: 'string' },
      subgroup: { type: 'string' },
      metric: { type: 'string' },
      period: { type: 'string' },
      limit: { type: 'string' },
      section: { type: 'string' },
      'record-id': { type: 'string' },
      'review-file': { type: 'string' },
      'after-file': { type: 'string' },
      all: { type: 'boolean' },
      check: { type: 'boolean' },
      page: { type: 'boolean' },
      batch: { type: 'string' },
      restart: { type: 'boolean' },
    },
  });
}

async function configureCheckout(configPath: string, url?: string, stdin?: boolean) {
  if (!stdin || !url)
    throw new Error(
      'Use configure --url <instance> --token-stdin, or pnpm agent connect for browser approval.',
    );
  if (process.stdin.isTTY)
    throw new Error(
      'This advanced command expects a token piped through stdin. Use pnpm agent connect to approve in your browser instead.',
    );
  let token = '';
  for await (const chunk of process.stdin) {
    token += chunk;
    if (token.length > 1024) throw new Error('Invalid grant token input.');
  }
  const config = configSchema.safeParse({ url, token: token.trim() });
  if (!config.success)
    throw new Error('Supply the grant token through stdin, or use pnpm agent connect.');
  await savePrivateFile(configPath, JSON.stringify(config.data) + '\n');
  console.log('Protected agent configuration saved.');
}

async function disconnect(configPath: string, config: AgentConfig) {
  const result = await request(config.url, 'connect-cancel', { token: config.token, body: {} });
  if (!z.object({ ok: z.literal(true) }).safeParse(result).success)
    throw new Error('Could not confirm disconnection. Check Connected agents in your browser.');
  await rm(configPath, { force: true });
  await rm(`${configPath}.history-review.json`, { force: true });
  console.log(`Disconnected from ${config.url}.`);
}

async function proposalForm(payload: unknown, attach: string[]) {
  // Explicit command line paths only. Never open a path supplied by a proposal or server.
  const form = new FormData();
  form.append('proposal', JSON.stringify(payload));
  let total = 0;
  const names = new Set<string>();
  if (attach.length > 10) throw new Error('Choose at most 10 files.');
  for (const path of attach) {
    const name = basename(path);
    const info = await stat(path);
    if (names.has(name) || !info.isFile() || !info.size || (total += info.size) > workoutFileLimit)
      throw new Error('Use distinct non-empty files totalling at most 20 MiB.');
    names.add(name);
    form.append('file', new Blob([new Uint8Array(await readFile(path))]), name);
  }
  return form;
}

export async function runAgentCli(args: string[]) {
  const {
    positionals,
    values: { attach, ...values },
  } = parseAgentArgs(args);
  const action = positionals[0];
  if (values.help || !action) return printHelp();
  if (
    (action === 'history'
      ? positionals.length > 2
      : action === 'race-overview' || action === 'race-recording'
        ? positionals.length !== 2
        : positionals.length !== 1) ||
    ![
      'connect',
      release ? 'disconnect' : 'configure',
      'source-info',
      'context',
      'weekly-review',
      'coaching-history',
      'file-library',
      'file-download',
      'race-proposals',
      'race-import',
      'race-import-status',
      'race-import-check',
      'fueling-review',
      'effort-conditions',
      'activity-comparison',
      'activity-comparison-options',
      'training-outcome',
      'objectives',
      'benchmarks',
      'strength-history',
      'race-history',
      'past-races',
      'race-overview',
      'race-recording',
      'race-intervals',
      'race-splits',
      'race-comparison',
      'race-comparison-options',
      'race-matches',
      'propose',
      'history',
    ].includes(action)
  )
    throw new Error(`Unknown command. See ${command} --help.`);
  if (
    action !== 'connect' &&
    (values['log-workout'] !== undefined || values['log-weights'] !== undefined)
  )
    throw new Error(`Use --log-workout or --log-weights with ${command} connect.`);
  if (action !== 'connect' && values.new) throw new Error('Use --new only with connect.');
  if (action !== 'file-download' && (values.id !== undefined || values.revision !== undefined))
    throw new Error('Use --id and --revision only with file-download.');
  if (attach && action !== 'propose') throw new Error('Use --attach only with propose.');
  if (values.check && action !== 'propose') throw new Error('Use --check with propose.');
  if (
    (action === 'coaching-history' || action === 'source-info') &&
    Object.keys(values).some((key) => key !== 'url' && key !== 'out')
  )
    throw new Error(
      action === 'source-info'
        ? 'Source info accepts no filters.'
        : 'Coaching history accepts no filters. It covers the last ten shared decisions across programs.',
    );
  if (values.batch !== undefined && (action !== 'race-matches' || !isRaceMatchBatch(values.batch)))
    throw new Error('Use --batch with a positive integer only for race-matches.');
  if (release && !values.url)
    throw new Error('Choose an instance with --url <origin> on every command.');
  const target = values.url === undefined ? undefined : instanceOrigin(values.url);
  const configPath = release && target ? instanceConfigPath(target) : await agentConfigPath();
  if (action === 'configure') return configureCheckout(configPath, target, values['token-stdin']);
  const config = await readConfig(configPath);
  if (config && target && config.url !== target && (release || action !== 'connect'))
    throw new Error('The saved connection belongs to another instance. Check the URL.');
  if (action === 'connect') {
    const workoutDate = values['log-workout'],
      weightsDate = values['log-weights'];
    if (workoutDate !== undefined && weightsDate !== undefined)
      throw new Error('Choose either --log-workout or --log-weights.');
    const date = workoutDate ?? weightsDate;
    if (date !== undefined && !dateSchema.safeParse(date).success)
      throw new Error('Use the performed date in YYYY-MM-DD format.');
    const origin = instanceOrigin(
      target ?? config?.url ?? process.env.APP_ORIGIN ?? 'http://127.0.0.1:3000',
    );
    const log: RequestedWorkoutLog | undefined =
      date === undefined
        ? undefined
        : {
            action: workoutDate !== undefined ? 'workout.complete' : 'workout.logStrengthLoads',
            performedDate: date,
          };
    if (!values.new && config?.url === origin && (await reuse(config, log))) return;
    if (values.new && config?.url === origin)
      console.log(
        'A new approval replaces this local profile. Disconnect any unused credentials in Connected agents.',
      );
    await connect(
      origin,
      configPath,
      values.label ?? 'Local training agent',
      values['no-open'] ?? false,
      log,
    );
    return;
  }
  if (!config) throw new Error(`No agent connection is configured. Run ${command} connect first.`);
  if (action === 'disconnect') return disconnect(configPath, config);
  if (action === 'file-download') {
    const ref = libraryRevisionSchema.safeParse({
      id: values.id,
      revision: Number(values.revision),
    });
    if (
      !ref.success ||
      !/^[1-9]\d*$/.test(values.revision ?? '') ||
      !values.out ||
      values.file ||
      values.out === '-'
    )
      throw new Error('Use file-download --id <uuid> --revision <number> --out <new-file>.');
    const data = await request(config.url, action, { token: config.token, body: ref.data });
    if (!Buffer.isBuffer(data)) throw new Error('Expected file bytes.');
    // Never use a remote filename, overwrite an existing path or print private bytes.
    const file = resolve(values.out);
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, data, { flag: 'wx', mode: 0o600 });
    return;
  }
  if (
    (action === 'weekly-review' || action === 'training-outcome') &&
    (!values.file || Object.keys(values).some((key) => !['url', 'out', 'file'].includes(key)))
  )
    throw new Error(
      action === 'training-outcome'
        ? 'Use training-outcome --file <query.json> with an accepted objective revision.'
        : 'Use weekly-review --file <week.json> with week and optional planningWeek, objective, outcomeEvidence and multisport.',
    );
  if (action === 'history') {
    await runHistoryCli(
      positionals[1],
      values,
      (path, body) => request(config.url, path, { token: config.token, body }),
      savePrivateFile,
      {
        path: `${configPath}.history-review.json`,
        identity: createHash('sha256')
          .update(JSON.stringify([config.url, config.token]))
          .digest('hex'),
      },
    );
    return;
  }
  if (
    (action === 'fueling-review' ||
      action === 'effort-conditions' ||
      action === 'strength-history' ||
      action.startsWith('activity-comparison') ||
      action.startsWith('race-comparison')) &&
    !values.file
  )
    throw new Error(`Use ${command} ${action} --file <query.json>.`);
  if (action === 'race-splits' && !values.file)
    throw new Error(`Use ${command} race-splits --file <splits.json>.`);
  if (action.startsWith('race-import') && !values.file)
    throw new Error(`Use ${command} ${action} --file <import.json>.`);
  if (action === 'past-races' && !values.file)
    throw new Error(`Use ${command} past-races --file <rows.json>.`);
  if (action === 'race-intervals' && !values.file)
    throw new Error(`Use ${command} race-intervals --file <intervals.json>.`);
  if (action === 'propose' && !values.file)
    throw new Error(`Use ${command} propose --file <proposal.json>.`);
  const payload =
    action === 'race-overview' || action === 'race-recording'
      ? { raceId: z.uuid().parse(positionals[1]) }
      : action.startsWith('race-import') ||
          action === 'past-races' ||
          action === 'race-proposals' ||
          action === 'effort-conditions' ||
          action === 'objectives' ||
          action === 'benchmarks' ||
          action === 'strength-history' ||
          action === 'race-history' ||
          action === 'race-intervals' ||
          action.startsWith('activity-comparison') ||
          action.startsWith('race-comparison') ||
          action === 'race-splits' ||
          action === 'file-library'
        ? values.file
          ? JSON.parse(await readFile(resolve(values.file), 'utf8'))
          : {}
        : action === 'propose'
          ? JSON.parse(await readFile(resolve(values.file!), 'utf8'))
          : action === 'fueling-review'
            ? fuelingQuerySchema.parse(JSON.parse(await readFile(resolve(values.file!), 'utf8')))
            : action === 'training-outcome'
              ? outcomeQuerySchema.parse(JSON.parse(await readFile(resolve(values.file!), 'utf8')))
              : action === 'weekly-review'
                ? weeklyReviewQuerySchema.parse(
                    JSON.parse(await readFile(resolve(values.file!), 'utf8')),
                  )
                : undefined;
  const path =
    action === 'context' && (values.from !== undefined || values.to !== undefined)
      ? 'context?' +
        new URLSearchParams(planningWindowSchema.parse({ from: values.from, to: values.to }))
      : values.batch
        ? `race-matches?batch=${values.batch}`
        : values.check
          ? 'propose-check'
          : action;
  const result = await request(config.url, path, {
    token: config.token,
    body: attach ? await proposalForm(payload, attach) : payload,
  });
  if (action === 'source-info') {
    const info = agentSourceInfoSchema.safeParse(result);
    if (!info.success)
      throw new Error('Invalid source information. Check App status with the owner.');
    if (release && info.data.version !== release)
      throw new Error(
        'The running version differs from this CLI. Refresh the setup guide and CLI from the same instance.',
      );
  }
  const output = JSON.stringify(result, null, 2) + '\n';
  if (values.out) await savePrivateFile(resolve(values.out), output);
  else console.log(output);
}
