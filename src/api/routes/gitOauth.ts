import { Hono } from 'hono';
import type { ApiContext, ApiDeps, ApiEnv } from '../app';
import { readEnv } from '../app';
import { createSlidingWindowRateLimiter, extractClientIp } from '../../shared/requestGuard';
import {
  timingSafeEqualStrings,
  validateEdgeGitLabHost,
} from '../../../functions/_lib/edgeHelpers';

/**
 * Git OAuth — `GET /api/git/oauth/{status, :provider/url, :provider/callback}` (Hono, Node + Cloudflare এক কপি)।
 *
 * বাংলা মন্তব্য — আগে দুই কপি ছিল, আচরণ আলাদা:
 *   - Express (`src/server/routes/gitOauth.ts`): state একটা in-memory Map-এ — একাধিক instance বা
 *     restart হলে callback "expired state" দিত; scope `repo read:user` / `api read_user`; অকনফিগারড 501।
 *   - Edge (`functions/api/git/oauth/[[path]].ts`): stateless HttpOnly cookie; scope শুধু `repo`/`api`;
 *     অকনফিগারড 400; token exchange-এ timeout ছিল, Node-এ ছিল না।
 * এখন:
 *   - state দুই রানটাইমেই stateless HttpOnly + SameSite=Lax cookie (`provider:state[:host]`), callback-এ
 *     timing-safe তুলনা, তারপর cookie মুছে ফেলা (এককালীন)। instance/isolate বদলালেও কাজ করে।
 *   - scope Node-এর superset, অকনফিগারড 501, ভুল provider 400, অজানা path 404, অন্য method 405।
 *   - প্রতি IP মিনিটে ৬০, সব response no-store, token exchange 10s deadline।
 *   - popup HTML-এ `Referrer-Policy: no-referrer` (callback URL-এর `code` বাইরে লিক না হয়)।
 *   - base URL: `APP_URL` (http/https হলে) → Node-এ (`deps.trustForwardedHost`) যাচাই করা
 *     `x-forwarded-proto/host` → নইলে request-এর নিজের origin। Edge-এ client-পাঠানো forwarded header
 *     বিশ্বাস করা হয় না।
 */

export const GIT_OAUTH_STATE_COOKIE = 'supremeai_git_oauth_state';
const STATE_TTL_SEC = 600;
const TOKEN_EXCHANGE_TIMEOUT_MS = 10_000;
const SAFE_HOST_PATTERN = /^(?:\[[a-fA-F0-9:]+\]|[a-zA-Z0-9.-]+)(?::\d{1,5})?$/;
const NO_STORE = { 'Cache-Control': 'no-store' } as const;

type GitProvider = 'github' | 'gitlab';

interface ProviderCredentials {
  clientId: string;
  clientSecret: string;
}

function parseProvider(raw: string | undefined): GitProvider | null {
  return raw === 'github' || raw === 'gitlab' ? raw : null;
}

function readCredentials(c: ApiContext, provider: GitProvider): ProviderCredentials {
  const prefix = provider === 'github' ? 'GITHUB' : 'GITLAB';
  const pick = (a: string, b: string) => (readEnv(c, a) || readEnv(c, b) || '').trim();
  return {
    clientId: pick(`${prefix}_CLIENT_ID`, `${prefix}_OAUTH_CLIENT_ID`),
    clientSecret: pick(`${prefix}_CLIENT_SECRET`, `${prefix}_OAUTH_CLIENT_SECRET`),
  };
}

/** বাংলা মন্তব্য: হেডার ইনজেকশন বা javascript:/data: প্রোটোকল ঠেকাতে কঠোর http/https ও host যাচাই। */
export function resolveAppBaseUrl(c: ApiContext, trustForwardedHost: boolean): string {
  const configured = (readEnv(c, 'APP_URL') || '').trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.origin;
    } catch {
      // বাংলা মন্তব্য: ভুল APP_URL হলে নিচের যাচাই করা request origin-এ নামা
    }
  }
  const own = new URL(c.req.url);
  if (!trustForwardedHost) return own.origin;
  const firstValue = (name: string) => (c.req.header(name) || '').split(',')[0].trim();
  const rawProto = firstValue('x-forwarded-proto').toLowerCase();
  const proto =
    rawProto === 'https' ? 'https' : rawProto === 'http' ? 'http' : own.protocol.slice(0, -1);
  const rawHost = firstValue('x-forwarded-host');
  const host = rawHost && SAFE_HOST_PATTERN.test(rawHost) ? rawHost : own.host;
  return `${proto}://${host}`;
}

function readCookie(header: string | undefined, name: string): string {
  if (!header) return '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1 || part.slice(0, idx).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      return '';
    }
  }
  return '';
}

