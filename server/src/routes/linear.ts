import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv } from '../app.js';
import { LinearReauthRequired, type LinearOAuth } from '../linear/oauth.js';
import { createRateLimiter, type RateLimitOptions } from '../linear/rateLimit.js';
import type { TokenService } from '../linear/tokens.js';
import { describeError, log } from '../log.js';
import type { LinearTokens, Store } from '../store/types.js';

const GRAPHQL_URL = 'https://api.linear.app/graphql';
const GRAPHQL_TIMEOUT_MS = 30_000;
const MAX_BODY_BYTES = 1024 * 1024;
/**
 * 600 req/min per user accommodates bursty "Load all projects" workspace loads (4 concurrent project
 * batches x pagination + per-25-issue schedule-comment batches) without false-429 failures.
 * Note: rate state is in-memory per server process, so Cloud Run's aggregate limit scales with
 * active instance count.
 */
const DEFAULT_GRAPHQL_RATE_LIMIT: RateLimitOptions = { maxRequests: 600, windowMs: 60_000 };
const MAX_DISCONNECT_ATTEMPTS = 3;

const STATE_COOKIE = 'linear_oauth_state';
const PKCE_COOKIE = 'linear_oauth_pkce';
const PROJECT_COOKIE = 'linear_oauth_project';
const INITIATIVE_COOKIE = 'linear_oauth_initiative';
const SCOPE_COOKIE = 'linear_oauth_scope';
const STATE_COOKIE_PATH = '/api/linear';
const STATE_MAX_AGE_S = 600;
const MAX_PROJECT_PARAM_LEN = 200;

function sanitizeProjectParam(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_PROJECT_PARAM_LEN || /[\r\n\0]/.test(trimmed)) return null;
  return trimmed;
}

const RECONNECT = { error: 'Linear authentication expired. Please reconnect.', reconnect: true } as const;

export interface LinearRouteDeps {
  store: Store;
  oauth: LinearOAuth;
  tokens: TokenService;
  fetch: typeof fetch;
  isProduction: boolean;
  stateSecret: string;
  graphqlRateLimit?: RateLimitOptions;
}

/** Constant-time string comparison; strings of different lengths never match. */
function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Linear's OAuth error code if it looks like one, so arbitrary text is never put in a redirect. */
function oauthErrorCode(error: string): string {
  return /^[a-z_]{1,64}$/.test(error) ? error : 'oauth_error';
}

/**
 * Reads the request body as text, stopping as soon as it exceeds `limit` bytes. Counts the bytes
 * actually received, so a missing or false Content-Length cannot get past the limit.
 */
async function readBody(req: Request, limit: number): Promise<string | null> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!req.body) return '';

  const reader = req.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

interface GraphQLRequest {
  query: string;
  variables?: Record<string, unknown> | null;
}

/** Keeps only `query` and `variables`; null if the body is not a GraphQL request. */
function parseGraphQLRequest(text: string): GraphQLRequest | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const { query, variables } = body as Record<string, unknown>;
  if (typeof query !== 'string') return null;
  if (variables === undefined) return { query };
  if (variables !== null && (typeof variables !== 'object' || Array.isArray(variables))) return null;
  return { query, variables: variables as Record<string, unknown> | null };
}

