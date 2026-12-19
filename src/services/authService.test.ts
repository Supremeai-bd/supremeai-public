import { afterEach, describe, expect, it, vi } from 'vitest';
import { authService, normalizeAuthUser } from './authService';

describe('normalizeAuthUser RBAC & DB admin email matching', () => {
  it('marks user admin-eligible when RBAC role is admin or super_admin even if top-level role is user', () => {
    const userA = normalizeAuthUser({
      id: 'usr_1',
      email: 'ops@company.com',
      name: 'Ops Lead',
      role: 'user',
      rbacRole: 'admin',
      isAdminEligible: true,
    });
    expect(userA?.isAdminEligible).toBe(true);
    expect(userA?.rbacRole).toBe('admin');

    const userB = normalizeAuthUser({
      user: {
        id: 'usr_2',
        email: 'founder@company.com',
        role: 'user',
        rbac_role: 'super_admin',
      },
    });
    expect(userB?.isAdminEligible).toBe(true);
    expect(userB?.rbacRole).toBe('super_admin');
  });

  it('marks user admin-eligible when logged-in email matches admin email from database list', () => {
    const matched = normalizeAuthUser({
      user_id: 'usr_3',
      email: 'PaykariBazarOnline@gmail.com',
      role: 'user',
      adminEmails: ['admin@supremeai.bd', 'paykaribazaronline@gmail.com'],
    });
    expect(matched?.isAdminEligible).toBe(true);
    expect(matched?.email).toBe('paykaribazaronline@gmail.com');
  });

  it('keeps standard users ineligible when email and RBAC role do not grant admin access', () => {
    const regular = normalizeAuthUser({
      user: {
        id: 'usr_4',
        email: 'member@company.com',
        role: 'user',
        rbacRole: 'user',
        isAdminEligible: false,
      },
      adminEmails: ['admin@supremeai.bd'],
    });
    expect(regular?.isAdminEligible).toBe(false);
    expect(regular?.role).toBe('user');
  });

  it('rejects non-object HTML fallback responses cleanly', () => {
    expect(normalizeAuthUser('<!doctype html><html></html>')).toBeNull();
    expect(normalizeAuthUser(null)).toBeNull();
  });
});

describe('normalizeAuthUser narrowing of untyped gateway JSON', () => {
  it('stringifies a non-string adminUserId instead of leaking the raw value', () => {
    const user = normalizeAuthUser({ id: 'usr-1', email: 'a@example.com', admin_user_id: 42 });
    expect(user?.adminUserId).toBe('42');
    expect(user?.isAdminEligible).toBe(true);
  });

  it('ignores non-array roles / admin-email fields and unknown plans', () => {
    const user = normalizeAuthUser({
      email: 'b@example.com',
      roles: 'admin',
      adminEmails: 'b@example.com',
      plan: { tier: 'Enterprise' },
    });
    expect(user?.isAdminEligible).toBe(false);
    expect(user?.role).toBe('user');
    expect(user?.plan).toBe('Free');
    expect(user?.adminUserId).toBeUndefined();
  });

  it('merges a nested user object and lower-cases admin email lists', () => {
    const user = normalizeAuthUser({
      admin_emails: ['C@Example.com', 7],
      user: { email: 'c@example.com', name: 'Cee', plan: 'Pro' },
    });
    expect(user).toMatchObject({ email: 'c@example.com', name: 'Cee', isAdminEligible: true });
    expect(user?.plan).toBe('Enterprise');
  });
});

describe('authService.login cross-platform normalization & Tauri native relay', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('trims/lowercases mobile keyboard email input and logs in via native Tauri IPC on EXE/APK', async () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, String(v));
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      clear: () => map.clear(),
    } as Storage;
    const invokeMock = vi.fn().mockResolvedValue({
      status: 200,
      statusText: '200 OK',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        access_token: 'exe-apk-token',
        refresh_token: 'exe-apk-refresh',
        user: {
          id: 'usr_native_1',
          email: 'member@supremeai.bd',
          name: 'Native Member',
          role: 'user',
          plan: 'Pro',
        },
      }),
    });

    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('sessionStorage', storage);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('WebView CORS blocked')));
    vi.stubGlobal('window', {
      isTauri: true,
      __TAURI_INTERNALS__: { invoke: invokeMock },
      dispatchEvent: vi.fn(),
      addEventListener: vi.fn(),
      location: {
        origin: 'http://tauri.localhost',
        protocol: 'http:',
        hostname: 'tauri.localhost',
      },
    });

    const result = await authService.login('  Member@SupremeAI.bd  ', 'MyExact Password ');

    expect(result.success).toBe(true);
    expect(result.token).toBe('exe-apk-token');
    expect(result.user.email).toBe('member@supremeai.bd');
    expect(map.get('supremeai_access_token')).toBe('exe-apk-token');
    // XSS hardening: the long-lived refresh token must NEVER land in
    // JS-readable localStorage — the server keeps it in an httpOnly cookie.
    expect(map.get('supremeai_refresh_token')).toBeUndefined();
    expect(map.has('supremeai_refresh_token')).toBe(false);
    const sentBody = JSON.parse(invokeMock.mock.calls[0][1].request.body);
    expect(sentBody.email).toBe('member@supremeai.bd');
    expect(sentBody.username).toBe('member@supremeai.bd');
    expect(sentBody.password).toBe('MyExact Password ');
  });
});

describe('authService.refreshAccessToken httpOnly-cookie-only flow', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sends an empty JSON body with credentials include and never reads/writes the refresh token from storage', async () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, String(v));
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      clear: () => map.clear(),
    } as Storage;
    // Simulate a stale legacy refresh token left by an older build: the
    // cookie-only client must ignore it (never read it into a request body).
    map.set('supremeai_refresh_token', 'legacy-stale-refresh');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          access_token: 'rotated-access-token',
          // The rotated refresh token rides back via Set-Cookie; any body copy
          // must NOT be persisted to localStorage.
          refresh_token: 'rotated-refresh-cookie-only',
          user: {
            id: 'usr_refresh_1',
            email: 'member@supremeai.bd',
            name: 'Member',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );

    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('sessionStorage', storage);
    vi.stubGlobal('fetch', fetchMock);

    const token = await authService.refreshAccessToken();

    expect(token).toBe('rotated-access-token');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toContain('/auth/refresh');
    expect(init.credentials).toBe('include');
    expect(init.body).toBe('{}');
    expect(JSON.parse(String(init.body))).not.toHaveProperty('refresh_token');
    // Access token is refreshed in storage; the refresh token never is.
    expect(map.get('supremeai_access_token')).toBe('rotated-access-token');
    expect(map.get('supremeai_refresh_token')).toBe('legacy-stale-refresh');
    expect(map.get('supremeai_refresh_token')).not.toBe('rotated-refresh-cookie-only');
  });
});
