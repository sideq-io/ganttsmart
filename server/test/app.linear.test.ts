import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type AppDeps } from '../src/app.js';
import type { Config } from '../src/config.js';
import { UnauthorizedError, type Identity } from '../src/identity.js';
import { LinearReauthRequired, type LinearOAuth } from '../src/linear/oauth.js';
import { createMemoryStore } from '../src/store/memory.js';
import type { LinearTokens, Store } from '../src/store/types.js';

const ORIGIN = 'https://gantt.example.com';
const USER: Identity = { sub: 'accounts.google.com:1', email: 'someone@bluecore.energy' };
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

/** Requests carrying `x-test-user` are authenticated as USER; anything else is rejected. */
const identify: AppDeps['identify'] = async (req) => {
  if (req.headers.get('x-test-user') === null) throw new UnauthorizedError('Missing IAP assertion');
  return { ...USER };
};

interface OAuthStub extends LinearOAuth {
  exchanged: string[];
  refreshed: string[];
  revoked: string[];
}

function stubOAuth(overrides: Partial<LinearOAuth> = {}): OAuthStub {
  let issued = 0;
  const stub: OAuthStub = {
    exchanged: [],
    refreshed: [],
    revoked: [],
    authorizeUrl: (state) => `https://linear.app/oauth/authorize?state=${state}`,
    async exchangeCode(code) {
      stub.exchanged.push(code);
      return { accessToken: 'access-new', refreshToken: 'refresh-new', expiresAt: null };
    },
    async refresh(refreshToken) {
      stub.refreshed.push(refreshToken);
      issued++;
      return { accessToken: `access-${issued}`, refreshToken: `refresh-${issued}`, expiresAt: null };
    },
    async revoke(token) {
      stub.revoked.push(token);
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
    calls.push({
      url: String(input),
      authorization: headers.get('authorization'),
      body: JSON.parse(String(init?.body)),
    });
    return await replies[Math.min(calls.length - 1, replies.length - 1)]();
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const json =
  (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function setup(opts: { oauth?: OAuthStub; replies?: (() => Response | Promise<Response>)[]; store?: Store } = {}) {
  const store = opts.store ?? createMemoryStore();
  const oauth = opts.oauth ?? stubOAuth();
  const linear = stubFetch(opts.replies ?? [json({ data: { viewer: { id: 'u1' } } })]);
  const app = createApp({ config, identify, store, oauth, fetch: linear.fetch });
  return { app, store, oauth, linear };
}

const authed = (headers: Record<string, string> = {}) => ({ 'x-test-user': '1', ...headers });
const post = (body: string, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: authed({ origin: ORIGIN, 'content-type': 'application/json', ...headers }),
  body,
});

/** The `linear_oauth_state` value from a Set-Cookie header. */
function stateFrom(res: Response): string {
  const match = /linear_oauth_state=([^;]*)/.exec(res.headers.get('set-cookie') ?? '');
  if (!match) throw new Error('no state cookie');
  return match[1];
}

/** Collects `name=value` cookie pairs from `Set-Cookie` headers into a `Cookie` request header string. */
function cookiesFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((header) => header.split(';', 1)[0])
    .filter((pair) => !pair.endsWith('='))
    .join('; ');
}

let logLines: string[];
let stdoutSpy: ReturnType<typeof vi.spyOn>;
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
      identify: async () => {
        throw new UnauthorizedError('Invalid IAP assertion (ERR_JWKS_TIMEOUT)', { cause });
      },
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
      identify: async () => {
        throw new TypeError('boom');
      },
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
  it('sets the state cookie and redirects to Linear', async () => {
    const { app } = setup();
    const res = await app.request('/api/linear/authorize', { headers: authed() });
    expect(res.status).toBe(302);
    const state = stateFrom(res);
    expect(state).toMatch(/^[0-9a-f]{64}$/);
    expect(res.headers.get('location')).toBe(`https://linear.app/oauth/authorize?state=${state}`);

    const cookie = res.headers.get('set-cookie') ?? '';
    const attrs = cookie.split(';').map((s) => s.trim());
    expect(attrs).toEqual(expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/api/linear', 'Max-Age=600']));
    expect(attrs).not.toContain('Secure');
  });

  it('includes Secure attribute on cookie when in production', async () => {
    const prodApp = createApp({
      config: { ...config, isProduction: true },
      identify,
      store: createMemoryStore(),
      oauth: stubOAuth(),
    });
    const res = await prodApp.request('/api/linear/authorize', { headers: authed() });
    expect(res.status).toBe(302);
    const cookie = res.headers.get('set-cookie') ?? '';
    const attrs = cookie.split(';').map((s) => s.trim());
    expect(attrs).toContain('Secure');
  });

  it('uses a different state each time', async () => {
    const { app } = setup();
    const a = stateFrom(await app.request('/api/linear/authorize', { headers: authed() }));
    const b = stateFrom(await app.request('/api/linear/authorize', { headers: authed() }));
    expect(a).not.toBe(b);
  });

  it('stores ?project= in a cookie for the callback redirect', async () => {
    const { app } = setup();
    const res = await app.request('/api/linear/authorize?project=proj-2', { headers: authed() });
    expect(res.status).toBe(302);
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('linear_oauth_project=proj-2');
  });

  it('stores ?initiative= in a cookie for the callback redirect', async () => {
    const { app } = setup();
    const res = await app.request('/api/linear/authorize?initiative=init-1', { headers: authed() });
    expect(res.status).toBe(302);
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('linear_oauth_initiative=init-1');
  });

  it('stores ?scope=workspace in a cookie for the callback redirect', async () => {
    const { app } = setup();
    const res = await app.request('/api/linear/authorize?scope=workspace', { headers: authed() });
    expect(res.status).toBe(302);
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('linear_oauth_scope=workspace');
  });
});

describe('GET /api/linear/callback', () => {
  const STATE = 'a'.repeat(64);

  async function callback(app: ReturnType<typeof setup>['app'], query: string, cookieState: string | null = STATE) {
    const headers = authed(cookieState === null ? {} : { cookie: `linear_oauth_state=${cookieState}` });
    return app.request(`/api/linear/callback?${query}`, { headers });
  }

  function expectCookieCleared(res: Response) {
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/^linear_oauth_state=;/);
    expect(cookie).toContain('Max-Age=0');
    expect(cookie).toContain('Path=/api/linear');
  }

  it('saves tokens and redirects to /app when the state matches', async () => {
    const { app, store, oauth } = setup();
    const res = await callback(app, `code=the-code&state=${STATE}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app');
    expect(oauth.exchanged).toEqual(['the-code']);
    await expect(store.getTokens(USER.sub)).resolves.toEqual({
      accessToken: 'access-new',
      refreshToken: 'refresh-new',
      expiresAt: null,
    });
    expectCookieCleared(res);
  });

  it('revokes previous tokens when reconnecting', async () => {
    const { app, store, oauth } = setup();
    await store.saveTokens(USER.sub, USER.email, {
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      expiresAt: null,
    });
    const res = await callback(app, `code=the-code&state=${STATE}`);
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
      revoke: async () => {
        throw new Error('revoke endpoint down');
      },
    });
    const { app, store } = setup({ oauth });
    await store.saveTokens(USER.sub, USER.email, {
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      expiresAt: null,
    });
    const res = await callback(app, `code=the-code&state=${STATE}`);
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
      saveTokens: async () => {
        throw new Error('store down');
      },
    };
    await base.saveTokens(USER.sub, USER.email, {
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      expiresAt: null,
    });
    const { app, oauth } = setup({ store });
    const res = await callback(app, `code=the-code&state=${STATE}`);
    expect(res.headers.get('location')).toBe('/app?linear_error=exchange_failed');
    expect(oauth.revoked).toEqual([]);
  });

  it('does not revoke old tokens that match the newly issued ones', async () => {
    const oauth = stubOAuth({
      async exchangeCode() {
        return { accessToken: 'kept-access', refreshToken: 'refresh-new', expiresAt: null };
      },
    });
    const { app, store } = setup({ oauth });
    await store.saveTokens(USER.sub, USER.email, {
      accessToken: 'kept-access',
      refreshToken: 'old-refresh',
      expiresAt: null,
    });
    const res = await callback(app, `code=the-code&state=${STATE}`);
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
    const res = await callback(app, `code=the-code&state=${STATE}`);
    expect(res.status).toBe(302);
    expect(oauth.revoked).toEqual(['old-dup']);
  });

  it('preserves linear_oauth_project across callback success and error redirects and clears the cookie', async () => {
    const { app } = setup();
    const okRes = await app.request(`/api/linear/callback?code=the-code&state=${STATE}`, {
      headers: authed({ cookie: `linear_oauth_state=${STATE}; linear_oauth_project=proj-2` }),
    });
    expect(okRes.status).toBe(302);
    expect(okRes.headers.get('location')).toBe('/app?project=proj-2');
    const okCookie = okRes.headers.get('set-cookie') ?? '';
    expect(okCookie).toContain('linear_oauth_project=;');

    const errRes = await app.request(`/api/linear/callback?error=access_denied&state=${STATE}`, {
      headers: authed({ cookie: `linear_oauth_state=${STATE}; linear_oauth_project=proj-2` }),
    });
    expect(errRes.status).toBe(302);
    expect(errRes.headers.get('location')).toBe('/app?linear_error=access_denied&project=proj-2');
  });

  it('preserves ?initiative=init-1 scope cookie from /api/linear/authorize across /api/linear/callback and redirects to /app?initiative=init-1', async () => {
    const { app } = setup();
    const authRes = await app.request('/api/linear/authorize?initiative=init-1', { headers: authed() });
    expect(authRes.status).toBe(302);
    const state = stateFrom(authRes);
    const cookieHeader = cookiesFrom(authRes);
    expect(cookieHeader).toContain('linear_oauth_initiative=init-1');

    const okRes = await app.request(`/api/linear/callback?code=the-code&state=${state}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(okRes.status).toBe(302);
    expect(okRes.headers.get('location')).toBe('/app?initiative=init-1');
    const okCookie = okRes.headers.get('set-cookie') ?? '';
    expect(okCookie).toContain('linear_oauth_initiative=;');

    const errRes = await app.request(`/api/linear/callback?error=access_denied&state=${state}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(errRes.status).toBe(302);
    expect(errRes.headers.get('location')).toBe('/app?linear_error=access_denied&initiative=init-1');
  });

  it('preserves ?scope=workspace cookie from /api/linear/authorize across /api/linear/callback and redirects to /app?scope=workspace', async () => {
    const { app } = setup();
    const authRes = await app.request('/api/linear/authorize?scope=workspace', { headers: authed() });
    expect(authRes.status).toBe(302);
    const state = stateFrom(authRes);
    const cookieHeader = cookiesFrom(authRes);
    expect(cookieHeader).toContain('linear_oauth_scope=workspace');

    const okRes = await app.request(`/api/linear/callback?code=the-code&state=${state}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(okRes.status).toBe(302);
    expect(okRes.headers.get('location')).toBe('/app?scope=workspace');
    const okCookie = okRes.headers.get('set-cookie') ?? '';
    expect(okCookie).toContain('linear_oauth_scope=;');

    const errRes = await app.request(`/api/linear/callback?error=access_denied&state=${state}`, {
      headers: authed({ cookie: cookieHeader }),
    });
    expect(errRes.status).toBe(302);
    expect(errRes.headers.get('location')).toBe('/app?linear_error=access_denied&scope=workspace');
  });

  it('redirects with invalid_state and saves nothing when the state does not match', async () => {
    const { app, store, oauth } = setup();
    const res = await callback(app, `code=the-code&state=${'b'.repeat(64)}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app?linear_error=invalid_state');
    expect(oauth.exchanged).toEqual([]);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
    // In-flight OAuth cookie must NOT be cleared on invalid state
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it.each([
    ['no cookie', `code=c&state=${STATE}`, null],
    ['no state param', 'code=c', STATE],
    ['a shorter state', `code=c&state=${STATE.slice(1)}`, STATE],
    ['an empty state and cookie', 'code=c&state=', ''],
  ])('redirects with invalid_state on %s', async (_name, query, cookieState) => {
    const { app, store, oauth } = setup();
    const res = await callback(app, query, cookieState);
    expect(res.headers.get('location')).toBe('/app?linear_error=invalid_state');
    expect(oauth.exchanged).toEqual([]);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('passes through error=access_denied (Review Focus 5)', async () => {
    const { app, store, oauth } = setup();
    const res = await callback(app, `error=access_denied&state=${STATE}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app?linear_error=access_denied');
    expect(oauth.exchanged).toEqual([]);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
    expectCookieCleared(res);
  });

  it('does not honour ?error= and preserves cookies when state does not match', async () => {
    const { app, store, oauth } = setup();
    const res = await callback(app, 'error=access_denied&state=wrong-state');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/app?linear_error=invalid_state');
    expect(oauth.exchanged).toEqual([]);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('does not honour ?error= and preserves cookies when state is missing', async () => {
    const { app, store, oauth } = setup();
    const res = await callback(app, 'error=access_denied');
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
      const res = await callback(app, `error=${encodeURIComponent(error)}&state=${STATE}`);
      expect(res.headers.get('location')).toBe('/app?linear_error=oauth_error');
      expectCookieCleared(res);
    },
  );

  it('redirects with exchange_failed and logs ERROR when the code exchange fails', async () => {
    const oauth = stubOAuth({
      exchangeCode: async () => {
        throw new Error('Linear token request (authorization_code) failed: HTTP 400 invalid_grant');
      },
    });
    const { app, store } = setup({ oauth });
    const res = await callback(app, `code=c&state=${STATE}`);
    expect(res.headers.get('location')).toBe('/app?linear_error=exchange_failed');
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
    expectCookieCleared(res);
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
    const res = await callback(app, `state=${STATE}`);
    expect(res.headers.get('location')).toBe('/app?linear_error=exchange_failed');
    expect(oauth.exchanged).toEqual([]);
    expectCookieCleared(res);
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
      refresh: async () => {
        throw new LinearReauthRequired();
      },
    });
    const { app, store } = await connected({ oauth, replies: [json({}, 401)] });
    const res = await app.request('/api/linear/graphql', post(JSON.stringify(QUERY)));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual(RECONNECT);
    await expect(store.getTokens(USER.sub)).resolves.toBeNull();
  });

  it('returns 502 and keeps the tokens when the refresh fails for another reason', async () => {
    const oauth = stubOAuth({
      refresh: async () => {
        throw new Error('Linear token request (refresh_token) failed: HTTP 500');
      },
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
    const req = new Request(`http://localhost/api/linear/graphql`, {
      method: 'POST',
      headers: authed({ origin: ORIGIN, 'content-type': 'application/json' }),
      body: stream,
      duplex: 'half',
    } as RequestInit);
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
          refresh: async () => {
            throw new Error('Linear token request (refresh_token) failed: HTTP 500');
          },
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
});