function buildStateCookie(value: string, maxAgeSec: number, isHttps: boolean): string {
  return `${GIT_OAUTH_STATE_COOKIE}=${encodeURIComponent(value)}; Path=/api/git/oauth; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${isHttps ? '; Secure' : ''}`;
}

function generateHexNonce(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function renderPopup(
  payload: Record<string, unknown>,
  targetOrigin: string,
  clearCookie: string
): Response {
  const isError = payload.type !== 'SUPREMEAI_GIT_OAUTH_SUCCESS';
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeOrigin = JSON.stringify(targetOrigin).replace(/</g, '\\u003c');
  const message = isError
    ? 'OAuth authorization failed. You can close this window.'
    : 'Authorization complete. Returning to Studio...';
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>SupremeAI Git OAuth</title></head><body style="background:#090d16;color:#e2e8f0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;"><div style="text-align:center;max-width:380px;padding:24px;"><p>${message}</p></div><script>try{if(window.opener){window.opener.postMessage(${safeJson},${safeOrigin});}}catch(e){}setTimeout(function(){window.close();},350);</script></body></html>`;
  return new Response(html, {
    status: isError ? 400 : 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Set-Cookie': clearCookie,
      'Referrer-Policy': 'no-referrer',
      ...NO_STORE,
    },
  });
}

interface TokenExchangeResult {
  token?: string;
  error?: string;
}

async function exchangeCode(
  send: typeof fetch,
  tokenUrl: string,
  body: Record<string, string>,
  providerLabel: string
): Promise<TokenExchangeResult> {
  try {
    const res = await send(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TOKEN_EXCHANGE_TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => null)) as {
      access_token?: string;
      error_description?: string;
    } | null;
    if (res.ok && json?.access_token) return { token: json.access_token };
    return { error: json?.error_description || `${providerLabel} token exchange failed.` };
  } catch (err: unknown) {
    // বাংলা মন্তব্য: AbortSignal.timeout DOMException দেয় — Node-এ সেটা `instanceof Error` নয়, তাই নাম দেখা
    const name = (err as { name?: unknown } | null)?.name;
    const timedOut = name === 'TimeoutError' || name === 'AbortError';
    return {
      error: timedOut
        ? `${providerLabel} OAuth exchange timed out.`
        : `${providerLabel} OAuth exchange error.`,
    };
  }
}

export function createGitOauthRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  const send = deps.fetch ?? fetch;
  const trustForwardedHost = deps.trustForwardedHost === true;
  // বাংলা মন্তব্য: আগে Node-এ routeRateLimit(60) ছিল; এখন দুই রানটাইমেই প্রতি IP মিনিটে ৬০।
  const limiter = createSlidingWindowRateLimiter({
    maxEvents: 60,
    windowMs: 60_000,
    maxTrackedKeys: 4000,
  });

  app.use('/api/git/oauth/*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      return c.json({ error: 'Method not allowed.' }, 405, { ...NO_STORE, Allow: 'GET' });
    }
    const limit = limiter(extractClientIp(c.req.raw.headers));
    if (!limit.allowed) {
      return c.json({ error: 'Too many OAuth requests. Please wait and retry.' }, 429, {
        ...NO_STORE,
        'Retry-After': String(limit.retryAfterSec),
      });
    }
    await next();
  });

  app.get('/api/git/oauth/status', (c) => {
    const baseUrl = resolveAppBaseUrl(c, trustForwardedHost);
    const github = readCredentials(c, 'github');
    const gitlab = readCredentials(c, 'gitlab');
    return c.json(
      {
        githubConfigured: Boolean(github.clientId && github.clientSecret),
        gitlabConfigured: Boolean(gitlab.clientId && gitlab.clientSecret),
        githubCallbackUrl: `${baseUrl}/api/git/oauth/github/callback`,
        gitlabCallbackUrl: `${baseUrl}/api/git/oauth/gitlab/callback`,
      },
      200,
      NO_STORE
    );
  });

  app.get('/api/git/oauth/:provider/url', (c) => {
    const provider = parseProvider(c.req.param('provider'));
    if (!provider) return c.json({ error: 'Unsupported OAuth provider.' }, 400, NO_STORE);
    const baseUrl = resolveAppBaseUrl(c, trustForwardedHost);
    const callbackUrl = `${baseUrl}/api/git/oauth/${provider}/callback`;
    const isHttps = baseUrl.startsWith('https:');

    let gitlabHost = '';
    if (provider === 'gitlab') {
      const hostCheck = validateEdgeGitLabHost(c.req.query('host'), readEnv(c, 'GITLAB_HOST'));
      if (!hostCheck.valid) return c.json({ error: hostCheck.reason }, 400, NO_STORE);
      gitlabHost = hostCheck.origin;
    }

    const creds = readCredentials(c, provider);
    if (!creds.clientId || !creds.clientSecret) {
      const label = provider === 'github' ? 'GitHub' : 'GitLab';
      const prefix = provider.toUpperCase();
      return c.json(
        {
          configured: false,
          provider,
          callbackUrl,
          error: `${label} OAuth is not configured on this server. Set ${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET with callback URL ${callbackUrl} (or use a Personal Access Token).`,
        },
        501,
        NO_STORE
      );
    }

    const state = generateHexNonce(16);
    const url =
      provider === 'github'
        ? `https://github.com/login/oauth/authorize?${new URLSearchParams({
            client_id: creds.clientId,
            redirect_uri: callbackUrl,
            scope: 'repo read:user',
            state,
          })}`
        : `${gitlabHost}/oauth/authorize?${new URLSearchParams({
            client_id: creds.clientId,
            redirect_uri: callbackUrl,
            response_type: 'code',
            scope: 'api read_user',
            state,
          })}`;
    const cookieValue = provider === 'github' ? `github:${state}` : `gitlab:${state}:${gitlabHost}`;
    return c.json({ configured: true, url, callbackUrl }, 200, {
      ...NO_STORE,
      'Set-Cookie': buildStateCookie(cookieValue, STATE_TTL_SEC, isHttps),
    });
  });

  // বাংলা মন্তব্য: Express 5 `/?` গ্রহণ করে না, তাই trailing-slash সহ দুটো পাথ আলাদাভাবে।
  app.on(
    'GET',
    ['/api/git/oauth/:provider/callback', '/api/git/oauth/:provider/callback/'],
    async (c) => {
      const baseUrl = resolveAppBaseUrl(c, trustForwardedHost);
      const targetOrigin = new URL(baseUrl).origin;
      const clearCookie = buildStateCookie('', 0, baseUrl.startsWith('https:'));
      const provider = parseProvider(c.req.param('provider'));
      const fail = (error: string) =>
        renderPopup(
          { type: 'SUPREMEAI_GIT_OAUTH_ERROR', ...(provider ? { provider } : {}), error },
          targetOrigin,
          clearCookie
        );

      const code = (c.req.query('code') || '').trim();
      const state = (c.req.query('state') || '').trim();
      if (!provider || !code || !state) return fail('Missing OAuth code or state.');

      // বাংলা মন্তব্য: cookie = `provider:state[:host]`; provider মিলতে হবে, state timing-safe তুলনা।
      const cookie = readCookie(c.req.header('Cookie'), GIT_OAUTH_STATE_COOKIE);
      const prefix = `${provider}:`;
      const rest = cookie.startsWith(prefix) ? cookie.slice(prefix.length) : '';
      const colonIdx = rest.indexOf(':');
      const expectedState = colonIdx >= 0 ? rest.slice(0, colonIdx) : rest;
      const cookieHost = colonIdx >= 0 ? rest.slice(colonIdx + 1) : '';
      if (!expectedState || !timingSafeEqualStrings(state, expectedState)) {
        return fail('Invalid or expired OAuth state.');
      }

      const creds = readCredentials(c, provider);
      if (!creds.clientId || !creds.clientSecret) return fail('Missing OAuth server credentials.');
      const callbackUrl = `${baseUrl}/api/git/oauth/${provider}/callback`;

      if (provider === 'github') {
        const result = await exchangeCode(
          send,
          'https://github.com/login/oauth/access_token',
          {
            client_id: creds.clientId,
            client_secret: creds.clientSecret,
            code,
            redirect_uri: callbackUrl,
          },
          'GitHub'
        );
        if (!result.token) return fail(result.error || 'Token exchange failed.');
        return renderPopup(
          { type: 'SUPREMEAI_GIT_OAUTH_SUCCESS', provider, token: result.token },
          targetOrigin,
          clearCookie
        );
      }

      const hostCheck = validateEdgeGitLabHost(cookieHost, readEnv(c, 'GITLAB_HOST'));
      if (!hostCheck.valid) return fail(hostCheck.reason);
      const result = await exchangeCode(
        send,
        `${hostCheck.origin}/oauth/token`,
        {
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: callbackUrl,
        },
        'GitLab'
      );
      if (!result.token) return fail(result.error || 'Token exchange failed.');
      return renderPopup(
        {
          type: 'SUPREMEAI_GIT_OAUTH_SUCCESS',
          provider,
          token: result.token,
          host: hostCheck.origin,
        },
        targetOrigin,
        clearCookie
      );
    }
  );

  app.all('/api/git/oauth/*', (c) => c.json({ error: 'Unknown Git OAuth route' }, 404, NO_STORE));
  return app;
}
