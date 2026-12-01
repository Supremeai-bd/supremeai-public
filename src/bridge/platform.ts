import {
  DEFAULT_BACKEND_ORIGIN,
  DEFAULT_PUBLIC_API_PROXY_URL,
} from '../config/platformEndpoints';

export type Platform = 'tauri' | 'extension' | 'web';
export type RuntimeTarget = 'web' | 'desktop' | 'android' | 'extension';

interface TauriWindowShape {
  isTauri?: unknown;
  __TAURI_INTERNALS__?: {
    invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
}

function getTauriInvoke(): (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>) | null {
  if (typeof window === 'undefined') return null;
  const fn = (window as unknown as TauriWindowShape).__TAURI_INTERNALS__?.invoke;
  return typeof fn === 'function' ? fn : null;
}

export interface NativeApiProxyRequest {
  endpoint: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface NativeApiProxyResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
}

// Tauri v2 only exposes the legacy `window.__TAURI__` global when
// `app.withGlobalTauri` is enabled (it is not, and should not be: it widens the
// attack surface). Probing `window.isTauri` + `window.__TAURI_INTERNALS__.invoke`
// directly also keeps this module 100% dependency-free when shared with Edge/Node.
export function hasNativeTauriIpc(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as TauriWindowShape;
  return Boolean(win.isTauri) || getTauriInvoke() !== null;
}

export function detectPlatform(): Platform {
  if (hasNativeTauriIpc()) return 'tauri';
  if (
    typeof (globalThis as unknown as { acquireVsCodeApi?: unknown }).acquireVsCodeApi === 'function'
  ) {
    return 'extension';
  }
  return 'web';
}

function normalizeHeadersRecord(headers?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      out[key] = value;
    }
    return out;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined) out[key] = String(value);
  }
  return out;
}

export function isEligibleForNativeApiProxy(url: string, headers?: HeadersInit): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  const normalizedHeaders = normalizeHeadersRecord(headers);
  const accept = (normalizedHeaders['Accept'] || normalizedHeaders['accept'] || '').toLowerCase();
  if (accept.includes('text/event-stream')) return false;

  if (
    trimmed.startsWith('/api/') ||
    trimmed.startsWith('/v1/') ||
    trimmed === '/health' ||
    trimmed.startsWith('/health?')
  ) {
    return true;
  }
  return (
    trimmed.startsWith(`${DEFAULT_PUBLIC_API_PROXY_URL}/`) ||
    trimmed.startsWith(`${DEFAULT_BACKEND_ORIGIN}/`) ||
    trimmed.startsWith('https://supremeai-primary-node-5xso.onrender.com/')
  );
}

/**
 * বাংলা মন্তব্য: Windows EXE ও Android APK (Tauri v2)-এ WebView-এর ক্রস-অরিজিন CORS
 * (`Origin: http://tauri.localhost`) এবং Cloudflare Bot Fight ব্লকেজ এড়াতে সরাসরি
 * নেটিভ Rust `reqwest` (`proxy_api_request`) ব্রিজ ব্যবহার করা হচ্ছে।
 */
export async function nativeOrBrowserFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs?: number
): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const body = init.body;
  const canSerializeBody = body === undefined || body === null || typeof body === 'string';

  const invokeFn = getTauriInvoke();
  if (invokeFn && canSerializeBody && isEligibleForNativeApiProxy(url, init.headers)) {
    if (init.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const headersRecord = normalizeHeadersRecord(init.headers);
    const proxyPromise = invokeFn<NativeApiProxyResponse>('proxy_api_request', {
      request: {
        endpoint: url,
        method: (init.method || 'GET').toUpperCase(),
        headers: headersRecord,
        body: typeof body === 'string' ? body : undefined,
        timeoutMs,
      } satisfies NativeApiProxyRequest,
    });

    try {
      const nativeResp = init.signal
        ? await new Promise<NativeApiProxyResponse>((resolve, reject) => {
            const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
            init.signal?.addEventListener('abort', onAbort, { once: true });
            proxyPromise.then(
              (res) => {
                init.signal?.removeEventListener('abort', onAbort);
                resolve(res);
              },
              (err) => {
                init.signal?.removeEventListener('abort', onAbort);
                reject(err);
              }
            );
          })
        : await proxyPromise;

      const bodyless =
        nativeResp.status === 204 || nativeResp.status === 205 || nativeResp.status === 304;
      return new Response(bodyless ? null : nativeResp.body, {
        status: nativeResp.status,
        statusText: nativeResp.statusText,
        headers: nativeResp.headers,
      });
    } catch (err: unknown) {
      if (
        (err instanceof Error || err instanceof DOMException) &&
        (err as { name?: string }).name === 'AbortError'
      ) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (!/not found|unknown command/i.test(msg)) {
        throw new TypeError(msg || 'Failed to fetch', { cause: err });
      }
    }
  }

  return fetch(input, init);
}

export function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /android/i.test(navigator.userAgent || '');
}

export function detectRuntimeTarget(): RuntimeTarget {
  const platform = detectPlatform();
  if (platform === 'tauri') {
    return isAndroidDevice() ? 'android' : 'desktop';
  }
  return platform;
}

export function openExternalDownloadUrl(url: string): void {
  if (typeof document === 'undefined' || !url) return;
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

export interface SecureStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export function createSecureStore(): SecureStore {
  const invokeFn = getTauriInvoke();
  if (detectPlatform() === 'tauri' && invokeFn) {
    // Values are read and written by the Rust keystore commands
    // (see src-tauri/src/auth.rs); they never touch WebView storage.
    return {
      async get(key) {
        return (await invokeFn<string | null>('secure_get', { key })) ?? null;
      },
      async set(key, value) {
        await invokeFn('secure_set', { key, value });
      },
      async remove(key) {
        await invokeFn('secure_remove', { key });
      },
    };
  }
  return {
    async get(key) {
      return sessionStorage.getItem(key);
    },
    async set(key, value) {
      sessionStorage.setItem(key, value);
    },
    async remove(key) {
      sessionStorage.removeItem(key);
    },
  };
}
