import { timingSafeEqual } from 'node:crypto';
import { requiredRow } from './rows';
import { connection, transaction, type Transaction } from './db';
import { loginPasswordIssue, type OwnerPasswordInput } from '../../contracts/src/owner-password';
import { initialOnboarding, writeOnboarding } from './onboarding';
import {
  digest,
  passwordHashAsync,
  passwordNeedsRehash,
  DUMMY_PASSWORD_HASH,
  randomToken,
  verifyPasswordAsync,
} from './crypto';
import { isPublicDemo, PUBLIC_DEMO_PASSWORD } from './public-demo';
import { consumeRequestBudget, type RequestBudget } from './request-budget';
import { isIP } from 'node:net';
import { AppError, assert } from './errors';
import { checkSchema } from './schema';

export const SESSION_COOKIE = 'athlete_panel_session';
export const PUBLIC_DEMO_SESSION_TTL_SECONDS = 12 * 3600;
export const PRIVATE_SESSION_COOKIE_TTL_SECONDS = 400 * 86400;
export const PUBLIC_DEMO_MAX_SESSIONS = 500;
export const PUBLIC_DEMO_LOGIN_BUDGET: RequestBudget = {
  namespace: 'public-demo-login',
  windowSeconds: 900,
  clientLimit: 30,
  totalLimit: 300,
  limitMessage: 'Public demo sign-ins are temporarily limited.',
};

export function sessionCookie(token: string) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    secure: process.env.COOKIE_SECURE !== 'false',
    sameSite: 'strict' as const,
    path: '/',
    maxAge: isPublicDemo() ? PUBLIC_DEMO_SESSION_TTL_SECONDS : PRIVATE_SESSION_COOKIE_TTL_SECONDS,
  };
}

const setupPrefix = 'setup$';
const signInChanged = 'Your sign-in changed. Sign in again before changing your password.';

export async function ownerLoginStatus() {
  const [owner] =
    await connection()`select starts_with(password_hash, ${setupPrefix}) as pending from host.owner where id='owner'`;
  if (owner?.pending && !isPublicDemo()) return { configured: false, setupRequired: true };
  return { configured: !!owner && !owner.pending };
}

/** Console only. A reserved owner cannot sign in until the code is exchanged. */
export async function prepareOwnerSetup(code: string) {
  assert(/^[A-Za-z0-9_-]{43}$/.test(code), 'invalid_code', 'Expected a generated setup code.');
  await storeOwnerCredential(setupPrefix + (await passwordHashAsync(code)), false);
}
export async function bootstrapOwner(password: string, recover = false) {
  assert(
    password.length >= 12 && password.length <= 256,
    'invalid_password',
    'Use a password between 12 and 256 characters.',
  );
  await storeOwnerCredential(await passwordHashAsync(password), recover);
}

async function storeOwnerCredential(encoded: string, recover: boolean) {
  await connection().begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(736147001)`;
    const owner = await tx`select id from host.owner`;
    if (owner.length && !recover)
      throw new AppError(
        'owner_exists',
        'Owner already exists. Use the console recovery operation.',
      );
    if (!owner.length && recover) throw new AppError('owner_missing', 'Bootstrap the owner first.');
    await tx`insert into host.owner (id,password_hash) values ('owner',${encoded}) on conflict(id) do update set password_hash=excluded.password_hash`;
    if (!owner.length) await writeOnboarding(tx, initialOnboarding());
    await tx`delete from host.sessions`;
    await tx`delete from host.login_attempts`;
    await tx`update host.grants set revoked=true`;
  });
  resetDemoAuthCache();
}
/** The production proxy overwrites this header; the web port must stay private. */
export function loginClient(request: Request): string {
  if (process.env.TRUST_PROXY_CLIENT_IP !== 'true') return 'local';
  const header =
    isPublicDemo() && process.env.VERCEL === '1'
      ? 'x-vercel-forwarded-for'
      : 'x-athlete-panel-client-ip';
  const address = request.headers.get(header);
  assert(
    address && isIP(address),
    'proxy_unconfigured',
    'The trusted proxy must supply the client address.',
    503,
  );
  // Aggregate IPv6 privacy addresses to /64 so rotating interface IDs cannot evade limits.
  const normalized =
    isIP(address) === 6 ? new URL(`http://[${address}]`).hostname.slice(1, -1) : address;
  if (isIP(address) === 6) {
    const [left, right = ''] = normalized.split('::');
    const first = left ? left.split(':') : [],
      last = right ? right.split(':') : [];
    const words = normalized.includes('::')
      ? [...first, ...Array(8 - first.length - last.length).fill('0'), ...last]
      : first;
    if (
      words.slice(0, 5).every((word) => parseInt(word, 16) === 0) &&
      parseInt(words[5], 16) === 65535
    ) {
      return words
        .slice(6)
        .flatMap((word) => {
          const value = parseInt(word, 16);
          return [value >>> 8, value & 255];
        })
        .join('.');
    }
    return words
      .slice(0, 4)
      .map((word) => word.padStart(4, '0'))
      .join(':');
  }
  return normalized;
}
let passwordChecks = 0;
let verifiedDemoOwnerHash: string | null = null;
let rejectedDemoOwnerHash: string | null = null;
let pendingDemoOwnerCheck: { hash: string; promise: Promise<boolean> } | null = null;

