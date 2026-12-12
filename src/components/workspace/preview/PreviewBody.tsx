import {
  Monitor,
  ExternalLink,
  AlertTriangle,
  Code2,
  MessageSquarePlus,
  Sparkles,
  ArrowRight,
  X,
  Crosshair,
  Share2,
  Wand2,
  Terminal,
  Globe,
} from 'lucide-react';
import { GitExportModal } from '.././GitExportModal';
import { MobileDeviceFrame } from '.././MobileDeviceFrame';
import type { usePreviewRenderer } from '../tabKit/usePreviewRenderer';
type PreviewCtl = ReturnType<typeof usePreviewRenderer>;

export function PreviewBody({ ctl }: { ctl: PreviewCtl }) {
  const {
    previewCode,
    previewLang,
    viewportDevice,
    mobileOrientation,
    previewDarkMode,
    previewRefreshKey,
    isArtifactStreaming,
    projectTitle,
    projectRuntime,
    projectFiles,
    toggleMobileOrientation,
    reloadPreview,
    setActiveDockTab,
    t,
    isStreamingChat,
    runtimeError,
    setRuntimeError,
    inspectorActive,
    setInspectorActive,
    shareUrlBanner,
    setShareUrlBanner,
    shareUrlCopied,
    setShareUrlCopied,
    isGitModalOpen,
    setIsGitModalOpen,
    isAutoHealing,
    autoHealExhausted,
    phpRoute,
    setPhpRoute,
    setPhpMethod,
    setPhpFormData,
    phpRouteHistory,
    setPhpRouteHistory,
    iframeRef,
    hasProject,
    hasContent,
    isNonBrowserCode,
    showViewportControls,
    isShellCode,
    renderPlan,
    srcDoc,
    handlePopoutNewTab,
    handleAutoFixError,
    handleFocusChat,
  } = ctl;
  return (
    <>
      {/* PHP Virtual Router Bar */}
      {hasProject && projectRuntime === 'php' && renderPlan && (
        <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800/80 bg-slate-100/80 dark:bg-[#080d17] flex items-center gap-2 overflow-x-auto no-scrollbar text-[11px]">
          <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 font-mono shrink-0">
            <Globe className="w-3 h-3 text-cyan-500" />
            <span>{t.wsPhpRouteLabel}:</span>
          </span>
          {renderPlan.routes.map((route) => {
            const active = phpRoute === route;
            return (
              <button
                key={route}
                type="button"
                onClick={() => {
                  setPhpRoute(route);
                  setPhpMethod('GET');
                  setPhpFormData(undefined);
                  setPhpRouteHistory((prev) =>
                    prev[prev.length - 1] === route ? prev : [...prev.slice(-14), route]
                  );
                }}
                className={`px-2 py-0.5 rounded-md font-mono text-[11px] transition-colors cursor-pointer shrink-0 ${
                  active
                    ? 'bg-cyan-500/15 border border-cyan-500/40 text-cyan-600 dark:text-cyan-300 font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                {route}
              </button>
            );
          })}
        </div>
      )}

      {/* Element Inspector Active Hint */}
      {inspectorActive && hasContent && (
        <div className="px-3 py-1.5 bg-cyan-500/10 border-b border-cyan-500/30 flex items-center justify-between gap-2 text-[11px] text-cyan-600 dark:text-cyan-300">
          <div className="flex items-center gap-1.5 min-w-0">
            <Crosshair className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t.wsInspectElementActive}</span>
          </div>
          <button
            type="button"
            onClick={() => setInspectorActive(false)}
            className="p-0.5 rounded hover:bg-cyan-500/20 cursor-pointer shrink-0"
            aria-label={t.close}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Published Share URL Inline Bar */}
      {shareUrlBanner && (
        <div className="px-3 py-1.5 bg-emerald-500/10 border-b border-emerald-500/30 flex items-center gap-2 text-[11px]">
          <Share2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <input
            type="text"
            readOnly
            value={shareUrlBanner}
            onFocus={(e) => e.currentTarget.select()}
            className="flex-1 min-w-0 bg-transparent font-mono text-[11px] text-emerald-700 dark:text-emerald-300 outline-none truncate"
          />
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(shareUrlBanner).catch(() => {});
              setShareUrlCopied(true);
              setTimeout(() => setShareUrlCopied(false), 1800);
            }}
            className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer shrink-0"
          >
            {shareUrlCopied ? t.copiedBtn : t.copyBtn}
          </button>
          <a
            href={shareUrlBanner}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1 rounded hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 shrink-0"
            title={t.wsPopoutPreview}
          >
            <ExternalLink className="w-3 h-3" />
          </a>
          <button
            type="button"
            onClick={() => setShareUrlBanner(null)}
            className="p-0.5 rounded hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 cursor-pointer shrink-0"
            aria-label={t.close}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Non-Browser CLI / Server Code Helper Bar */}
      {isNonBrowserCode && hasContent && !isArtifactStreaming && (
        <div className="px-3 py-1.5 bg-slate-100/90 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
          <span className="truncate">{t.wsNonBrowserHint}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveDockTab('code')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 hover:border-cyan-500/50 text-[11px] font-medium cursor-pointer whitespace-nowrap"
            >
              <Code2 className="w-3 h-3 text-cyan-500" />
              <span>{t.wsOpenInCodeBtn}</span>
            </button>
            {isShellCode && (
              <button
                type="button"
                onClick={() => setActiveDockTab('terminal')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-600 dark:text-cyan-300 text-[11px] font-medium cursor-pointer whitespace-nowrap"
              >
                <Terminal className="w-3 h-3" />
                <span>{t.wsOpenInTerminalBtn}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Background Auto Self-Healing & Fallback Runtime Error Banner */}
      {runtimeError &&
      !isArtifactStreaming &&
      (isAutoHealing || isStreamingChat) &&
      !autoHealExhausted ? (
        <div className="px-3 py-1.5 bg-cyan-500/10 border-b border-cyan-500/30 flex items-center justify-between gap-2 text-[11px] text-cyan-600 dark:text-cyan-300">
          <div className="flex items-center gap-1.5 min-w-0">
            <Sparkles className="w-3.5 h-3.5 shrink-0 animate-pulse" />
            <span className="truncate font-medium">{t.wsAutoHealingNotice}</span>
          </div>
          <span className="text-[10px] font-mono opacity-80 shrink-0 truncate max-w-[40%]">
            {runtimeError}
          </span>
        </div>
      ) : (
        runtimeError &&
        !isArtifactStreaming && (
          <div className="px-3 py-1.5 bg-rose-500/10 border-b border-rose-500/30 flex items-center justify-between gap-2 text-[11px] font-mono text-rose-500 dark:text-rose-400">
            <div className="flex items-center gap-1.5 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="font-semibold shrink-0">
                {autoHealExhausted ? `${t.wsAutoHealingRetry}:` : t.wsRuntimeErrorBanner}
              </span>
              <span className="truncate">{runtimeError}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleAutoFixError}
                disabled={isStreamingChat}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500 hover:bg-rose-400 disabled:opacity-50 text-white font-sans font-semibold text-[11px] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Wand2 className="w-3 h-3" />
                <span>{t.wsAutoFixError}</span>
              </button>
              <button
                type="button"
                onClick={() => setRuntimeError(null)}
                className="p-0.5 rounded hover:bg-rose-500/20 text-rose-400 cursor-pointer shrink-0"
                aria-label={t.close}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )
      )}

      {/* Sandboxed Iframe Container or Empty State */}
      {!hasContent ? (
        <div className="flex-1 min-h-0 overflow-auto flex flex-col items-center justify-center p-5 sm:p-8 bg-slate-100/70 dark:bg-[#05070c]">
          <div className="w-full max-w-lg space-y-5 text-center">
            <div className="space-y-2">
              <div className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center bg-gradient-to-br from-cyan-500/15 to-blue-500/10 border border-cyan-500/30 text-cyan-500 dark:text-cyan-400 shadow-xs">
                <Monitor className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {t.wsPreviewEmptyTitle}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-md mx-auto">
                {t.wsPreviewEmptyHint}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
              <button
                type="button"
                onClick={handleFocusChat}
                className="group p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/70 hover:border-cyan-500/50 hover:bg-white dark:hover:bg-slate-900 transition-all cursor-pointer flex flex-col justify-between gap-3 shadow-xs"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="w-8 h-8 rounded-lg flex items-center justify-center bg-cyan-500/10 border border-cyan-500/20 text-cyan-500 dark:text-cyan-400">
                      <MessageSquarePlus className="w-4 h-4" />
                    </span>
                    <Sparkles className="w-3.5 h-3.5 text-cyan-500/60 group-hover:text-cyan-400 transition-colors" />
                  </div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 pt-1">
                    {t.wsPreviewChatCardTitle}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {t.wsPreviewChatCardDesc}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-600 dark:text-cyan-400 group-hover:translate-x-0.5 transition-transform">
                  <span>{t.wsPreviewChatCardAction}</span>
                  <ArrowRight className="w-3 h-3" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveDockTab('code')}
                className="group p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/70 hover:border-cyan-500/50 hover:bg-white dark:hover:bg-slate-900 transition-all cursor-pointer flex flex-col justify-between gap-3 shadow-xs"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="w-8 h-8 rounded-lg flex items-center justify-center bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 dark:text-emerald-400">
                      <Code2 className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 pt-1">
                    {t.wsPreviewCodeCardTitle}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {t.wsPreviewCodeCardDesc}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 group-hover:translate-x-0.5 transition-transform">
                  <span>{t.wsOpenCodeTab}</span>
                  <ArrowRight className="w-3 h-3" />
                </span>
              </button>
            </div>

            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-500">
              {t.wsPreviewSupportedFormats}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 min-w-0 overflow-hidden bg-slate-200/60 dark:bg-[#05070c] flex justify-center items-center p-2 sm:p-3">
          {viewportDevice === 'mobile' && showViewportControls ? (
            <MobileDeviceFrame
              orientation={mobileOrientation}
              onRotate={toggleMobileOrientation}
              onBack={
                projectRuntime === 'php' && phpRouteHistory.length > 1
                  ? () => {
                      const nextHist = phpRouteHistory.slice(0, -1);
                      setPhpRouteHistory(nextHist);
                      setPhpRoute(nextHist[nextHist.length - 1] || '/');
                      setPhpMethod('GET');
                      setPhpFormData(undefined);
                    }
                  : undefined
              }
              onHome={
                projectRuntime === 'php'
                  ? () => {
                      setPhpRoute('/');
                      setPhpMethod('GET');
                      setPhpFormData(undefined);
                      setPhpRouteHistory(['/']);
                    }
                  : reloadPreview
              }
              onReload={reloadPreview}
              onOpenExternal={handlePopoutNewTab}
              canGoBack={projectRuntime === 'php' ? phpRouteHistory.length > 1 : false}
              darkChrome={previewDarkMode}
            >
              <iframe
                ref={iframeRef}
                key={previewRefreshKey}
                title="SupremeAI Mobile Preview Sandbox"
                srcDoc={srcDoc}
                onLoad={() => {
                  iframeRef.current?.contentWindow?.postMessage(
                    {
                      channel: 'supremeai-preview-host',
                      type: 'set-inspector',
                      enabled: inspectorActive,
                    },
                    '*'
                  );
                }}
                sandbox="allow-scripts allow-forms allow-modals"
                className="w-full h-full border-0"
              />
            </MobileDeviceFrame>
          ) : (
            <div className="w-full h-full rounded-xl overflow-hidden border border-slate-300 dark:border-cyan-500/20 shadow-lg bg-white dark:bg-[#080b11]">
              <iframe
                ref={iframeRef}
                key={previewRefreshKey}
                title="SupremeAI Live Preview Sandbox"
                srcDoc={srcDoc}
                onLoad={() => {
                  iframeRef.current?.contentWindow?.postMessage(
                    {
                      channel: 'supremeai-preview-host',
                      type: 'set-inspector',
                      enabled: inspectorActive,
                    },
                    '*'
                  );
                }}
                sandbox="allow-scripts allow-forms allow-modals"
                className="w-full h-full border-0"
              />
            </div>
          )}
        </div>
      )}

      <GitExportModal
        isOpen={isGitModalOpen}
        onClose={() => setIsGitModalOpen(false)}
        code={previewCode}
        lang={previewLang}
        standaloneHtml={srcDoc || undefined}
        projectFiles={hasProject ? projectFiles : undefined}
        projectTitle={projectTitle || undefined}
      />
    </>
  );
}
