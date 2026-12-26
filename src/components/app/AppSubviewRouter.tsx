import React, { Suspense } from 'react';
import { AlertTriangle, ArrowLeft, Home, PanelLeft, X } from 'lucide-react';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { PWAInstallButton } from '../common/PWAInstallButton';
import {
  ADMIN_ONLY_TABS,
  getLocalizedSubviewTitle,
  SUBVIEW_TITLES,
} from '../../config/navigationTabs';
import { useAdminStore } from '../../stores/useAdminStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { useChatStore } from '../../stores/useChatStore';
import { useCustomerStore } from '../../stores/useCustomerStore';
import { useI18n } from '../../utils/i18n';
import type { UserProject } from '../../types';

// বাংলা মন্তব্য: ইউজার ওয়ার্কস্পেস ও অ্যাডমিন কন্ট্রোল সেন্টারের সব সাব-ভিউ রাউটার শেল।

const UniversalInboxPanel = React.lazy(() =>
  import('../inbox/UniversalInboxPanel').then((m) => ({ default: m.UniversalInboxPanel }))
);
// বাংলা মন্তব্য: ভিডিও স্টুডিও three.js টানে — তাই lazy, শুধু ট্যাব খুললেই লোড হয়।
const VideoStudioView = React.lazy(() =>
  import('../video/VideoStudioView').then((m) => ({ default: m.VideoStudioView }))
);
const GamesHubView = React.lazy(() =>
  import('../games/GamesHubView').then((m) => ({ default: m.GamesHubView }))
);
const AiLabView = React.lazy(() =>
  import('../ailab/AiLabView').then((m) => ({ default: m.AiLabView }))
);
const UserProjectsView = React.lazy(() =>
  import('../user/UserProjectsView').then((m) => ({ default: m.UserProjectsView }))
);
const UserSettingsView = React.lazy(() =>
  import('../user/UserSettingsView').then((m) => ({ default: m.UserSettingsView }))
);
const UserApiKeysView = React.lazy(() =>
  import('../user/UserApiKeysView').then((m) => ({ default: m.UserApiKeysView }))
);
const BoostLimitView = React.lazy(() =>
  import('../user/BoostLimitView').then((m) => ({ default: m.BoostLimitView }))
);
const AiMemoryView = React.lazy(() =>
  import('../user/AiMemoryView').then((m) => ({ default: m.AiMemoryView }))
);
const UserTeamView = React.lazy(() =>
  import('../user/UserTeamView').then((m) => ({ default: m.UserTeamView }))
);
const UserPlanUsageView = React.lazy(() =>
  import('../user/UserPlanUsageView').then((m) => ({ default: m.UserPlanUsageView }))
);
// বাংলা মন্তব্য: admin-overview এখন action-first Command Center; Topology Cockpit
// (সাবেক Mission Control) ওই ভিউয়ের ভেতরেই এক ক্লিক দূরে থাকে।
const AdminCommandCenterView = React.lazy(() =>
  import('../admin/AdminCommandCenterView').then((m) => ({ default: m.AdminCommandCenterView }))
);
const AdminLogsView = React.lazy(() =>
  import('../admin/AdminLogsView').then((m) => ({ default: m.AdminLogsView }))
);
const AdminPlatformSettingsView = React.lazy(() =>
  import('../admin/AdminPlatformSettingsView').then((m) => ({
    default: m.AdminPlatformSettingsView,
  }))
);
const AdminArchitectureTopologyView = React.lazy(() =>
  import('../admin/AdminArchitectureTopologyView').then((m) => ({
    default: m.AdminArchitectureTopologyView,
  }))
);
const AdminGitHubPipelineView = React.lazy(() =>
  import('../admin/AdminGitHubPipelineView').then((m) => ({ default: m.AdminGitHubPipelineView }))
);
const AdminCustomersView = React.lazy(() =>
  import('../admin/AdminCustomersView').then((m) => ({ default: m.AdminCustomersView }))
);
const AdminBusinessOverviewView = React.lazy(() =>
  import('../admin/AdminBusinessOverviewView').then((m) => ({
    default: m.AdminBusinessOverviewView,
  }))
);
const AdminTeamAccessView = React.lazy(() =>
  import('../admin/AdminTeamAccessView').then((m) => ({ default: m.AdminTeamAccessView }))
);
const AdminBackupsView = React.lazy(() =>
  import('../admin/AdminBackupsView').then((m) => ({ default: m.AdminBackupsView }))
);
const AdminFinOpsView = React.lazy(() =>
  import('../admin/AdminFinOpsView').then((m) => ({ default: m.AdminFinOpsView }))
);
const AdminSessionsView = React.lazy(() =>
  import('../admin/AdminSessionsView').then((m) => ({ default: m.AdminSessionsView }))
);
const AdminIncidentsView = React.lazy(() =>
  import('../admin/AdminIncidentsView').then((m) => ({ default: m.AdminIncidentsView }))
);
const AdminAlertsView = React.lazy(() =>
  import('../admin/AdminAlertsView').then((m) => ({ default: m.AdminAlertsView }))
);
const AdminIntegrationsView = React.lazy(() =>
  import('../admin/AdminIntegrationsView').then((m) => ({ default: m.AdminIntegrationsView }))
);
const AdminOpsConfigView = React.lazy(() =>
  import('../admin/AdminOpsConfigView').then((m) => ({ default: m.AdminOpsConfigView }))
);
const AdminPackagesView = React.lazy(() =>
  import('../admin/AdminPackagesView').then((m) => ({ default: m.AdminPackagesView }))
);
const AdminMcpTowerView = React.lazy(() =>
  import('../admin/AdminMcpTowerView').then((m) => ({ default: m.AdminMcpTowerView }))
);
const AdminAgentSwarmView = React.lazy(() =>
  import('../admin/AdminAgentSwarmView').then((m) => ({ default: m.AdminAgentSwarmView }))
);
const AdminTaskQueueView = React.lazy(() =>
  import('../admin/AdminTaskQueueView').then((m) => ({ default: m.AdminTaskQueueView }))
);
const AdminSchemaParityView = React.lazy(() =>
  import('../admin/AdminSchemaParityView').then((m) => ({ default: m.AdminSchemaParityView }))
);
const AdminLlmGatewayView = React.lazy(() =>
  import('../admin/AdminLlmGatewayView').then((m) => ({ default: m.AdminLlmGatewayView }))
);
const AdminSecurityView = React.lazy(() =>
  import('../admin/AdminSecurityView').then((m) => ({ default: m.AdminSecurityView }))
);
const AdminSystemAuditView = React.lazy(() =>
  import('../admin/AdminSystemAuditView').then((m) => ({ default: m.AdminSystemAuditView }))
);
const AdminProviderKeysView = React.lazy(() =>
  import('../admin/AdminProviderKeysView').then((m) => ({ default: m.AdminProviderKeysView }))
);
const AdminToolAccessView = React.lazy(() =>
  import('../admin/AdminToolAccessView').then((m) => ({ default: m.AdminToolAccessView }))
);
const AdminAgentRulesView = React.lazy(() =>
  import('../admin/AdminAgentRulesView').then((m) => ({ default: m.AdminAgentRulesView }))
);
const ControlCenterHitlPoliciesView = React.lazy(() =>
  import('../admin/ControlCenterHitlPoliciesView').then((m) => ({
    default: m.ControlCenterHitlPoliciesView,
  }))
);
const ControlCenterReleaseGateView = React.lazy(() =>
  import('../admin/ControlCenterReleaseGateView').then((m) => ({
    default: m.ControlCenterReleaseGateView,
  }))
);
const ControlCenterAgentBridgeView = React.lazy(() =>
  import('../admin/ControlCenterAgentBridgeView').then((m) => ({
    default: m.ControlCenterAgentBridgeView,
  }))
);
const ControlCenterMemoryGraphView = React.lazy(() =>
  import('../admin/ControlCenterMemoryGraphView').then((m) => ({
    default: m.ControlCenterMemoryGraphView,
  }))
);
const ControlCenterComputeFleetView = React.lazy(() =>
  import('../admin/ControlCenterComputeFleetView').then((m) => ({
    default: m.ControlCenterComputeFleetView,
  }))
);
const ControlCenterFinOpsOmnichannelView = React.lazy(() =>
  import('../admin/ControlCenterFinOpsOmnichannelView').then((m) => ({
    default: m.ControlCenterFinOpsOmnichannelView,
  }))
);
const ControlCenterHealthMonitorView = React.lazy(() =>
  import('../admin/ControlCenterHealthMonitorView').then((m) => ({
    default: m.ControlCenterHealthMonitorView,
  }))
);
const AdminSectionTabs = React.lazy(() =>
  import('../admin/AdminSectionTabs').then((m) => ({ default: m.AdminSectionTabs }))
);
const AdminGroupHubView = React.lazy(() =>
  import('../admin/AdminGroupHubView').then((m) => ({ default: m.AdminGroupHubView }))
);
const AdminEntityInspectorDrawer = React.lazy(() =>
  import('../admin/AdminEntityInspectorDrawer').then((m) => ({
    default: m.AdminEntityInspectorDrawer,
  }))
);

