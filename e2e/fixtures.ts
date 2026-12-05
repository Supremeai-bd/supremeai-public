import { test as base, expect, type Locator, type Page, type Route } from '@playwright/test';

/**
 * বাংলা মন্তব্য (#585): E2E-এর জন্য ব্রাউজার-স্তরের mock backend।
 * - same-origin `/api/*` এখানে উত্তর পায়; অন্য যেকোনো host (Google Fonts, Cloudflare, Render ইত্যাদি)
 *   abort হয় — টেস্ট কখনো লাইভ সার্ভিসে যায় না।
 * - mock না করা `/api/*` কল 404 পায় এবং `unmocked`-এ জমা হয়, যাতে নতুন অপ্রত্যাশিত নির্ভরতা চোখে পড়ে।
 * - টেস্ট `api.users`/`api.chatReply` বদলে আলাদা পরিস্থিতি সাজাতে পারে; প্রতিটি কল `api.calls`-এ থাকে।
 */
export interface MockUser {
  password: string;
  name: string;
  role: 'user' | 'admin';
  plan: string;
}

export interface ApiCall {
  method: string;
  path: string;
  body: unknown;
  authorization: string;
}

export class MockApi {
  readonly calls: ApiCall[] = [];
  readonly unmocked: string[] = [];
  users: Record<string, MockUser> = {
    'user@example.com': { password: 'correct-horse-1', name: 'Rahim', role: 'user', plan: 'Pro' },
    'admin@example.com': {
      password: 'admin-pass-1',
      name: 'Karim',
      role: 'admin',
      plan: 'Enterprise',
    },
  };
  chatReply = ['Hello', ' from', ' the mocked', ' SupremeAI stream.'];
  /** সেট থাকলে স্ট্রিম একটি error frame পাঠায় (প্রোভাইডার ব্যর্থতার মতো)। */
  chatError: { message: string; status: number } | null = null;
  /** Ops Config (Phase 3 SSOT) mock অবস্থা — set সফল হলে এখানেই মান বদলায়, তাই reload নতুন মান দেখায়। */
  opsConfigs: Record<string, Record<string, number>> = {
    timeouts: { http_request_s: 30 },
    retry: { max_attempts: 3 },
  };
  stepUpCode = '123456';
  /** খালি না হলে `/api/auth/captcha-config` Turnstile চালু বলে জানায় (#714)। */
  captchaSiteKey = '';
  private sessions = new Map<string, string>();

  callsTo(path: string, method?: string): ApiCall[] {
    return this.calls.filter((c) => c.path === path && (!method || c.method === method));
  }

  private userJson(email: string) {
    const u = this.users[email];
    const isAdmin = u.role === 'admin';
    return {
      id: `usr_${email.split('@')[0]}`,
      email,
      name: u.name,
      role: u.role,
      rbacRole: u.role,
      isAdminEligible: isAdmin,
      plan: u.plan,
      createdAt: '2026-12-01',
    };
  }

