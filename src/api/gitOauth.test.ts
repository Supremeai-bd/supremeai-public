import { describe, expect, it, vi } from 'vitest';
import { createApiApp, type ApiBindings, type ApiDeps } from './app';
import { onRequest as edgeGitOauth } from '../../functions/api/git/oauth/[[path]]';

// বাংলা মন্তব্য (#582): Git OAuth এক Hono কপি — stateless cookie state, scope, base URL নীতি,
// 501/400/404/405/429, token exchange সফল/ব্যর্থ/timeout, এবং popup HTML-এর নিরাপত্তা।

const ORIGIN = 'https://studio.example.com';
const CONFIGURED: ApiBindings = {
  GITHUB_CLIENT_ID: 'gh_id',
  GITHUB_CLIENT_SECRET: 'gh_secret',
  GITLAB_CLIENT_ID: 'gl_id',
  GITLAB_CLIENT_SECRET: 'gl_secret',
  GITLAB_HOST: 'https://gitlab.acme.dev',
};

function makeApp(deps: ApiDeps = {}) {
  return createApiApp({ fetchGatewayJson: async () => null, ...deps });
}

function tokenFetch(body: unknown, status = 200) {
  return vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
  );
}

async function startFlow(
  app: ReturnType<typeof makeApp>,
  provider: 'github' | 'gitlab',
  env: ApiBindings,
  query = ''
) {
  const res = await app.request(`${ORIGIN}/api/git/oauth/${provider}/url${query}`, {}, env);
  expect(res.status).toBe(200);
  const json = (await res.json()) as { url: string; callbackUrl: string };
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  const state = new URL(json.url).searchParams.get('state') || '';
  return { json, cookie, state };
}