export function linearRoutes(deps: LinearRouteDeps): Hono<AppEnv> {
  const { store, oauth, tokens, fetch: doFetch, isProduction, stateSecret } = deps;
  const hmacKey = createHmac('sha256', stateSecret).update('linear-oauth-state-v1').digest();
  const graphqlLimiter = createRateLimiter(deps.graphqlRateLimit ?? DEFAULT_GRAPHQL_RATE_LIMIT);
  const routes = new Hono<AppEnv>();

  routes.get('/authorize', (c) => {
    const { sub } = c.get('identity');
    const nonce = randomBytes(32).toString('hex');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const sig = createHmac('sha256', hmacKey).update(`${sub}\0${nonce}\0${codeVerifier}`).digest('base64url');
    const state = `${nonce}.${sig}`;

    const cookieOpts = {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'Lax' as const,
      path: STATE_COOKIE_PATH,
      maxAge: STATE_MAX_AGE_S,
    };
    const clearCookieOpts = {
      path: STATE_COOKIE_PATH,
      httpOnly: true,
      secure: isProduction,
      sameSite: 'Lax' as const,
    };

    setCookie(c, STATE_COOKIE, state, cookieOpts);
    setCookie(c, PKCE_COOKIE, codeVerifier, cookieOpts);

    const project = sanitizeProjectParam(c.req.query('project'));
    const initiative = sanitizeProjectParam(c.req.query('initiative'));
    const rawScopeQuery = c.req.query('scope')?.trim().toLowerCase();
    const scope = rawScopeQuery === 'workspace' || rawScopeQuery === 'none' ? rawScopeQuery : null;

    if (project) setCookie(c, PROJECT_COOKIE, project, cookieOpts);
    else if (getCookie(c, PROJECT_COOKIE) !== undefined) deleteCookie(c, PROJECT_COOKIE, clearCookieOpts);

    if (initiative) setCookie(c, INITIATIVE_COOKIE, initiative, cookieOpts);
    else if (getCookie(c, INITIATIVE_COOKIE) !== undefined) deleteCookie(c, INITIATIVE_COOKIE, clearCookieOpts);

    if (scope) setCookie(c, SCOPE_COOKIE, scope, cookieOpts);
    else if (getCookie(c, SCOPE_COOKIE) !== undefined) deleteCookie(c, SCOPE_COOKIE, clearCookieOpts);

    return c.redirect(oauth.authorizeUrl(state, codeChallenge), 302);
  });

  routes.get('/callback', async (c) => {
    const expectedState = getCookie(c, STATE_COOKIE);
    const codeVerifier = getCookie(c, PKCE_COOKIE);
    const state = c.req.query('state');
    const { sub, email } = c.get('identity');

    const parts = state?.split('.');
    const nonce = parts?.length === 2 ? (parts[0] ?? '') : '';
    const sig = parts?.length === 2 ? (parts[1] ?? '') : '';
    const validState =
      typeof expectedState === 'string' &&
      expectedState !== '' &&
      typeof codeVerifier === 'string' &&
      codeVerifier !== '' &&
      typeof state === 'string' &&
      state !== '' &&
      nonce !== '' &&
      sig !== '' &&
      safeEqual(state, expectedState) &&
      safeEqual(sig, createHmac('sha256', hmacKey).update(`${sub}\0${nonce}\0${codeVerifier}`).digest('base64url'));

    if (!validState || !codeVerifier) {
      return c.redirect('/app?linear_error=invalid_state', 302);
    }

    // State matches: the state is single use, so clear OAuth cookies now.
    const clearCookieOpts = { path: STATE_COOKIE_PATH, httpOnly: true, secure: isProduction, sameSite: 'Lax' as const };
    deleteCookie(c, STATE_COOKIE, clearCookieOpts);
    deleteCookie(c, PKCE_COOKIE, clearCookieOpts);
    const rawProject = getCookie(c, PROJECT_COOKIE);
    if (rawProject !== undefined) deleteCookie(c, PROJECT_COOKIE, clearCookieOpts);
    const rawInitiative = getCookie(c, INITIATIVE_COOKIE);
    if (rawInitiative !== undefined) deleteCookie(c, INITIATIVE_COOKIE, clearCookieOpts);
    const rawScope = getCookie(c, SCOPE_COOKIE);
    if (rawScope !== undefined) deleteCookie(c, SCOPE_COOKIE, clearCookieOpts);

    const project = sanitizeProjectParam(rawProject);
    const initiative = sanitizeProjectParam(rawInitiative);
    const normalizedScope = rawScope?.trim().toLowerCase();
    const scope = normalizedScope === 'workspace' || normalizedScope === 'none' ? normalizedScope : null;

    const appUrl = (extra?: Record<string, string>) => {
      const params = new URLSearchParams(extra);
      if (initiative) params.set('initiative', initiative);
      else if (project) params.set('project', project);
      else if (scope) params.set('scope', scope);
      const qs = params.toString();
      return qs ? `/app?${qs}` : '/app';
    };
    const fail = (code: string) => c.redirect(appUrl({ linear_error: code }), 302);

    const error = c.req.query('error');
    if (error !== undefined) return fail(oauthErrorCode(error));

    const code = c.req.query('code');
    if (!code) return fail('exchange_failed');

    let oldTokens: LinearTokens | null;
    try {
      const linearTokens = await oauth.exchangeCode(code, codeVerifier);
      oldTokens = await store.getTokens(sub);
      await store.saveTokens(sub, email, linearTokens);
      if (oldTokens) {
        // Best effort, only once the new tokens are saved: revoke previous grants so reconnecting
        // doesn't leave them orphaned at Linear. A revoke failure never fails the saved exchange.
        const keep = new Set<string | null>([linearTokens.accessToken, linearTokens.refreshToken]);
        const stale = new Set([oldTokens.accessToken, oldTokens.refreshToken]);
        const toRevoke = [...stale].filter((t): t is string => t !== null && !keep.has(t));
        await Promise.allSettled(toRevoke.map((t) => oauth.revoke(t)));
      }
    } catch (err) {
      log.error('Linear code exchange failed', { error: describeError(err) });
      return fail('exchange_failed');
    }
    return c.redirect(appUrl(), 302);
  });

  routes.post('/disconnect', async (c) => {
    const { sub } = c.get('identity');
    let current = await store.getTokenRecord(sub);
    for (let attempt = 0; attempt < MAX_DISCONNECT_ATTEMPTS && current; attempt++) {
      const { tokens: stored, grantId } = current;
      const cleared = await store.clearTokens(sub, {
        accessToken: stored.accessToken,
        refreshToken: stored.refreshToken,
      });
      if (cleared) {
        // Best effort: revoke never throws, and only runs when we actually cleared these tokens.
        await Promise.all([
          oauth.revoke(stored.accessToken),
          stored.refreshToken !== null ? oauth.revoke(stored.refreshToken) : undefined,
        ]);
        return c.json({ ok: true });
      }
      const next = await store.getTokenRecord(sub);
      if (!next) return c.json({ ok: true });
      if (next.grantId !== grantId) {
        // A concurrent /callback replaced the grant; leave the new connection intact.
        return c.json({ ok: true });
      }
      // Same grant was rotated by a concurrent token refresh; retry clearing the new tokens.
      current = next;
    }
    if (current) {
      return c.json({ error: 'Disconnect conflicted with a concurrent token refresh; please try again.' }, 409);
    }
    return c.json({ ok: true });
  });

  routes.post('/graphql', async (c) => {
    const { sub } = c.get('identity');
    const rate = graphqlLimiter.consume(sub);
    if (!rate.allowed) {
      c.header('Retry-After', String(rate.retryAfterSeconds));
      return c.json({ error: 'Too many Linear requests; please try again shortly.' }, 429);
    }

    const text = await readBody(c.req.raw, MAX_BODY_BYTES);
    if (text === null) return c.json({ error: 'request body too large' }, 413);
    const request = parseGraphQLRequest(text);
    if (!request) return c.json({ error: 'expected a JSON body with a string "query"' }, 400);
    const payload = JSON.stringify(request);

    const callLinear = (token: string) =>
      doFetch(GRAPHQL_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${token}` },
        body: payload,
        signal: AbortSignal.timeout(GRAPHQL_TIMEOUT_MS),
      });

    try {
      const initial = await tokens.getTokenSnapshot(sub);
      let res = await callLinear(initial.accessToken);
      if (res.status === 401) {
        await res.body?.cancel().catch(() => {});
        const refreshed = await tokens.getTokenSnapshot(sub, {
          forceRefresh: true,
          rejectedToken: initial.accessToken,
        });
        res = await callLinear(refreshed.accessToken);
        if (res.status === 401) {
          await res.body?.cancel().catch(() => {});
          await store.clearTokens(sub, {
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken,
          });
          return c.json(RECONNECT, 401);
        }
      }
      return await passThrough(c, res);
    } catch (err) {
      if (err instanceof LinearReauthRequired) return c.json(RECONNECT, 401);
      log.error('Linear GraphQL relay failed', { error: describeError(err) });
      return c.json({ error: 'Linear request failed' }, 502);
    }
  });

  return routes;
}

/** Linear's status, JSON body and retry-after, unchanged. A non-JSON body becomes a 502. */
async function passThrough(c: Context<AppEnv>, res: Response): Promise<Response> {
  const text = await res.text();
  try {
    JSON.parse(text);
  } catch {
    log.error('Linear GraphQL returned a non-JSON body', { status: res.status });
    return c.json({ error: 'Linear request failed' }, 502);
  }
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const retryAfter = res.headers.get('retry-after');
  if (retryAfter !== null) headers['retry-after'] = retryAfter;
  return new Response(text, { status: res.status, headers });
}
