import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type AppDeps } from '../src/app.js';
import type { Config } from '../src/config.js';
import { UnauthorizedError, type Identity } from '../src/identity.js';
import { LinearReauthRequired, type LinearOAuth } from '../src/linear/oauth.js';
import type { RateLimitOptions } from '../src/linear/rateLimit.js';
import { createMemoryStore } from '../src/store/memory.js';
import type { LinearTokens, Store } from '../src/store/types.js';

const ORIGIN = 'https://gantt.example.com';
const USER: Identity = { sub: 'accounts.google.com:1', email: 'someone@bluecore.energy' };
const BOB: Identity = { sub: 'accounts.google.com:bob', email: 'bob@bluecore.energy' };
const TOKENS: LinearTokens = { accessToken: 'access-0', refreshToken: 'refresh-0', expiresAt: null };
const RECONNECT = { error: 'Linear authentication expired. Please reconnect.', reconnect: true };

const config: Config = {
  port: 8080,
  isProduction: false,
  appOrigin: ORIGIN,
  allowedDomain: 'bluecore.energy',
  iapAudience: '/projects/1/global/backendServices/2',
  devUserEmail: null,
  linearClientId: 'id',
  linearClientSecret: 'secret',
  linearRedirectUri: `${ORIGIN}/api/linear/callback`,
  staticDir: 'dist',
};

/** Requests carrying `x-test-user` are authenticated (as BOB for 'bob', else USER); anything else is rejected. */
const identify: AppDeps['identify'] = (req) => {
  const who = req.headers.get('x-test-user');
  if (who === null) return Promise.reject(new UnauthorizedError('Missing IAP assertion'));
  if (who === 'bob') return Promise.resolve({ ...BOB });
  return Promise.resolve({ ...USER });
};

interface OAuthStub extends LinearOAuth {
  authorizeChallenges: Array<string | undefined>;
  exchanged: string[];
  exchangedVerifiers: Array<string | undefined>;
  refreshed: string[];
  revoked: string[];
}

function stubOAuth(overrides: Partial<LinearOAuth> = {}): OAuthStub {
  let issued = 0;
  const stub: OAuthStub = {
    authorizeChallenges: [],
    exchanged: [],
    exchangedVerifiers: [],
    refreshed: [],
    revoked: [],
    authorizeUrl: (state, codeChallenge) => {
      stub.authorizeChallenges.push(codeChallenge);
      const params = new URLSearchParams({ state });
      if (codeChallenge) {
        params.set('code_challenge', codeChallenge);
        params.set('code_challenge_method', 'S256');
      }
      return `https://linear.app/oauth/authorize?${params.toString()}`;
    },
    exchangeCode(code, codeVerifier) {
      stub.exchanged.push(code);
      stub.exchangedVerifiers.push(codeVerifier);
      return Promise.resolve({ accessToken: 'access-new', refreshToken: 'refresh-new', expiresAt: null });
    },
    refresh(refreshToken) {
      stub.refreshed.push(refreshToken);
      issued++;
      return Promise.resolve({
        accessToken: `access-${String(issued)}`,
        refreshToken: `refresh-${String(issued)}`,
        expiresAt: null,
      });
    },
    revoke(token) {
      stub.revoked.push(token);
      return Promise.resolve();
    },
    ...overrides,
  };
  return stub;
}

interface LinearCall {
  url: string;
  authorization: string | null;
  body: unknown;
}

/** A stub Linear GraphQL endpoint answering with `replies` in order (the last one repeats). */
function stubFetch(replies: (() => Response | Promise<Response>)[]) {
  const calls: LinearCall[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const rawBody = typeof init?.body === 'string' ? init.body : '';
    calls.push({
      url,
      authorization: headers.get('authorization'),
      body: JSON.parse(rawBody),
    });
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (!reply) throw new Error('No mock reply configured');
    return await reply();
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const json =
  (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function setup(
  opts: {
    oauth?: OAuthStub;
    replies?: (() => Response | Promise<Response>)[];
    store?: Store;
    graphqlRateLimit?: RateLimitOptions;
  } = {},
) {
  const store = opts.store ?? createMemoryStore();
  const oauth = opts.oauth ?? stubOAuth();
  const linear = stubFetch(opts.replies ?? [json({ data: { viewer: { id: 'u1' } } })]);
  const app = createApp({
    config,
    identify,
    store,
    oauth,
    fetch: linear.fetch,
    ...(opts.graphqlRateLimit ? { graphqlRateLimit: opts.graphqlRateLimit } : {}),
  });
  return { app, store, oauth, linear };
}

const authed = (headers: Record<string, string> = {}) => ({ 'x-test-user': '1', ...headers });
const post = (body: string, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: authed({ origin: ORIGIN, 'content-type': 'application/json', ...headers }),
  body,
});

function setCookieNamed(res: Response, name: string): string {
  const header = res.headers.getSetCookie().find((h) => h.startsWith(`${name}=`));
  if (!header) throw new Error(`no ${name} cookie`);
  return header;
}

function cookieValue(res: Response, name: string): string {
  const header = setCookieNamed(res, name);
  const value = header.slice(name.length + 1).split(';', 1)[0] ?? '';
  return decodeURIComponent(value);
}

/** The `linear_oauth_state` value from a Set-Cookie header. */
function stateFrom(res: Response): string {
  return cookieValue(res, 'linear_oauth_state');
}

/** The `linear_oauth_pkce` value from a Set-Cookie header. */
function pkceFrom(res: Response): string {
  return cookieValue(res, 'linear_oauth_pkce');
}

/** Collects `name=value` cookie pairs from `Set-Cookie` headers into a `Cookie` request header string. */
function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((header) => header.split(';', 1)[0] ?? '')
    .filter((pair) => pair !== '' && !pair.endsWith('='))
    .join('; ');
}

async function startAuth(app: ReturnType<typeof setup>['app'], query = '', headers: Record<string, string> = {}) {
  const path = query ? `/api/linear/authorize?${query}` : '/api/linear/authorize';
  const authRes = await app.request(path, { headers: authed(headers) });
  expect(authRes.status).toBe(302);
  return {
    state: stateFrom(authRes),
    codeVerifier: pkceFrom(authRes),
    cookieHeader: cookiesFrom(authRes),
    authRes,
  };
}

let logLines: string[];
let stdoutSpy: { mockRestore(): void };
beforeEach(() => {
  logLines = [];
  stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    logLines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  });
});
afterEach(() => {
  stdoutSpy.mockRestore();
});