describe('Hono /api/git/oauth (Node + Edge single copy)', () => {
  it('reports configuration and callback URLs from the request origin, no-store', async () => {
    const res = await makeApp().request(`${ORIGIN}/api/git/oauth/status`, {}, {});
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      githubConfigured: false,
      gitlabConfigured: false,
      githubCallbackUrl: `${ORIGIN}/api/git/oauth/github/callback`,
      gitlabCallbackUrl: `${ORIGIN}/api/git/oauth/gitlab/callback`,
    });
  });

  it('ignores client forwarded headers on Edge but honours validated ones on Node; APP_URL wins', async () => {
    const headers = { 'x-forwarded-host': 'evil.example.net', 'x-forwarded-proto': 'http' };
    const edge = await makeApp().request(`${ORIGIN}/api/git/oauth/status`, { headers }, {});
    expect(((await edge.json()) as { githubCallbackUrl: string }).githubCallbackUrl).toBe(
      `${ORIGIN}/api/git/oauth/github/callback`
    );

    const node = await makeApp({ trustForwardedHost: true }).request(
      `${ORIGIN}/api/git/oauth/status`,
      { headers },
      {}
    );
    expect(((await node.json()) as { githubCallbackUrl: string }).githubCallbackUrl).toBe(
      'http://evil.example.net/api/git/oauth/github/callback'
    );

    const pinned = await makeApp({ trustForwardedHost: true }).request(
      `${ORIGIN}/api/git/oauth/status`,
      { headers },
      { APP_URL: 'https://app.supremeai.bd/' }
    );
    expect(((await pinned.json()) as { githubCallbackUrl: string }).githubCallbackUrl).toBe(
      'https://app.supremeai.bd/api/git/oauth/github/callback'
    );
  });

  it('accepts legacy *_OAUTH_* env aliases', async () => {
    const res = await makeApp().request(
      `${ORIGIN}/api/git/oauth/status`,
      {},
      { GITHUB_OAUTH_CLIENT_ID: 'a', GITHUB_OAUTH_CLIENT_SECRET: 'b' }
    );
    expect(((await res.json()) as { githubConfigured: boolean }).githubConfigured).toBe(true);
  });

  it('returns 501 when unconfigured, 400 for unknown providers and untrusted GitLab hosts', async () => {
    const app = makeApp();
    const unconfigured = await app.request(`${ORIGIN}/api/git/oauth/github/url`, {}, {});
    expect(unconfigured.status).toBe(501);
    expect(await unconfigured.json()).toMatchObject({
      configured: false,
      provider: 'github',
      callbackUrl: `${ORIGIN}/api/git/oauth/github/callback`,
    });
    expect(unconfigured.headers.get('set-cookie')).toBeNull();

    const bad = await app.request(`${ORIGIN}/api/git/oauth/bitbucket/url`, {}, CONFIGURED);
    expect(bad.status).toBe(400);

    const host = await app.request(
      `${ORIGIN}/api/git/oauth/gitlab/url?host=${encodeURIComponent('https://evil.example.org')}`,
      {},
      CONFIGURED
    );
    expect(host.status).toBe(400);
    expect(((await host.json()) as { error: string }).error).toMatch(/Untrusted GitLab host/);
  });

  it('completes the GitHub flow with a one-time HttpOnly state cookie', async () => {
    const send = tokenFetch({ access_token: 'gho_secret_token' });
    const app = makeApp({ fetch: send as unknown as typeof fetch });
    const { json, cookie, state } = await startFlow(app, 'github', CONFIGURED);
    const authorize = new URL(json.url);
    expect(authorize.origin + authorize.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(authorize.searchParams.get('scope')).toBe('repo read:user');
    expect(authorize.searchParams.get('redirect_uri')).toBe(json.callbackUrl);
    expect(state).toMatch(/^[0-9a-f]{32}$/);
    expect(cookie).toBe(`supremeai_git_oauth_state=github%3A${state}`);

    const res = await app.request(
      `${ORIGIN}/api/git/oauth/github/callback?code=abc&state=${state}`,
      { headers: { Cookie: cookie } },
      CONFIGURED
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
    const html = await res.text();
    expect(html).toContain('"type":"SUPREMEAI_GIT_OAUTH_SUCCESS"');
    expect(html).toContain('"token":"gho_secret_token"');
    expect(html).toContain(`,"${ORIGIN}");`);

    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(String(url)).toBe('https://github.com/login/oauth/access_token');
    expect(JSON.parse(String(init?.body))).toEqual({
      client_id: 'gh_id',
      client_secret: 'gh_secret',
      code: 'abc',
      redirect_uri: `${ORIGIN}/api/git/oauth/github/callback`,
    });
  });

  it('completes the GitLab flow against the host pinned in the state cookie', async () => {
    const send = tokenFetch({ access_token: 'glpat_x' });
    const app = makeApp({ fetch: send as unknown as typeof fetch });
    const { json, cookie, state } = await startFlow(
      app,
      'gitlab',
      CONFIGURED,
      `?host=${encodeURIComponent('https://gitlab.acme.dev/')}`
    );
    expect(json.url.startsWith('https://gitlab.acme.dev/oauth/authorize?')).toBe(true);
    expect(new URL(json.url).searchParams.get('scope')).toBe('api read_user');

    // বাংলা মন্তব্য: trailing-slash callback পাথও কাজ করে (Express 5-এর জন্য আলাদা নিবন্ধিত)
    const res = await app.request(
      `${ORIGIN}/api/git/oauth/gitlab/callback/?code=c1&state=${state}`,
      { headers: { Cookie: cookie } },
      CONFIGURED
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('"host":"https://gitlab.acme.dev"');
    expect(String(send.mock.calls[0][0])).toBe('https://gitlab.acme.dev/oauth/token');
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toMatchObject({
      grant_type: 'authorization_code',
      code: 'c1',
    });
  });

  it('rejects missing, mismatched or cross-provider state without calling the provider', async () => {
    const send = tokenFetch({ access_token: 'never' });
    const app = makeApp({ fetch: send as unknown as typeof fetch });
    const { cookie, state } = await startFlow(app, 'github', CONFIGURED);

    const cases: Array<[string, Record<string, string>]> = [
      [`/api/git/oauth/github/callback?code=abc&state=${state}`, {}],
      [`/api/git/oauth/github/callback?code=abc&state=${'0'.repeat(32)}`, { Cookie: cookie }],
      [`/api/git/oauth/gitlab/callback?code=abc&state=${state}`, { Cookie: cookie }],
      [`/api/git/oauth/github/callback?state=${state}`, { Cookie: cookie }],
    ];
    for (const [path, headers] of cases) {
      const res = await app.request(`${ORIGIN}${path}`, { headers }, CONFIGURED);
      expect(res.status).toBe(400);
      expect(await res.text()).toContain('SUPREMEAI_GIT_OAUTH_ERROR');
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('surfaces provider errors and timeouts as popup errors', async () => {
    const failing = makeApp({
      fetch: tokenFetch(
        { error_description: 'bad_verification_code' },
        200
      ) as unknown as typeof fetch,
    });
    const a = await startFlow(failing, 'github', CONFIGURED);
    const res = await failing.request(
      `${ORIGIN}/api/git/oauth/github/callback?code=x&state=${a.state}`,
      { headers: { Cookie: a.cookie } },
      CONFIGURED
    );
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('bad_verification_code');

    const timeout = vi.fn(async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError');
    });
    const slow = makeApp({ fetch: timeout as unknown as typeof fetch });
    const b = await startFlow(slow, 'github', CONFIGURED);
    const res2 = await slow.request(
      `${ORIGIN}/api/git/oauth/github/callback?code=x&state=${b.state}`,
      { headers: { Cookie: b.cookie } },
      CONFIGURED
    );
    expect(await res2.text()).toContain('GitHub OAuth exchange timed out.');
  });

  it('escapes the payload so a hostile token cannot break out of the script tag', async () => {
    const app = makeApp({
      fetch: tokenFetch({
        access_token: '</script><script>alert(1)</script>',
      }) as unknown as typeof fetch,
    });
    const { cookie, state } = await startFlow(app, 'github', CONFIGURED);
    const html = await (
      await app.request(
        `${ORIGIN}/api/git/oauth/github/callback?code=x&state=${state}`,
        { headers: { Cookie: cookie } },
        CONFIGURED
      )
    ).text();
    expect(html).not.toContain('</script><script>alert(1)');
    expect(html).toContain('\\u003c/script>');
  });

  it('answers 405 for non-GET, 404 for unknown sub-paths, and 429 past 60/min per IP', async () => {
    const app = makeApp();
    const post = await app.request(`${ORIGIN}/api/git/oauth/status`, { method: 'POST' }, {});
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET');
    expect((await app.request(`${ORIGIN}/api/git/oauth/nope`, {}, {})).status).toBe(404);

    const limited = makeApp();
    const headers = { 'cf-connecting-ip': '203.0.113.9' };
    for (let i = 0; i < 60; i++) {
      expect(
        (await limited.request(`${ORIGIN}/api/git/oauth/status`, { headers }, {})).status
      ).toBe(200);
    }
    const blocked = await limited.request(`${ORIGIN}/api/git/oauth/status`, { headers }, {});
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
  });

  it('is served by the Pages one-line re-export through the Hono adapter', async () => {
    const res = await edgeGitOauth({
      request: new Request(`${ORIGIN}/api/git/oauth/status`),
      env: {},
    } as Parameters<typeof edgeGitOauth>[0]);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { githubConfigured: boolean }).githubConfigured).toBe(false);
  });
});
