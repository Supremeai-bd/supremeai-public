import {
  Globe,
  ExternalLink,
  AlertCircle,
  AlertTriangle,
  Star,
  X,
  Search,
  KeyRound,
  Eye,
  EyeOff,
} from 'lucide-react';
import { extractVaultDomain } from '../../../services/browserVaultService';
import { UniversalInboxPanel } from '../../inbox/UniversalInboxPanel';
import { MobileDeviceFrame } from '.././MobileDeviceFrame';
import { LiveBrowserPanel } from '.././LiveBrowserPanel';
import { removeBrowserBookmark } from '../tabKit/browserBookmarks';
import type { useBrowserTabController } from '../tabKit/useBrowserTabController';
type BrowserCtl = ReturnType<typeof useBrowserTabController>;

export function BrowserViewport({ ctl }: { ctl: BrowserCtl }) {
  const {
    browserUrl,
    browserStatus,
    browserHtml,
    browserError,
    browserTextPreview,
    browserViewportDevice,
    mobileOrientation,
    navigateBrowser,
    browserBack,
    refreshBrowser,
    resetBrowserHome,
    toggleMobileOrientation,
    t,
    urlInput,
    setUrlInput,
    browserViewMode,
    setBrowserViewMode,
    bookmarks,
    setBookmarks,
    vaultBusy,
    loginFormDetected,
    setLoginFormDetected,
    autofillAppliedMsg,
    autoSavePrompt,
    setAutoSavePrompt,
    revealPromptPassword,
    setRevealPromptPassword,
    iframeRef,
    handleSubmit,
    canGoBack,
    isExternalHttpUrl,
    isGoogleStrictAuth,
    browserResponseIssue,
    browserResponseNotice,
    handleOpenExternalSafe,
    resolvedStatusCode,
    domainCredentialEntries,
    handleConfirmAutoSavePassword,
    handleNeverSaveDomain,
    handleAutofillCredentials,
  } = ctl;
  return (
    <>
      {/* Main Browser Viewport */}
      <div className="flex-1 overflow-hidden relative flex flex-col">
        {browserViewMode === 'live' ? (
          <LiveBrowserPanel
            initialUrl={browserUrl || urlInput}
            onExit={() => setBrowserViewMode('reader')}
          />
        ) : (
          <>
            {/* Chrome-style Automatic "Save password?" Top-Right Prompt */}
            {autoSavePrompt && (
              <div
                data-testid="auto-save-password-banner"
                className="absolute top-3 right-3 z-30 w-80 max-w-[calc(100%-1.5rem)] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f1624] shadow-xl p-3 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <KeyRound className="w-4 h-4 text-cyan-500 shrink-0" />
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {autoSavePrompt.mode === 'update'
                        ? t.wsBrowserSavePromptUpdate
                        : t.wsBrowserSavePasswordPromptTitle}{' '}
                      <span className="font-mono text-cyan-600 dark:text-cyan-400">
                        {autoSavePrompt.domain}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAutoSavePrompt(null)}
                    aria-label={t.wsBrowserCancel}
                    className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-800 dark:text-slate-100 font-mono text-[11px] truncate">
                    {autoSavePrompt.username}
                  </div>
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-800 dark:text-slate-100 font-mono text-[11px]">
                    <span className="truncate">
                      {revealPromptPassword ? autoSavePrompt.password : '••••••••••••'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setRevealPromptPassword((prev) => !prev)}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                      aria-label="Toggle password preview"
                    >
                      {revealPromptPassword ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    data-testid="auto-save-password-never"
                    onClick={handleNeverSaveDomain}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium whitespace-nowrap cursor-pointer"
                  >
                    {t.wsBrowserSavePromptNever}
                  </button>
                  <button
                    type="button"
                    data-testid="auto-save-password-confirm"
                    onClick={handleConfirmAutoSavePassword}
                    disabled={vaultBusy}
                    className="px-3 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 text-xs font-semibold whitespace-nowrap cursor-pointer"
                  >
                    {t.wsBrowserSavePromptSave}
                  </button>
                </div>
              </div>
            )}

            {isGoogleStrictAuth ? (
              // বাংলা মন্তব্য: একটাই ইনবক্স — Gmail URL খুললে Universal Inbox (InboxAdapter-ভিত্তিক) দেখায়।
              <UniversalInboxPanel />
            ) : browserStatus === 'error' ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
                <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400">
                  <AlertCircle className="w-7 h-7" />
                </div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {t.wsBrowserNavError}
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md font-mono break-all">
                  {browserError}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={refreshBrowser}
                    className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-mono text-xs font-semibold cursor-pointer"
                  >
                    {t.wsBrowserRetry}
                  </button>
                  {isExternalHttpUrl && (
                    <a
                      href={browserUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{t.wsBrowserOpenExternal}</span>
                    </a>
                  )}
                </div>
              </div>
            ) : browserStatus === 'idle' && !browserHtml ? (
              <div className="flex-1 overflow-y-auto flex flex-col items-center justify-center p-6 text-center">
                <div className="w-full max-w-md space-y-5">
                  <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-500/25 text-cyan-500 mx-auto">
                    <Globe className="w-6 h-6" />
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                      {t.wsBrowserHome}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t.wsBrowserStartSubtitle}
                    </p>
                  </div>

                  <form onSubmit={handleSubmit} className="relative flex items-center">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
                    <input
                      type="text"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder={t.wsBrowserAddressPlaceholder}
                      className="w-full pl-10 pr-16 py-2.5 text-xs rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 focus:border-cyan-500 text-slate-800 dark:text-slate-100 shadow-xs outline-none"
                    />
                    <button
                      type="submit"
                      className="absolute right-1.5 px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-mono text-[11px] font-semibold cursor-pointer"
                    >
                      {t.wsBrowserGo}
                    </button>
                  </form>

                  <div className="pt-2 space-y-2 text-left">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      {t.wsBrowserBookmarksTitle}
                    </div>
                    {bookmarks.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {bookmarks.map((bm) => (
                          <div
                            key={bm.id}
                            className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 hover:border-cyan-500/40 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => navigateBrowser(bm.url)}
                              className="flex items-center gap-2 min-w-0 text-left cursor-pointer flex-1"
                            >
                              <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                                  {bm.label}
                                </div>
                                <div className="text-[10px] font-mono text-slate-400 truncate">
                                  {bm.url}
                                </div>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setBookmarks((prev) => removeBrowserBookmark(prev, bm.id))
                              }
                              aria-label={t.wsBrowserRemoveBookmark}
                              className="p-1 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 dark:text-slate-500">
                        {t.wsBrowserBookmarkEmpty}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col relative bg-white dark:bg-[#090d16]">
                {browserStatus === 'loading' && (
                  <div className="absolute inset-x-0 top-0 h-0.5 bg-cyan-500/30 overflow-hidden z-10">
                    <div className="h-full w-1/3 bg-cyan-400 animate-pulse" />
                  </div>
                )}

                {browserResponseIssue && isExternalHttpUrl && (
                  <div className="px-3 py-2 bg-amber-500/10 border-b border-amber-500/25 flex items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-200">
                    <div className="flex items-start gap-2 min-w-0" role="status">
                      <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                      <span>
                        HTTP {resolvedStatusCode} · {browserResponseNotice}
                      </span>
                    </div>
                    <a
                      href={browserUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px]"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>{t.wsBrowserOpenExternal}</span>
                    </a>
                  </div>
                )}

                {browserHtml ? (
                  <>
                    {browserViewportDevice === 'mobile' ? (
                      <div
                        data-testid="browser-mobile-stage"
                        className="flex-1 min-h-0 flex items-center justify-center bg-slate-950/95 dark:bg-[#05080f] overflow-hidden"
                      >
                        <MobileDeviceFrame
                          orientation={mobileOrientation}
                          onRotate={toggleMobileOrientation}
                          onBack={browserBack}
                          canGoBack={canGoBack}
                          onHome={resetBrowserHome}
                          onReload={refreshBrowser}
                          onOpenExternal={isExternalHttpUrl ? handleOpenExternalSafe : undefined}
                        >
                          <iframe
                            ref={iframeRef}
                            title="SupremeAI Browser"
                            srcDoc={browserHtml}
                            sandbox="allow-scripts allow-forms"
                            className="w-full h-full border-0 bg-white"
                          />
                        </MobileDeviceFrame>
                      </div>
                    ) : (
                      <iframe
                        ref={iframeRef}
                        title="SupremeAI Browser"
                        srcDoc={browserHtml}
                        sandbox="allow-scripts allow-forms"
                        className="flex-1 w-full h-full border-0 bg-white"
                      />
                    )}
                    {loginFormDetected &&
                      domainCredentialEntries.length > 0 &&
                      browserStatus === 'loaded' && (
                        <div
                          data-testid="browser-autofill-overlay"
                          className="absolute bottom-3 right-3 z-20 max-w-sm rounded-xl border border-cyan-500/40 bg-[#0b101b]/95 text-slate-100 shadow-xl px-3.5 py-2.5 space-y-2 backdrop-blur-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                                <span>{t.wsAutofillTitle}</span>
                                <span className="font-mono text-[10px] text-emerald-400 truncate">
                                  {extractVaultDomain(browserUrl)}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                {autofillAppliedMsg || t.wsAutofillDetectedHint}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setLoginFormDetected(false)}
                              aria-label={t.wsBrowserCancel}
                              className="p-0.5 rounded text-slate-400 hover:text-slate-200 cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {domainCredentialEntries.map((credEntry) => (
                              <button
                                key={credEntry.id}
                                type="button"
                                data-testid="browser-autofill-btn"
                                onClick={() => handleAutofillCredentials(credEntry.id)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                              >
                                <KeyRound className="w-3 h-3 shrink-0" />
                                <span>
                                  {t.wsAutofillBtn} · {credEntry.usernameHint || credEntry.label}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                  </>
                ) : (
                  <div className="flex-1 h-full flex flex-col items-center justify-center p-6 text-slate-400 text-xs space-y-2">
                    <Globe className="w-8 h-8 text-cyan-500/60" />
                    <span>
                      {browserStatus === 'loaded'
                        ? browserTextPreview || t.wsBrowserNoText
                        : t.wsBrowserInitializing}
                    </span>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
