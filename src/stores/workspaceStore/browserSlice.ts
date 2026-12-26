import { resolveApiUrl } from '../../config/env';
import {
  isDesktopTauri,
  localBrowserFetch,
  remoteHomeBrowserFetch,
  type LocalBrowserFetchResult,
} from '../../bridge/desktopBridge';
import { resolveDomainSessionCookieHeader } from '../../services/browserVaultService';
import {
  getDomainLiveCookies,
  isGoogleStrictAuthUrl,
  mergeCookieHeaders,
  setDomainLiveCookies,
} from '../../services/browserSessionJar';
import { notifyGmailBrowserRefresh } from '../../services/gmailOAuthService';
import { getWorkspaceAuthHeaders } from '../../utils/workspaceAuth';
import { authService } from '../../services/authService';
import {
  createEmptyBrowserTab,
  formatNativeBrowserRelayPayload,
  mirrorTabToTopLevel,
  normalizeProxyInputUrl,
  persistWorkspaceBrowserState,
  type BrowserAgentEvent,
  type BrowserLink,
  type BrowserTabSession,
  type WorkspaceState,
} from './types';

type WorkspaceSet = (
  partial:
    | WorkspaceState
    | Partial<WorkspaceState>
    | ((state: WorkspaceState) => WorkspaceState | Partial<WorkspaceState>),
  replace?: false
) => void;
type WorkspaceGet = () => WorkspaceState;

/**
 * বাংলা মন্তব্য: browser-proxy 401 (session_unverified) সাধারণত deploy-এর পর
 * সার্ভার signing secret বদলালে পুরনো tok_ টোকেনে আসে। apiClient-এর refresh-on-401-এর
 * মতোই এখানে একবার cookie-refresh করে নতুন টোকেনে retry হয়; refresh ব্যর্থ হলে
 * প্রথম 401 response-টাই ফিরে যায় (caller আগের মতো error দেখায়)।
 */
async function fetchBrowserProxyWithSessionRetry(
  buildInit: () => RequestInit,
  url: string
): Promise<Response> {
  const first = await fetch(url, buildInit());
  if (first.status !== 401) return first;
  const freshToken = await authService.refreshAccessToken().catch(() => null);
  if (!freshToken) return first;
  return fetch(url, buildInit());
}

async function resolveOutboundProxyCookies(
  formattedUrl: string,
  get: WorkspaceGet
): Promise<{ targetTabId: string; mergedOutboundCookies: string | null }> {
  const targetTabId = get().activeBrowserTabId;
  const targetVaultId =
    get().browserTabs.find((t) => t.id === targetTabId)?.activeVaultId ??
    get().browserActiveVaultId;

  let vaultCookieHeader: string | null;
  try {
    vaultCookieHeader = await resolveDomainSessionCookieHeader(formattedUrl, targetVaultId);
  } catch {
    vaultCookieHeader = null;
  }
  const mergedOutboundCookies = mergeCookieHeaders(
    vaultCookieHeader,
    getDomainLiveCookies(formattedUrl)
  );
  return { targetTabId, mergedOutboundCookies };
}