export function resetDemoAuthCache() {
  verifiedDemoOwnerHash = null;
  rejectedDemoOwnerHash = null;
  pendingDemoOwnerCheck = null;
}

export function matchesPublicDemoPassword(password: string): boolean {
  const submitted = Buffer.from(password, 'utf8');
  const expected = Buffer.from(PUBLIC_DEMO_PASSWORD, 'utf8');
  if (submitted.length !== expected.length) return false;
  return timingSafeEqual(submitted, expected);
}

async function verifyDemoOwnerHash(encoded: string): Promise<boolean> {
  if (verifiedDemoOwnerHash === encoded) return true;
  if (rejectedDemoOwnerHash === encoded) return false;
  if (pendingDemoOwnerCheck?.hash === encoded) return pendingDemoOwnerCheck.promise;
  assert(passwordChecks < 2, 'login_busy', 'Sign-in is busy. Try again shortly.', 429);
  passwordChecks++;
  const promise = verifyPasswordAsync(PUBLIC_DEMO_PASSWORD, encoded)
    .then((valid) => {
      if (valid) {
        verifiedDemoOwnerHash = encoded;
        rejectedDemoOwnerHash = null;
      } else {
        rejectedDemoOwnerHash = encoded;
        verifiedDemoOwnerHash = null;
      }
      return valid;
    })
    .finally(() => {
      passwordChecks--;
      if (pendingDemoOwnerCheck?.promise === promise) pendingDemoOwnerCheck = null;
    });
  pendingDemoOwnerCheck = { hash: encoded, promise };
  return promise;
}

async function loginPublicDemo(password: string, client: string): Promise<string> {
  // Never clear demo login budget on success so repeated logins stay bounded per IP and globally.
  await consumeRequestBudget(PUBLIC_DEMO_LOGIN_BUDGET, client);
  assert(
    matchesPublicDemoPassword(password),
    'invalid_credentials',
    'Incorrect password or owner not configured.',
    401,
  );
  const sql = connection();
  const [owner] = await sql<
    { password_hash: string }[]
  >`select password_hash from host.owner where id='owner'`;
  assert(
    owner && (await verifyDemoOwnerHash(owner.password_hash)),
    'invalid_credentials',
    'Incorrect password or owner not configured.',
    401,
  );
  const token = randomToken();
  const tokenHash = digest(token);
  await sql.begin(async (tx) => {
    // Reset and console recovery take the exclusive form before replacing the owner.
    await tx`select pg_advisory_xact_lock_shared(736147001)`;
    await tx`select pg_advisory_xact_lock(736147003, hashtext('public-demo-sessions'))`;
    const [current] = await tx<
      { password_hash: string }[]
    >`select password_hash from host.owner where id='owner'`;
    assert(
      current?.password_hash === owner.password_hash,
      'invalid_credentials',
      'Incorrect password or owner not configured.',
      401,
    );
    await tx`delete from host.sessions where expires_at < now()`;
    await tx`insert into host.sessions (token_hash, expires_at)
      values (${tokenHash}, now() + interval '12 hours')`;
    await tx`delete from host.sessions where token_hash in (
      select token_hash from host.sessions
      where token_hash <> ${tokenHash}
      order by expires_at desc, token_hash desc
      offset ${PUBLIC_DEMO_MAX_SESSIONS - 1}
    )`;
  });
  return token;
}

