import { env, resolveApiUrl } from '../config/env';
import {
  DEFAULT_BACKEND_ORIGIN,
  DEFAULT_PUBLIC_API_PROXY_URL,
} from '../config/platformEndpoints';
import { nativeOrBrowserFetch } from '../bridge/platform';
import { logger } from '../utils/logger';
import { storedAuthUserIsAdmin } from '../utils/adminIdentity';
import { safeStorage } from '../utils/safeStorage';

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
  skipAuth?: boolean;
  /** Internal: prevents a second refresh/retry cycle for the same request. */
  skipRefresh?: boolean;
  /** When true, a 401 error will never emit the global session-expired event. */
  skipSessionExpiry?: boolean;
  /**
   * Max EXTRA attempts for transient upstream failures (502/503/504) on
   * idempotent methods (GET/HEAD/OPTIONS). Defaults to 2 for idempotent
   * methods and 0 otherwise. Render free-tier cold starts answer 502/503
   * for the first seconds — a bounded retry turns those into success
   * instead of a raw error surface.
   */
  retries?: number;
  /** Base delay (ms) for the exponential backoff between retry attempts. */
  retryDelayMs?: number;
  /** Opt out of the single-flight deduplication of concurrent identical GETs. */
  skipDedup?: boolean;
}

export type RefreshHandler = () => Promise<string | null>;

/** Dispatched on `window` when a 401 could not be recovered by refreshing. */
export const SESSION_EXPIRED_EVENT = 'supremeai:session-expired';