function commitLoadedBrowserPage(
  set: WorkspaceSet,
  get: WorkspaceGet,
  opts: {
    targetTabId: string;
    formattedUrl: string;
    data: Record<string, unknown>;
    resolvedHtml: string;
    startedAt: number;
    pushHistory: boolean;
    logIdPrefix: string;
    logAction: (statusCode: number) => string;
    logTarget: (url: string, linksCount: number, latencyMs: number) => string;
  }
): void {
  const {
    targetTabId,
    formattedUrl,
    data,
    resolvedHtml,
    startedAt,
    pushHistory,
    logIdPrefix,
    logAction,
    logTarget,
  } = opts;
  const resolvedStatusCode =
    typeof data.statusCode === 'number'
      ? data.statusCode
      : typeof data.status === 'number'
        ? data.status
        : 200;
  const rawResolvedUrl = typeof data.url === 'string' && data.url.trim() ? data.url.trim() : '';
  const isBotChallengeRedirect =
    resolvedStatusCode === 403 ||
    resolvedStatusCode === 429 ||
    /\/sorry\/index\b|\/cdn-cgi\/challenge-platform\b/i.test(rawResolvedUrl);
  // বাংলা মন্তব্য: Reader (Cloudflare HTTP proxy) 403/429 বা /sorry/index বট-ব্লকে রিডাইরেক্ট হলে
  // মূল অনুরোধ করা URL ধরে রাখি, যাতে Live Browser মোডে গেলে আসল সাইটটিই খোলে।
  const resolvedUrl = rawResolvedUrl && !isBotChallengeRedirect ? rawResolvedUrl : formattedUrl;
  const resolvedLatencyMs =
    typeof data.latencyMs === 'number' ? data.latencyMs : Date.now() - startedAt;
  const resolvedLinks = Array.isArray(data.extractedLinks)
    ? (data.extractedLinks as BrowserLink[])
    : [];
  const resolvedTitle = (typeof data.title === 'string' && data.title) || resolvedUrl;
  const resolvedRawSource = (typeof data.rawSource === 'string' && data.rawSource) || resolvedHtml;
  const resolvedContentType =
    (typeof data.contentType === 'string' && data.contentType) || 'text/html';
  const resolvedHeaders =
    data.headers && typeof data.headers === 'object'
      ? (data.headers as Record<string, string>)
      : {};
  const resolvedTextPreview = typeof data.textPreview === 'string' ? data.textPreview : '';
  const resolvedCapturedCookies =
    typeof data.capturedCookieHeader === 'string' ? data.capturedCookieHeader : '';
  const updatedJarCookies = setDomainLiveCookies(resolvedUrl, resolvedCapturedCookies);
  const combinedTabCookies = mergeCookieHeaders(updatedJarCookies, resolvedCapturedCookies);

  set((s) => {
    let updatedTargetTab: BrowserTabSession | null = null;
    const nextTabs = s.browserTabs.map((t) => {
      if (t.id !== targetTabId) return t;
      const nextStack = pushHistory
        ? [...t.historyStack.slice(0, t.historyIndex + 1), resolvedUrl]
        : t.historyStack;
      const nextIndex = pushHistory ? nextStack.length - 1 : t.historyIndex;
      updatedTargetTab = {
        ...t,
        url: resolvedUrl,
        title: resolvedTitle,
        status: 'loaded',
        html: resolvedHtml,
        rawSource: resolvedRawSource,
        contentType: resolvedContentType,
        headers: resolvedHeaders,
        error: null,
        latencyMs: resolvedLatencyMs,
        statusCode: resolvedStatusCode,
        links: resolvedLinks,
        textPreview: resolvedTextPreview,
        capturedCookies: combinedTabCookies,
        historyStack: nextStack,
        historyIndex: nextIndex,
      };
      return updatedTargetTab;
    });

    return {
      browserTabs: nextTabs,
      ...(s.activeBrowserTabId === targetTabId && updatedTargetTab
        ? mirrorTabToTopLevel(updatedTargetTab)
        : {}),
      browserAgentLogs: [
        {
          id: `${logIdPrefix}-${Date.now()}`,
          timestamp: new Date().toLocaleTimeString(),
          action: logAction(resolvedStatusCode),
          target: logTarget(resolvedUrl, resolvedLinks.length, resolvedLatencyMs),
          status: 'ok',
        },
        ...s.browserAgentLogs.slice(0, 19),
      ],
    };
  });
  persistWorkspaceBrowserState(get());
}

type BrowserSliceKeys =
  | 'createBrowserTab'
  | 'switchBrowserTab'
  | 'closeBrowserTab'
  | 'navigateBrowser'
  | 'submitBrowserForm'
  | 'executeBrowserProxyRpc'
  | 'executeBrowserProxyStream'
  | 'browserBack'
  | 'browserForward'
  | 'refreshBrowser'
  | 'resetBrowserHome'
  | 'setBrowserActiveVaultId';

