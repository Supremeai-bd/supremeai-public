import { create } from 'zustand';
import { resolveApiUrl } from '../config/env';
import { toast } from './useToastStore';
import { schedulePreferencesPatch } from '../services/userPreferencesSyncBus';
import {
  inferLangFromProjectPath,
  pickProjectEntryFile,
  type VirtualProjectFile,
} from '../utils/artifactStreamParser';
import type { ServerProjectRunResult } from '../utils/projectBundler';
import { getWorkspaceAuthHeaders } from '../utils/workspaceAuth';
import {
  hydratedBrowserState,
  initialBrowserTab,
  LIVE_ARTIFACT_SYNC_STORAGE_KEY,
  loadLiveArtifactSyncPref,
  loadPersistedWorkspaceBrowserState,
  mirrorTabToTopLevel,
  normalizeProxyInputUrl,
  persistWorkspaceBrowserState,
  pushArtifactSnapshot,
  saveLiveArtifactSyncPref,
  WORKSPACE_BROWSER_STATE_STORAGE_KEY,
  type ArtifactVersionSnapshot,
  type BrowserAgentEvent,
  type BrowserLink,
  type BrowserTabSession,
  type ViewportDevice,
  type WorkspaceState,
  type WorkspaceTab,
} from './workspaceStore/types';
import { createBrowserSlice } from './workspaceStore/browserSlice';