/** Upstream statuses worth a bounded, jittered retry on idempotent methods. */
const TRANSIENT_UPSTREAM_STATUSES = new Set([502, 503, 504]);
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export class ApiError extends Error {
  public status: number;
  public data: unknown;

  constructor(message: string, status: number = 500, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

/**
 * SupremeAI Centralized API Client
 * Wraps browser fetch with automatic bearer token injection, timeout handling,
 * and unified error extraction.
 */
class ApiClient {
  private refreshHandler: RefreshHandler | null = null;
  private refreshInFlight: Promise<string | null> | null = null;
  /** Single-flight registry for concurrent identical GETs (keyed by URL+auth shape). */
  private inflightGets = new Map<string, Promise<unknown>>();

  /**
   * Registers the session refresher (wired up by `authService`). Kept as an
   * injected handler so the client does not import the auth service and create
   * a circular dependency.
   */
  public registerRefreshHandler(handler: RefreshHandler | null): void {
    this.refreshHandler = handler;
  }

  private isAuthEndpoint(endpoint: string): boolean {
    return /^\/api(?:\/v1)?\/auth\/(?:login|register|signup|guest|logout|refresh|verify-2fa|totp(?:\/[^?]+)?)(?:\?|$)/.test(
      endpoint
    );
  }

  private isAdminEndpoint(endpoint: string): boolean {
    return /^\/api\/(admin|schema-parity|mcp-tower|control-plane)(\/|\?|$)/.test(endpoint);
  }

  private notifySessionExpired(): void {
    try {
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
      }
    } catch {
      // Not available in non-browser environments.
    }
  }

  private buildUrl(endpoint: string): string {
    return resolveApiUrl(endpoint);
  }

  private sessionProbeInFlight: Promise<boolean> | null = null;

  /**
   * বাংলা মন্তব্য: একটা ফিচার-এন্ডপয়েন্টের 401 মানেই সেশন শেষ নয় — লগইনের পরপরই কোনো
   * ব্যাকগ্রাউন্ড কল (edge-এর সেশন-চেক টাইমআউট, ভিন্ন টোকেন চাওয়া রুট ইত্যাদি) 401 দিলে
   * আগে ইউজারকে সাথে সাথে Guest-এ বের করে দেওয়া হতো। এখন canonical `/api/v1/auth/me`
   * দিয়ে যাচাই করা হয়: সেটাও 401/403 দিলে তবেই সেশন সত্যিই শেষ। নেটওয়ার্ক/5xx = সেশন থাকে।
   */
  private probeSessionGone(): Promise<boolean> {
    if (!this.sessionProbeInFlight) {
      this.sessionProbeInFlight = (async () => {
        const token = this.getAuthToken();
        if (!token) return false;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const res = await nativeOrBrowserFetch(
            this.buildUrl('/api/v1/auth/me'),
            {
              method: 'GET',
              credentials: 'same-origin',
              headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
              signal: controller.signal,
            },
            8000
          );
          return res.status === 401 || res.status === 403;
        } catch {
          return false;
        } finally {
          clearTimeout(timer);
        }
      })().finally(() => {
        this.sessionProbeInFlight = null;
      });
    }
    return this.sessionProbeInFlight;
  }

  /** Emits session-expired only when the canonical session check agrees. */
  private async expireSessionIfConfirmed(endpoint: string): Promise<void> {
    if (!this.getAuthToken()) return;
    const authoritative = /^\/api(?:\/v1)?\/auth\/me(?:\?|$)/.test(endpoint);
    if (authoritative || (await this.probeSessionGone())) {
      this.notifySessionExpired();
      return;
    }
    logger.warn(
      `apiClient: ${endpoint} answered 401 but the session is still valid — keeping the user signed in.`
    );
  }

  /** Single-flight refresh: concurrent 401s share one refresh round-trip. */
  private async refreshOnce(): Promise<string | null> {
    if (!this.refreshHandler) return null;
    if (!this.refreshInFlight) {
      this.refreshInFlight = this.refreshHandler()
        .catch(() => null)
        .finally(() => {
          this.refreshInFlight = null;
        });
    }
    return this.refreshInFlight;
  }

  private getAuthToken(): string | null {
    try {
      const directToken = safeStorage.getItem('supremeai_access_token');
      if (directToken) return directToken;

      const userRaw = safeStorage.getItem('supremeai_auth_user');
      if (userRaw) {
        const user = JSON.parse(userRaw);
        return user.token || null;
      }
    } catch (error) {
      logger.debug('apiClient: suppressed non-fatal error', error);
    }
    return null;
  }

  private getAdminToken(): string | null {
    try {
      const explicit =
        typeof sessionStorage !== 'undefined'
          ? sessionStorage.getItem('supremeai_admin_token')
          : null;
      if (explicit) return explicit;

      // বাংলা মন্তব্য: অনুমোদিত প্রোজেক্ট অ্যাডমিনের ক্ষেত্রে সেশন টোকেনটিকেই অ্যাডমিন টোকেন হিসেবে ব্রিজ করা হচ্ছে
      const userRaw = safeStorage.getItem('supremeai_auth_user');
      if (storedAuthUserIsAdmin(userRaw)) {
        return this.getAuthToken();
      }
    } catch {
      return null;
    }
    return null;
  }

  public async request<T = unknown>(endpoint: string, options: ApiRequestOptions = {}): Promise<T> {
    const method = ((options.method as string) || 'GET').toUpperCase();
    const url = this.buildUrl(endpoint);

    // Single-flight dedup: concurrent identical GETs share one network round
    // trip (the same pattern refreshOnce() uses for token refreshes). Internal
    // re-entries (401 refresh retry) and caller-owned signals always bypass it.
    if (method !== 'GET' || options.skipDedup || options.skipRefresh || options.signal) {
      return this.performRequest<T>(endpoint, options, method, url);
    }

    const dedupKey = `${url} skipAuth=${options.skipAuth ? 1 : 0} cred=${options.credentials || 'same-origin'}`;
    const existing = this.inflightGets.get(dedupKey);
    if (existing) {
      return this.awaitShared<T>(existing, options, endpoint);
    }

    const shared = this.performRequest<T>(endpoint, { ...options, skipDedup: true }, method, url);
    this.inflightGets.set(dedupKey, shared);
    try {
      return await this.awaitShared<T>(shared, options, endpoint);
    } finally {
      if (this.inflightGets.get(dedupKey) === shared) {
        this.inflightGets.delete(dedupKey);
      }
    }
  }

  /** Await a shared in-flight GET while enforcing the caller's own timeout/signal. */
  private awaitShared<T>(
    shared: Promise<unknown>,
    options: ApiRequestOptions,
    endpoint: string
  ): Promise<T> {
    const timeoutMs = options.timeoutMs ?? 15000;
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new ApiError(`Request timeout exceeded (${timeoutMs}ms) for ${endpoint}`, 408));
      }, timeoutMs);
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const cleanup = () => {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
      };
      if (options.signal) {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
      shared.then(
        (value) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(value as T);
        },
        (error) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(error);
        }
      );
    });
  }

  private async performRequest<T>(
    endpoint: string,
    options: ApiRequestOptions,
    method: string,
    url: string
  ): Promise<T> {
    const { timeoutMs = 15000, skipAuth = false, headers = {}, ...rest } = options;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    const mergedHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(headers as Record<string, string>),
    };

    if (!skipAuth) {
      const token = this.getAuthToken();
      if (token) {
        mergedHeaders['Authorization'] = `Bearer ${token}`;
      }
      const adminToken = this.getAdminToken();
      if (adminToken) {
        mergedHeaders['X-Admin-Token'] = adminToken;
      }
    }

    try {
      let response = await nativeOrBrowserFetch(
        url,
        {
          credentials: options.credentials || 'same-origin',
          ...rest,
          headers: mergedHeaders,
          signal: options.signal || controller.signal,
        },
        timeoutMs
      );

      clearTimeout(timeoutId);

      // Bounded, jittered retry for transient upstream failures (Render
      // free-tier cold starts, brief gateway hiccups). Idempotent methods
      // only, and never for 4xx — the 401 refresh flow below stays the
      // single owner of auth recovery.
      const idempotent = IDEMPOTENT_METHODS.has(method);
      const maxRetries = options.retries ?? (idempotent ? 2 : 0);
      const retryBaseMs = options.retryDelayMs ?? 400;
      let attemptsMade = 1;
      while (TRANSIENT_UPSTREAM_STATUSES.has(response.status) && attemptsMade <= maxRetries) {
        const backoffMs = Math.round(
          Math.min(retryBaseMs * 2 ** (attemptsMade - 1), 2000) * (0.7 + Math.random() * 0.6)
        );
        await new Promise((resolveSleep) => setTimeout(resolveSleep, backoffMs));
        attemptsMade += 1;
        const retryController = new AbortController();
        const retryTimeoutId = setTimeout(() => retryController.abort(), timeoutMs);
        try {
          response = await nativeOrBrowserFetch(
            url,
            {
              credentials: options.credentials || 'same-origin',
              ...rest,
              headers: mergedHeaders,
              signal: options.signal || retryController.signal,
            },
            timeoutMs
          );
          clearTimeout(retryTimeoutId);
        } catch (retryError) {
          clearTimeout(retryTimeoutId);
          throw retryError;
        }
      }

      const contentType = response.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      let data: unknown = null;
      if (isJson) {
        try {
          data = await response.json();
        } catch {
          data = null;
        }
      } else {
        data = await response.text();
      }

      if (
        response.status === 401 &&
        !skipAuth &&
        !options.skipRefresh &&
        !this.isAuthEndpoint(endpoint)
      ) {
        // Admin endpoints require secondary passkey elevation (X-Admin-Token), NOT regular user login.
        // Failing an admin elevation check must never terminate the user's primary login session.
        if (this.isAdminEndpoint(endpoint) || options.skipSessionExpiry) {
          const body = (typeof data === 'object' && data !== null ? data : {}) as Record<
            string,
            unknown
          >;
          const errorMessage =
            (isJson && (body.detail || body.error || body.message)) ||
            (typeof data === 'string' && data.trim()) ||
            `HTTP Error ${response.status}: ${response.statusText}`;
          const message = typeof errorMessage === 'string' ? errorMessage : String(errorMessage);
          throw new ApiError(message, response.status, data);
        }

        const refreshedToken = await this.refreshOnce();
        if (refreshedToken) {
          const retryHeaders: Record<string, string> = {
            ...mergedHeaders,
            Authorization: `Bearer ${refreshedToken}`,
          };
          try {
            return await this.request<T>(endpoint, {
              ...options,
              headers: retryHeaders,
              // The refreshed token is already in `retryHeaders`; skipping auth
              // stops the stored (stale) token from overwriting it.
              skipAuth: true,
              skipRefresh: true,
            });
          } catch (retryError) {
            // A fresh token that is still rejected means the session is gone.
            if (
              retryError instanceof ApiError &&
              retryError.status === 401 &&
              !this.isAdminEndpoint(endpoint) &&
              !options.skipSessionExpiry
            ) {
              await this.expireSessionIfConfirmed(endpoint);
            }
            throw retryError;
          }
        }
        if (!this.isAdminEndpoint(endpoint) && !options.skipSessionExpiry) {
          await this.expireSessionIfConfirmed(endpoint);
        }
      }

      if (!response.ok) {
        // Detect Cloudflare WAF JS challenge interception or security blockage (403/429 HTML or CF_EDGE_CHALLENGE)
        const rawText = typeof data === 'string' ? data : '';
        const bodyObj = (typeof data === 'object' && data !== null ? data : {}) as Record<
          string,
          unknown
        >;
        const cfMitigated = response.headers.get('cf-mitigated') || '';
        const edgeChallengeHeader = response.headers.get('x-supremeai-edge-challenge') || '';
        const rawLower = rawText.toLowerCase();
        const detailLower = String(bodyObj.detail || bodyObj.error || bodyObj.message || '').toLowerCase();
        const isCloudflareChallenge =
          cfMitigated === 'challenge' ||
          edgeChallengeHeader === '1' ||
          bodyObj.code === 'CF_EDGE_CHALLENGE' ||
          bodyObj.error_code === 'security_challenge' ||
          rawText.includes('challenge-platform') ||
          rawText.includes('Just a moment...') ||
          rawText.includes('cf_chl_opt') ||
          rawLower.includes('cloudflare security challenge') ||
          rawLower.includes('security challenge triggered') ||
          rawLower.includes('whitelist your network') ||
          detailLower.includes('cloudflare security challenge') ||
          detailLower.includes('security challenge triggered') ||
          detailLower.includes('whitelist your network') ||
          (!isJson &&
            (response.status === 403 || response.status === 429) &&
            rawLower.includes('cloudflare'));

        // বাংলা মন্তব্য: Cloudflare Pages -> Render প্রক্সিতে Bot Fight চ্যালেঞ্জ (403/429/401/400) বা হাইবারনেশন 502/503 হলে ব্রাউজার ও এমবেডেড অ্যাপ থেকে সরাসরি Render এন্ডপয়েন্টে স্বয়ংক্রিয় ফেইলওভার করা হচ্ছে
        const canFallbackDirect =
          !endpoint.startsWith('http') &&
          (!env.apiBaseUrl || env.apiBaseUrl === DEFAULT_PUBLIC_API_PROXY_URL) &&
          typeof window !== 'undefined' &&
          window.location?.origin !== DEFAULT_BACKEND_ORIGIN &&
          (isCloudflareChallenge || response.status === 502 || response.status === 503);

        if (canFallbackDirect) {
          try {
            const directUrl = `${DEFAULT_BACKEND_ORIGIN}${endpoint}`;
            const directRes = await nativeOrBrowserFetch(
              directUrl,
              {
                credentials: 'omit',
                ...rest,
                headers: mergedHeaders,
                signal: options.signal || controller.signal,
              },
              timeoutMs
            );
            const directCt = directRes.headers.get('content-type') || '';
            const directIsJson = directCt.includes('application/json');
            const directData = directIsJson
              ? await directRes.json().catch(() => null)
              : await directRes.text().catch(() => '');
            if (directRes.ok) {
              return directData as T;
            }
            // যদি সরাসরি কলেও ৪xx ভ্যালিডেশন/অথ এরর (যেমন 401 Invalid email or password) আসে তবে সেটিই রিটার্ন হবে, Cloudflare চ্যালেঞ্জ নয়!
            if (directIsJson && directData && typeof directData === 'object') {
              const dBody = directData as Record<string, unknown>;
              const dMsg =
                dBody.detail ||
                dBody.error ||
                dBody.message ||
                `HTTP Error ${directRes.status}: ${directRes.statusText}`;
              throw new ApiError(String(dMsg), directRes.status, directData);
            }
          } catch (directErr) {
            if (directErr instanceof ApiError) throw directErr;
          }
        }

        if (isCloudflareChallenge) {
          throw new ApiError(
            'Upstream gateway is waking up or temporarily rate-limited. Please retry in a few seconds.',
            response.status,
            data
          );
        }

        const body = (typeof data === 'object' && data !== null ? data : {}) as Record<
          string,
          unknown
        >;
        const errorMessage =
          (isJson && (body.detail || body.error || body.message)) ||
          (typeof data === 'string' && data.trim()) ||
          `HTTP Error ${response.status}: ${response.statusText}`;
        const message = typeof errorMessage === 'string' ? errorMessage : String(errorMessage);
        throw new ApiError(message, response.status, data);
      }

      return data as T;
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      if (err instanceof ApiError) throw err;
      // DOMException is not an instanceof Error in jsdom/some browsers —
      // match by name so caller aborts are classified correctly everywhere.
      const isAbortError =
        (err instanceof Error || err instanceof DOMException) &&
        (err as { name?: string }).name === 'AbortError';
      if (isAbortError) {
        // A caller-owned AbortSignal firing is NOT a timeout — reporting
        // "Request timeout exceeded" for it was a lie that masked real
        // cancellations (unmounts, navigation, explicit aborts).
        if (options.signal?.aborted) {
          throw err;
        }
        throw new ApiError(`Request timeout exceeded (${timeoutMs}ms) for ${endpoint}`, 408);
      }

      const errMsg = err instanceof Error ? err.message : String(err);
      const isFetchNetworkError =
        /failed to fetch|networkerror|load failed|err_blocked_by_client|network error|http2/i.test(
          errMsg
        ) ||
        (err instanceof TypeError && /fetch|network/i.test(errMsg));

      if (isFetchNetworkError && endpoint !== '/api/health') {
        let onlineProbeOk: boolean;
        const probeCtrl = new AbortController();
        const probeTimer = setTimeout(() => probeCtrl.abort(), 2200);
        try {
          const probeRes = await nativeOrBrowserFetch(
            this.buildUrl('/api/health'),
            {
              method: 'GET',
              cache: 'no-store',
              signal: probeCtrl.signal,
            },
            2200
          );
          onlineProbeOk = probeRes.ok;
        } catch {
          onlineProbeOk = false;
        } finally {
          clearTimeout(probeTimer);
        }

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          throw new ApiError('Network offline. Check your internet connection and retry.', 0);
        }

        const isCrossOriginCall =
          url.startsWith('http') &&
          typeof window !== 'undefined' &&
          !url.startsWith(window.location.origin);

        if (!onlineProbeOk || isCrossOriginCall || /err_blocked_by_client/i.test(errMsg)) {
          throw new ApiError(
            'Network request blocked. If you are using an Ad-blocker or Privacy extension, please pause it for this site.',
            0
          );
        }

        throw new ApiError(
          `Request to ${endpoint} interrupted (${errMsg || 'connection reset'}).`,
          0
        );
      }

      throw new ApiError(err instanceof Error ? err.message : 'Network request failed', 500);
    }
  }

  public get<T = unknown>(endpoint: string, options?: ApiRequestOptions): Promise<T> {
    return this.request<T>(endpoint, { ...options, method: 'GET' });
  }

  public post<T = unknown>(
    endpoint: string,
    body?: unknown,
    options?: ApiRequestOptions
  ): Promise<T> {
    return this.request<T>(endpoint, {
      ...options,
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  public put<T = unknown>(
    endpoint: string,
    body?: unknown,
    options?: ApiRequestOptions
  ): Promise<T> {
    return this.request<T>(endpoint, {
      ...options,
      method: 'PUT',
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  public patch<T = unknown>(
    endpoint: string,
    body?: unknown,
    options?: ApiRequestOptions
  ): Promise<T> {
    return this.request<T>(endpoint, {
      ...options,
      method: 'PATCH',
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  public delete<T = unknown>(endpoint: string, options?: ApiRequestOptions): Promise<T> {
    return this.request<T>(endpoint, { ...options, method: 'DELETE' });
  }
}

export const apiClient = new ApiClient();