export function createBrowserSlice(
  set: WorkspaceSet,
  get: WorkspaceGet
): Pick<WorkspaceState, BrowserSliceKeys> {
  return {
    createBrowserTab: (initialUrl) => {
      const newTab = createEmptyBrowserTab();
      set((s) => ({
        browserTabs: [...s.browserTabs, newTab],
        activeBrowserTabId: newTab.id,
        ...mirrorTabToTopLevel(newTab),
      }));
      persistWorkspaceBrowserState(get());
      if (initialUrl && initialUrl.trim()) {
        void get().navigateBrowser(initialUrl);
      }
    },

    switchBrowserTab: (tabId) => {
      set((s) => {
        const target = s.browserTabs.find((t) => t.id === tabId);
        if (!target || s.activeBrowserTabId === tabId) return s;
        return {
          activeBrowserTabId: target.id,
          ...mirrorTabToTopLevel(target),
        };
      });
      persistWorkspaceBrowserState(get());
    },

    closeBrowserTab: (tabId) => {
      set((s) => {
        if (s.browserTabs.length <= 1) {
          const fresh = createEmptyBrowserTab(s.browserTabs[0]?.id || 'btab-1');
          return {
            browserTabs: [fresh],
            activeBrowserTabId: fresh.id,
            ...mirrorTabToTopLevel(fresh),
          };
        }
        const closingIdx = s.browserTabs.findIndex((t) => t.id === tabId);
        if (closingIdx === -1) return s;
        const nextTabs = s.browserTabs.filter((t) => t.id !== tabId);
        if (s.activeBrowserTabId !== tabId) {
          return { browserTabs: nextTabs };
        }
        const fallbackTab = nextTabs[Math.min(closingIdx, nextTabs.length - 1)];
        return {
          browserTabs: nextTabs,
          activeBrowserTabId: fallbackTab.id,
          ...mirrorTabToTopLevel(fallbackTab),
        };
      });
      persistWorkspaceBrowserState(get());
    },

    navigateBrowser: async (rawUrl, pushHistory = true) => {
      const formattedUrl = normalizeProxyInputUrl(rawUrl);
      if (!formattedUrl) return;

      const targetTabId = get().activeBrowserTabId;

      // Google/Gmail strict-auth URLs are served by our native OAuth bridge (<UniversalInboxPanel />)
      // rather than scraping accounts.google.com through the HTML proxy.
      if (isGoogleStrictAuthUrl(formattedUrl)) {
        let parsedHost: string;
        try {
          parsedHost = new URL(formattedUrl).hostname.toLowerCase();
        } catch {
          parsedHost = '';
        }
        const isAccountUrl =
          parsedHost === 'accounts.google.com' || parsedHost.endsWith('.accounts.google.com');
        const strictTitle = isAccountUrl ? 'Google Account' : 'Gmail';
        set((s) => {
          let updatedTargetTab: BrowserTabSession | null = null;
          const nextTabs = s.browserTabs.map((t) => {
            if (t.id !== targetTabId) return t;
            const nextStack = pushHistory
              ? [...t.historyStack.slice(0, t.historyIndex + 1), formattedUrl]
              : t.historyStack.length > 0
                ? t.historyStack
                : [formattedUrl];
            const nextIndex = pushHistory
              ? nextStack.length - 1
              : t.historyIndex >= 0
                ? t.historyIndex
                : nextStack.length - 1;
            updatedTargetTab = {
              ...t,
              url: formattedUrl,
              title: strictTitle,
              status: 'loaded',
              html: '',
              rawSource: '',
              contentType: 'text/html',
              headers: {},
              error: null,
              latencyMs: 0,
              statusCode: 200,
              links: [],
              textPreview: '',
              capturedCookies: '',
              historyStack: nextStack,
              historyIndex: nextIndex,
            };
            return updatedTargetTab;
          });

          return {
            browserTabs: nextTabs,
            ...(s.activeBrowserTabId === targetTabId && updatedTargetTab
              ? mirrorTabToTopLevel(updatedTargetTab)
              : {}),
            browserAgentLogs: [
              {
                id: `ba-oauth-${Date.now()}`,
                timestamp: new Date().toLocaleTimeString(),
                action: 'OAUTH_BRIDGE',
                target: formattedUrl,
                status: 'ok' as const,
              },
              ...s.browserAgentLogs.slice(0, 19),
            ],
          };
        });
        persistWorkspaceBrowserState(get());
        if (!pushHistory) {
          notifyGmailBrowserRefresh();
        }
        return;
      }

      const targetVaultId =
        get().browserTabs.find((t) => t.id === targetTabId)?.activeVaultId ??
        get().browserActiveVaultId;

      const navLog: BrowserAgentEvent = {
        id: `ba-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString(),
        action: 'NAVIGATE',
        target: formattedUrl,
        status: 'pending',
      };

      set((s) => {
        const nextTabs = s.browserTabs.map((t) =>
          t.id === targetTabId
            ? { ...t, url: formattedUrl, status: 'loading' as const, error: null }
            : t
        );
        return {
          browserTabs: nextTabs,
          ...(s.activeBrowserTabId === targetTabId
            ? {
                browserUrl: formattedUrl,
                browserStatus: 'loading' as const,
                browserError: null,
              }
            : {}),
          browserAgentLogs: [navLog, ...s.browserAgentLogs.slice(0, 19)],
        };
      });

      const startedAt = Date.now();
      try {
        let vaultCookieHeader: string | null = null;
        try {
          vaultCookieHeader = await resolveDomainSessionCookieHeader(formattedUrl, targetVaultId);
        } catch {
          vaultCookieHeader = null;
        }
        const liveCookies = getDomainLiveCookies(formattedUrl);
        const mergedOutboundCookies = mergeCookieHeaders(vaultCookieHeader, liveCookies);

        const proxyHeaders = getWorkspaceAuthHeaders(
          mergedOutboundCookies ? { 'X-Vault-Cookie': mergedOutboundCookies } : undefined
        );
        let data: Record<string, unknown> = {};
        let nativeOrHomeRes: LocalBrowserFetchResult | null = null;
        if (isDesktopTauri()) {
          nativeOrHomeRes = await localBrowserFetch(formattedUrl, {
            ...(mergedOutboundCookies ? { cookie: mergedOutboundCookies } : {}),
            ...(proxyHeaders.Authorization
              ? { reputationBearer: proxyHeaders.Authorization.replace(/^Bearer\s+/i, '') }
              : {}),
          });
        } else if (get().useHomeTunnel) {
          nativeOrHomeRes = await remoteHomeBrowserFetch(
            formattedUrl,
            getWorkspaceAuthHeaders(),
            mergedOutboundCookies ? { cookie: mergedOutboundCookies } : undefined
          );
        }
        if (nativeOrHomeRes && nativeOrHomeRes.body) {
          data = formatNativeBrowserRelayPayload(nativeOrHomeRes, formattedUrl);
        } else {
          const res = await fetchBrowserProxyWithSessionRetry(
            () => {
              const freshHeaders = getWorkspaceAuthHeaders(
                mergedOutboundCookies ? { 'X-Vault-Cookie': mergedOutboundCookies } : undefined
              );
              return {
                headers: Object.keys(freshHeaders).length > 0 ? freshHeaders : undefined,
              };
            },
            `/api/workspace/browser-proxy?url=${encodeURIComponent(formattedUrl)}`
          );
          const rawResponseText = await res.text();
          try {
            data = rawResponseText ? (JSON.parse(rawResponseText) as Record<string, unknown>) : {};
          } catch {
            throw new Error(
              res.ok
                ? 'Browser proxy returned an unexpected non-JSON response.'
                : `HTTP ${res.status} ${res.statusText}`
            );
          }

          if (!res.ok) {
            throw new Error((typeof data.error === 'string' && data.error) || `HTTP ${res.status}`);
          }
        }

        const hasHtml = typeof data.html === 'string' && data.html.trim().length > 0;
        const hasRawSource = typeof data.rawSource === 'string' && data.rawSource.trim().length > 0;
        const hasPreview =
          typeof data.textPreview === 'string' && data.textPreview.trim().length > 0;

        if (!hasHtml && !hasRawSource && !hasPreview) {
          throw new Error(
            `Web proxy endpoint returned empty page content for ${formattedUrl}. Ensure the Edge browser proxy function is deployed.`
          );
        }

        const fallbackHtml = hasHtml
          ? (data.html as string)
          : `<!doctype html><html><head><meta charset="utf-8"><style>body{background:#090d16;color:#e2e8f0;font-family:ui-monospace,monospace;padding:20px;font-size:13px;line-height:1.6;}pre{white-space:pre-wrap;word-break:break-word;}</style></head><body><pre>${String(
              data.rawSource || data.textPreview || ''
            )
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')}</pre></body></html>`;

        commitLoadedBrowserPage(set, get, {
          targetTabId,
          formattedUrl,
          data,
          resolvedHtml: fallbackHtml,
          startedAt,
          pushHistory,
          logIdPrefix: 'ba-ok',
          logAction: (statusCode) => `DOM_SYNC (${statusCode})`,
          logTarget: (_url, linksCount, latencyMs) => `${linksCount} links · ${latencyMs}ms`,
        });
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : 'Failed to load URL';
        set((s) => {
          const nextTabs = s.browserTabs.map((t) =>
            t.id === targetTabId ? { ...t, status: 'error' as const, error: errMsg } : t
          );
          return {
            browserTabs: nextTabs,
            ...(s.activeBrowserTabId === targetTabId
              ? {
                  browserStatus: 'error' as const,
                  browserError: errMsg,
                }
              : {}),
            browserAgentLogs: [
              {
                id: `ba-err-${Date.now()}`,
                timestamp: new Date().toLocaleTimeString(),
                action: 'ERROR',
                target: errMsg,
                status: 'error',
              },
              ...s.browserAgentLogs.slice(0, 19),
            ],
          };
        });
      }
    },

    submitBrowserForm: async ({ action, method, contentType, body }) => {
      const formattedUrl = normalizeProxyInputUrl(action);
      if (!formattedUrl) return;

      const targetTabId = get().activeBrowserTabId;
      const targetVaultId =
        get().browserTabs.find((t) => t.id === targetTabId)?.activeVaultId ??
        get().browserActiveVaultId;

      set((s) => ({
        browserTabs: s.browserTabs.map((t) =>
          t.id === targetTabId
            ? { ...t, url: formattedUrl, status: 'loading' as const, error: null }
            : t
        ),
        ...(s.activeBrowserTabId === targetTabId
          ? { browserUrl: formattedUrl, browserStatus: 'loading' as const, browserError: null }
          : {}),
      }));

      const startedAt = Date.now();
      try {
        let vaultCookieHeader: string | null = null;
        try {
          vaultCookieHeader = await resolveDomainSessionCookieHeader(formattedUrl, targetVaultId);
        } catch {
          vaultCookieHeader = null;
        }
        const mergedOutboundCookies = mergeCookieHeaders(
          vaultCookieHeader,
          getDomainLiveCookies(formattedUrl)
        );

        let data: Record<string, unknown> = {};
        const formRelayOpts = {
          method: method || 'POST',
          contentType,
          body,
          cookie: mergedOutboundCookies || undefined,
        };
        const formAuthHeaders = getWorkspaceAuthHeaders();
        let nativeFormRes: LocalBrowserFetchResult | null = null;
        if (isDesktopTauri()) {
          nativeFormRes = await localBrowserFetch(formattedUrl, {
            ...formRelayOpts,
            ...(formAuthHeaders.Authorization
              ? { reputationBearer: formAuthHeaders.Authorization.replace(/^Bearer\s+/i, '') }
              : {}),
          });
        } else if (get().useHomeTunnel) {
          nativeFormRes = await remoteHomeBrowserFetch(
            formattedUrl,
            formAuthHeaders,
            formRelayOpts
          );
        }
        if (nativeFormRes && nativeFormRes.body) {
          data = formatNativeBrowserRelayPayload(nativeFormRes, formattedUrl);
        } else {
          const res = await fetchBrowserProxyWithSessionRetry(
            () => ({
              method: 'POST',
              headers: { ...getWorkspaceAuthHeaders(), 'Content-Type': 'application/json' },
              body: JSON.stringify({
                url: formattedUrl,
                method: method || 'POST',
                contentType,
                body,
                cookie: mergedOutboundCookies,
                mode: 'navigate',
              }),
            }),
            resolveApiUrl('/api/workspace/browser-proxy')
          );
          data = (await res.json()) as Record<string, unknown>;
          if (!res.ok) {
            throw new Error((typeof data.error === 'string' && data.error) || `HTTP ${res.status}`);
          }
        }

        commitLoadedBrowserPage(set, get, {
          targetTabId,
          formattedUrl,
          data,
          resolvedHtml: typeof data.html === 'string' ? data.html : '',
          startedAt,
          pushHistory: true,
          logIdPrefix: 'ba-post',
          logAction: (statusCode) => `FORM_${(method || 'POST').toUpperCase()} (${statusCode})`,
          logTarget: (url, _linksCount, latencyMs) => `${url} · ${latencyMs}ms`,
        });
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : 'Form submission failed';
        set((s) => ({
          browserTabs: s.browserTabs.map((t) =>
            t.id === targetTabId ? { ...t, status: 'error' as const, error: errMsg } : t
          ),
          ...(s.activeBrowserTabId === targetTabId
            ? { browserStatus: 'error' as const, browserError: errMsg }
            : {}),
        }));
      }
    },

    executeBrowserProxyRpc: async ({ url, method, headers, body }) => {
      const formattedUrl = normalizeProxyInputUrl(url);
      if (!formattedUrl) {
        return {
          ok: false,
          status: 400,
          statusText: 'Bad Request',
          finalUrl: url,
          headers: {},
          body: '',
          error: 'Invalid proxy RPC URL',
        };
      }

      const { targetTabId, mergedOutboundCookies } = await resolveOutboundProxyCookies(
        formattedUrl,
        get
      );

      const res = await fetchBrowserProxyWithSessionRetry(
        () => ({
          method: 'POST',
          headers: getWorkspaceAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            url: formattedUrl,
            method: (method || 'GET').toUpperCase(),
            headers: headers || {},
            body,
            cookie: mergedOutboundCookies,
            mode: 'rpc',
          }),
        }),
        resolveApiUrl('/api/workspace/browser-proxy')
      );

      const data = (await res.json()) as {
        ok?: boolean;
        status?: number;
        statusText?: string;
        finalUrl?: string;
        headers?: Record<string, string>;
        body?: string;
        capturedCookieHeader?: string;
        error?: string;
      };

      const resolvedFinalUrl = data.finalUrl || formattedUrl;
      if (data.capturedCookieHeader) {
        const updatedJar = setDomainLiveCookies(resolvedFinalUrl, data.capturedCookieHeader);
        const combined = mergeCookieHeaders(updatedJar, data.capturedCookieHeader);
        set((s) => ({
          browserTabs: s.browserTabs.map((t) =>
            t.id === targetTabId ? { ...t, capturedCookies: combined } : t
          ),
          ...(s.activeBrowserTabId === targetTabId ? { browserCapturedCookies: combined } : {}),
        }));
      }

      return {
        ok: Boolean(data.ok ?? res.ok),
        status: typeof data.status === 'number' ? data.status : res.status,
        statusText: data.statusText || res.statusText || 'OK',
        finalUrl: resolvedFinalUrl,
        headers: data.headers && typeof data.headers === 'object' ? data.headers : {},
        body: typeof data.body === 'string' ? data.body : '',
        ...(data.error ? { error: data.error } : {}),
      };
    },

    // বাংলা মন্তব্য (#1841): SSE স্ট্রিম ট্রান্সপোর্ট — rpc executor-এর একই auth/vault-cookie
    // চুক্তি; upstream বডি chunk ধরে iframe-এ ফরওয়ার্ড (EventSource shim-এর ইন্ধন)
    executeBrowserProxyStream: async ({ url, headers, signal, onChunk, onDone, onError }) => {
      const formattedUrl = normalizeProxyInputUrl(url);
      if (!formattedUrl) {
        onError('Invalid proxy stream URL');
        return;
      }

      const { mergedOutboundCookies } = await resolveOutboundProxyCookies(formattedUrl, get);

      let res: Response;
      try {
        res = await fetchBrowserProxyWithSessionRetry(
          () => ({
            method: 'POST',
            headers: getWorkspaceAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              url: formattedUrl,
              method: 'GET',
              headers: headers || {},
              cookie: mergedOutboundCookies,
              mode: 'sse',
            }),
            signal,
          }),
          resolveApiUrl('/api/workspace/browser-proxy')
        );
      } catch (err: unknown) {
        onError(err instanceof Error ? err.message : 'Proxy stream failed');
        return;
      }

      if (!res.ok || !res.body) {
        let detail = '';
        try {
          detail = await res.text();
        } catch {
          // বাংলা মন্তব্য: বডি পড়া ব্যর্থ হলে খালি detail-ই থাকবে
        }
        let message = `SSE upstream failed (${res.status})`;
        try {
          const parsed = JSON.parse(detail) as { error?: string };
          if (parsed && typeof parsed.error === 'string') message = parsed.error;
        } catch {
          // JSON envelope নয় — generic message থাকবে
        }
        onError(message);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          onChunk(decoder.decode(value, { stream: true }));
        }
        onChunk(decoder.decode());
        onDone();
      } catch (err: unknown) {
        onError(err instanceof Error ? err.message : 'Proxy stream interrupted');
      }
    },

    browserBack: () => {
      const { browserHistoryStack, browserHistoryIndex, activeBrowserTabId, navigateBrowser } =
        get();
      if (browserHistoryIndex > 0) {
        const prevIndex = browserHistoryIndex - 1;
        const prevUrl = browserHistoryStack[prevIndex];
        set((s) => ({
          browserHistoryIndex: prevIndex,
          browserTabs: s.browserTabs.map((t) =>
            t.id === activeBrowserTabId ? { ...t, historyIndex: prevIndex } : t
          ),
        }));
        void navigateBrowser(prevUrl, false);
      }
    },

    browserForward: () => {
      const { browserHistoryStack, browserHistoryIndex, activeBrowserTabId, navigateBrowser } =
        get();
      if (browserHistoryIndex < browserHistoryStack.length - 1) {
        const nextIndex = browserHistoryIndex + 1;
        const nextUrl = browserHistoryStack[nextIndex];
        set((s) => ({
          browserHistoryIndex: nextIndex,
          browserTabs: s.browserTabs.map((t) =>
            t.id === activeBrowserTabId ? { ...t, historyIndex: nextIndex } : t
          ),
        }));
        void navigateBrowser(nextUrl, false);
      }
    },

    refreshBrowser: () => {
      const { browserUrl, navigateBrowser } = get();
      if (!browserUrl) return;
      void navigateBrowser(browserUrl, false);
    },

    resetBrowserHome: () => {
      set((s) => {
        const nextTabs = s.browserTabs.map((t) =>
          t.id === s.activeBrowserTabId
            ? {
                ...t,
                url: '',
                title: 'New Tab',
                status: 'idle' as const,
                html: '',
                rawSource: '',
                contentType: '',
                headers: {},
                error: null,
                latencyMs: null,
                statusCode: null,
                links: [],
                textPreview: '',
                capturedCookies: '',
              }
            : t
        );
        return {
          browserTabs: nextTabs,
          browserUrl: '',
          browserTitle: 'New Tab',
          browserStatus: 'idle',
          browserHtml: '',
          browserRawSource: '',
          browserContentType: '',
          browserHeaders: {},
          browserError: null,
          browserLatencyMs: null,
          browserStatusCode: null,
          browserLinks: [],
          browserTextPreview: '',
          browserCapturedCookies: '',
        };
      });
      persistWorkspaceBrowserState(get());
    },
    setBrowserActiveVaultId: (id) => {
      set((s) => ({
        browserActiveVaultId: id,
        browserTabs: s.browserTabs.map((t) =>
          t.id === s.activeBrowserTabId ? { ...t, activeVaultId: id } : t
        ),
      }));
      persistWorkspaceBrowserState(get());
    },
  };
}
