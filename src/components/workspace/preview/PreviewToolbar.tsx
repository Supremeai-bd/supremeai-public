import {
  Monitor,
  Smartphone,
  RotateCw,
  Sun,
  Moon,
  Copy,
  Check,
  Download,
  ExternalLink,
  Trash2,
  Crosshair,
  ShieldCheck,
  Share2,
  GitBranch,
  Terminal,
  MoreHorizontal,
  Play,
  Loader2,
} from 'lucide-react';
import { downloadProjectZip } from '../../../utils/projectZipExport';
import type { usePreviewRenderer } from '../tabKit/usePreviewRenderer';
type PreviewCtl = ReturnType<typeof usePreviewRenderer>;

export function PreviewToolbar({ ctl }: { ctl: PreviewCtl }) {
  const {
    previewLang,
    viewportDevice,
    previewDarkMode,
    isArtifactStreaming,
    projectTitle,
    projectRuntime,
    projectFiles,
    isRunningServerProject,
    setViewportDevice,
    toggleMobileOrientation,
    togglePreviewDarkMode,
    reloadPreview,
    clearPreviewCode,
    runCurrentServerProject,
    setActiveDockTab,
    t,
    copied,
    runtimeError,
    isVerified,
    inspectorActive,
    setInspectorActive,
    isPublishing,
    setIsGitModalOpen,
    isMoreOpen,
    setIsMoreOpen,
    moreMenuRef,
    hasProject,
    hasContent,
    isNonBrowserCode,
    showViewportControls,
    handleCopy,
    handleDownloadHtml,
    handlePopoutNewTab,
    handlePublishShare,
  } = ctl;
  return (
    <>
      {/* Preview Toolbar (Desktop / Mobile Viewport Switcher + Primary Actions + More Menu) */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/50">
        {/* Device Viewport Selector (Desktop | Mobile + Rotate) */}
        {showViewportControls ? (
          <div className="flex items-center gap-1 shrink-0">
            <div
              role="group"
              aria-label="Preview viewport mode"
              className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800/80 border border-slate-300/60 dark:border-slate-700/60 shrink-0"
            >
              <button
                type="button"
                data-testid="preview-viewport-desktop"
                aria-pressed={viewportDevice !== 'mobile'}
                aria-label={t.wsDesktopViewport}
                onClick={() => setViewportDevice('desktop')}
                title={t.wsDesktopViewport}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  viewportDevice !== 'mobile'
                    ? 'bg-white dark:bg-slate-700 text-cyan-600 dark:text-cyan-400 shadow-xs font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden lg:inline">{t.wsBrowserDesktopView}</span>
              </button>
              <button
                type="button"
                data-testid="preview-viewport-mobile"
                aria-pressed={viewportDevice === 'mobile'}
                aria-label={t.wsMobileViewport}
                onClick={() => setViewportDevice('mobile')}
                title={t.wsMobileViewport}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  viewportDevice === 'mobile'
                    ? 'bg-white dark:bg-slate-700 text-cyan-600 dark:text-cyan-400 shadow-xs font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden lg:inline">{t.wsBrowserMobileView}</span>
              </button>
            </div>
            {viewportDevice === 'mobile' && (
              <button
                type="button"
                data-testid="preview-mobile-rotate-btn"
                onClick={toggleMobileOrientation}
                title={t.wsMobileRotate}
                aria-label={t.wsMobileRotate}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:text-cyan-500 hover:border-cyan-500/40 transition-colors cursor-pointer shrink-0"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-slate-300/70 dark:border-slate-700 text-[11px] font-mono text-slate-600 dark:text-slate-300 shrink-0">
            <Terminal className="w-3.5 h-3.5 text-cyan-500" />
            <span>{t.wsNonBrowserBadge}</span>
          </span>
        )}

        {/* Source, runtime, live sync & verification status */}
        <button
          type="button"
          onClick={() => setActiveDockTab('code')}
          className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 hover:text-cyan-400 transition-colors cursor-pointer truncate flex items-center gap-1.5 min-w-0"
        >
          <span className="text-cyan-500 font-semibold uppercase">
            {hasProject ? projectRuntime : previewLang}
          </span>
          {hasProject && (
            <span className="hidden sm:inline text-slate-400">
              · {projectFiles.length} {projectFiles.length === 1 ? 'file' : 'files'}
            </span>
          )}
          {isArtifactStreaming ? (
            <span className="inline-flex items-center gap-1 text-[10px] text-cyan-400 animate-pulse">
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
              <span>{t.wsLiveSyncStreaming}</span>
            </span>
          ) : (
            isVerified &&
            !runtimeError &&
            hasContent && (
              <span
                title={t.wsVerifiedTooltip}
                className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0"
              >
                <ShieldCheck className="w-3 h-3 shrink-0" />
                <span className="hidden sm:inline">{t.wsVerifiedBadge}</span>
              </span>
            )
          )}
        </button>

        {/* Actions: Run Python/Node (when relevant) · Reload · Zip · Publish · More */}
        <div className="flex items-center gap-1 shrink-0">
          {hasProject && (projectRuntime === 'python' || projectRuntime === 'node') && (
            <button
              type="button"
              onClick={() => void runCurrentServerProject()}
              disabled={isRunningServerProject}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-600 dark:text-emerald-300 disabled:opacity-50 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {isRunningServerProject ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Play className="w-3 h-3 fill-current" />
              )}
              <span className="hidden sm:inline">
                {isRunningServerProject ? t.wsRunningProject : t.wsRunProjectBtn}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={reloadPreview}
            disabled={!hasContent}
            title={t.wsReloadPreview}
            className="p-1.5 rounded-lg text-slate-500 hover:text-cyan-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handlePublishShare}
            disabled={!hasContent || isPublishing}
            title={t.wsPublishApp}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-600 dark:text-cyan-300 disabled:opacity-40 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t.wsPublishApp}</span>
          </button>

          <div ref={moreMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setIsMoreOpen((v) => !v)}
              aria-expanded={isMoreOpen}
              title={t.wsMoreOptions}
              aria-label={t.wsMoreOptions}
              className="p-1.5 rounded-lg text-slate-500 hover:text-cyan-400 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {isMoreOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-48 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#0d1422] shadow-xl p-1 z-50 text-xs">
                {!isNonBrowserCode && (
                  <button
                    type="button"
                    disabled={!hasContent}
                    onClick={() => {
                      setInspectorActive((v) => !v);
                      setIsMoreOpen(false);
                    }}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors cursor-pointer disabled:opacity-40 ${
                      inspectorActive
                        ? 'bg-cyan-500/15 text-cyan-500 font-semibold'
                        : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Crosshair className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.wsInspectElement}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={!hasContent}
                  onClick={() => {
                    handlePopoutNewTab();
                    setIsMoreOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.wsPopoutPreview}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    togglePreviewDarkMode();
                    setIsMoreOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {previewDarkMode ? (
                    <Sun className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                  ) : (
                    <Moon className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{t.wsToggleTheme}</span>
                </button>

                <button
                  type="button"
                  disabled={!hasContent}
                  onClick={() => {
                    handleCopy();
                    setIsMoreOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{copied ? t.copiedBtn : t.copyBtn}</span>
                </button>

                <button
                  type="button"
                  disabled={!hasContent}
                  onClick={() => {
                    handleDownloadHtml();
                    setIsMoreOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.wsDownloadHtml}</span>
                </button>

                <button
                  type="button"
                  disabled={!hasProject}
                  onClick={() => {
                    downloadProjectZip(projectTitle || 'supremeai-project', projectFiles);
                    setIsMoreOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.wsDownloadProjectZip}</span>
                </button>

                <button
                  type="button"
                  disabled={!hasContent}
                  onClick={() => {
                    setIsGitModalOpen(true);
                    setIsMoreOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <GitBranch className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.wsExportGit}</span>
                </button>

                <div className="my-1 border-t border-slate-200 dark:border-slate-800" />

                <button
                  type="button"
                  disabled={!hasContent}
                  onClick={() => {
                    clearPreviewCode();
                    setIsMoreOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-rose-500 hover:bg-rose-500/10 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.wsClearPreview}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