interface AppSubviewRouterProps {
  activeTab: string;
  onSetActiveTab: (tab: string) => void;
  onSelectTab: (tab: string) => void;
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  effectiveRole: 'admin' | 'user';
  isProjectAdmin: boolean;
  isAuthorizedAdmin: boolean;
  isGuest: boolean;
  darkMode: boolean;
  onChatWithProject: (project: UserProject) => void;
  onTriggerCodeReview: (project: UserProject) => void;
  onOpenFeedbackSurvey: () => void;
  onOpenLiveVoiceFromSettings: () => void;
  onPreviewVoice: (sampleText?: string) => void;
}

export const AppSubviewRouter: React.FC<AppSubviewRouterProps> = ({
  activeTab,
  onSetActiveTab,
  onSelectTab,
  sidebarOpen,
  onOpenSidebar,
  effectiveRole,
  isProjectAdmin,
  isAuthorizedAdmin,
  isGuest,
  darkMode,
  onChatWithProject,
  onTriggerCodeReview,
  onOpenFeedbackSurvey,
  onOpenLiveVoiceFromSettings,
  onPreviewVoice,
}) => {
  const { t } = useI18n();
  const { authUser, trustedBrowserUntil, logout, revokeTrustedBrowser, impersonateCustomer } =
    useAuthStore();
  const { sessions, activeModel, selectModel, selectSession } = useChatStore();

  const {
    apiKeys,
    webhooks,
    teamMembers,
    maxSeats: teamMaxSeats,
    invoices,
    userProjects,
    userSettings,
    fetchTeamMembers,
    addApiKey,
    updateApiKey,
    revokeApiKey,
    deleteApiKey,
    addWebhook,
    deleteWebhook,
    testWebhook,
    inviteTeamMember,
    updateTeamRole,
    removeTeamMember,
    topUpTokens,
    addProject,
    forkProject,
    refreshProjectBuildStatus,
    deleteProject,
    updateSettings,
  } = useCustomerStore();

  const {
    mcpServices,
    isProbingCluster,
    swarmWorkers,
    queueJobs,
    schemaTables,
    gatewayRoutes,
    securityEvents,
    blockedIps,
    auditRecords,
    customers,
    rebootService,
    rebootAllServices,
    probeCluster,
    toggleSwarmWorker,
    scaleWorker,
    retryQueueJob,
    retryAllDlq,
    clearCompletedJobs,
    runParitySync,
    toggleFailover,
    updateGatewayPrice,
    addBlockedIp,
    removeBlockedIp,
    addCustomer,
    updateCustomer,
    deleteCustomer,
  } = useAdminStore();

  const isAdminScope = isProjectAdmin && ADMIN_ONLY_TABS.has(activeTab);

  return (
    <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden bg-transparent theme-ink-scope">
      {!isAdminScope && (
        <div className="shrink-0 px-3 sm:px-6 py-2.5 border-b theme-admin-header flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={onOpenSidebar}
                aria-label="Open sidebar"
                title="Open sidebar"
                className="p-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] cursor-pointer shrink-0 transition-colors"
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            )}

            {effectiveRole === 'admin' && activeTab !== 'admin-overview' && (
              <button
                type="button"
                onClick={() => onSetActiveTab('admin-overview')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border theme-admin-subtle text-xs font-medium hover:border-[var(--theme-accent)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t.overview}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onSetActiveTab('chat')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border theme-admin-subtle text-xs font-medium hover:border-[var(--theme-accent)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {effectiveRole === 'admin' ? (
                <Home className="w-3.5 h-3.5 theme-accent-text" />
              ) : (
                <ArrowLeft className="w-3.5 h-3.5 theme-accent-text" />
              )}
              <span>{effectiveRole === 'admin' ? t.chatHome : t.backToChat}</span>
            </button>

            <span aria-hidden="true" className="hidden sm:inline opacity-45">
              /
            </span>
            <span className="hidden sm:inline text-xs font-semibold truncate">
              {getLocalizedSubviewTitle(activeTab, t)}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => onSetActiveTab('chat')}
              aria-label={t.close}
              title={t.close}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-500 dark:text-slate-400 hover:bg-[var(--theme-accent-soft)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.close}</span>
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden">
        <div
          className={`flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden ${
            isAdminScope ? 'admin-theme-scope' : ''
          }`}
        >
          {isAdminScope && (
            <Suspense fallback={null}>
              <AdminSectionTabs
                activeTab={activeTab}
                onSelectTab={onSelectTab}
                onBackToChat={() => onSetActiveTab('chat')}
                sidebarOpen={sidebarOpen}
                onOpenSidebar={onOpenSidebar}
              />
            </Suspense>
          )}

          {/* বাংলা মন্তব্য: সাব-ভিউ এরিয়া অবশ্যই scrollable — plain-flow root-এর view
              (AI Memory ইত্যাদি) content viewport ছাড়ালে যেন কখনো clip না হয়।
              নিজের overflow-y-auto থাকা view গুলো আগের মতোই নিজের ভেতরে scroll করবে। */}
          <div className="flex-1 min-h-0 min-w-0 flex overflow-y-auto">
            <ErrorBoundary
              key={activeTab}
              fallbackTitle={`${SUBVIEW_TITLES[activeTab] || t.workspaceFallbackTitle} · ${t.viewErrorSuffix}`}
            >
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center p-12 text-xs text-slate-400">
                    <div className="flex items-center gap-2">
                      <div className="w-4 h-4 border-2 border-slate-300 dark:border-slate-700 border-t-[var(--theme-accent)] rounded-full animate-spin" />
                      <span>Loading view...</span>
                    </div>
                  </div>
                }
              >
                {activeTab === 'user-projects' && (
                  <UserProjectsView
                    projects={userProjects}
                    onAddProject={addProject}
                    onDeleteProject={deleteProject}
                    onChatWithProject={onChatWithProject}
                    onTriggerCodeReview={onTriggerCodeReview}
                    onForkProject={forkProject}
                    onRefreshBuildStatus={refreshProjectBuildStatus}
                  />
                )}

                {(activeTab === 'boost-limit' || activeTab === 'user-api-keys') && (
                  <BoostLimitView
                    isGuest={isGuest}
                    advancedOpen={activeTab === 'user-api-keys'}
                    planTier={authUser?.plan || userSettings.plan}
                    currentTokensUsed={userSettings.monthlyTokensUsed}
                    tokensLimit={userSettings.monthlyTokensLimit}
                    onBuyPackage={(pkg) => topUpTokens(pkg.credits, pkg.priceUsd)}
                    advanced={
                      <UserApiKeysView
                        apiKeys={apiKeys}
                        onAddApiKey={addApiKey}
                        onUpdateApiKey={updateApiKey}
                        onRevokeApiKey={revokeApiKey}
                        onDeleteApiKey={deleteApiKey}
                        webhooks={webhooks}
                        onAddWebhook={addWebhook}
                        onDeleteWebhook={deleteWebhook}
                        onTestWebhook={testWebhook}
                      />
                    }
                  />
                )}

                {activeTab === 'ai-memory' && <AiMemoryView isGuest={isGuest} />}

                {activeTab === 'video-studio' && <VideoStudioView />}

                {activeTab === 'games' && <GamesHubView />}

                {activeTab === 'ai-lab' && <AiLabView />}

                {activeTab === 'user-team' && (
                  <UserTeamView
                    members={teamMembers}
                    onInviteMember={inviteTeamMember}
                    onUpdateRole={updateTeamRole}
                    onRemoveMember={removeTeamMember}
                    maxSeats={teamMaxSeats}
                    planTier={authUser?.plan || userSettings.plan}
                    onRefreshTeam={fetchTeamMembers}
                  />
                )}

                {activeTab === 'user-billing' && (
                  <UserPlanUsageView
                    planTier={authUser?.plan || userSettings.plan}
                    invoices={invoices}
                    currentTokensUsed={userSettings.monthlyTokensUsed}
                    tokensLimit={userSettings.monthlyTokensLimit}
                    sessions={sessions}
                    darkMode={darkMode}
                    onTopUpTokens={topUpTokens}
                  />
                )}

                {activeTab === 'user-settings' && (
                  <UserSettingsView
                    settings={userSettings}
                    onUpdateSettings={updateSettings}
                    isAdminEligible={isAuthorizedAdmin}
                    onOpenAdminConsole={() => onSetActiveTab('admin-overview')}
                    trustedUntil={trustedBrowserUntil}
                    onRevokeTrustedBrowser={revokeTrustedBrowser}
                    onSignOut={logout}
                    onOpenFeedbackSurvey={onOpenFeedbackSurvey}
                    onOpenLiveVoice={onOpenLiveVoiceFromSettings}
                    onPreviewVoice={onPreviewVoice}
                  />
                )}

                {isProjectAdmin && (
                  <>
                    {activeTab === 'admin-overview' && (
                      <AdminCommandCenterView onNavigateTab={onSelectTab} />
                    )}
                    {activeTab === 'admin-group-monitor' && (
                      <AdminGroupHubView groupId="monitor" onNavigateTab={onSelectTab} />
                    )}
                    {activeTab === 'admin-group-users' && (
                      <AdminGroupHubView groupId="users" onNavigateTab={onSelectTab} />
                    )}
                    {activeTab === 'admin-group-ai' && (
                      <AdminGroupHubView groupId="ai" onNavigateTab={onSelectTab} />
                    )}
                    {activeTab === 'admin-group-govern' && (
                      <AdminGroupHubView groupId="govern" onNavigateTab={onSelectTab} />
                    )}
                    {activeTab === 'admin-group-delivery' && (
                      <AdminGroupHubView groupId="delivery" onNavigateTab={onSelectTab} />
                    )}
                    {activeTab === 'admin-logs' && <AdminLogsView onNavigateTab={onSelectTab} />}
                    {activeTab === 'platform-settings' && (
                      <AdminPlatformSettingsView onNavigateTab={onSelectTab} />
                    )}
                    {activeTab === 'hitl-policies' && <ControlCenterHitlPoliciesView />}
                    {activeTab === 'tool-access' && <AdminToolAccessView />}
                    {activeTab === 'agent-rules' && <AdminAgentRulesView />}
                    {activeTab === 'release-gate' && <ControlCenterReleaseGateView />}
                    {activeTab === 'external-agents' && <ControlCenterAgentBridgeView />}
                    {activeTab === 'memory-graph' && <ControlCenterMemoryGraphView />}
                    {activeTab === 'compute-fleet' && <ControlCenterComputeFleetView />}
                    {activeTab === 'finops-omnichannel' && <ControlCenterFinOpsOmnichannelView />}
                    {activeTab === 'agent-swarm' && (
                      <AdminAgentSwarmView
                        workers={swarmWorkers}
                        onToggleWorkerStatus={toggleSwarmWorker}
                        onScaleConcurrency={scaleWorker}
                      />
                    )}
                    {activeTab === 'task-queue' && (
                      <AdminTaskQueueView
                        jobs={queueJobs}
                        onRetryJob={retryQueueJob}
                        onRetryAllDlq={retryAllDlq}
                        onClearCompleted={clearCompletedJobs}
                      />
                    )}
                    {activeTab === 'schema-parity' && (
                      <AdminSchemaParityView
                        tables={schemaTables}
                        onRunParitySync={runParitySync}
                      />
                    )}
                    {activeTab === 'llm-gateway' && (
                      <AdminLlmGatewayView
                        routes={gatewayRoutes}
                        onToggleFailover={toggleFailover}
                        onUpdatePrice={updateGatewayPrice}
                        activeModel={activeModel}
                        onSelectModel={selectModel}
                        onNavigateToChat={() => onSetActiveTab('chat')}
                      />
                    )}
                    {activeTab === 'provider-keys' && <AdminProviderKeysView />}
                    {activeTab === 'security' && (
                      <AdminSecurityView
                        securityEvents={securityEvents}
                        onAddBlockedIp={addBlockedIp}
                        onRemoveBlockedIp={removeBlockedIp}
                        blockedIps={blockedIps}
                      />
                    )}
                    {activeTab === 'system-audit' && (
                      <AdminSystemAuditView auditRecords={auditRecords} />
                    )}
                    {activeTab === 'business-overview' && (
                      <AdminBusinessOverviewView customers={customers} onNavigate={onSelectTab} />
                    )}
                    {activeTab === 'customers' && (
                      <AdminCustomersView
                        customers={customers}
                        onAddCustomer={addCustomer}
                        onUpdateCustomer={updateCustomer}
                        onDeleteCustomer={deleteCustomer}
                        onImpersonateCustomer={(cust) => {
                          impersonateCustomer(cust);
                          onSetActiveTab('chat');
                        }}
                      />
                    )}
                    {activeTab === 'team-access' && <AdminTeamAccessView />}
                    {activeTab === 'backups' && <AdminBackupsView />}
                    {activeTab === 'usage-limits' && <AdminFinOpsView />}
                    {activeTab === 'sessions' && <AdminSessionsView />}
                    {activeTab === 'incidents' && (
                      <AdminIncidentsView onNavigateTab={onSelectTab} />
                    )}
                    {activeTab === 'alerts' && <AdminAlertsView />}
                    {activeTab === 'integrations' && <AdminIntegrationsView />}
                    {activeTab === 'ops-config' && <AdminOpsConfigView />}
                    {activeTab === 'packages' && <AdminPackagesView />}
                    {activeTab === 'health-monitor' && <ControlCenterHealthMonitorView />}
                    {activeTab === 'architecture-map' && (
                      <AdminArchitectureTopologyView onNavigateTab={onSelectTab} />
                    )}
                    {activeTab === 'github-pipeline' && <AdminGitHubPipelineView />}
                    {activeTab === 'mcp-tower' && (
                      <AdminMcpTowerView
                        services={mcpServices}
                        onRebootService={rebootService}
                        onRebootAll={rebootAllServices}
                        onProbeCluster={probeCluster}
                        isProbing={isProbingCluster}
                      />
                    )}
                  </>
                )}

                {ADMIN_ONLY_TABS.has(activeTab) && !isProjectAdmin && (
                  <div className="flex flex-col items-center justify-center p-12 text-center space-y-4">
                    <AlertTriangle className="w-12 h-12 text-rose-500 animate-pulse" />
                    <div className="space-y-1">
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">
                        Access Restricted
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
                        This console is restricted to verified project administrator accounts.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSetActiveTab('chat')}
                      className="px-4 py-2 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer"
                    >
                      Return to Chat
                    </button>
                  </div>
                )}

                {activeTab === 'universal-inbox' && (
                  <UniversalInboxPanel
                    onOpenChat={(id) => {
                      void selectSession(id);
                      onSetActiveTab('chat');
                    }}
                  />
                )}
              </Suspense>
            </ErrorBoundary>
          </div>

          {isAdminScope && (
            <Suspense fallback={null}>
              <AdminEntityInspectorDrawer
                onNavigateTab={onSelectTab}
                onImpersonateCustomer={(cust) => {
                  impersonateCustomer(cust);
                  onSetActiveTab('chat');
                }}
              />
            </Suspense>
          )}
        </div>
      </div>
    </div>
  );
};
