import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Home,
  Lock,
  ExternalLink,
  Star,
  Plus,
  X,
  ShieldCheck,
  Cookie,
  Brain,
  Monitor,
  Smartphone,
} from 'lucide-react';
import { isDesktopTauri } from '../../../bridge/desktopBridge';
import { removeBrowserBookmark } from '../tabKit/browserBookmarks';
import type { useBrowserTabController } from '../tabKit/useBrowserTabController';
type BrowserCtl = ReturnType<typeof useBrowserTabController>;

export function BrowserToolbar({ ctl }: { ctl: BrowserCtl }) {
  const {
    browserUrl,
    browserTitle,
    browserStatus,
    browserLatencyMs,
    browserViewportDevice,
    useHomeTunnel,
    navigateBrowser,
    browserBack,
    browserForward,
    refreshBrowser,
    resetBrowserHome,
    setBrowserViewportDevice,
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
    vaultEntries,
    vaultBusy,
    savingBrowserMemory,
    homeTunnelActive,
    homeTunnelReauthRequired,
    homeTunnelSupported,
    handleToggleHomeTunnel,
    handleSavePageToMemory,
    handleSubmit,
    canGoBack,
    canGoForward,
    isExternalHttpUrl,
    isCurrentBookmarked,
    isGoogleStrictAuth,
    browserResponseIssue,
    handleToggleCurrentBookmark,
    handleSaveNewBookmark,
    resolvedStatusCode,
    isErrorHttpStatus,
    isDomainSessionBound,
    detectedCookieHeader,
    handleOneClickSaveCookies,
  } = ctl;
  return (
    <>
      {/* Browser Address & Navigation Bar */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800/90 bg-white/95 dark:bg-[#0b101b] space-y-2">
        <div className="flex items-center gap-1.5">
          {/* Navigation Controls */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={browserBack}
              disabled={!canGoBack}
              title="Back"
              className="p-1.5 rounded-lg text-slate-500 hover:text-cyan-500 disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={browserForward}
              disabled={!canGoForward}
              title="Forward"
              className="p-1.5 rounded-lg text-slate-500 hover:text-cyan-500 disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={refreshBrowser}
              disabled={!browserUrl}
              title="Reload"
              className="p-1.5 rounded-lg text-slate-500 hover:text-cyan-500 disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RotateCw
                className={`w-3.5 h-3.5 ${
                  browserStatus === 'loading' ? 'animate-spin text-cyan-500' : ''
                }`}
              />
            </button>
            <button
              type="button"
              onClick={resetBrowserHome}
              title={t.wsBrowserHome}
              className="p-1.5 rounded-lg text-slate-500 hover:text-cyan-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Home className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* URL / Search Input */}
          <form onSubmit={handleSubmit} className="flex-1 flex items-center relative min-w-0">
            <Lock
              className={`w-3 h-3 absolute left-3 pointer-events-none ${
                browserResponseIssue || isErrorHttpStatus ? 'text-amber-500' : 'text-emerald-500'
              }`}
            />
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder={t.wsBrowserAddressPlaceholder}
              className="w-full pl-8 pr-20 py-1.5 text-xs font-mono rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 focus:border-cyan-500 text-slate-800 dark:text-slate-100 outline-none"
            />
            <div className="absolute right-1 flex items-center gap-1">
              {browserUrl && (
                <button
                  type="button"
                  onClick={handleToggleCurrentBookmark}
                  title={isCurrentBookmarked ? t.wsBrowserSavedPage : t.wsBrowserSavePage}
                  aria-label={isCurrentBookmarked ? t.wsBrowserSavedPage : t.wsBrowserSavePage}
                  data-testid="browser-bookmark-toggle"
                  className={`p-1 rounded-lg transition-colors cursor-pointer ${
                    isCurrentBookmarked
                      ? 'text-amber-400 hover:text-amber-300'
                      : 'text-slate-400 hover:text-amber-400'
                  }`}
                >
                  <Star className={`w-3.5 h-3.5 ${isCurrentBookmarked ? 'fill-amber-400' : ''}`} />
                </button>
              )}
              <button
                type="submit"
                className="px-2.5 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-mono text-[10px] font-semibold transition-colors cursor-pointer"
              >
                {t.wsBrowserGo}
              </button>
            </div>
          </form>

          {/* Home-IP System Tray Tunnel Toggle (Desktop EXE & Remote Web Studio) */}
          {homeTunnelSupported && (
            <button
              type="button"
              data-testid="browser-home-tunnel-btn"
              onClick={() => void handleToggleHomeTunnel()}
              title={
                isDesktopTauri()
                  ? homeTunnelReauthRequired
                    ? t.signInSignUp
                    : 'Toggle Windows System Tray Home-IP Tunnel'
                  : 'Route Virtual Browser via your Home PC System Tray EXE'
              }
              className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                (
                  isDesktopTauri()
                    ? homeTunnelActive && !homeTunnelReauthRequired
                    : useHomeTunnel && homeTunnelActive
                )
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                  : 'bg-slate-100 dark:bg-slate-800/80 border-slate-300/70 dark:border-slate-700/80 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Home className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">
                {isDesktopTauri()
                  ? homeTunnelReauthRequired
                    ? t.signInSignUp
                    : homeTunnelActive
                      ? 'Tray Tunnel'
                      : 'Tunnel Off'
                  : useHomeTunnel
                    ? 'Home IP'
                    : 'Edge IP'}
              </span>
            </button>
          )}

          {/* 1-Click Save Research Note to AI Memory */}
          {browserUrl && browserStatus === 'loaded' && (
            <button
              type="button"
              data-testid="browser-save-memory-btn"
              onClick={() => void handleSavePageToMemory()}
              disabled={savingBrowserMemory}
              title="Save page takeaways to AI Memory"
              className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 bg-violet-500/10 border-violet-500/35 text-violet-700 dark:text-violet-300 hover:bg-violet-500/20"
            >
              <Brain className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">{savingBrowserMemory ? 'Saving…' : 'Memory'}</span>
            </button>
          )}

          {/* 1-Click Chrome-style Save Cookies (for proxy-rendered sites) */}
          {!isGoogleStrictAuth && (
            <button
              type="button"
              data-testid="browser-save-cookies-btn"
              onClick={handleOneClickSaveCookies}
              disabled={vaultBusy}
              title={t.wsBrowserSaveCookiesTooltip}
              className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 ${
                detectedCookieHeader
                  ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'
                  : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-cyan-500/40 text-slate-600 dark:text-slate-300 hover:text-cyan-400'
              }`}
            >
              <Cookie className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">{t.wsBrowserSaveCookiesBtn}</span>
            </button>
          )}

          {/* Streamlined Web Vault Toggle */}
          <button
            type="button"
            data-testid="browser-vault-toggle"
            onClick={() => setShowVaultPanel((prev) => !prev)}
            title={t.wsVaultTitle}
            className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
              showVaultPanel || isDomainSessionBound
                ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 dark:text-emerald-300'
                : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-cyan-500/40 text-slate-600 dark:text-slate-300 hover:text-cyan-400'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">{t.wsVaultBtn}</span>
            {vaultEntries.length > 0 && (
              <span className="font-mono text-[10px] tabular-nums opacity-85">
                {vaultEntries.length}
              </span>
            )}
          </button>

          {/* Desktop / Mobile Browser Viewport Switch */}
          <div className="shrink-0 flex items-center bg-slate-100 dark:bg-slate-900 rounded-xl p-0.5 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              data-testid="browser-viewport-desktop"
              onClick={() => setBrowserViewportDevice('desktop')}
              title={t.wsBrowserDesktopView}
              aria-label={t.wsBrowserDesktopView}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                browserViewportDevice === 'desktop'
                  ? 'bg-cyan-500/20 text-cyan-600 dark:text-cyan-400'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="browser-viewport-mobile"
              onClick={() => setBrowserViewportDevice('mobile')}
              title={t.wsBrowserMobileView}
              aria-label={t.wsBrowserMobileView}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                browserViewportDevice === 'mobile'
                  ? 'bg-cyan-500/20 text-cyan-600 dark:text-cyan-400'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* বাংলা মন্তব্য: স্থির পাঠক এবং আসল Chromium পিক্সেল-স্ট্রিমকে স্পষ্টভাবে আলাদা রাখা। */}
          <div className="shrink-0 flex items-center bg-slate-100 dark:bg-slate-900 rounded-xl p-0.5 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              data-testid="browser-reader-mode"
              aria-pressed={browserViewMode === 'reader'}
              onClick={() => setBrowserViewMode('reader')}
              className={`px-2 py-1.5 rounded-lg text-[10px] font-medium transition-colors cursor-pointer ${
                browserViewMode === 'reader'
                  ? 'bg-white dark:bg-slate-800 text-cyan-600 dark:text-cyan-300 shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'
              }`}
            >
              Reader
            </button>
            <button
              type="button"
              data-testid="browser-live-mode"
              aria-pressed={browserViewMode === 'live'}
              onClick={() => setBrowserViewMode('live')}
              className={`px-2 py-1.5 rounded-lg text-[10px] font-medium transition-colors cursor-pointer ${
                browserViewMode === 'live'
                  ? 'bg-cyan-500/20 text-cyan-600 dark:text-cyan-300'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'
              }`}
            >
              Live
            </button>
          </div>

          {/* Direct External Open Action */}
          {isExternalHttpUrl && (
            <a
              href={browserUrl}
              target="_blank"
              rel="noopener noreferrer"
              title={t.wsBrowserOpenExternal}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-cyan-500/40 text-slate-600 dark:text-slate-300 hover:text-cyan-400 text-[11px] font-medium whitespace-nowrap transition-colors"
            >
              <ExternalLink className="w-3 h-3 shrink-0" />
              <span className="hidden sm:inline">{t.wsBrowserOpenExternal}</span>
            </a>
          )}
        </div>

        {/* User Bookmarks Strip */}
        <div className="flex items-center justify-between gap-2 text-[11px] overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              data-testid="browser-add-bookmark-btn"
              onClick={() => {
                setNewBmUrl(browserUrl || '');
                setNewBmLabel(browserTitle && browserTitle !== 'New Tab' ? browserTitle : '');
                setIsAddingBookmark((prev) => !prev);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-dashed border-slate-300 dark:border-slate-700 hover:border-cyan-500/50 text-slate-500 dark:text-slate-400 hover:text-cyan-400 whitespace-nowrap transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>{t.wsBrowserAddBookmark}</span>
            </button>

            {bookmarks.map((bm) => (
              <div
                key={bm.id}
                className={`group inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md border transition-colors whitespace-nowrap ${
                  browserUrl === bm.url
                    ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-600 dark:text-cyan-300 font-semibold'
                    : 'bg-slate-100 dark:bg-slate-900 hover:bg-cyan-500/10 border-slate-200/70 dark:border-slate-800 hover:border-cyan-500/40 text-slate-600 dark:text-slate-300 hover:text-cyan-400'
                }`}
              >
                <button
                  type="button"
                  onClick={() => navigateBrowser(bm.url)}
                  title={bm.url}
                  className="inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Star className="w-2.5 h-2.5 text-amber-400 fill-amber-400 shrink-0" />
                  <span className="max-w-[130px] truncate">{bm.label}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBookmarks((prev) => removeBrowserBookmark(prev, bm.id))}
                  aria-label={t.wsBrowserRemoveBookmark}
                  title={t.wsBrowserRemoveBookmark}
                  className="p-0.5 rounded opacity-60 group-hover:opacity-100 hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
          </div>

          {browserStatus === 'loaded' && (
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-slate-400 shrink-0">
              <span
                className={isErrorHttpStatus ? 'text-amber-500 font-semibold' : 'text-emerald-500'}
              >
                {resolvedStatusCode}
              </span>
              <span>·</span>
              <span>{browserLatencyMs ?? 0}ms</span>
            </div>
          )}
        </div>

        {/* Inline Add Bookmark Form */}
        {isAddingBookmark && (
          <form
            onSubmit={handleSaveNewBookmark}
            className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800"
          >
            <input
              type="text"
              value={newBmLabel}
              onChange={(e) => setNewBmLabel(e.target.value)}
              placeholder={t.wsBrowserBookmarkLabelPlaceholder}
              className="w-36 px-2.5 py-1 text-xs rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-cyan-500"
            />
            <input
              type="text"
              value={newBmUrl}
              onChange={(e) => setNewBmUrl(e.target.value)}
              placeholder={t.wsBrowserBookmarkUrlPlaceholder}
              className="flex-1 min-w-[160px] px-2.5 py-1 text-xs font-mono rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              className="px-2.5 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold cursor-pointer"
            >
              {t.wsBrowserSaveBookmark}
            </button>
            <button
              type="button"
              onClick={() => setIsAddingBookmark(false)}
              className="px-2 py-1 rounded-lg bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs cursor-pointer"
            >
              {t.wsBrowserCancel}
            </button>
          </form>
        )}
      </div>
    </>
  );
}
