import { Globe, Plus, X } from 'lucide-react';
import { extractVaultDomain } from '../../../services/browserVaultService';
import type { useBrowserTabController } from '../tabKit/useBrowserTabController';
type BrowserCtl = ReturnType<typeof useBrowserTabController>;

export function BrowserTabStrip({ ctl }: { ctl: BrowserCtl }) {
  const {
    browserTabs,
    activeBrowserTabId,
    createBrowserTab,
    switchBrowserTab,
    closeBrowserTab,
    t,
  } = ctl;
  return (
    <>
      {/* Multi-Tab Virtual Browser Strip */}
      <div
        data-testid="browser-tabs-strip"
        className="flex items-center gap-1 px-2 pt-1.5 pb-1 border-b border-slate-200 dark:border-slate-800/80 bg-slate-100/90 dark:bg-[#070b14] overflow-x-auto no-scrollbar"
      >
        {browserTabs.map((tab) => {
          const isActiveTab = tab.id === activeBrowserTabId;
          const displayTitle =
            tab.title && tab.title !== 'New Tab'
              ? tab.title
              : tab.url
                ? extractVaultDomain(tab.url) || tab.url
                : t.wsBrowserHome;
          return (
            <div
              key={tab.id}
              data-testid={`browser-tab-${tab.id}`}
              className={`group flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-lg border text-[11px] max-w-[170px] shrink-0 transition-colors ${
                isActiveTab
                  ? 'bg-white dark:bg-[#0b101b] border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-medium shadow-2xs'
                  : 'bg-transparent border-transparent hover:bg-slate-200/70 dark:hover:bg-slate-800/60 text-slate-600 dark:text-slate-400'
              }`}
            >
              <button
                type="button"
                onClick={() => switchBrowserTab(tab.id)}
                title={tab.url || t.wsBrowserHome}
                className="flex items-center gap-1.5 min-w-0 cursor-pointer"
              >
                <Globe
                  className={`w-3 h-3 shrink-0 ${
                    tab.status === 'loading'
                      ? 'text-cyan-500 animate-spin'
                      : isActiveTab
                        ? 'text-cyan-500'
                        : 'text-slate-400'
                  }`}
                />
                <span className="truncate">{displayTitle}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  closeBrowserTab(tab.id);
                }}
                aria-label={t.wsBrowserCloseTab}
                title={t.wsBrowserCloseTab}
                data-testid={`browser-close-tab-${tab.id}`}
                className="p-0.5 rounded opacity-60 group-hover:opacity-100 hover:bg-rose-500/15 hover:text-rose-500 cursor-pointer shrink-0"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          data-testid="browser-new-tab-btn"
          onClick={() => createBrowserTab()}
          title={t.wsBrowserNewTab}
          aria-label={t.wsBrowserNewTab}
          className="inline-flex items-center justify-center p-1 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-slate-500 hover:text-cyan-500 hover:border-cyan-500/50 transition-colors cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    </>
  );
}