function parsedLogs(): Array<Record<string, unknown>> {
  return logLines.map((line) => JSON.parse(line.trimEnd()) as Record<string, unknown>);
}

describe('identity middleware', () => {
  it('returns 401 on /api/me without an identity', async () => {
    const { app } = setup();
    const res = await app.request('/api/me');
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: 'unauthorized' });
  });

  it.each([
    ['GET', '/api/linear/authorize'],
    ['GET', '/api/linear/callback?code=c&state=s'],
    ['POST', '/api/linear/disconnect'],
    ['POST', '/api/linear/graphql'],
    ['GET', '/api/unknown'],
  ])('returns 401 on %s %s without an identity', async (method, path) => {
    const { app, oauth, linear } = setup();
    const res = await app.request(path, { method, headers: { origin: ORIGIN } });
    expect(res.status).toBe(401);
    expect(oauth.exchanged).toEqual([]);
    expect(oauth.revoked).toEqual([]);
    expect(linear.calls).toEqual([]);
  });

  it('logs the failure reason and its cause at WARNING, never the assertion', async () => {
    const assertion = 'eyJhbGciOiJFUzI1NiJ9.secret-payload.sig';
    const cause = Object.assign(new Error('JWKS request timed out'), { code: 'ERR_JWKS_TIMEOUT' });
    const app = createApp({
      config,
      store: createMemoryStore(),
      oauth: stubOAuth(),
      identify: () => Promise.reject(new UnauthorizedError('Invalid IAP assertion (ERR_JWKS_TIMEOUT)', { cause })),
    });
    const res = await app.request('/api/me', { headers: { 'x-goog-iap-jwt-assertion': assertion } });
    expect(res.status).toBe(401);
    const entries = parsedLogs();
    expect(entries).toEqual([
      {
        severity: 'WARNING',
        message: 'IAP identity check failed',
        error: {
          name: 'UnauthorizedError',
          message: 'Invalid IAP assertion (ERR_JWKS_TIMEOUT)',
          cause: {
            name: 'Error',
            message: 'JWKS request timed out',
            code: 'ERR_JWKS_TIMEOUT',
          },
        },
      },
    ]);
    expect(JSON.stringify(entries)).not.toContain(assertion);
  });

  it('fails closed and logs ERROR when identify throws something other than UnauthorizedError', async () => {
    const app = createApp({
      config,
      store: createMemoryStore(),
      oauth: stubOAuth(),
      identify: () => Promise.reject(new TypeError('boom')),
    });
    const res = await app.request('/api/me', { headers: authed() });
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: 'internal error' });
    expect(parsedLogs()).toEqual([
      {
        severity: 'ERROR',
        message: 'IAP identity check errored',
        error: { name: 'TypeError', message: 'boom' },
      },
    ]);
  });
});

describe('origin check', () => {
  it('rejects a POST from another origin with 403', async () => {
    const { app, oauth, store } = setup();
    await store.saveTokens(USER.sub, USER.email, TOKENS);
    const res = await app.request('/api/linear/disconnect', {
      method: 'POST',
      headers: authed({ origin: 'https://evil.example' }),
    });
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({ error: 'bad origin' });
    expect(oauth.revoked).toEqual([]);
    await expect(store.getTokens(USER.sub)).resolves.toEqual(TOKENS);
  });

  it('rejects a POST with no Origin with 403', async () => {
    const { app, linear } = setup();
    const res = await app.request('/api/linear/graphql', {
      method: 'POST',
      headers: authed({ 'content-type': 'application/json' }),
      body: JSON.stringify({ query: '{ viewer { id } }' }),
    });
    expect(res.status).toBe(403);
    expect(linear.calls).toEqual([]);
  });

  it.each(['PUT', 'PATCH', 'DELETE'])('rejects %s with a foreign origin', async (method) => {
    const { app } = setup();
    const res = await app.request('/api/me', { method, headers: authed({ origin: 'https://evil.example' }) });
    expect(res.status).toBe(403);
  });

  it.each([`${ORIGIN}/`, 'https://gantt.example.com:444', 'http://gantt.example.com', 'null'])(
    'rejects the near-miss origin %s',
    async (origin) => {
      const { app } = setup();
      const res = await app.request('/api/linear/disconnect', { method: 'POST', headers: authed({ origin }) });
      expect(res.status).toBe(403);
    },
  );

  it('does not require Origin on GET', async () => {
    const { app } = setup();
    const res = await app.request('/api/me', { headers: authed() });
    expect(res.status).toBe(200);
  });
});

