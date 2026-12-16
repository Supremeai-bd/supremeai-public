import { type LocalBrowserFetchResult } from '../../bridge/desktopBridge';
import {
  buildJsonViewerHtml,
  buildTextViewerHtml,
  processProxiedHtml,
} from '../../shared/browserProxyHtml';
import { isGoogleStrictAuthUrl } from '../../services/browserSessionJar';
import { type ProjectRuntime, type VirtualProjectFile } from '../../utils/artifactStreamParser';
import type { ServerProjectRunResult } from '../../utils/projectBundler';
import { safeStorage } from '../../utils/safeStorage';

export type WorkspaceTab =
  'sandbox' | 'preview' | 'terminal' | 'browser' | 'schedule' | 'code' | 'graph';
export type ViewportDevice = 'desktop' | 'tablet' | 'mobile';

export const LIVE_ARTIFACT_SYNC_STORAGE_KEY = 'supremeai_live_artifact_sync_v1';
export const WORKSPACE_BROWSER_STATE_STORAGE_KEY = 'supremeai_workspace_browser_state_v1';

const VALID_WORKSPACE_TABS = new Set<WorkspaceTab>([
  'sandbox',
  'preview',
  'terminal',
  'browser',
  'schedule',
  'code',
  'graph',
]);

export function loadLiveArtifactSyncPref(): boolean {
  try {
    const raw = safeStorage.getItem(LIVE_ARTIFACT_SYNC_STORAGE_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveLiveArtifactSyncPref(enabled: boolean): void {
  try {
    safeStorage.setItem(LIVE_ARTIFACT_SYNC_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

export interface BrowserLink {
  href: string;
  text: string;
}

export interface BrowserAgentEvent {
  id: string;
  timestamp: string;
  action: string;
  target: string;
  status: 'ok' | 'pending' | 'error';
}

export interface ArtifactVersionSnapshot {
  id: string;
  versionNumber: number;
  label: string;
  code: string;
  lang: string;
  projectTitle?: string;
  projectRuntime?: ProjectRuntime;
  projectEntryFile?: string;
  projectFiles?: VirtualProjectFile[];
  createdAt: number;
}

const MAX_ARTIFACT_VERSIONS = 12;

export function pushArtifactSnapshot(
  existing: ArtifactVersionSnapshot[],
  candidate: Omit<ArtifactVersionSnapshot, 'id' | 'versionNumber' | 'createdAt'>
): { versions: ArtifactVersionSnapshot[]; activeId: string } {
  const cleanCode = candidate.code.trim();
  const hasProject = Boolean(candidate.projectFiles && candidate.projectFiles.length > 0);
  if (!cleanCode && !hasProject) {
    return {
      versions: existing,
      activeId: existing[existing.length - 1]?.id || '',
    };
  }
  const last = existing[existing.length - 1];
  const sameFiles =
    hasProject &&
    last?.projectFiles &&
    last.projectFiles.length === candidate.projectFiles!.length &&
    last.projectFiles.every(
      (f, idx) =>
        f.path === candidate.projectFiles![idx].path &&
        f.content === candidate.projectFiles![idx].content
    );
  if (
    last &&
    ((!hasProject &&
      !last.projectFiles &&
      last.code === candidate.code &&
      last.lang === candidate.lang) ||
      sameFiles)
  ) {
    return { versions: existing, activeId: last.id };
  }
  const nextNum = (last?.versionNumber || 0) + 1;
  const id = `aver_${Date.now()}_v${nextNum}`;
  const created: ArtifactVersionSnapshot = {
    ...candidate,
    id,
    versionNumber: nextNum,
    createdAt: Date.now(),
  };
  const nextList = [...existing, created].slice(-MAX_ARTIFACT_VERSIONS);
  return { versions: nextList, activeId: id };
}

export interface BrowserTabSession {
  id: string;
  url: string;
  title: string;
  status: 'idle' | 'loading' | 'loaded' | 'error';
  html: string;
  rawSource: string;
  contentType: string;
  headers: Record<string, string>;
  error: string | null;
  latencyMs: number | null;
  statusCode: number | null;
  links: BrowserLink[];
  textPreview: string;
  historyStack: string[];
  historyIndex: number;
  capturedCookies: string;
  activeVaultId: string | null;
}

export function createEmptyBrowserTab(id?: string): BrowserTabSession {
  return {
    id: id || `btab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    url: '',
    title: 'New Tab',
    status: 'idle',
    html: '',
    rawSource: '',
    contentType: '',
    headers: {},
    error: null,
    latencyMs: null,
    statusCode: null,
    links: [],
    textPreview: '',
    historyStack: [],
    historyIndex: -1,
    capturedCookies: '',
    activeVaultId: null,
  };
}

export function mirrorTabToTopLevel(tab: BrowserTabSession) {
  return {
    browserUrl: tab.url,
    browserTitle: tab.title,
    browserStatus: tab.status,
    browserHtml: tab.html,
    browserRawSource: tab.rawSource,
    browserContentType: tab.contentType,
    browserHeaders: tab.headers,
    browserError: tab.error,
    browserLatencyMs: tab.latencyMs,
    browserStatusCode: tab.statusCode,
    browserLinks: tab.links,
    browserTextPreview: tab.textPreview,
    browserHistoryStack: tab.historyStack,
    browserHistoryIndex: tab.historyIndex,
    browserCapturedCookies: tab.capturedCookies,
    browserActiveVaultId: tab.activeVaultId,
  };
}

interface PersistedWorkspaceBrowserTab {
  id: string;
  url: string;
  title: string;
  historyStack: string[];
  historyIndex: number;
  activeVaultId: string | null;
}

interface PersistedWorkspaceBrowserState {
  isDockOpen: boolean;
  activeDockTab: WorkspaceTab;
  activeBrowserTabId: string;
  tabs: PersistedWorkspaceBrowserTab[];
}

export function loadPersistedWorkspaceBrowserState(): {
  isDockOpen: boolean;
  activeDockTab: WorkspaceTab;
  browserTabs: BrowserTabSession[];
  activeBrowserTabId: string;
} {
  const fallbackTab = createEmptyBrowserTab('btab-1');
  const fallback = {
    isDockOpen: false,
    activeDockTab: 'preview' as WorkspaceTab,
    browserTabs: [fallbackTab],
    activeBrowserTabId: fallbackTab.id,
  };

  try {
    const raw = safeStorage.getItem(WORKSPACE_BROWSER_STATE_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedWorkspaceBrowserState>;
    const rawTabs = Array.isArray(parsed.tabs) ? parsed.tabs : [];
    const hydratedTabs: BrowserTabSession[] = rawTabs
      .filter((item): item is PersistedWorkspaceBrowserTab =>
        Boolean(item && typeof item.id === 'string')
      )
      .map((item) => {
        const cleanUrl = typeof item.url === 'string' ? item.url : '';
        const strictAuth = Boolean(cleanUrl && isGoogleStrictAuthUrl(cleanUrl));
        const stack = Array.isArray(item.historyStack)
          ? item.historyStack.filter((u): u is string => typeof u === 'string' && u.length > 0)
          : cleanUrl
            ? [cleanUrl]
            : [];
        const rawIdx = typeof item.historyIndex === 'number' ? item.historyIndex : stack.length - 1;
        const clampedIdx = stack.length > 0 ? Math.max(0, Math.min(rawIdx, stack.length - 1)) : -1;
        return {
          ...createEmptyBrowserTab(item.id),
          url: cleanUrl,
          title:
            typeof item.title === 'string' && item.title.trim()
              ? item.title
              : cleanUrl || 'New Tab',
          status: strictAuth ? 'loaded' : 'idle',
          statusCode: strictAuth ? 200 : null,
          latencyMs: strictAuth ? 0 : null,
          historyStack: stack,
          historyIndex: clampedIdx,
          activeVaultId: typeof item.activeVaultId === 'string' ? item.activeVaultId : null,
        };
      });

    const tabs = hydratedTabs.length > 0 ? hydratedTabs : [fallbackTab];
    const activeTab = tabs.find((t) => t.id === parsed.activeBrowserTabId) || tabs[0];
    const activeDockTab =
      parsed.activeDockTab && VALID_WORKSPACE_TABS.has(parsed.activeDockTab)
        ? parsed.activeDockTab
        : 'preview';

    return {
      isDockOpen: Boolean(parsed.isDockOpen),
      activeDockTab,
      browserTabs: tabs,
      activeBrowserTabId: activeTab.id,
    };
  } catch {
    return fallback;
  }
}

export function persistWorkspaceBrowserState(state: {
  isDockOpen: boolean;
  activeDockTab: WorkspaceTab;
  activeBrowserTabId: string;
  browserTabs: BrowserTabSession[];
}): void {
  try {
    const payload: PersistedWorkspaceBrowserState = {
      isDockOpen: state.isDockOpen,
      activeDockTab: state.activeDockTab,
      activeBrowserTabId: state.activeBrowserTabId,
      tabs: state.browserTabs.map((tab) => ({
        id: tab.id,
        url: tab.url,
        title: tab.title,
        historyStack: tab.historyStack,
        historyIndex: tab.historyIndex,
        activeVaultId: tab.activeVaultId,
      })),
    };
    safeStorage.setItem(WORKSPACE_BROWSER_STATE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function normalizeProxyInputUrl(rawUrl: string): string {
  const cleanUrl = rawUrl.trim();
  if (!cleanUrl) return '';
  if (cleanUrl.startsWith('/') && !cleanUrl.startsWith('//')) {
    return cleanUrl;
  }
  if (cleanUrl.startsWith('//')) {
    return `https:${cleanUrl}`;
  }
  if (cleanUrl.startsWith('http://') || cleanUrl.startsWith('https://')) {
    return cleanUrl;
  }
  const hasSpaces = /\s/.test(cleanUrl);
  const looksLikeDomainOrHost =
    cleanUrl.includes('.') || cleanUrl.includes(':') || /^localhost(?:\/|$)/i.test(cleanUrl);
  if (hasSpaces || !looksLikeDomainOrHost) {
    return `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(cleanUrl)}`;
  }
  return `https://${cleanUrl}`;
}

export interface WorkspaceState {
  isDockOpen: boolean;
  dockWidthPercent: number;
  activeDockTab: WorkspaceTab;

  // Preview & Code Editor (isolated from Sandbox buffer)
  previewCode: string;
  previousPreviewCode: string;
  previewLang: string;
  previewTitle: string;
  viewportDevice: ViewportDevice;
  browserViewportDevice: 'desktop' | 'mobile';
  mobileOrientation: 'portrait' | 'landscape';
  previewDarkMode: boolean;
  previewRefreshKey: number;
  isSharedArtifactView: boolean;

  // Multi-File Generated Virtual Project
  projectTitle: string;
  projectRuntime: ProjectRuntime;
  projectEntryFile: string;
  projectFiles: VirtualProjectFile[];
  previousProjectFiles: VirtualProjectFile[];
  activeProjectFilePath: string;
  projectServerRunResult: ServerProjectRunResult | null;
  isRunningServerProject: boolean;

  // Isolated Sandbox Buffer
  sandboxCode: string;
  sandboxLang: string;
  sandboxRevision: number;
  sandboxAutoRunNonce: number;

  // Optional Mermaid source synced from chat/code for Graph tab
  mermaidGraphSource: string;

  // Automatic Live Artifact Sync (v0 / Claude Artifacts-style streaming)
  liveArtifactSync: boolean;
  isArtifactStreaming: boolean;
  artifactVersions: ArtifactVersionSnapshot[];
  activeArtifactVersionId: string;

  // Terminal Stream State (disabled by default to avoid interrupting typing)
  isAgentStreamEnabled: boolean;

  // Virtual Browser (Active Tab + Multi-Tab Sessions)
  browserTabs: BrowserTabSession[];
  activeBrowserTabId: string;
  browserUrl: string;
  browserTitle: string;
  browserStatus: 'idle' | 'loading' | 'loaded' | 'error';
  browserHtml: string;
  browserRawSource: string;
  browserContentType: string;
  browserHeaders: Record<string, string>;
  browserError: string | null;
  browserLatencyMs: number | null;
  browserStatusCode: number | null;
  browserLinks: BrowserLink[];
  browserTextPreview: string;
  browserHistoryStack: string[];
  browserHistoryIndex: number;
  browserAgentLogs: BrowserAgentEvent[];
  browserCapturedCookies: string;
  browserActiveVaultId: string | null;
  useHomeTunnel: boolean;

  // Actions
  setDockOpen: (open: boolean) => void;
  toggleDock: () => void;
  setDockWidthPercent: (pct: number) => void;
  setActiveDockTab: (tab: WorkspaceTab) => void;
  setUseHomeTunnel: (enabled: boolean) => void;

  // Preview, Code & Sandbox Actions
  loadCodeIntoWorkspace: (
    code: string,
    lang?: string,
    openTab?: WorkspaceTab,
    autoRun?: boolean
  ) => void;
  openSharedArtifact: (code: string, lang?: string, title?: string) => void;
  syncStreamingArtifact: (
    code: string,
    lang: string,
    options?: {
      targetTab?: 'preview' | 'sandbox';
      autoOpenDock?: boolean;
      isFinal?: boolean;
      captureDiffBaseline?: boolean;
    }
  ) => void;
  syncVirtualProject: (
    project: {
      title: string;
      runtime: ProjectRuntime;
      entryFile: string;
      files: VirtualProjectFile[];
    },
    options?: {
      autoOpenDock?: boolean;
      isFinal?: boolean;
      captureDiffBaseline?: boolean;
    }
  ) => void;
  selectProjectFile: (filePath: string) => void;
  updateProjectFileContent: (filePath: string, content: string) => void;
  createProjectFile: (filePath: string, content?: string) => void;
  deleteProjectFile: (filePath: string) => void;
  clearVirtualProject: () => void;
  runCurrentServerProject: () => Promise<void>;
  setLiveArtifactSync: (enabled: boolean) => void;
  toggleLiveArtifactSync: () => void;
  setArtifactStreaming: (streaming: boolean) => void;
  recordArtifactVersion: (
    snapshot: Omit<ArtifactVersionSnapshot, 'id' | 'versionNumber' | 'createdAt'>
  ) => void;
  selectArtifactVersion: (versionId: string) => void;
  clearArtifactVersions: () => void;
  updatePreviewCode: (code: string, lang?: string) => void;
  acceptPreviewDiff: () => void;
  revertPreviewDiff: () => void;
  clearPreviewCode: () => void;
  updateSandboxCode: (code: string, lang?: string) => void;
  clearSandboxCode: () => void;
  setViewportDevice: (device: ViewportDevice) => void;
  setBrowserViewportDevice: (device: 'desktop' | 'mobile') => void;
  toggleMobileOrientation: () => void;
  togglePreviewDarkMode: () => void;
  reloadPreview: () => void;
  triggerSandboxRun: () => void;

  // Terminal Actions
  toggleAgentStream: () => void;

  // Browser Actions
  createBrowserTab: (initialUrl?: string) => void;
  switchBrowserTab: (tabId: string) => void;
  closeBrowserTab: (tabId: string) => void;
  navigateBrowser: (url: string, pushHistory?: boolean) => Promise<void>;
  submitBrowserForm: (params: {
    action: string;
    method: string;
    contentType?: string;
    body?: string;
  }) => Promise<void>;
  executeBrowserProxyRpc: (params: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: string;
  }) => Promise<{
    ok: boolean;
    status: number;
    statusText: string;
    finalUrl: string;
    headers: Record<string, string>;
    body: string;
    error?: string;
  }>;
  executeBrowserProxyStream: (params: {
    url: string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
    onChunk: (chunk: string) => void;
    onDone: () => void;
    onError: (message: string) => void;
  }) => Promise<void>;
  browserBack: () => void;
  browserForward: () => void;
  refreshBrowser: () => void;
  resetBrowserHome: () => void;
  setBrowserActiveVaultId: (id: string | null) => void;
}

export const hydratedBrowserState = loadPersistedWorkspaceBrowserState();
export const initialBrowserTab =
  hydratedBrowserState.browserTabs.find((t) => t.id === hydratedBrowserState.activeBrowserTabId) ||
  hydratedBrowserState.browserTabs[0];

export function formatNativeBrowserRelayPayload(
  nativeRes: LocalBrowserFetchResult,
  fallbackUrl: string
): Record<string, unknown> {
  const finalUrl = nativeRes.finalUrl || fallbackUrl;
  let fallbackHost = finalUrl;
  try {
    fallbackHost = new URL(finalUrl).hostname || finalUrl;
  } catch {
    // Keep finalUrl fallback
  }
  const ct = (nativeRes.contentType || 'text/html').toLowerCase();
  const parentOrigin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : null;

  if (ct.includes('application/json') || ct.includes('+json')) {
    let pretty = nativeRes.body;
    try {
      pretty = JSON.stringify(JSON.parse(nativeRes.body), null, 2);
    } catch {
      // Keep raw JSON string
    }
    return {
      url: finalUrl,
      title: `${fallbackHost} (JSON)`,
      statusCode: nativeRes.status,
      contentType: nativeRes.contentType,
      html: buildJsonViewerHtml(pretty),
      rawSource: nativeRes.body,
      extractedLinks: [],
      textPreview: pretty.slice(0, 1600),
      capturedCookieHeader: nativeRes.capturedCookieHeader || '',
      source: 'local-device-relay',
    };
  }

  if (ct.includes('html') || /^\s*<!doctype\b|^\s*<html\b/i.test(nativeRes.body)) {
    const processed = processProxiedHtml(nativeRes.body, finalUrl, fallbackHost, parentOrigin);
    return {
      url: finalUrl,
      title: processed.title,
      statusCode: nativeRes.status,
      contentType: nativeRes.contentType,
      html: processed.html,
      rawSource: nativeRes.body,
      extractedLinks: processed.extractedLinks,
      textPreview: processed.textPreview,
      capturedCookieHeader: nativeRes.capturedCookieHeader || '',
      source: 'local-device-relay',
    };
  }

  return {
    url: finalUrl,
    title: fallbackHost,
    statusCode: nativeRes.status,
    contentType: nativeRes.contentType,
    html: buildTextViewerHtml(nativeRes.body),
    rawSource: nativeRes.body,
    extractedLinks: [],
    textPreview: nativeRes.body.slice(0, 1600),
    capturedCookieHeader: nativeRes.capturedCookieHeader || '',
    source: 'local-device-relay',
  };
}