export async function login(password: string, client = 'local') {
  await checkSchema();
  if (isPublicDemo()) return loginPublicDemo(password, client);
  return withPasswordCheck(client, (key) => createVerifiedSession(password, key));
}

async function withPasswordCheck(client: string, verify: (key: string) => Promise<string>) {
  const sql = connection();
  // Keep address-derived keys only for the current window, never the raw address.
  const key = `client:${digest(client)}`;
  await sql`delete from host.login_attempts where reset_at<now()`;
  const attempts = await sql<
    { count: number }[]
  >`insert into host.login_attempts (key,count,reset_at) values (${key},1,now()+interval '15 minutes')
    on conflict(key) do update set count=case when host.login_attempts.reset_at<now() then 1 else host.login_attempts.count+1 end,
    reset_at=case when host.login_attempts.reset_at<now() then now()+interval '15 minutes' else host.login_attempts.reset_at end returning count`;
  assert(
    requiredRow(attempts).count <= 20,
    'rate_limited',
    'Too many login attempts. Try again in 15 minutes.',
    429,
  );
  assert(passwordChecks < 2, 'login_busy', 'Sign-in is busy. Try again shortly.', 429);
  passwordChecks++;
  try {
    return await verify(key);
  } finally {
    passwordChecks--;
  }
}

async function issuePrivateSession(tx: Transaction, attemptKey: string) {
  const token = randomToken();
  await tx`delete from host.login_attempts where key=${attemptKey}`;
  await tx`delete from host.sessions where expires_at<now()`;
  await tx`insert into host.sessions (token_hash,expires_at)
    values (${digest(token)}, 'infinity'::timestamptz)`;
  return token;
}

export async function setOwnerPassword(
  input: OwnerPasswordInput,
  token: string | undefined,
  client: string,
) {
  assert(
    !isPublicDemo(),
    'public_demo_restricted',
    'Password changes are disabled in the public demo.',
    403,
  );
  const setup = 'setupCode' in input;
  if (setup) await checkSchema();
  else await requireSession(token);
  const issue = loginPasswordIssue(input.newPassword);
  if (issue) throw new AppError('invalid_password', issue);
  const credential = setup ? input.setupCode : input.currentPassword;
  return withPasswordCheck(client, async (key) => {
    const [owner] = await connection()<
      { password_hash: string }[]
    >`select password_hash from host.owner where id='owner'`;
    const encoded = owner?.password_hash;
    assert(
      encoded && encoded.startsWith(setupPrefix) === setup,
      'owner_state_changed',
      setup ? 'Password setup is unavailable. Refresh the page to sign in.' : signInChanged,
      409,
    );
    const valid = await verifyPasswordAsync(
      credential,
      setup ? encoded.slice(setupPrefix.length) : encoded,
    );
    assert(
      valid,
      'invalid_credentials',
      setup ? 'Incorrect setup code.' : 'Incorrect current password.',
      401,
    );
    assert(
      credential !== input.newPassword,
      'invalid_password',
      setup
        ? 'Choose a password different from your setup code.'
        : 'Choose a different password from your current one.',
    );
    const replacement = await passwordHashAsync(input.newPassword);
    // Recheck the exact verified hash and the live session under the recovery lock.
    // No earlier session (including a copy of the caller's cookie) survives.
    return transaction(async (tx) => {
      const caller = setup ? null : digest(token!);
      const [result] =
        await tx`select host.replace_owner_password(${encoded}, ${replacement}, ${caller}) as changed`;
      assert(
        result?.changed,
        'owner_state_changed',
        setup
          ? 'This code has expired or was already used. Refresh to sign in or use console recovery.'
          : signInChanged,
        409,
      );
      await tx`delete from host.sessions`;
      return issuePrivateSession(tx, key);
    });
  });
}