  async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    let body: unknown;
    try {
      body = request.postDataJSON();
    } catch {
      body = request.postData();
    }
    this.calls.push({
      method,
      path,
      body,
      authorization: request.headers()['authorization'] || '',
    });
    const json = (status: number, data: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    const bearer = (request.headers()['authorization'] || '').replace(/^Bearer\s+/i, '');

    switch (`${method} ${path}`) {
      case 'POST /api/v1/auth/guest':
        return json(200, { access_token: 'guest-token-e2e', expires_in: 3600 });
      case 'GET /api/auth/captcha-config':
        return json(200, { enabled: Boolean(this.captchaSiteKey), siteKey: this.captchaSiteKey });
      case 'GET /api/platform/config':
        return json(200, { maintenanceMode: false, allowNewSignups: true });
      case 'GET /api/i18n/languages':
        return json(200, { languages: [] });
      case 'GET /api/mcp-tower/services':
        return json(200, { services: [] });
      case 'GET /api/releases/latest':
        return json(404, { error: 'no release in e2e' });
      case 'POST /api/v1/auth/login': {
        const { email = '', password = '' } = (body || {}) as { email?: string; password?: string };
        const user = this.users[email];
        if (!user || user.password !== password) {
          return json(401, { detail: 'Invalid email or password' });
        }
        const token = `tok-${email}`;
        this.sessions.set(token, email);
        return json(200, {
          access_token: token,
          refresh_token: `refresh-${email}`,
          user: this.userJson(email),
        });
      }
      case 'GET /api/v1/auth/me': {
        const email = this.sessions.get(bearer);
        return email ? json(200, this.userJson(email)) : json(401, { detail: 'Not authenticated' });
      }
      case 'POST /api/v1/auth/logout':
        this.sessions.delete(bearer);
        return json(200, { ok: true });
      case 'POST /api/v1/stream/chat': {
        if (this.chatError) {
          return route.fulfill({
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
            body: `data: ${JSON.stringify({ error: this.chatError })}\n\ndata: [DONE]\n\n`,
          });
        }
        const frames = this.chatReply.map(
          (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`
        );
        frames.push(
          `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`,
          'data: [DONE]\n\n'
        );
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
          body: frames.join(''),
        });
      }
      case 'GET /api/admin/operational-configs':
        return json(200, { configs: this.opsConfigs });
      case 'POST /api/admin/operational-configs/set': {
        const { category, key, value } = (body || {}) as {
          category: string;
          key: string;
          value: number;
        };
        if (!this.opsConfigs[category] || !(key in this.opsConfigs[category])) {
          return json(404, { detail: 'unknown config key' });
        }
        this.opsConfigs[category][key] = value;
        return json(200, { updated: true, category, key, value });
      }
      case 'GET /api/admin/api-key-vault/status':
        return json(200, {
          status: {
            'groq/primary': { status: 'present', source: 'env' },
            'openai/primary': { status: 'missing', source: 'missing' },
          },
        });
      case 'GET /api/admin/web-learning-policy':
        return json(200, { allow: ['wikipedia.org'], block: ['localhost'], strict: true });
      case 'GET /api/admin/ai-routing':
        return json(200, {
          routing: [{ task: 'chat', provider: 'groq', model: 'llama-3', fallback: ['gemini'] }],
        });
      case 'POST /api/admin/control-plane/step-up/verify': {
        const { code } = (body || {}) as { code?: string };
        if (code !== this.stepUpCode) return json(401, { detail: 'Invalid verification code' });
        const now = Date.now();
        return json(200, {
          success: true,
          session: {
            token: 'stepup-e2e',
            actor: 'admin@example.com',
            method: 'totp',
            issuedAt: new Date(now).toISOString(),
            expiresAt: new Date(now + 300_000).toISOString(),
            ttlSeconds: 300,
          },
        });
      }
      default:
        this.unmocked.push(`${method} ${path}`);
        return json(404, { error: `not mocked in e2e: ${method} ${path}` });
    }
  }

  async install(page: Page, origin: string): Promise<void> {
    await page.context().route(
      (url) => url.origin !== origin,
      (route) => route.abort('blockedbyclient')
    );
    await page.route(
      (url) => url.origin === origin && url.pathname.startsWith('/api/'),
      (route) => this.handle(route)
    );
  }
}

// বাংলা মন্তব্য: `auto: true` — টেস্ট `api` না চাইলেও mock বসে; নইলে Playwright-এর lazy fixture
// ইনস্টলই হতো না এবং অনুরোধ আসল সার্ভারে (preview-এ 404) চলে যেত।
export const test = base.extend<{ api: MockApi }>({
  api: [
    async ({ page, baseURL }, use) => {
      const api = new MockApi();
      await api.install(page, new URL(baseURL as string).origin);
      await use(api);
    },
    { auto: true },
  ],
});

/**
 * "Sign In / Sign Up" চাপে এবং যে login surface খোলে সেটি ফেরত দেয়: ডেস্কটপে সাইডবারের ইনলাইন
 * ফর্ম (`form "Sign in"`), মোবাইলে পূর্ণ AuthPage ডায়ালগ — দুটোই একই `authLogin` স্টোর-অ্যাকশন চালায়।
 */
export async function openSignIn(
  page: Page
): Promise<{ surface: Locator; kind: 'inline' | 'dialog' }> {
  await page
    .getByRole('button', { name: /sign in \/ sign up/i })
    .first()
    .click();
  const inline = page.getByRole('form', { name: /^sign in$/i });
  const dialog = page.getByRole('dialog');
  await expect(inline.or(dialog)).toBeVisible();
  return (await inline.isVisible())
    ? { surface: inline, kind: 'inline' }
    : { surface: dialog, kind: 'dialog' };
}

/** খোলা login surface-এ ইমেইল/পাসওয়ার্ড দিয়ে সাবমিট করে। */
export async function signIn(surface: Locator, email: string, password: string): Promise<void> {
  await surface.getByLabel(/email/i).fill(email);
  await surface.getByLabel('Password', { exact: true }).fill(password);
  await surface
    .getByRole('button', { name: /^sign in( to studio)?$/i })
    .last()
    .click();
}

/** স্টোরে থাকা access token (সেশন) পড়ে। */
export function storedToken(page: Page): Promise<string | null> {
  // বাংলা মন্তব্য: এটি ব্রাউজারে চলে, অ্যাপ কোড নয় — অ্যাপ যা লিখেছে সেটাই কাঁচাভাবে পড়া হচ্ছে।
  // eslint-disable-next-line no-restricted-globals
  return page.evaluate(() => localStorage.getItem('supremeai_access_token'));
}

export { expect };