describe('GET /api/me', () => {
  it('reports whether Linear is connected, before and after saveTokens', async () => {
    const { app, store } = setup();
    let res = await app.request('/api/me', { headers: authed() });
    await expect(res.json()).resolves.toEqual({ email: USER.email, linearConnected: false });

    await store.saveTokens(USER.sub, USER.email, TOKENS);
    res = await app.request('/api/me', { headers: authed() });
    await expect(res.json()).resolves.toEqual({ email: USER.email, linearConnected: true });
  });
});

describe('GET /api/linear/authorize', () => {
  it('sets the state and PKCE cookies and redirects to Linear with S256 challenge', async () => {
    const { app, oauth } = setup();
    const res = await app.request('/api/linear/authorize', { headers: authed() });
    expect(res.status).toBe(302);
    const state = stateFrom(res);
    const codeVerifier = pkceFrom(res);
    expect(state).toMatch(/^[0-9a-f]{64}\.[A-Za-z0-9_-]+$/);
    expect(codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const expectedChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    expect(oauth.authorizeChallenges).toEqual([expectedChallenge]);
    expect(res.headers.get('location')).toBe(
      `https://linear.app/oauth/authorize?state=${encodeURIComponent(state)}&code_challenge=${expectedChallenge}&code_challenge_method=S256`,
    );

    for (const cookieName of ['linear_oauth_state', 'linear_oauth_pkce']) {
      const attrs = setCookieNamed(res, cookieName)
        .split(';')
        .map((s) => s.trim());
      expect(attrs).toEqual(expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/api/linear', 'Max-Age=600']));
      expect(attrs).not.toContain('Secure');
    }
  });

  it('includes Secure attribute on state and PKCE cookies when in production', async () => {
    const prodApp = createApp({
      config: { ...config, isProduction: true },
      identify,
      store: createMemoryStore(),
      oauth: stubOAuth(),
    });
    const res = await prodApp.request('/api/linear/authorize', { headers: authed() });
    expect(res.status).toBe(302);
    for (const cookieName of ['linear_oauth_state', 'linear_oauth_pkce']) {
      const attrs = setCookieNamed(res, cookieName)
        .split(';')
        .map((s) => s.trim());
      expect(attrs).toContain('Secure');
    }
  });

  it('uses a different state and PKCE verifier each time', async () => {
    const { app } = setup();
    const a = await startAuth(app);
    const b = await startAuth(app);
    expect(a.state).not.toBe(b.state);
    expect(a.codeVerifier).not.toBe(b.codeVerifier);
  });

  it('stores ?project= in a cookie for the callback redirect', async () => {
    const { app } = setup();
    const res = await app.request('/api/linear/authorize?project=proj-2', { headers: authed() });
    expect(res.status).toBe(302);
    expect(setCookieNamed(res, 'linear_oauth_project')).toContain('linear_oauth_project=proj-2');
  });

  it('stores ?initiative= in a cookie for the callback redirect', async () => {
    const { app } = setup();
    const res = await app.request('/api/linear/authorize?initiative=init-1', { headers: authed() });
    expect(res.status).toBe(302);
    expect(setCookieNamed(res, 'linear_oauth_initiative')).toContain('linear_oauth_initiative=init-1');
  });

  it('stores ?scope=workspace in a cookie for the callback redirect', async () => {
    const { app } = setup();
    const res = await app.request('/api/linear/authorize?scope=workspace', { headers: authed() });
    expect(res.status).toBe(302);
    expect(setCookieNamed(res, 'linear_oauth_scope')).toContain('linear_oauth_scope=workspace');
  });
});

describe('GET /api/linear/callback', () => {
  function expectCookiesCleared(res: Response) {
    for (const name of ['linear_oauth_state', 'linear_oauth_pkce']) {
      const cookie = setCookieNamed(res, name);
      expect(cookie).toMatch(new RegExp(`^${name}=;`));
      expect(cookie).toContain('Max-Age=0');
      expect(cookie).toContain('Path=/api/linear');
    }
  }

  it('saves tokens, passes codeVerifier to exchangeCode, clears OAuth cookies, and redirects to /app', async () => {
    const { app, store, oauth } = setup();
    const { state, codeVerifier, cookieHeader } = await startAuth(app);
    const res = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app');
    expect(oauth.exchanged).toEqual(['the-code']);
    expect(oauth.exchangedVerifiers).toEqual([codeVerifier]);
    await expect(store.getTokens(USER.sub)).resolves.toEqual({
      accessToken: 'access-new',
      refreshToken: 'refresh-new',
      expiresAt: null,
    });
    expectCookiesCleared(res);
  });

  it('revokes previous tokens when reconnecting', async () => {
    const { app, store, oauth } = setup();
    await store.saveTokens(USER.sub, USER.email, {
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      expiresAt: null,
    });
    const { state, cookieHeader } = await startAuth(app);
    const res = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.status).toBe(302);
    expect(oauth.revoked.sort()).toEqual(['old-access', 'old-refresh']);
    await expect(store.getTokens(USER.sub)).resolves.toEqual({
      accessToken: 'access-new',
      refreshToken: 'refresh-new',
      expiresAt: null,
    });
  });

  it('still succeeds when revoking old tokens fails on reconnect', async () => {
    const oauth = stubOAuth({
      revoke: () => Promise.reject(new Error('revoke endpoint down')),
    });
    const { app, store } = setup({ oauth });
    await store.saveTokens(USER.sub, USER.email, {
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      expiresAt: null,
    });
    const { state, cookieHeader } = await startAuth(app);
    const res = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app');
    await expect(store.getTokens(USER.sub)).resolves.toEqual({
      accessToken: 'access-new',
      refreshToken: 'refresh-new',
      expiresAt: null,
    });
  });

  it('does not revoke old tokens when saving the new tokens fails', async () => {
    const base = createMemoryStore();
    const store: Store = {
      ...base,
      saveTokens: () => Promise.reject(new Error('store down')),
    };
    await base.saveTokens(USER.sub, USER.email, {
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      expiresAt: null,
    });
    const { app, oauth } = setup({ store });
    const { state, cookieHeader } = await startAuth(app);
    const res = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.headers.get('location')).toBe('/app?linear_error=exchange_failed');
    expect(oauth.revoked).toEqual([]);
  });

  it('does not revoke old tokens that match the newly issued ones', async () => {
    const oauth = stubOAuth({
      exchangeCode() {
        return Promise.resolve({ accessToken: 'kept-access', refreshToken: 'refresh-new', expiresAt: null });
      },
    });
    const { app, store } = setup({ oauth });
    await store.saveTokens(USER.sub, USER.email, {
      accessToken: 'kept-access',
      refreshToken: 'old-refresh',
      expiresAt: null,
    });
    const { state, cookieHeader } = await startAuth(app);
    const res = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.headers.get('location')).toBe('/app');
    expect(oauth.revoked).toEqual(['old-refresh']);
  });

  it('revokes a duplicated old token only once', async () => {
    const { app, store, oauth } = setup();
    await store.saveTokens(USER.sub, USER.email, {
      accessToken: 'old-dup',
      refreshToken: 'old-dup',
      expiresAt: null,
    });
    const { state, cookieHeader } = await startAuth(app);
    const res = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.status).toBe(302);
    expect(oauth.revoked).toEqual(['old-dup']);
  });

  it('preserves linear_oauth_project across callback success and error redirects and clears the cookie', async () => {
    const { app } = setup();
    const { state, cookieHeader } = await startAuth(app, 'project=proj-2');
    const okRes = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(okRes.status).toBe(302);
    expect(okRes.headers.get('location')).toBe('/app?project=proj-2');
    expect(setCookieNamed(okRes, 'linear_oauth_project')).toContain('linear_oauth_project=;');

    const errRes = await app.request(`/api/linear/callback?error=access_denied&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(errRes.status).toBe(302);
    expect(errRes.headers.get('location')).toBe('/app?linear_error=access_denied&project=proj-2');
  });

  it('preserves ?initiative=init-1 scope cookie from /api/linear/authorize across /api/linear/callback and redirects to /app?initiative=init-1', async () => {
    const { app } = setup();
    const { state, cookieHeader } = await startAuth(app, 'initiative=init-1');
    expect(cookieHeader).toContain('linear_oauth_initiative=init-1');

    const okRes = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(okRes.status).toBe(302);
    expect(okRes.headers.get('location')).toBe('/app?initiative=init-1');
    expect(setCookieNamed(okRes, 'linear_oauth_initiative')).toContain('linear_oauth_initiative=;');

    const errRes = await app.request(`/api/linear/callback?error=access_denied&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(errRes.status).toBe(302);
    expect(errRes.headers.get('location')).toBe('/app?linear_error=access_denied&initiative=init-1');
  });

  it('preserves ?scope=workspace cookie from /api/linear/authorize across /api/linear/callback and redirects to /app?scope=workspace', async () => {
    const { app } = setup();
    const { state, cookieHeader } = await startAuth(app, 'scope=workspace');
    expect(cookieHeader).toContain('linear_oauth_scope=workspace');

    const okRes = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(okRes.status).toBe(302);
    expect(okRes.headers.get('location')).toBe('/app?scope=workspace');
    expect(setCookieNamed(okRes, 'linear_oauth_scope')).toContain('linear_oauth_scope=;');

    const errRes = await app.request(`/api/linear/callback?error=access_denied&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(errRes.status).toBe(302);
    expect(errRes.headers.get('location')).toBe('/app?linear_error=access_denied&scope=workspace');
  });

  it('preserves ?scope=none cookie from /api/linear/authorize across /api/linear/callback and redirects to /app?scope=none', async () => {
    const { app } = setup();
    const { state, cookieHeader } = await startAuth(app, 'scope=none');
    expect(cookieHeader).toContain('linear_oauth_scope=none');

    const okRes = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(okRes.status).toBe(302);
    expect(okRes.headers.get('location')).toBe('/app?scope=none');
  });

  it('redirects with invalid_state and saves nothing when the state does not match', async () => {
    const { app, store, oauth } = setup();
    const { cookieHeader } = await startAuth(app);
    const res = await app.request(`/api/linear/callback?code=the-code&state=${'b'.repeat(64)}.sig`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app?linear_error=invalid_state');
    expect(oauth.exchanged).toEqual([]);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
    // In-flight OAuth cookies must NOT be cleared on invalid state
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('redirects with invalid_state when the callback user sub differs from authorize user sub', async () => {
    const { app, store, oauth } = setup();
    const { state, cookieHeader } = await startAuth(app);
    const res = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: { 'x-test-user': 'bob', cookie: cookieHeader },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app?linear_error=invalid_state');
    expect(oauth.exchanged).toEqual([]);
    await expect(store.getTokens(BOB.sub)).resolves.toBeNull();
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('redirects with invalid_state when linear_oauth_pkce cookie is missing or tampered', async () => {
    const { app, store, oauth } = setup();
    const { state, codeVerifier } = await startAuth(app);

    const missingPkce = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: `linear_oauth_state=${state}` }),
    });
    expect(missingPkce.headers.get('location')).toBe('/app?linear_error=invalid_state');
    expect(missingPkce.headers.get('set-cookie')).toBeNull();

    const tamperedPkce = await app.request(`/api/linear/callback?code=the-code&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: `linear_oauth_state=${state}; linear_oauth_pkce=${codeVerifier}x` }),
    });
    expect(tamperedPkce.headers.get('location')).toBe('/app?linear_error=invalid_state');
    expect(tamperedPkce.headers.get('set-cookie')).toBeNull();
    expect(oauth.exchanged).toEqual([]);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
  });

  it('redirects with invalid_state when state signature is forged even if cookie matches query', async () => {
    const { app, store, oauth } = setup();
    const { codeVerifier } = await startAuth(app);
    const forgedState = `${'a'.repeat(64)}.forged-sig`;
    const res = await app.request(`/api/linear/callback?code=the-code&state=${forgedState}`, {
      headers: authed({ cookie: `linear_oauth_state=${forgedState}; linear_oauth_pkce=${codeVerifier}` }),
    });
    expect(res.headers.get('location')).toBe('/app?linear_error=invalid_state');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(oauth.exchanged).toEqual([]);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
  });

  it('redirects with invalid_state when state lacks a signature separator', async () => {
    const { app, oauth } = setup();
    const { codeVerifier } = await startAuth(app);
    const bareState = 'a'.repeat(64);
    const res = await app.request(`/api/linear/callback?code=the-code&state=${bareState}`, {
      headers: authed({ cookie: `linear_oauth_state=${bareState}; linear_oauth_pkce=${codeVerifier}` }),
    });
    expect(res.headers.get('location')).toBe('/app?linear_error=invalid_state');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(oauth.exchanged).toEqual([]);
  });

  it('redirects with invalid_state on missing cookies, missing state param, shorter state, or empty state', async () => {
    const { app, store, oauth } = setup();
    const { state, codeVerifier, cookieHeader } = await startAuth(app);

    const cases: Array<[string, string | null]> = [
      [`code=c&state=${encodeURIComponent(state)}`, null],
      ['code=c', cookieHeader],
      [`code=c&state=${encodeURIComponent(state.slice(1))}`, cookieHeader],
      ['code=c&state=', `linear_oauth_state=; linear_oauth_pkce=${codeVerifier}`],
    ];

    for (const [query, cookie] of cases) {
      const res = await app.request(`/api/linear/callback?${query}`, {
        headers: authed(cookie === null ? {} : { cookie }),
      });
      expect(res.headers.get('location')).toBe('/app?linear_error=invalid_state');
      expect(oauth.exchanged).toEqual([]);
      await expect(store.getTokens(USER.sub)).resolves.toBeNull();
      expect(res.headers.get('set-cookie')).toBeNull();
    }
  });

  it('passes through error=access_denied (Review Focus 5)', async () => {
    const { app, store, oauth } = setup();
    const { state, cookieHeader } = await startAuth(app);
    const res = await app.request(`/api/linear/callback?error=access_denied&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app?linear_error=access_denied');
    expect(oauth.exchanged).toEqual([]);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
    expectCookiesCleared(res);
  });

  it('does not honour ?error= and preserves cookies when state does not match', async () => {
    const { app, store, oauth } = setup();
    const { cookieHeader } = await startAuth(app);
    const res = await app.request('/api/linear/callback?error=access_denied&state=wrong-state', {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app?linear_error=invalid_state');
    expect(oauth.exchanged).toEqual([]);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('does not honour ?error= and preserves cookies when state is missing', async () => {
    const { app, store, oauth } = setup();
    const { cookieHeader } = await startAuth(app);
    const res = await app.request('/api/linear/callback?error=access_denied', {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app?linear_error=invalid_state');
    expect(oauth.exchanged).toEqual([]);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it.each(['https://evil.example', 'Access Denied', 'x&next=//evil', 'a'.repeat(65)])(
    'never reflects an unexpected error value (%s)',
    async (error) => {
      const { app } = setup();
      const { state, cookieHeader } = await startAuth(app);
      const res = await app.request(
        `/api/linear/callback?error=${encodeURIComponent(error)}&state=${encodeURIComponent(state)}`,
        { headers: authed({ cookie: cookieHeader }) },
      );
      expect(res.headers.get('location')).toBe('/app?linear_error=oauth_error');
      expectCookiesCleared(res);
    },
  );

  it('redirects with exchange_failed and logs ERROR when the code exchange fails', async () => {
    const oauth = stubOAuth({
      exchangeCode: () =>
        Promise.reject(new Error('Linear token request (authorization_code) failed: HTTP 400 invalid_grant')),
    });
    const { app, store } = setup({ oauth });
    const { state, cookieHeader } = await startAuth(app);
    const res = await app.request(`/api/linear/callback?code=c&state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.headers.get('location')).toBe('/app?linear_error=exchange_failed');
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
    expectCookiesCleared(res);
    expect(parsedLogs()).toEqual([
      {
        severity: 'ERROR',
        message: 'Linear code exchange failed',
        error: {
          name: 'Error',
          message: 'Linear token request (authorization_code) failed: HTTP 400 invalid_grant',
        },
      },
    ]);
  });

  it('redirects with exchange_failed when the code is missing', async () => {
    const { app, oauth } = setup();
    const { state, cookieHeader } = await startAuth(app);
    const res = await app.request(`/api/linear/callback?state=${encodeURIComponent(state)}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(res.headers.get('location')).toBe('/app?linear_error=exchange_failed');
    expect(oauth.exchanged).toEqual([]);
    expectCookiesCleared(res);
  });
});

describe('POST /api/linear/disconnect', () => {
  it('revokes both tokens at Linear and clears the store', async () => {
    const { app, store, oauth } = setup();
    await store.saveTokens(USER.sub, USER.email, TOKENS);
    const res = await app.request('/api/linear/disconnect', { method: 'POST', headers: authed({ origin: ORIGIN }) });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(oauth.revoked.sort()).toEqual(['access-0', 'refresh-0']);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
  });

  it('skips a missing refresh token', async () => {
    const { app, store, oauth } = setup();
    await store.saveTokens(USER.sub, USER.email, { ...TOKENS, refreshToken: null });
    await app.request('/api/linear/disconnect', { method: 'POST', headers: authed({ origin: ORIGIN }) });
    expect(oauth.revoked).toEqual(['access-0']);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
  });

  it('succeeds when not connected', async () => {
    const { app, oauth } = setup();
    const res = await app.request('/api/linear/disconnect', { method: 'POST', headers: authed({ origin: ORIGIN }) });
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(oauth.revoked).toEqual([]);
  });

  it('does not wipe or revoke newly reconnected tokens if callback saves between getTokenRecord and clearTokens', async () => {
    const base = createMemoryStore();
    const freshTokens: LinearTokens = { accessToken: 'access-fresh', refreshToken: 'refresh-fresh', expiresAt: null };
    let injected = false;
    const store: Store = {
      ...base,
      async getTokenRecord(sub) {
        const res = await base.getTokenRecord(sub);
        if (!injected) {
          injected = true;
          // Simulate a concurrent /callback saving fresh tokens right after disconnect reads old tokens.
          await base.saveTokens(sub, USER.email, freshTokens);
        }
        return res;
      },
    };
    await base.saveTokens(USER.sub, USER.email, TOKENS);
    const { app, oauth } = setup({ store });

    const res = await app.request('/api/linear/disconnect', { method: 'POST', headers: authed({ origin: ORIGIN }) });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(oauth.revoked).toEqual([]);
    await expect(base.getTokens(USER.sub)).resolves.toEqual(freshTokens);
  });

  it('retries and clears + revokes rotated tokens when a concurrent refresh happens during disconnect', async () => {
    const base = createMemoryStore();
    const rotatedTokens: LinearTokens = {
      accessToken: 'access-rotated',
      refreshToken: 'refresh-rotated',
      expiresAt: null,
    };
    let rotated = false;
    const store: Store = {
      ...base,
      async getTokenRecord(sub) {
        const res = await base.getTokenRecord(sub);
        if (!rotated && res) {
          rotated = true;
          // Simulate a concurrent token refresh rotating tokens on the same grant.
          await base.swapTokens(sub, TOKENS.refreshToken ?? '', rotatedTokens);
        }
        return res;
      },
    };
    await base.saveTokens(USER.sub, USER.email, TOKENS);
    const { app, oauth } = setup({ store });

    const res = await app.request('/api/linear/disconnect', { method: 'POST', headers: authed({ origin: ORIGIN }) });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(oauth.revoked.sort()).toEqual(['access-rotated', 'refresh-rotated']);
    await expect(base.getTokens(USER.sub)).resolves.toBeNull();
  });

  it('returns 409 if disconnect exhausts retries against repeated concurrent refreshes', async () => {
    const base = createMemoryStore();
    let seq = 0;
    const store: Store = {
      ...base,
      async getTokenRecord(sub) {
        const res = await base.getTokenRecord(sub);
        if (res && res.tokens.refreshToken) {
          seq += 1;
          await base.swapTokens(sub, res.tokens.refreshToken, {
            accessToken: `access-${String(seq)}`,
            refreshToken: `refresh-${String(seq)}`,
            expiresAt: null,
          });
        }
        return res;
      },
    };
    await base.saveTokens(USER.sub, USER.email, TOKENS);
    const { app, oauth } = setup({ store });

    const res = await app.request('/api/linear/disconnect', { method: 'POST', headers: authed({ origin: ORIGIN }) });
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: 'Disconnect conflicted with a concurrent token refresh; please try again.',
    });
    expect(oauth.revoked).toEqual([]);
    expect((await base.getTokens(USER.sub))?.accessToken).toBe('access-4');
  });

  it('does not wipe newly reconnected tokens saved while revoke is in flight', async () => {
    const store = createMemoryStore();
    const freshTokens: LinearTokens = { accessToken: 'access-fresh', refreshToken: 'refresh-fresh', expiresAt: null };
    let savedDuringRevoke = false;
    const oauth = stubOAuth({
      async revoke(token) {
        oauth.revoked.push(token);
        if (!savedDuringRevoke) {
          savedDuringRevoke = true;
          await store.saveTokens(USER.sub, USER.email, freshTokens);
        }
      },
    });
    await store.saveTokens(USER.sub, USER.email, TOKENS);
    const { app } = setup({ store, oauth });

    const res = await app.request('/api/linear/disconnect', { method: 'POST', headers: authed({ origin: ORIGIN }) });
    expect(res.status).toBe(200);
    expect(oauth.revoked.sort()).toEqual(['access-0', 'refresh-0']);
    await expect(store.getTokens(USER.sub)).resolves.toEqual(freshTokens);
  });
});

describe('POST /api/linear/graphql', () => {
  const QUERY = { query: 'query($id: String!) { issue(id: $id) { id } }', variables: { id: 'ISS-1' } };

  async function connected(opts: Parameters<typeof setup>[0] = {}) {
    const ctx = setup(opts);
    await ctx.store.saveTokens(USER.sub, USER.email, TOKENS);
    return ctx;
  }

  it('relays query and variables with the bearer token and passes through a 200', async () => {
    const { app, linear } = await connected();
    const res = await app.request('/api/linear/graphql', post(JSON.stringify({ ...QUERY, extra: 'dropped' })));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ data: { viewer: { id: 'u1' } } });
    expect(linear.calls).toEqual([
      { url: 'https://api.linear.app/graphql', authorization: 'Bearer access-0', body: QUERY },
    ]);
  });

  it('passes through a 429 with retry-after', async () => {
    const limited = { errors: [{ message: 'Rate limited', extensions: { code: 'RATELIMITED' } }] };
    const { app } = await connected({ replies: [json(limited, 429, { 'retry-after': '3' })] });
    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('3');
    await expect(res.json()).resolves.toEqual(limited);
  });

  it('passes through a GraphQL error body with its 400 status', async () => {
    const body = { errors: [{ message: 'Syntax Error' }] };
    const { app } = await connected({ replies: [json(body, 400)] });
    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual(body);
  });

  it('force-refreshes and retries once on a Linear 401, then returns the 200', async () => {
    const { app, store, oauth, linear } = await connected({
      replies: [json({ error: 'unauthorized' }, 401), json({ data: { ok: true } })],
    });
    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ data: { ok: true } });
    expect(oauth.refreshed).toEqual(['refresh-0']);
    expect(linear.calls.map((c) => c.authorization)).toEqual(['Bearer access-0', 'Bearer access-1']);
    expect((await store.getTokens(USER.sub))?.accessToken).toBe('access-1');
  });

  it('clears the tokens and asks to reconnect when Linear returns 401 twice (Review Focus 3)', async () => {
    const { app, store, linear } = await connected({ replies: [json({ error: 'unauthorized' }, 401)] });
    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual(RECONNECT);
    expect(linear.calls).toHaveLength(2);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
  });

  it('does not clear freshly reconnected tokens when a double-401 races with a reconnect', async () => {
    const reconnectedTokens = { accessToken: 'access-fresh', refreshToken: 'refresh-fresh', expiresAt: null };
    const store = createMemoryStore();
    const { app, linear } = await connected({
      store,
      replies: [
        json({ error: 'unauthorized' }, 401),
        async () => {
          // While the second Linear call is in flight, the user reconnects and saves new tokens.
          await store.saveTokens(USER.sub, USER.email, reconnectedTokens);
          return json({ error: 'unauthorized' }, 401)();
        },
      ],
    });

    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual(RECONNECT);
    expect(linear.calls).toHaveLength(2);
    // Freshly saved tokens must NOT be wiped by the stale double-401
    await expect(store.getTokens(USER.sub)).resolves.toEqual(reconnectedTokens);
  });

  it('does not clear freshly reconnected grant with refreshToken: null when a double-401 races', async () => {
    const reconnectedTokens = { accessToken: 'access-fresh-no-rt', refreshToken: null, expiresAt: null };
    const store = createMemoryStore();
    const { app, linear } = await connected({
      store,
      replies: [
        json({ error: 'unauthorized' }, 401),
        async () => {
          // Reconnect saves tokens with refreshToken: null
          await store.saveTokens(USER.sub, USER.email, reconnectedTokens);
          return json({ error: 'unauthorized' }, 401)();
        },
      ],
    });

    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual(RECONNECT);
    expect(linear.calls).toHaveLength(2);
    await expect(store.getTokens(USER.sub)).resolves.toEqual(reconnectedTokens);
  });

  it('asks to reconnect when not connected', async () => {
    const { app, linear } = setup();
    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual(RECONNECT);
    expect(linear.calls).toEqual([]);
  });

  it('asks to reconnect when the forced refresh needs reauthorization', async () => {
    const oauth = stubOAuth({
      refresh: () => Promise.reject(new LinearReauthRequired()),
    });
    const { app, store } = await connected({ oauth, replies: [json({}, 401)] });
    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual(RECONNECT);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
  });

  it('returns 502 and keeps the tokens when the refresh fails for another reason', async () => {
    const oauth = stubOAuth({
      refresh: () => Promise.reject(new Error('Linear token request (refresh_token) failed: HTTP 500')),
    });
    const { app, store } = await connected({ oauth, replies: [json({}, 401)] });
    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(502);
    await expect(store.getTokens(USER.sub)).resolves.toEqual(TOKENS);
  });

  it('returns 413 for a body over 1 MB', async () => {
    const { app, linear } = await connected();
    const big = JSON.stringify({ query: 'x'.repeat(1024 * 1024) });
    const res = await app.request('/api/linear/graphql', post(big));
    expect(res.status).toBe(413);
    expect(linear.calls).toEqual([]);
  });

  it('returns 413 for a streamed body over 1 MB with no Content-Length', async () => {
    const { app, linear } = await connected();
    const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 20) controller.enqueue(chunk);
        else controller.close();
      },
    });
    const init: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      headers: authed({ origin: ORIGIN, 'content-type': 'application/json' }),
      body: stream,
      duplex: 'half',
    };
    const req = new Request(`http://localhost/api/linear/graphql`, init);
    expect(req.headers.get('content-length')).toBeNull();
    const res = await app.request(req);
    expect(res.status).toBe(413);
    expect(linear.calls).toEqual([]);
  });

  it('accepts a body just under 1 MB', async () => {
    const { app } = await connected();
    const body = JSON.stringify({ query: 'x'.repeat(1024 * 1024 - 20) });
    expect(body.length).toBeLessThanOrEqual(1024 * 1024);
    const res = await app.request('/api/linear/graphql', post(body));
    expect(res.status).toBe(200);
  });

  it.each([
    ['invalid JSON', '{'],
    ['an array', '[]'],
    ['null', 'null'],
    ['a missing query', '{"variables":{}}'],
    ['a non-string query', '{"query":42}'],
    ['non-object variables', '{"query":"{ a }","variables":"x"}'],
  ])('returns 400 for %s', async (_name, body) => {
    const { app, linear } = await connected();
    const res = await app.request('/api/linear/graphql', post(body));
    expect(res.status).toBe(400);
    expect(linear.calls).toEqual([]);
  });

  it('returns 502 when Linear cannot be reached', async () => {
    const { app } = await connected({
      replies: [
        () => {
          throw new TypeError('fetch failed');
        },
      ],
    });
    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(502);
  });

  it.each([
    [
      'Linear cannot be reached',
      {
        replies: [
          () => {
            throw new TypeError('fetch failed');
          },
        ],
      },
    ],
    [
      'the forced refresh fails',
      {
        oauth: stubOAuth({
          refresh: () => Promise.reject(new Error('Linear token request (refresh_token) failed: HTTP 500')),
        }),
        replies: [json({}, 401)],
      },
    ],
  ])('never logs tokens, secrets or request bodies and logs ERROR when %s', async (_name, opts) => {
    const { app } = await connected(opts);
    const res = await app.request(
      '/api/linear/graphql',
      post(JSON.stringify({ query: 'secret-query-text', variables: { v: 'secret-variable' } })),
    );
    expect(res.status).toBe(502);
    const entries = parsedLogs();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      severity: 'ERROR',
      message: 'Linear GraphQL relay failed',
    });
    const logged = logLines.join('\n');
    for (const secret of ['access-', 'refresh-', config.linearClientSecret, 'secret-query-text', 'secret-variable']) {
      expect(logged).not.toContain(secret);
    }
  });

  it('logs ERROR with HTTP status when Linear GraphQL returns a non-JSON body', async () => {
    const { app } = await connected({
      replies: [() => new Response('<html>502 Bad Gateway</html>', { status: 502 })],
    });
    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(502);
    expect(parsedLogs()).toEqual([
      {
        severity: 'ERROR',
        message: 'Linear GraphQL returned a non-JSON body',
        status: 502,
      },
    ]);
  });

  it('rate-limits per user with 429 + Retry-After, isolates users, and resets after windowMs', async () => {
    let clock = 1_000_000;
    const { app, store, linear } = await connected({
      graphqlRateLimit: { maxRequests: 2, windowMs: 10_000, now: () => clock },
    });
    await store.saveTokens(BOB.sub, BOB.email, TOKENS);

    const reqAs = (user: string) =>
      app.request('/api/linear/graphql', {
        method: 'POST',
        headers: { 'x-test-user': user, origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify(QUERY),
      });

    expect((await reqAs('1')).status).toBe(200);
    clock += 1_000;
    expect((await reqAs('1')).status).toBe(200);

    // 3rd request within window is rejected without calling Linear.
    const limited = await reqAs('1');
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(limited.headers.get('retry-after')).toBe('9');
    await expect(limited.json()).resolves.toEqual({ error: 'Too many Linear requests; please try again shortly.' });
    expect(linear.calls).toHaveLength(2);

    // Another user is unaffected.
    expect((await reqAs('bob')).status).toBe(200);
    expect(linear.calls).toHaveLength(3);

    // Advancing past the first request's window expires it and allows another request.
    clock += 9_000;
    expect((await reqAs('1')).status).toBe(200);
    expect(linear.calls).toHaveLength(4);
  });
});