async function createVerifiedSession(password: string, attemptKey: string): Promise<string> {
  const sql = connection();
  // A concurrent login upgrade or console recovery may replace the verified hash.
  // Retry outside the lock once; never grant a session from an obsolete snapshot.
  for (let attempt = 0; attempt < 2; attempt++) {
    const [owner] = await sql<
      { password_hash: string }[]
    >`select password_hash from host.owner where id='owner'`;
    const encoded = owner?.password_hash ?? DUMMY_PASSWORD_HASH;
    const valid = await verifyPasswordAsync(password, encoded);
    assert(
      owner && valid,
      'invalid_credentials',
      'Incorrect password or owner not configured.',
      401,
    );
    const replacement = passwordNeedsRehash(encoded) ? await passwordHashAsync(password) : null;
    const token = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(736147001)`;
      const [current] = await tx<
        { password_hash: string }[]
      >`select password_hash from host.owner where id='owner'`;
      if (current?.password_hash !== encoded) return null;
      if (replacement) {
        const changed = requiredRow(
          await tx<
            { upgraded: boolean }[]
          >`select host.upgrade_password_hash(${encoded},${replacement}) as upgraded`,
        );
        if (!changed.upgraded) return null;
      }
      return issuePrivateSession(tx, attemptKey);
    });
    if (token) return token;
  }
  throw new AppError('invalid_credentials', 'Credentials changed during sign-in. Try again.', 401);
}

export async function requireSession(token?: string | null) {
  await requireActiveSession(token);
}
export async function requireActiveSession(token?: string | null) {
  assert(token, 'unauthorized', 'Sign in to continue.', 401);
  const session = await findActiveSession(token);
  assert(session, 'unauthorized', 'Your session has ended. Sign in again.', 401);
  return session;
}
export async function findActiveSession(token?: string | null) {
  if (!token) return null;
  await checkSchema();
  const rows = await connection()<
    { persistent: boolean; offlineUntil: Date }[]
  >`select not isfinite(expires_at) as persistent,
           least(expires_at, now() + interval '7 days') as "offlineUntil"
    from host.sessions where token_hash=${digest(token)} and expires_at>now()`;
  return rows[0] ?? null;
}
export async function logout(token?: string | null) {
  if (token) await connection()`delete from host.sessions where token_hash=${digest(token)}`;
}
export async function logoutOtherDevices(token?: string | null) {
  assert(token, 'unauthorized', 'Sign in to continue.', 401);
  await checkSchema();
  await connection().begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(736147001)`;
    const caller =
      await tx`select 1 from host.sessions where token_hash=${digest(token)} and expires_at>now()`;
    assert(caller.length, 'unauthorized', 'Your session has ended. Sign in again.', 401);
    await tx`delete from host.sessions where token_hash<>${digest(token)}`;
  });
}
export function requireOrigin(request: Request) {
  const configured = process.env.APP_ORIGIN;
  assert(configured, 'origin_unconfigured', 'APP_ORIGIN is required.', 503);
  const expected = new URL(configured);
  const allowed = new Set([expected.origin]);
  // Local browsers commonly use either name. Keep the protocol and port exact;
  // do not expand the trusted origins of an HTTPS or proxy-hosted instance.
  if (
    expected.protocol === 'http:' &&
    ['127.0.0.1', 'localhost'].includes(expected.hostname) &&
    process.env.COOKIE_SECURE === 'false' &&
    process.env.TRUST_PROXY_CLIENT_IP !== 'true'
  ) {
    const alias = new URL(expected.origin);
    alias.hostname = expected.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
    allowed.add(alias.origin);
  }
  assert(
    allowed.has(request.headers.get('origin') ?? ''),
    'invalid_origin',
    `Request origin is not allowed. Open ${expected.origin} and try again.`,
    403,
  );
}
