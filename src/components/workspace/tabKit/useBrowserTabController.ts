import React, { useState, useEffect, useRef } from 'react';
import { useWorkspaceStore } from '../../../stores/useWorkspaceStore';
import { toast } from '../../../stores/useToastStore';
import { getCachedSavedMemories, userMemoryService } from '../../../services/userMemoryService';
import { extractMemoriesFromBrowserPage } from '../../../utils/inboxMemoryExtractor';
import {
  fetchRemoteHomeTunnelStatus,
  getHomeTunnelStatus,
  isDesktopTauri,
  setHomeTunnelEnabled,
} from '../../../bridge/desktopBridge';
import { getWorkspaceAuthHeaders } from '../../../utils/workspaceAuth';
import {
  BrowserVaultEntry,
  deleteVaultEntry,
  exportEncryptedVaultBackup,
  extractVaultDomain,
  getVaultEntriesForUrl,
  importEncryptedVaultBackup,
  loadVaultEntries,
  markDomainNeverSave,
  resolveDomainCredentialsForAutofill,
  saveDomainCredentials,
  saveSessionSnapshot,
  shouldPromptSaveSubmittedPassword,
} from '../../../services/browserVaultService';
import { isGoogleStrictAuthUrl, setDomainLiveCookies } from '../../../services/browserSessionJar';
import { shouldPreferLiveBrowser } from '.././LiveBrowserPanel';
import { useI18n } from '../../../utils/i18n';
import {
  classifyBrowserResponse,
  loadBrowserBookmarks,
  removeBrowserBookmark,
  upsertBrowserBookmark,
  type BrowserBookmark,
} from './browserBookmarks';

