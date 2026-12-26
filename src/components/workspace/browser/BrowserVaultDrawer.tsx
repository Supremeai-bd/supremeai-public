import { Plus, X, ShieldCheck, KeyRound, Download, Upload, Cookie, Home } from 'lucide-react';
import { isDesktopTauri } from '../../../bridge/desktopBridge';
import { BrowserVaultEntryRow } from './BrowserVaultEntryRow';
import { extractVaultDomain } from '../../../services/browserVaultService';
import type { useBrowserTabController } from '../tabKit/useBrowserTabController';
type BrowserCtl = ReturnType<typeof useBrowserTabController>;

export function BrowserVaultDrawer({ ctl }: { ctl: BrowserCtl }) {
  const {
    browserUrl,
    browserActiveVaultId,
    t,
    showVaultPanel,
    setShowVaultPanel,
    vaultTab,
    setVaultTab,
    vaultDomainInput,
    setVaultDomainInput,
    credUsername,
    setCredUsername,
    credPassword,
    setCredPassword,
    vaultBusy,
    vaultStatusMsg,
    backupFileInputRef,
    activeVaultDomain,
    savedCredentials,
    savedCookieSessions,
    handleSaveCredentials,
    handleAutofillCredentials,
    handleExportVaultBackup,
    handleImportVaultBackup,
    handleToggleSessionBinding,
    handleDeleteVaultEntry,
    useHomeTunnel,
    homeTunnelActive,
    homeTunnelReauthRequired,
    homeTunnelSupported,
    handleToggleHomeTunnel,
  } = ctl;
  return (
    <>
      {/* Streamlined Web Vault Drawer (Credentials, Saved Cookies, Export/Import) */}
      {showVaultPanel && (
        <div
          data-testid="browser-vault-panel"
          className="px-3.5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-[#090e18] space-y-3 max-h-[55%] overflow-y-auto"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {t.wsVaultTitle}
              </h4>
              {activeVaultDomain && (
                <span className="font-mono text-[11px] text-cyan-600 dark:text-cyan-400 truncate">
                  {activeVaultDomain}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
              <button
                type="button"
                data-testid="vault-export-backup-btn"
                onClick={handleExportVaultBackup}
                title={t.wsVaultExportBackup}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-cyan-500/40 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3 h-3 shrink-0" />
                <span>{t.wsVaultExportBackup}</span>
              </button>
              <button
                type="button"
                data-testid="vault-import-backup-btn"
                onClick={() => backupFileInputRef.current?.click()}
                title={t.wsVaultImportBackup}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-cyan-500/40 whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3 h-3 shrink-0" />
                <span>{t.wsVaultImportBackup}</span>
              </button>
              <input
                ref={backupFileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportVaultBackup}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => setShowVaultPanel(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                aria-label={t.wsBrowserCancel}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Home-IP System Tray Tunnel (এখানে সরানো হয়েছে — toolbar থেকে) */}
          {homeTunnelSupported && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <Home className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                  {isDesktopTauri() ? 'Home-IP Tray Tunnel' : 'Home IP Routing'}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {isDesktopTauri()
                    ? homeTunnelReauthRequired
                      ? t.signInSignUp
                      : homeTunnelActive
                        ? 'Tray Tunnel on'
                        : 'Tunnel Off'
                    : useHomeTunnel
                      ? 'Home IP'
                      : 'Edge IP'}
                </span>
              </div>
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
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  (
                    isDesktopTauri()
                      ? homeTunnelActive && !homeTunnelReauthRequired
                      : useHomeTunnel && homeTunnelActive
                  )
                    ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Home className="w-3.5 h-3.5 shrink-0" />
                <span>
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
            </div>
          )}

          {/* 2-Tab Segmented Switch: Credentials | Saved Cookies */}
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-fit max-w-full">
            <button
              type="button"
              data-testid="vault-tab-credentials"
              onClick={() => setVaultTab('credentials')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                vaultTab === 'credentials'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <KeyRound className="w-3 h-3 text-cyan-500" />
              <span>{t.wsVaultCredentialsTab}</span>
              <span className="font-mono text-[10px] tabular-nums opacity-70">
                {savedCredentials.length}
              </span>
            </button>
            <button
              type="button"
              data-testid="vault-tab-cookies"
              onClick={() => setVaultTab('cookies')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                vaultTab === 'cookies'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Cookie className="w-3 h-3 text-emerald-500" />
              <span>{t.wsVaultCookiesTab}</span>
              <span className="font-mono text-[10px] tabular-nums opacity-70">
                {savedCookieSessions.length}
              </span>
            </button>
          </div>

          {vaultTab === 'credentials' && (
            <div className="space-y-2.5">
              {/* Add New Credential Form */}
              <form
                onSubmit={handleSaveCredentials}
                className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2"
              >
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  {t.wsVaultAddCredTitle}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={browserUrl ? activeVaultDomain : vaultDomainInput}
                    onChange={(e) => {
                      if (!browserUrl) setVaultDomainInput(e.target.value);
                    }}
                    readOnly={Boolean(browserUrl)}
                    placeholder="github.com"
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-cyan-500"
                  />
                  <input
                    type="text"
                    value={credUsername}
                    onChange={(e) => setCredUsername(e.target.value)}
                    placeholder={t.wsVaultUsernameLabel}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-cyan-500"
                  />
                  <input
                    type="password"
                    value={credPassword}
                    onChange={(e) => setCredPassword(e.target.value)}
                    placeholder={t.wsVaultPasswordLabel}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-cyan-500"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400 font-mono truncate">
                    {vaultStatusMsg || 'AES-256-GCM · Domain Isolated'}
                  </span>
                  <button
                    type="submit"
                    disabled={
                      vaultBusy || !credUsername.trim() || !credPassword || !activeVaultDomain
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-slate-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.wsVaultSaveCredsBtn}</span>
                  </button>
                </div>
              </form>

              {/* Saved Credentials List */}
              {savedCredentials.length === 0 ? (
                <p className="text-[11px] text-slate-400 dark:text-slate-500">
                  {t.wsVaultEmptyDomain}
                </p>
              ) : (
                <div className="space-y-1">
                  {savedCredentials.map((entry) => {
                    const isCurrentSite = Boolean(
                      browserUrl && extractVaultDomain(browserUrl) === entry.domain
                    );
                    return (
                      <BrowserVaultEntryRow
                        key={entry.id}
                        icon={<KeyRound className="w-3.5 h-3.5 text-cyan-500 shrink-0" />}
                        domain={entry.domain}
                        detail={
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {entry.usernameHint}
                          </span>
                        }
                        action={
                          isCurrentSite ? (
                            <button
                              type="button"
                              onClick={() => handleAutofillCredentials(entry.id)}
                              className="px-2 py-1 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-700 dark:text-cyan-300 text-[10px] font-semibold whitespace-nowrap cursor-pointer"
                            >
                              {t.wsAutofillBtn}
                            </button>
                          ) : null
                        }
                        onDelete={() => handleDeleteVaultEntry(entry.id)}
                        deleteLabel={t.wsVaultRemoveCredBtn}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {vaultTab === 'cookies' && (
            <div className="space-y-2.5">
              {savedCookieSessions.length === 0 ? (
                <p className="text-[11px] text-slate-400 dark:text-slate-500">
                  {t.wsVaultCookiesEmpty}
                </p>
              ) : (
                <div className="space-y-1">
                  {savedCookieSessions.map((entry) => {
                    const isSessionBound = browserActiveVaultId === entry.id;
                    return (
                      <BrowserVaultEntryRow
                        key={entry.id}
                        icon={<Cookie className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                        domain={entry.domain}
                        detail={
                          <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                            {entry.cookieCount ?? 1} cookies
                          </span>
                        }
                        action={
                          <button
                            type="button"
                            onClick={() => handleToggleSessionBinding(entry)}
                            className={`px-2 py-1 rounded-md text-[10px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                              isSessionBound
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/40'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-cyan-400'
                            }`}
                          >
                            {isSessionBound ? t.wsVaultActiveSessionBadge : t.wsVaultApplySession}
                          </button>
                        }
                        onDelete={() => handleDeleteVaultEntry(entry.id)}
                        deleteLabel={t.wsVaultRemoveCredBtn}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