export {
  LIVE_ARTIFACT_SYNC_STORAGE_KEY,
  loadLiveArtifactSyncPref,
  loadPersistedWorkspaceBrowserState,
  normalizeProxyInputUrl,
  saveLiveArtifactSyncPref,
  WORKSPACE_BROWSER_STATE_STORAGE_KEY,
  type ArtifactVersionSnapshot,
  type BrowserAgentEvent,
  type BrowserLink,
  type BrowserTabSession,
  type ViewportDevice,
  type WorkspaceTab,
};

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  isDockOpen: hydratedBrowserState.isDockOpen,
  dockWidthPercent: 52,
  activeDockTab: hydratedBrowserState.activeDockTab,

  previewCode: '',
  previousPreviewCode: '',
  previewLang: 'html',
  previewTitle: 'Preview Buffer',
  viewportDevice: 'desktop',
  browserViewportDevice: 'desktop',
  mobileOrientation: 'portrait',
  previewDarkMode: true,
  previewRefreshKey: 1,
  isSharedArtifactView: false,

  projectTitle: '',
  projectRuntime: 'web',
  projectEntryFile: '',
  projectFiles: [],
  previousProjectFiles: [],
  activeProjectFilePath: '',
  projectServerRunResult: null,
  isRunningServerProject: false,

  sandboxCode: '',
  sandboxLang: 'javascript',
  sandboxRevision: 0,
  sandboxAutoRunNonce: 0,

  mermaidGraphSource: '',

  liveArtifactSync: loadLiveArtifactSyncPref(),
  isArtifactStreaming: false,
  artifactVersions: [],
  activeArtifactVersionId: '',

  isAgentStreamEnabled: false,

  browserTabs: hydratedBrowserState.browserTabs,
  activeBrowserTabId: initialBrowserTab.id,
  ...mirrorTabToTopLevel(initialBrowserTab),
  useHomeTunnel: true,
  browserAgentLogs: [
    {
      id: 'ba-init',
      timestamp: new Date().toLocaleTimeString(),
      action: 'INIT',
      target: 'Web Proxy & DOM Inspector Ready',
      status: 'ok',
    },
  ],

  setDockOpen: (open) => {
    set((s) => ({
      isDockOpen: open,
      isSharedArtifactView: open ? s.isSharedArtifactView : false,
    }));
    persistWorkspaceBrowserState(get());
  },
  toggleDock: () => {
    set((s) => ({
      isDockOpen: !s.isDockOpen,
      isSharedArtifactView: !s.isDockOpen ? s.isSharedArtifactView : false,
    }));
    persistWorkspaceBrowserState(get());
  },
  setDockWidthPercent: (pct) => set({ dockWidthPercent: Math.max(32, Math.min(72, pct)) }),
  setActiveDockTab: (tab) => {
    set({ activeDockTab: tab });
    persistWorkspaceBrowserState(get());
  },
  setUseHomeTunnel: (enabled) => set({ useHomeTunnel: enabled }),

  loadCodeIntoWorkspace: (code, lang = 'html', openTab = 'preview', autoRun = false) => {
    const cleanLang = (lang || 'html').toLowerCase().trim();
    if (openTab === 'sandbox') {
      set((s) => ({
        sandboxCode: code,
        sandboxLang: cleanLang,
        sandboxRevision: s.sandboxRevision + 1,
        activeDockTab: 'sandbox',
        isDockOpen: true,
        sandboxAutoRunNonce: autoRun ? s.sandboxAutoRunNonce + 1 : s.sandboxAutoRunNonce,
      }));
      persistWorkspaceBrowserState(get());
      toast.info(
        'Loaded in Sandbox',
        `Opened ${String(cleanLang || 'code').toUpperCase()} snippet in sandbox tab.`
      );
      return;
    }

    set((s) => ({
      previousPreviewCode:
        s.previewCode && s.previewCode !== code ? s.previewCode : s.previousPreviewCode,
      previewCode: code,
      previewLang: cleanLang,
      previewTitle: `${String(cleanLang || 'code').toUpperCase()} Buffer`,
      mermaidGraphSource: cleanLang === 'mermaid' ? code : s.mermaidGraphSource,
      activeDockTab: openTab,
      isDockOpen: true,
      previewRefreshKey: s.previewRefreshKey + 1,
    }));
    persistWorkspaceBrowserState(get());
    toast.info(
      'Loaded in Workspace',
      `Opened ${String(cleanLang || 'code').toUpperCase()} snippet in ${openTab} tab.`
    );
  },

  openSharedArtifact: (code, lang = 'html', title) => {
    const cleanLang = (lang || 'html').toLowerCase().trim();
    set((s) => ({
      previousPreviewCode: '',
      previewCode: code,
      previewLang: cleanLang,
      previewTitle: title?.trim() || `${String(cleanLang || 'app').toUpperCase()} Shared App`,
      mermaidGraphSource: cleanLang === 'mermaid' ? code : s.mermaidGraphSource,
      activeDockTab: 'preview',
      isDockOpen: true,
      isSharedArtifactView: true,
      previewRefreshKey: s.previewRefreshKey + 1,
    }));
    persistWorkspaceBrowserState(get());
  },

  syncStreamingArtifact: (code, lang = 'html', options = {}) => {
    const cleanLang = (lang || 'html').toLowerCase().trim();
    const targetTab = options.targetTab || 'preview';
    const isFinal = Boolean(options.isFinal);
    const autoOpenDock = Boolean(options.autoOpenDock);
    const captureDiffBaseline = Boolean(options.captureDiffBaseline);

    if (targetTab === 'sandbox') {
      set((s) => ({
        sandboxCode: code,
        sandboxLang: cleanLang,
        sandboxRevision: s.sandboxRevision + 1,
        isArtifactStreaming: !isFinal,
        sandboxAutoRunNonce:
          isFinal && code.trim().length > 0 ? s.sandboxAutoRunNonce + 1 : s.sandboxAutoRunNonce,
        ...(autoOpenDock ? { isDockOpen: true, activeDockTab: 'sandbox' as const } : {}),
      }));
      return;
    }

    set((s) => {
      const nextTitle = `${String(cleanLang || 'code').toUpperCase()} Buffer`;
      const snap = isFinal
        ? pushArtifactSnapshot(s.artifactVersions, {
            label: nextTitle,
            code,
            lang: cleanLang,
          })
        : { versions: s.artifactVersions, activeId: s.activeArtifactVersionId };
      return {
        previousPreviewCode:
          captureDiffBaseline && s.previewCode && s.previewCode !== code
            ? s.previewCode
            : s.previousPreviewCode,
        previewCode: code,
        previewLang: cleanLang,
        previewTitle: nextTitle,
        mermaidGraphSource: cleanLang === 'mermaid' ? code : s.mermaidGraphSource,
        isArtifactStreaming: !isFinal,
        artifactVersions: snap.versions,
        activeArtifactVersionId: snap.activeId,
        ...(autoOpenDock
          ? {
              isDockOpen: true,
              activeDockTab:
                cleanLang === 'mermaid' && s.activeDockTab === 'graph'
                  ? ('graph' as const)
                  : ('preview' as const),
            }
          : {}),
      };
    });
  },

  syncVirtualProject: (project, options = {}) => {
    const isFinal = Boolean(options.isFinal);
    const autoOpenDock = Boolean(options.autoOpenDock);
    const captureDiffBaseline = Boolean(options.captureDiffBaseline);
    const entry = project.files.find((f) => f.path === project.entryFile) || project.files[0];

    set((s) => {
      const hasPrev = s.projectFiles.length > 0;
      const keepActive =
        s.activeProjectFilePath && project.files.some((f) => f.path === s.activeProjectFilePath);
      const nextActivePath = keepActive
        ? s.activeProjectFilePath
        : entry?.path || project.files[0]?.path || '';
      const snap = isFinal
        ? pushArtifactSnapshot(s.artifactVersions, {
            label: project.title || `${String(project.runtime || 'app').toUpperCase()} Project`,
            code: entry?.content || '',
            lang: entry?.lang || 'html',
            projectTitle: project.title,
            projectRuntime: project.runtime,
            projectEntryFile: project.entryFile,
            projectFiles: project.files,
          })
        : { versions: s.artifactVersions, activeId: s.activeArtifactVersionId };

      return {
        previousProjectFiles:
          captureDiffBaseline && hasPrev ? s.projectFiles : s.previousProjectFiles,
        projectTitle: project.title,
        projectRuntime: project.runtime,
        projectEntryFile: project.entryFile,
        projectFiles: project.files,
        activeProjectFilePath: nextActivePath,
        projectServerRunResult: captureDiffBaseline ? null : s.projectServerRunResult,
        artifactVersions: snap.versions,
        activeArtifactVersionId: snap.activeId,
        ...(entry
          ? {
              previousPreviewCode:
                captureDiffBaseline && s.previewCode && s.previewCode !== entry.content
                  ? s.previewCode
                  : s.previousPreviewCode,
              previewCode: entry.content,
              previewLang: entry.lang,
              previewTitle:
                project.title || `${String(project.runtime || 'app').toUpperCase()} Project`,
            }
          : {}),
        isArtifactStreaming: !isFinal,
        previewRefreshKey: isFinal ? s.previewRefreshKey + 1 : s.previewRefreshKey,
        ...(autoOpenDock
          ? {
              isDockOpen: true,
              activeDockTab: 'preview' as const,
            }
          : {}),
      };
    });

    if (autoOpenDock || isFinal) {
      persistWorkspaceBrowserState(get());
    }
  },

  selectProjectFile: (filePath) =>
    set((s) => {
      const target = s.projectFiles.find((f) => f.path === filePath);
      if (!target) return s;
      return {
        activeProjectFilePath: target.path,
      };
    }),

  updateProjectFileContent: (filePath, content) =>
    set((s) => {
      const nextFiles = s.projectFiles.map((f) => (f.path === filePath ? { ...f, content } : f));
      const isEntry = filePath === s.projectEntryFile;
      return {
        projectFiles: nextFiles,
        projectServerRunResult: null,
        ...(isEntry ? { previewCode: content } : {}),
        previewRefreshKey: s.previewRefreshKey + 1,
      };
    }),

  createProjectFile: (rawPath, content = '') => {
    const cleanPath = rawPath
      .trim()
      .replace(/^(\.\/|\/)+/, '')
      .replace(/\\/g, '/');
    if (!cleanPath || cleanPath.includes('..')) return;
    set((s) => {
      if (s.projectFiles.some((f) => f.path.toLowerCase() === cleanPath.toLowerCase())) {
        return { activeProjectFilePath: cleanPath };
      }
      const nextFile: VirtualProjectFile = {
        path: cleanPath,
        lang: inferLangFromProjectPath(cleanPath, 'text'),
        content,
      };
      const nextFiles = [...s.projectFiles, nextFile];
      return {
        projectFiles: nextFiles,
        activeProjectFilePath: cleanPath,
        previewRefreshKey: s.previewRefreshKey + 1,
      };
    });
  },

  deleteProjectFile: (filePath) =>
    set((s) => {
      const nextFiles = s.projectFiles.filter((f) => f.path !== filePath);
      if (nextFiles.length === 0) {
        return {
          projectTitle: '',
          projectEntryFile: '',
          projectFiles: [],
          activeProjectFilePath: '',
          projectServerRunResult: null,
          previewRefreshKey: s.previewRefreshKey + 1,
        };
      }
      const nextEntry =
        s.projectEntryFile === filePath
          ? pickProjectEntryFile(nextFiles, s.projectRuntime)
          : s.projectEntryFile;
      const nextActive =
        s.activeProjectFilePath === filePath
          ? nextEntry || nextFiles[0].path
          : s.activeProjectFilePath;
      return {
        projectFiles: nextFiles.map((f) => ({ ...f, isEntry: f.path === nextEntry })),
        projectEntryFile: nextEntry,
        activeProjectFilePath: nextActive,
        projectServerRunResult: null,
        previewRefreshKey: s.previewRefreshKey + 1,
      };
    }),

  clearVirtualProject: () =>
    set((s) => ({
      projectTitle: '',
      projectRuntime: 'web',
      projectEntryFile: '',
      projectFiles: [],
      previousProjectFiles: [],
      activeProjectFilePath: '',
      projectServerRunResult: null,
      isRunningServerProject: false,
      previewRefreshKey: s.previewRefreshKey + 1,
    })),

  runCurrentServerProject: async () => {
    const { projectRuntime, projectEntryFile, projectFiles, isRunningServerProject } = get();
    if (isRunningServerProject || projectFiles.length === 0) return;
    if (projectRuntime !== 'python' && projectRuntime !== 'node') return;

    set({ isRunningServerProject: true });
    try {
      const res = await fetch(resolveApiUrl('/api/workspace/project-run'), {
        method: 'POST',
        headers: getWorkspaceAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          runtime: projectRuntime,
          entryFile: projectEntryFile,
          files: projectFiles.map((f) => ({ path: f.path, content: f.content })),
        }),
      });
      const data = (await res.json()) as ServerProjectRunResult & {
        error?: string;
        supported?: boolean;
      };
      set((s) => ({
        isRunningServerProject: false,
        projectServerRunResult: {
          exitCode:
            data.supported === false || data.exitCode === null
              ? null
              : typeof data.exitCode === 'number'
                ? data.exitCode
                : res.ok
                  ? 0
                  : 1,
          stdout: typeof data.stdout === 'string' ? data.stdout : '',
          stderr: typeof data.stderr === 'string' ? data.stderr : data.error || '',
          runtime: projectRuntime,
          entryFile: data.entryFile || projectEntryFile,
          durationMs: typeof data.durationMs === 'number' ? data.durationMs : 0,
          ...(data.error ? { error: data.error } : {}),
        },
        previewRefreshKey: s.previewRefreshKey + 1,
      }));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to run project';
      set((s) => ({
        isRunningServerProject: false,
        projectServerRunResult: {
          exitCode: 1,
          stdout: '',
          stderr: message,
          runtime: projectRuntime,
          entryFile: projectEntryFile,
          durationMs: 0,
          error: message,
        },
        previewRefreshKey: s.previewRefreshKey + 1,
      }));
    }
  },

  setLiveArtifactSync: (enabled) => {
    saveLiveArtifactSyncPref(enabled);
    set((s) => ({
      liveArtifactSync: enabled,
      isArtifactStreaming: enabled ? s.isArtifactStreaming : false,
    }));
    schedulePreferencesPatch({ workspace_prefs: { liveArtifactSync: enabled } });
  },

  toggleLiveArtifactSync: () => {
    const next = !get().liveArtifactSync;
    saveLiveArtifactSyncPref(next);
    set((s) => ({
      liveArtifactSync: next,
      isArtifactStreaming: next ? s.isArtifactStreaming : false,
    }));
    schedulePreferencesPatch({ workspace_prefs: { liveArtifactSync: next } });
  },

  setArtifactStreaming: (streaming) => set({ isArtifactStreaming: streaming }),

  recordArtifactVersion: (snapshot) =>
    set((s) => {
      const snap = pushArtifactSnapshot(s.artifactVersions, snapshot);
      return {
        artifactVersions: snap.versions,
        activeArtifactVersionId: snap.activeId,
      };
    }),

  selectArtifactVersion: (versionId) =>
    set((s) => {
      const target = s.artifactVersions.find((v) => v.id === versionId);
      if (!target) return s;
      if (target.projectFiles && target.projectFiles.length > 0) {
        const entry =
          target.projectFiles.find((f) => f.path === target.projectEntryFile) ||
          target.projectFiles[0];
        return {
          activeArtifactVersionId: target.id,
          previousProjectFiles: s.projectFiles,
          projectTitle: target.projectTitle || target.label,
          projectRuntime: target.projectRuntime || s.projectRuntime,
          projectEntryFile: target.projectEntryFile || entry?.path || '',
          projectFiles: target.projectFiles,
          activeProjectFilePath: entry?.path || '',
          previousPreviewCode: s.previewCode,
          previewCode: entry?.content || target.code,
          previewLang: entry?.lang || target.lang,
          previewTitle: target.label,
          previewRefreshKey: s.previewRefreshKey + 1,
        };
      }
      return {
        activeArtifactVersionId: target.id,
        previousPreviewCode: s.previewCode,
        previewCode: target.code,
        previewLang: target.lang,
        previewTitle: target.label,
        mermaidGraphSource: target.lang === 'mermaid' ? target.code : s.mermaidGraphSource,
        previewRefreshKey: s.previewRefreshKey + 1,
      };
    }),

  clearArtifactVersions: () => set({ artifactVersions: [], activeArtifactVersionId: '' }),

  updatePreviewCode: (code, lang) =>
    set((s) => {
      const nextLang = lang ? lang.toLowerCase().trim() : s.previewLang;
      return {
        previousPreviewCode:
          s.previewCode && s.previewCode !== code && !s.isArtifactStreaming
            ? s.previewCode
            : s.previousPreviewCode,
        previewCode: code,
        previewLang: nextLang,
        mermaidGraphSource: nextLang === 'mermaid' ? code : s.mermaidGraphSource,
        previewRefreshKey: s.previewRefreshKey + 1,
      };
    }),

  acceptPreviewDiff: () =>
    set((s) => ({
      previousPreviewCode: s.previewCode,
      previousProjectFiles: s.projectFiles,
    })),

  revertPreviewDiff: () =>
    set((s) => {
      if (s.previousProjectFiles.length > 0) {
        const restoredFiles = s.previousProjectFiles;
        const entry = restoredFiles.find((f) => f.path === s.projectEntryFile) || restoredFiles[0];
        return {
          projectFiles: restoredFiles,
          previousProjectFiles: [],
          activeProjectFilePath: entry?.path || '',
          ...(entry ? { previewCode: entry.content, previewLang: entry.lang } : {}),
          previousPreviewCode: '',
          previewRefreshKey: s.previewRefreshKey + 1,
        };
      }
      if (!s.previousPreviewCode) return s;
      const restored = s.previousPreviewCode;
      return {
        previewCode: restored,
        previousPreviewCode: '',
        previewRefreshKey: s.previewRefreshKey + 1,
      };
    }),

  clearPreviewCode: () =>
    set((s) => ({
      previewCode: '',
      previousPreviewCode: '',
      previewTitle: 'Preview Buffer',
      projectTitle: '',
      projectRuntime: 'web',
      projectEntryFile: '',
      projectFiles: [],
      previousProjectFiles: [],
      activeProjectFilePath: '',
      projectServerRunResult: null,
      isRunningServerProject: false,
      isArtifactStreaming: false,
      isSharedArtifactView: false,
      previewRefreshKey: s.previewRefreshKey + 1,
    })),

  updateSandboxCode: (code, lang) =>
    set((s) => ({
      sandboxCode: code,
      sandboxLang: lang ? lang.toLowerCase().trim() : s.sandboxLang,
    })),

  clearSandboxCode: () =>
    set((s) => ({
      sandboxCode: '',
      sandboxRevision: s.sandboxRevision + 1,
    })),

  setViewportDevice: (device) => set({ viewportDevice: device }),
  setBrowserViewportDevice: (device) => set({ browserViewportDevice: device }),
  toggleMobileOrientation: () =>
    set((s) => ({
      mobileOrientation: s.mobileOrientation === 'portrait' ? 'landscape' : 'portrait',
    })),
  togglePreviewDarkMode: () => set((s) => ({ previewDarkMode: !s.previewDarkMode })),
  reloadPreview: () => set((s) => ({ previewRefreshKey: s.previewRefreshKey + 1 })),
  triggerSandboxRun: () => set((s) => ({ sandboxAutoRunNonce: s.sandboxAutoRunNonce + 1 })),

  toggleAgentStream: () => set((s) => ({ isAgentStreamEnabled: !s.isAgentStreamEnabled })),

  ...createBrowserSlice(set, get),
}));