export function useBrowserTabController() {
  const browserWorkspaceState = useWorkspaceStore();
  const {
    activeBrowserTabId,
    browserUrl,
    browserTitle,
    browserStatus,
    browserHtml,
    browserStatusCode,
    browserTextPreview,
    browserHistoryStack,
    browserHistoryIndex,
    browserCapturedCookies,
    browserActiveVaultId,
    useHomeTunnel,
    navigateBrowser,
    submitBrowserForm,
    executeBrowserProxyRpc,
    executeBrowserProxyStream,
    refreshBrowser,
    setBrowserActiveVaultId,
    setUseHomeTunnel,
  } = browserWorkspaceState;

  const { t } = useI18n();
  const [urlInput, setUrlInput] = useState(browserUrl);
  const [browserViewMode, setBrowserViewMode] = useState<'reader' | 'live'>('reader');
  const [bookmarks, setBookmarks] = useState<BrowserBookmark[]>(() => loadBrowserBookmarks());
  const [isAddingBookmark, setIsAddingBookmark] = useState(false);
  const [newBmLabel, setNewBmLabel] = useState('');
  const [newBmUrl, setNewBmUrl] = useState('');

  // Simplified Web Vault state
  const [showVaultPanel, setShowVaultPanel] = useState(false);
  const [vaultTab, setVaultTab] = useState<'credentials' | 'cookies'>('credentials');
  const [vaultEntries, setVaultEntries] = useState<BrowserVaultEntry[]>(() => loadVaultEntries());
  const [vaultDomainInput, setVaultDomainInput] = useState('');
  const [credUsername, setCredUsername] = useState('');
  const [credPassword, setCredPassword] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultStatusMsg, setVaultStatusMsg] = useState<string | null>(null);
  const [savingBrowserMemory, setSavingBrowserMemory] = useState(false);
  const [homeTunnelActive, setHomeTunnelActive] = useState(false);
  const [homeTunnelReauthRequired, setHomeTunnelReauthRequired] = useState(false);
  const [homeTunnelSupported, setHomeTunnelSupported] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const syncTunnel = async () => {
      if (isDesktopTauri()) {
        const st = await getHomeTunnelStatus();
        if (!cancelled && st?.supported) {
          setHomeTunnelSupported(true);
          setHomeTunnelActive(st.enabled);
          setHomeTunnelReauthRequired(Boolean(st.reauthRequired));
        }
        return;
      }
      const remote = await fetchRemoteHomeTunnelStatus(getWorkspaceAuthHeaders());
      if (!cancelled && remote.online) {
        setHomeTunnelSupported(true);
        setHomeTunnelActive(true);
      }
    };
    void syncTunnel();
    // বাংলা মন্তব্য: tray-তে auth expiry ঘটলে নতুন login প্রয়োজন—UI নিষ্ক্রিয় থাকলেও signal দেখা যাবে।
    const interval = isDesktopTauri() ? setInterval(() => void syncTunnel(), 5000) : undefined;
    return () => {
      cancelled = true;
      if (interval) clearInterval(interval);
    };
  }, []);

  const handleToggleHomeTunnel = async () => {
    if (isDesktopTauri()) {
      const next = !homeTunnelActive;
      const updated = await setHomeTunnelEnabled(next);
      const effective = updated ? updated.enabled : next;
      setHomeTunnelActive(effective);
      toast.info(
        effective ? 'System Tray Home-IP Tunnel Enabled' : 'System Tray Home-IP Tunnel Paused',
        effective
          ? 'Closing the window minimizes to Tray so remote Web Studio can use your Home IP.'
          : 'Remote Web Studio relay paused.'
      );
      return;
    }
    const nextWeb = !useHomeTunnel;
    setUseHomeTunnel(nextWeb);
    toast.info(
      nextWeb ? 'Using Home PC IP Tunnel' : 'Switched to Edge Proxy',
      nextWeb
        ? 'Requests route through your home Desktop EXE when online.'
        : 'Requests route via Cloudflare Edge.'
    );
  };

  const handleSavePageToMemory = async () => {
    if (!browserUrl || savingBrowserMemory) return;
    setSavingBrowserMemory(true);
    try {
      const chunks = extractMemoriesFromBrowserPage({
        url: browserUrl,
        title: browserTitle,
        textPreview: browserTextPreview,
        existingMemories: getCachedSavedMemories(),
      });
      if (!chunks.length) {
        toast.info('AI Memory', 'This page is already saved in AI Memory.');
        return;
      }
      const res = await userMemoryService.saveStructuredItems(
        'browser',
        chunks.map((c) => ({
          content: c.content,
          kind: c.kind,
          sourceRef: c.sourceRef,
          status: 'confirmed',
        }))
      );
      toast.success('Saved to AI Memory', `${res.added} research note(s) captured from page`);
    } catch (err: unknown) {
      toast.error('AI Memory', err instanceof Error ? err.message : 'Could not save page memory.');
    } finally {
      setSavingBrowserMemory(false);
    }
  };

  // Chrome-style automatic Save Password prompt + In-Page Autofill state
  const [loginFormDetected, setLoginFormDetected] = useState(false);
  const [autofillAppliedMsg, setAutofillAppliedMsg] = useState<string | null>(null);
  const [liveIframeCookies, setLiveIframeCookies] = useState('');
  const [autoSavePrompt, setAutoSavePrompt] = useState<{
    domain: string;
    username: string;
    password: string;
    mode: 'new' | 'update';
  } | null>(null);
  const [revealPromptPassword, setRevealPromptPassword] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const backupFileInputRef = useRef<HTMLInputElement>(null);
  // বাংলা মন্তব্য (#1841): চলমান SSE স্ট্রিমের abort রেজিস্ট্রি — iframe নেভিগেট/আনমাউন্টে বন্ধ
  const proxyStreamControllersRef = useRef(new Map<string, AbortController>());

  useEffect(() => {
    setUrlInput(browserUrl);
  }, [browserUrl]);

  const browserViewSourceRef = useRef({ tabId: activeBrowserTabId, url: browserUrl });
  useEffect(() => {
    const sourceChanged =
      browserViewSourceRef.current.tabId !== activeBrowserTabId ||
      browserViewSourceRef.current.url !== browserUrl;
    if (sourceChanged) {
      browserViewSourceRef.current = { tabId: activeBrowserTabId, url: browserUrl };
      setBrowserViewMode('reader');
    }
    if (
      browserStatus === 'loaded' &&
      shouldPreferLiveBrowser({
        url: browserUrl,
        statusCode: browserStatusCode,
        html: browserHtml,
        textPreview: browserTextPreview,
      })
    ) {
      setBrowserViewMode('live');
    }
  }, [
    activeBrowserTabId,
    browserHtml,
    browserStatus,
    browserStatusCode,
    browserTextPreview,
    browserUrl,
  ]);

  // Automatically fetch initial webpage on mount if in idle state
  useEffect(() => {
    if (browserStatus === 'idle' && browserUrl) {
      void navigateBrowser(browserUrl);
    }
  }, [browserStatus, browserUrl, navigateBrowser]);

  // Intercept link clicks & login-form/autofill/cookie messages inside rendered proxy iframe
  useEffect(() => {
    const handleIframeMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data;
      if (!data || data.channel !== 'supremeai-browser') return;
      if (data.type === 'navigate') {
        const href = typeof data.href === 'string' ? data.href.trim() : '';
        if (!href) return;
        if (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('/')) {
          void navigateBrowser(href);
        }
        return;
      }
      if (data.type === 'login-form-detected' && data.hasPassword) {
        setLoginFormDetected(true);
        return;
      }
      if (data.type === 'login-credentials-submitted') {
        const submittedUser = typeof data.username === 'string' ? data.username.trim() : '';
        const submittedPass = typeof data.password === 'string' ? data.password : '';
        // Security: domain iframe-এর পাঠানো `data.domain` থেকে নেওয়া হয় না —
        // proxied page-এর script forged message পাঠিয়ে অন্য domain-এর নামে
        // vault entry prompt করাতে পারত। Host যেই URL load করেছে, vault
        // domain সবসময় সেখান থেকেই নির্ধারিত হয়।
        const submittedDomain = extractVaultDomain(browserUrl);
        if (submittedUser && submittedPass && submittedDomain) {
          void shouldPromptSaveSubmittedPassword({
            urlOrDomain: submittedDomain,
            username: submittedUser,
            password: submittedPass,
          }).then((decision) => {
            if (decision === 'new' || decision === 'update') {
              setRevealPromptPassword(false);
              setAutoSavePrompt({
                domain: submittedDomain,
                username: submittedUser,
                password: submittedPass,
                mode: decision,
              });
            }
          });
        }
        return;
      }
      if (data.type === 'submit-form') {
        const action = typeof data.action === 'string' ? data.action.trim() : '';
        if (!action) return;
        const method = typeof data.method === 'string' ? data.method : 'POST';
        const contentType = typeof data.contentType === 'string' ? data.contentType : undefined;
        const body = typeof data.body === 'string' ? data.body : undefined;
        void submitBrowserForm({ action, method, contentType, body });
        return;
      }
      if (data.type === 'proxy-rpc') {
        const requestId = typeof data.requestId === 'string' ? data.requestId : '';
        const targetUrl = typeof data.url === 'string' ? data.url : '';
        if (!requestId || !targetUrl) return;
        const method = typeof data.method === 'string' ? data.method : 'GET';
        const headers =
          data.headers && typeof data.headers === 'object'
            ? (data.headers as Record<string, string>)
            : {};
        const body = typeof data.body === 'string' ? data.body : undefined;
        void executeBrowserProxyRpc({ url: targetUrl, method, headers, body })
          .then((result) => {
            iframeRef.current?.contentWindow?.postMessage(
              {
                channel: 'supremeai-browser-host',
                type: 'proxy-rpc-response',
                requestId,
                ...result,
              },
              '*'
            );
          })
          .catch((err: unknown) => {
            iframeRef.current?.contentWindow?.postMessage(
              {
                channel: 'supremeai-browser-host',
                type: 'proxy-rpc-response',
                requestId,
                error: err instanceof Error ? err.message : 'Proxy RPC failed',
              },
              '*'
            );
          });
        return;
      }
      if (data.type === 'proxy-stream') {
        // বাংলা মন্তব্য (#1841): EventSource shim-এর স্ট্রিম অনুরোধ — chunk ধরে iframe-এ ফরওয়ার্ড
        const streamRequestId = typeof data.requestId === 'string' ? data.requestId : '';
        const streamUrl = typeof data.url === 'string' ? data.url : '';
        if (!streamRequestId || !streamUrl) return;
        const streamHeaders =
          data.headers && typeof data.headers === 'object'
            ? (data.headers as Record<string, string>)
            : {};
        const controller = new AbortController();
        proxyStreamControllersRef.current.set(streamRequestId, controller);
        const postToIframe = (payload: Record<string, unknown>) => {
          iframeRef.current?.contentWindow?.postMessage(
            { channel: 'supremeai-browser-host', ...payload },
            '*'
          );
        };
        void executeBrowserProxyStream({
          url: streamUrl,
          headers: streamHeaders,
          signal: controller.signal,
          onChunk: (chunk) =>
            postToIframe({ type: 'proxy-stream-chunk', requestId: streamRequestId, chunk }),
          onDone: () => postToIframe({ type: 'proxy-stream-end', requestId: streamRequestId }),
          onError: (message) =>
            postToIframe({
              type: 'proxy-stream-error',
              requestId: streamRequestId,
              error: message,
            }),
        }).finally(() => {
          proxyStreamControllersRef.current.delete(streamRequestId);
        });
        return;
      }
      if (data.type === 'proxy-stream-abort') {
        const abortRequestId = typeof data.requestId === 'string' ? data.requestId : '';
        const controller = abortRequestId
          ? proxyStreamControllersRef.current.get(abortRequestId)
          : undefined;
        if (controller) {
          controller.abort();
          proxyStreamControllersRef.current.delete(abortRequestId);
        }
        return;
      }
      if (data.type === 'worker-unsupported') {
        // বাংলা মন্তব্য (#1841): Worker/WebSocket fail-closed নোটিশ — সৎ fallback পরামর্শ
        setAutofillAppliedMsg(t.wsProxyRuntimeHint);
        return;
      }
      if (
        data.type === 'cookies-captured' &&
        typeof data.cookies === 'string' &&
        data.cookies.trim()
      ) {
        const cleanedCookies = data.cookies.trim();
        setLiveIframeCookies(cleanedCookies);
        if (browserUrl) {
          setDomainLiveCookies(browserUrl, cleanedCookies);
        }
        return;
      }
      if (data.type === 'autofill-applied') {
        const count = Number(data.filledFields || 0);
        setAutofillAppliedMsg(`${t.wsAutofillApplied} (${count})`);
      }
    };
    window.addEventListener('message', handleIframeMessage);
    return () => window.removeEventListener('message', handleIframeMessage);
  }, [
    navigateBrowser,
    submitBrowserForm,
    executeBrowserProxyRpc,
    executeBrowserProxyStream,
    browserUrl,
    t.wsAutofillApplied,
    t.wsProxyRuntimeHint,
  ]);

  // বাংলা মন্তব্য (#1841): iframe নতুন HTML-এ রিলোড হলে/আনমাউন্টে সব খোলা SSE স্ট্রিম বন্ধ
  useEffect(() => {
    return () => {
      proxyStreamControllersRef.current.forEach((controller) => controller.abort());
      proxyStreamControllersRef.current.clear();
    };
  }, [browserHtml]);

  useEffect(() => {
    setAutofillAppliedMsg(null);
    setLiveIframeCookies('');
    if (browserHtml && /<input[^>]+type=["']?password["']?/i.test(browserHtml)) {
      setLoginFormDetected(true);
    } else {
      setLoginFormDetected(false);
    }
  }, [browserUrl, activeBrowserTabId, browserHtml]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    void navigateBrowser(urlInput);
  };

  const canGoBack = browserHistoryIndex > 0;
  const canGoForward = browserHistoryIndex < browserHistoryStack.length - 1;
  const isExternalHttpUrl = browserUrl.startsWith('https://') || browserUrl.startsWith('http://');
  const isCurrentBookmarked = Boolean(browserUrl && bookmarks.some((b) => b.url === browserUrl));
  const isGoogleStrictAuth = isGoogleStrictAuthUrl(browserUrl);
  const browserResponseIssue =
    !isGoogleStrictAuth && browserStatus === 'loaded'
      ? classifyBrowserResponse(browserStatusCode, browserUrl, browserHtml)
      : null;
  const browserResponseNotice =
    browserResponseIssue === 'challenge'
      ? t.wsBrowserChallengeNotice
      : browserResponseIssue === 'rate-limited'
        ? t.wsBrowserRateLimitedNotice
        : browserResponseIssue === 'forbidden'
          ? t.wsBrowserForbiddenNotice
          : t.wsBrowserBadRequestNotice;

  const handleOpenExternalSafe = () => {
    if (!isExternalHttpUrl) return;
    const anchor = document.createElement('a');
    anchor.href = browserUrl;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const handleToggleCurrentBookmark = () => {
    if (!browserUrl) return;
    if (isCurrentBookmarked) {
      setBookmarks((prev) => removeBrowserBookmark(prev, browserUrl));
    } else {
      const preferredLabel =
        browserTitle && browserTitle !== browserUrl && browserTitle !== 'New Tab'
          ? browserTitle
          : undefined;
      setBookmarks((prev) => upsertBrowserBookmark(prev, browserUrl, preferredLabel));
    }
  };

  const handleSaveNewBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBmUrl.trim()) return;
    setBookmarks((prev) => upsertBrowserBookmark(prev, newBmUrl, newBmLabel));
    setNewBmLabel('');
    setNewBmUrl('');
    setIsAddingBookmark(false);
  };

  const resolvedStatusCode = browserStatusCode ?? 200;
  const isErrorHttpStatus = resolvedStatusCode >= 400;

  const effectiveVaultTarget = (browserUrl || vaultDomainInput || urlInput).trim();
  const activeVaultDomain = extractVaultDomain(effectiveVaultTarget);
  const domainVaultEntries = effectiveVaultTarget
    ? getVaultEntriesForUrl(vaultEntries, effectiveVaultTarget)
    : [];
  const activeDomainSessionEntry = domainVaultEntries.find(
    (entry) =>
      entry.mode === 'session' && (browserActiveVaultId ? entry.id === browserActiveVaultId : true)
  );
  const isDomainSessionBound = Boolean(activeDomainSessionEntry);
  const domainCredentialEntries = browserUrl
    ? getVaultEntriesForUrl(vaultEntries, browserUrl).filter((e) => e.mode === 'credentials')
    : [];
  const savedCredentials = vaultEntries.filter((e) => e.mode === 'credentials');
  const savedCookieSessions = vaultEntries.filter((e) => e.mode === 'session');
  const detectedCookieHeader = (browserCapturedCookies || liveIframeCookies).trim();

  const notifyVaultUpdated = () => {
    window.dispatchEvent(new CustomEvent('supremeai-vault-updated'));
  };

  const handleOneClickSaveCookies = async () => {
    if (!effectiveVaultTarget || !activeVaultDomain) {
      toast.info(t.wsBrowserSaveCookiesBtn, t.wsVaultNoUrlHint);
      return;
    }
    const rawToSave = detectedCookieHeader;
    if (!rawToSave) {
      toast.info(t.wsBrowserSaveCookiesBtn, t.wsBrowserNoCookiesYet);
      return;
    }
    setVaultBusy(true);
    setVaultStatusMsg(null);
    try {
      const { entries, created } = await saveSessionSnapshot({
        url: effectiveVaultTarget,
        rawSessionInput: rawToSave,
      });
      setVaultEntries(entries);
      setBrowserActiveVaultId(created.id);
      notifyVaultUpdated();
      setVaultStatusMsg(`${created.domain} · ${created.cookieCount ?? 1} cookies`);
      toast.success(t.wsBrowserSaveCookiesBtn, `${created.domain} · AES-256-GCM`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not save session cookies.';
      setVaultStatusMsg(msg);
      toast.error(t.wsBrowserSaveCookiesBtn, msg);
    } finally {
      setVaultBusy(false);
    }
  };

  const handleConfirmAutoSavePassword = async () => {
    if (!autoSavePrompt) return;
    setVaultBusy(true);
    try {
      const { entries, created } = await saveDomainCredentials({
        url: autoSavePrompt.domain,
        username: autoSavePrompt.username,
        password: autoSavePrompt.password,
      });
      setVaultEntries(entries);
      notifyVaultUpdated();
      setAutoSavePrompt(null);
      toast.success(t.wsBrowserSavePasswordBtn, `${created.domain} · AES-256-GCM`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not save credentials.';
      toast.error(t.wsBrowserSavePasswordBtn, msg);
    } finally {
      setVaultBusy(false);
    }
  };

  const handleNeverSaveDomain = () => {
    if (!autoSavePrompt) return;
    markDomainNeverSave(autoSavePrompt.domain);
    setAutoSavePrompt(null);
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveVaultTarget || !activeVaultDomain) {
      setVaultStatusMsg(t.wsVaultNoUrlHint);
      return;
    }
    setVaultBusy(true);
    setVaultStatusMsg(null);
    try {
      const { entries, created } = await saveDomainCredentials({
        url: effectiveVaultTarget,
        username: credUsername,
        password: credPassword,
      });
      setVaultEntries(entries);
      notifyVaultUpdated();
      setCredUsername('');
      setCredPassword('');
      setVaultStatusMsg(`${created.domain} (${created.usernameHint})`);
      toast.success(t.wsBrowserSavePasswordBtn, `${created.domain} · AES-256-GCM`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not save credentials.';
      setVaultStatusMsg(msg);
      toast.error(t.wsBrowserSavePasswordBtn, msg);
    } finally {
      setVaultBusy(false);
    }
  };

  const handleAutofillCredentials = async (entryId?: string, targetUrlOverride?: string) => {
    const targetUrl = targetUrlOverride || browserUrl;
    if (!targetUrl) return;
    try {
      const creds = await resolveDomainCredentialsForAutofill(targetUrl, entryId);
      if (!creds) {
        toast.error(t.wsAutofillTitle, t.wsVaultEmptyDomain);
        return;
      }
      // Verify the active tab URL still matches the credential domain & uses HTTP(S) before posting.
      let parsedTarget: URL;
      let parsedActive: URL;
      try {
        parsedTarget = new URL(targetUrl);
        parsedActive = new URL(browserUrl);
      } catch {
        toast.error(t.wsAutofillTitle, t.wsVaultEmptyDomain);
        return;
      }
      const isAllowedScheme =
        parsedTarget.protocol === 'https:' || parsedTarget.protocol === 'http:';
      const expectedDomain = creds.entry.domain.trim().toLowerCase().replace(/^\*\./, '');
      const targetHost = parsedTarget.hostname.trim().toLowerCase();
      const activeHost = parsedActive.hostname.trim().toLowerCase();
      const domainMatches =
        Boolean(expectedDomain) &&
        (targetHost === expectedDomain || targetHost.endsWith(`.${expectedDomain}`));
      if (!isAllowedScheme || !domainMatches || targetHost !== activeHost) {
        toast.error(t.wsAutofillTitle, t.wsVaultEmptyDomain);
        return;
      }
      // Dedicated MessageChannel keeps credentials out of wildcard window.postMessage payloads.
      if (iframeRef.current?.contentWindow && typeof MessageChannel !== 'undefined') {
        const autofillChannel = new MessageChannel();
        iframeRef.current.contentWindow.postMessage(
          {
            channel: 'supremeai-browser-host',
            type: 'autofill-channel-init',
          },
          '*',
          [autofillChannel.port2]
        );
        autofillChannel.port1.postMessage({
          channel: 'supremeai-browser-host',
          type: 'autofill-credentials',
          username: creds.username,
          password: creds.password,
        });
        autofillChannel.port1.close();
      }
      setAutofillAppliedMsg(`${t.wsAutofillApplied} (${creds.entry.domain})`);
      toast.success(t.wsAutofillTitle, `${creds.entry.label} · ${creds.entry.domain}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Autofill decryption failed.';
      toast.error(t.wsAutofillTitle, msg);
    }
  };

  const handleExportVaultBackup = () => {
    const json = exportEncryptedVaultBackup();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `supremeai-vault-backup-${Date.now()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success(t.wsVaultExportBackup, 'AES-256-GCM');
  };

  const handleImportVaultBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const { entries, importedCount } = importEncryptedVaultBackup(text);
      setVaultEntries(entries);
      notifyVaultUpdated();
      toast.success(t.wsVaultImportBackup, `+${importedCount}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Invalid encrypted backup JSON.';
      toast.error(t.wsVaultImportBackup, msg);
    }
  };

  const handleToggleSessionBinding = (entry: BrowserVaultEntry) => {
    if (entry.mode !== 'session') return;
    const isCurrentlyBound = browserActiveVaultId === entry.id;
    setBrowserActiveVaultId(isCurrentlyBound ? null : entry.id);
    if (!isCurrentlyBound && browserUrl && extractVaultDomain(browserUrl) === entry.domain) {
      refreshBrowser();
    }
  };

  const handleDeleteVaultEntry = async (id: string) => {
    const next = await deleteVaultEntry(id);
    setVaultEntries(next);
    notifyVaultUpdated();
    if (browserActiveVaultId === id) {
      setBrowserActiveVaultId(null);
    }
  };

  return {
    ...browserWorkspaceState,
    t,
    urlInput,
    setUrlInput,
    browserViewMode,
    setBrowserViewMode,
    bookmarks,
    setBookmarks,
    isAddingBookmark,
    setIsAddingBookmark,
    newBmLabel,
    setNewBmLabel,
    newBmUrl,
    setNewBmUrl,
    showVaultPanel,
    setShowVaultPanel,
    vaultTab,
    setVaultTab,
    vaultEntries,
    setVaultEntries,
    vaultDomainInput,
    setVaultDomainInput,
    credUsername,
    setCredUsername,
    credPassword,
    setCredPassword,
    vaultBusy,
    setVaultBusy,
    vaultStatusMsg,
    setVaultStatusMsg,
    savingBrowserMemory,
    setSavingBrowserMemory,
    homeTunnelActive,
    setHomeTunnelActive,
    homeTunnelReauthRequired,
    setHomeTunnelReauthRequired,
    homeTunnelSupported,
    setHomeTunnelSupported,
    handleToggleHomeTunnel,
    handleSavePageToMemory,
    loginFormDetected,
    setLoginFormDetected,
    autofillAppliedMsg,
    setAutofillAppliedMsg,
    liveIframeCookies,
    setLiveIframeCookies,
    autoSavePrompt,
    setAutoSavePrompt,
    revealPromptPassword,
    setRevealPromptPassword,
    iframeRef,
    backupFileInputRef,
    proxyStreamControllersRef,
    browserViewSourceRef,
    handleSubmit,
    canGoBack,
    canGoForward,
    isExternalHttpUrl,
    isCurrentBookmarked,
    isGoogleStrictAuth,
    browserResponseIssue,
    browserResponseNotice,
    handleOpenExternalSafe,
    handleToggleCurrentBookmark,
    handleSaveNewBookmark,
    resolvedStatusCode,
    isErrorHttpStatus,
    effectiveVaultTarget,
    activeVaultDomain,
    domainVaultEntries,
    activeDomainSessionEntry,
    isDomainSessionBound,
    domainCredentialEntries,
    savedCredentials,
    savedCookieSessions,
    detectedCookieHeader,
    notifyVaultUpdated,
    handleOneClickSaveCookies,
    handleConfirmAutoSavePassword,
    handleNeverSaveDomain,
    handleSaveCredentials,
    handleAutofillCredentials,
    handleExportVaultBackup,
    handleImportVaultBackup,
    handleToggleSessionBinding,
    handleDeleteVaultEntry,
  };
}
