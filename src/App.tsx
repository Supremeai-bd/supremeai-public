import { useCallback, useEffect, useRef, useState } from 'react';
import { clearSavedMemoriesCache, userMemoryService } from './services/userMemoryService';
import { decodeArtifactSharePayload } from './utils/previewShare';
import { Sidebar } from './components/Sidebar';
import { useLiveVoiceSession } from './hooks/useLiveVoiceSession';
import { useCloseOnMobileBreakpoint } from './hooks/useCloseOnMobileBreakpoint';
import { jarvisService, isJarvisModeEnabled, subscribeJarvisMode } from './services/jarvisService';
import { shouldRouteToAutonomousAgent } from './shared/agentTypes';
import { isAuthorizedAdminEmail } from './services/authService';
import { useHitlApproval } from './hooks/useHitlApproval';
import { ADMIN_ONLY_TABS, isRoutableTab, SUBVIEW_TITLES } from './config/navigationTabs';
import { detectPlatform } from './bridge/platform';
import { toast } from './stores/useToastStore';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { startUnifiedPlatformSync } from './sync/unifiedSyncCoordinator';
import {
  orchestrateUserIntent,
  type DashboardActionType,
  type IntentOrchestrationResult,
  type PendingClarification,
} from './services/intentOrchestrator';
import { classifySpokenJarvisCommand, computeJarvisToggleState } from './utils/jarvisVoiceRouter';
import { useAuthStore } from './stores/useAuthStore';
import { useAppPreferencesStore } from './stores/useAppPreferencesStore';
import { useChatStore } from './stores/useChatStore';
import { useAdminStore } from './stores/useAdminStore';
import { useCustomerStore } from './stores/useCustomerStore';
import { useWorkspaceStore } from './stores/useWorkspaceStore';
import { useThemeStore } from './stores/useThemeStore';
import { usePlatformStore } from './stores/usePlatformStore';
import { useTabRouter } from './hooks/useTabRouter';
import { useMcpTelemetry } from './hooks/useMcpTelemetry';
import { useAutoUpdater } from './hooks/useAutoUpdater';
import {
  dialectVoiceInstructionFor,
  toChatLanguage,
  htmlLangFor,
  textDirectionFor,
} from './utils/appLanguage';
import { useOsThemeSync } from './hooks/useOsThemeSync';
import { useThemeAutoRotate } from './hooks/useThemeAutoRotate';
import { LiveScreenBackdrop } from './components/theme/LiveScreenBackdrop';
import type { ChatAttachment, UserProject } from './types';
import { useI18n } from './utils/i18n';
import { executeScheduledTaskOnce, loadScheduledTasks } from './services/browserVaultService';
import { getCronMinuteKey, matchesCronAtDate } from './shared/cronMatcher';
import { executeAppDashboardAction } from './components/app/executeAppDashboardAction';
import {
  buildDashboardActionConfirmation,
  planLiveVoiceTurn,
} from './components/app/liveVoiceTurnPlan';
import { AppMaintenanceOverlay, AppSystemBanners } from './components/app/AppSystemBannersAndLock';
import { AppChatWorkspace } from './components/app/AppChatWorkspace';
import { AppSubviewRouter } from './components/app/AppSubviewRouter';
import { AppGlobalModals } from './components/app/AppGlobalModals';
import { prepareGroundedProjectPrompt } from './services/projectService';
import { safeStorage } from './utils/safeStorage';
import { AdminSidebarSlot } from './components/admin/AdminSidebarSlot';

// বাংলা মন্তব্য: SupremeAI Studio রুট অ্যাপ্লিকেশন শেল — লাইভ সিঙ্ক, JARVIS/Voice ব্রিজ, চ্যাট ওয়ার্কস্পেস ও সাব-ভিউ রাউটার সমন্বয় করে।
export default function App() {
  useOsThemeSync();
  useThemeAutoRotate();
  useAutoUpdater();

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title =
        detectPlatform() === 'tauri' ? 'SupremeAI Studio Desktop' : 'SupremeAI Studio';
    }
  }, []);

  useEffect(() => {
    return startUnifiedPlatformSync();
  }, []);

  const { activeTab, setActiveTab } = useTabRouter('chat');

  const {
    authUser,
    impersonatedCustomer,
    isTwoFactorModalOpen,
    isAdminAuthModalOpen,
    setIsTwoFactorModalOpen,
    setIsAdminAuthModalOpen,
    logout,
    exitImpersonation,
  } = useAuthStore();

  const currentRole = useAppPreferencesStore((s) => s.role);
  const setRole = useAppPreferencesStore((s) => s.setRole);

  const {
    sessions,
    activeSessionId,
    activeModel,
    activeRole,
    customInstruction,
    isStreaming,
    streamingContent,
    inferenceError,
    generatingTitleIds,
    isPromptModalOpen,
    selectSession,
    deleteSession,
    renameSession,
    togglePinSession,
    createNewSession,
    branchSession,
    clearCurrentThread,
    exportThread,
    selectModel,
    setCustomInstruction,
    setIsPromptModalOpen,
    sendMessage,
    appendVoiceTurn,
    stopStreaming,
    pendingTaskApproval,
    approvePendingTask,
    dismissPendingTask,
    clearPendingTaskApproval,
  } = useChatStore();

  const [pendingClarification, setPendingClarification] = useState<PendingClarification | null>(
    null
  );

  const { fetchMcpServices, fetchAdminSync } = useAdminStore();

  const {
    knowledgeDocs,
    userProjects,
    userSettings,
    fetchApiKeys,
    fetchWebhooks,
    fetchKnowledgeDocs,
    fetchTeamMembers,
    fetchInvoices,
    fetchProjects,
    recordTokenUsage,
  } = useCustomerStore();

  const {
    config: platformConfig,
    dismissedBannerMessage,
    fetchConfig,
    dismissBanner,
  } = usePlatformStore();

  const { lang: appLanguage, t } = useI18n();
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 900 : true
  );
  // বাংলা মন্তব্য (#512): desktop→mobile resize/orientation-এ drawer বন্ধ (fresh mobile আগেই বন্ধ)।
  const closeSidebarOnMobile = useCallback(() => setSidebarOpen(false), []);
  useCloseOnMobileBreakpoint(closeSidebarOnMobile);
  const [isLiveVoiceOpen, setIsLiveVoiceOpen] = useState(false);
  const [jarvisEnabled, setJarvisEnabled] = useState(() => isJarvisModeEnabled());
  useEffect(() => subscribeJarvisMode(setJarvisEnabled), []);

  // বাংলা মন্তব্য (root-fix): আগে লাইভ-ভয়েস (3D avatar) সেশনে ডায়ালেক্ট পাঠানোই হতো না —
  // ভয়েস তাই সবসময় প্রমিত বাংলায় পড়ত। এখন রেজিস্ট্রি থেকে ভয়েস-ডেলিভারি নির্দেশ যুক্ত।
  const liveVoiceSystemInstruction =
    (customInstruction.trim() ||
      userSettings.customInstructions?.trim() ||
      activeRole.systemInstruction) + dialectVoiceInstructionFor(appLanguage);

  const liveTurnCommittedHandlerRef = useRef<
    (
      userText: string,
      assistantText: string,
      voice: string,
      meta?: { fromTeardown?: boolean }
    ) => void
  >(() => {});

  const liveVoice = useLiveVoiceSession({
    systemInstruction: liveVoiceSystemInstruction,
    language: appLanguage,
    onTurnCommitted: (userText, assistantText, voice, meta) => {
      liveTurnCommittedHandlerRef.current(userText, assistantText, voice, meta);
    },
  });

  const handleToggleJarvis = (forceNext?: boolean) => {
    const transition =
      typeof forceNext === 'boolean'
        ? {
            nextJarvisEnabled: forceNext,
            nextLiveVoiceOpen: forceNext,
            action: (forceNext ? 'enable' : 'disable') as 'enable' | 'disable',
          }
        : computeJarvisToggleState(isJarvisModeEnabled() || jarvisEnabled, isLiveVoiceOpen);

    if (transition.action === 'disable') {
      jarvisService.setEnabled(false, { announce: false });
      liveVoice.disconnect();
      setIsLiveVoiceOpen(false);
      setJarvisEnabled(false);
      return;
    }

    jarvisService.setEnabled(true, { announce: false });
    setJarvisEnabled(true);
    setIsLiveVoiceOpen(true);
  };

  const toggleJarvisRef = useRef<() => void>(() => {});
  toggleJarvisRef.current = () => handleToggleJarvis();

  useEffect(() => {
    const onJarvisShortcut = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.altKey && (e.key === 'j' || e.key === 'J')) {
        e.preventDefault();
        toggleJarvisRef.current();
      }
    };
    window.addEventListener('keydown', onJarvisShortcut);
    return () => window.removeEventListener('keydown', onJarvisShortcut);
  }, []);

  useEffect(() => {
    if (isLiveVoiceOpen) void liveVoice.connect();
    else liveVoice.disconnect();
  }, [isLiveVoiceOpen, appLanguage]);

  const [authModal, setAuthModal] = useState<{ open: boolean; reason?: string }>({ open: false });
  const [isSurveyForceOpen, setIsSurveyForceOpen] = useState(false);

  const {
    isDockOpen,
    isSharedArtifactView,
    previewCode,
    projectFiles,
    openSharedArtifact,
    toggleDock,
    setDockOpen,
    setActiveDockTab,
  } = useWorkspaceStore();
  const hasGeneratedWorkspace = previewCode.trim().length > 0 || projectFiles.length > 0;
  const isGuest = !authUser;
  const memoryAccountKey = authUser?.email || '';

  useEffect(() => {
    if (!memoryAccountKey) {
      clearSavedMemoriesCache();
      return;
    }
    void userMemoryService.list().catch(() => undefined);
  }, [memoryAccountKey]);

  const isAuthorizedAdmin = Boolean(
    authUser && (authUser.isAdminEligible || isAuthorizedAdminEmail(authUser.email))
  );
  const effectiveRole: 'admin' | 'user' =
    isAuthorizedAdmin && currentRole === 'admin' ? 'admin' : 'user';
  const isProjectAdmin = isAuthorizedAdmin && effectiveRole === 'admin';
  // বাংলা মন্তব্য: admin scope-এ নিজস্ব Admin Shell sidebar (Studio নয়) — একই শর্ত AppSubviewRouter ব্যবহার করে।
  const isAdminScope = isProjectAdmin && ADMIN_ONLY_TABS.has(activeTab);

  const openAuthModal = (reason?: string) => setAuthModal({ open: true, reason });

  const handleSignOut = () => {
    logout();
    setDockOpen(false);
    setActiveTab('chat', true);
    setAuthModal({ open: true });
  };

  const hitl = useHitlApproval();
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const darkMode = resolvedScheme === 'dark';

  const contentLayout = userSettings.contentLayout || 'fluid';
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.workspaceLayout = contentLayout;
      document.documentElement.lang = htmlLangFor(appLanguage);
      document.documentElement.dir = textDirectionFor(appLanguage);
    }
  }, [contentLayout, appLanguage]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const artifactToken = params.get('artifact');
    if (!artifactToken) return;
    const decoded = decodeArtifactSharePayload(artifactToken);
    if (!decoded) return;
    openSharedArtifact(decoded.code, decoded.lang, decoded.title);
    toast.success(t.wsPublishShareTitle, t.wsSharedArtifactLoaded);
    try {
      params.delete('artifact');
      const remaining = params.toString();
      const nextUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    } catch {
      // Ignore history errors in restricted sandboxes
    }
  }, []);

  // বাংলা মন্তব্য: VS Code VSIX থেকে Sign In ক্লিক করলে ফ্রন্টএন্ডে লগইন মোডাল খোলা হয় এবং সাইন-ইন শেষে স্বয়ংক্রিয়ভাবে VSIX-এ কলব্যাক পাঠায়
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('ide') !== 'vscode') return;

    if (!authUser) {
      setAuthModal({ open: true, reason: 'VS Code Extension Sign-In' });
      return;
    }

    let token: string;
    try {
      token = (safeStorage.getItem('supremeai_access_token') || '').trim();
      if (!token) {
        const rawUser = safeStorage.getItem('supremeai_auth_user');
        const parsed = rawUser ? (JSON.parse(rawUser) as { token?: unknown }) : null;
        token = typeof parsed?.token === 'string' ? parsed.token.trim() : '';
      }
    } catch {
      token = '';
    }
    if (!token || token.startsWith('tok_guest_') || token.startsWith('sk-supreme-guest')) {
      return;
    }

    try {
      params.delete('ide');
      const remaining = params.toString();
      const nextUrl = `${window.location.pathname}${remaining ? `?${remaining}` : ''}${window.location.hash}`;
      window.history.replaceState({}, '', nextUrl);
    } catch {
      // Ignore history errors
    }

    toast.success(
      'VS Code Connected',
      'Redirecting session back to SupremeAI VS Code Extension...'
    );
    const callbackHref = `vscode://supremeai.supremeai-vscode/auth-callback?token=${encodeURIComponent(token)}`;
    window.location.assign(callbackHref);
  }, [authUser]);

  useEffect(() => {
    if (userSettings.customInstructions && !customInstruction) {
      setCustomInstruction(userSettings.customInstructions);
    }
  }, [userSettings.customInstructions, customInstruction, setCustomInstruction]);

  useEffect(() => {
    void fetchConfig();
    void fetchMcpServices();
  }, [fetchConfig, fetchMcpServices]);

  useEffect(() => {
    if (!authUser) return;
    void fetchApiKeys();
    void fetchWebhooks();
    void fetchKnowledgeDocs();
    void fetchTeamMembers();
    void fetchInvoices();
    void fetchProjects();
  }, [
    authUser,
    fetchApiKeys,
    fetchWebhooks,
    fetchKnowledgeDocs,
    fetchTeamMembers,
    fetchInvoices,
    fetchProjects,
  ]);

  useEffect(() => {
    if (isProjectAdmin && ADMIN_ONLY_TABS.has(activeTab)) {
      void fetchAdminSync();
    }
  }, [isProjectAdmin, activeTab, fetchAdminSync]);

  const prevRoleRef = useRef(effectiveRole);
  useEffect(() => {
    if (prevRoleRef.current !== effectiveRole) {
      if (effectiveRole !== 'admin' && ADMIN_ONLY_TABS.has(activeTab)) {
        setActiveTab('chat');
      } else if (
        effectiveRole === 'admin' &&
        prevRoleRef.current === 'user' &&
        (activeTab === 'chat' || activeTab === 'user-settings')
      ) {
        setActiveTab('admin-overview');
      }
      prevRoleRef.current = effectiveRole;
    }
  }, [effectiveRole, activeTab, setActiveTab]);

  useEffect(() => {
    const isAllowedAdmin = Boolean(
      authUser && (authUser.isAdminEligible || isAuthorizedAdminEmail(authUser.email))
    );
    if (!isAllowedAdmin) {
      if (effectiveRole === 'admin' || currentRole === 'admin') setRole('user');
      if (ADMIN_ONLY_TABS.has(activeTab)) setActiveTab('chat');
    }
  }, [authUser, effectiveRole, currentRole, activeTab, setActiveTab, setRole]);

  useEffect(() => {
    if (!isRoutableTab(activeTab)) {
      setActiveTab('chat', true);
      return;
    }
    if (isGuest) {
      if (isDockOpen && !isSharedArtifactView && !hasGeneratedWorkspace) setDockOpen(false);
      if (activeTab !== 'chat') {
        const label = SUBVIEW_TITLES[activeTab] || 'Workspace Features';
        setActiveTab('chat', true);
        setAuthModal({ open: true, reason: label });
      }
    }
  }, [
    isGuest,
    isSharedArtifactView,
    hasGeneratedWorkspace,
    effectiveRole,
    isDockOpen,
    setDockOpen,
    activeTab,
    setActiveTab,
  ]);

  useEffect(() => {
    const handleOpenScheduleTab = () => {
      if (isGuest) {
        openAuthModal(t.wsScheduleTabTitle);
        return;
      }
      setActiveTab('chat');
      setActiveDockTab('schedule');
      setDockOpen(true);
    };
    window.addEventListener('supremeai-open-schedule-tab', handleOpenScheduleTab);
    return () => window.removeEventListener('supremeai-open-schedule-tab', handleOpenScheduleTab);
  }, [isGuest, setActiveTab, setActiveDockTab, setDockOpen, t.wsScheduleTabTitle]);

  const lastCronMinuteByTaskRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    if (isGuest) return;
    const tickSchedules = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = new Date();
      const minuteKey = getCronMinuteKey(now);
      const tasks = loadScheduledTasks();
      for (const task of tasks) {
        if (!task.enabled || !task.cronExpression) continue;
        if (lastCronMinuteByTaskRef.current.get(task.id) === minuteKey) continue;
        if (matchesCronAtDate(task.cronExpression, now)) {
          lastCronMinuteByTaskRef.current.set(task.id, minuteKey);
          void executeScheduledTaskOnce(task).then((res) => {
            window.dispatchEvent(new CustomEvent('supremeai-schedules-updated'));
            toast.info(t.wsScheduleRunHistoryToast, `${task.title}: ${res.summary}`);
          });
        }
      }
    };
    const timer = window.setInterval(tickSchedules, 30000);
    return () => window.clearInterval(timer);
  }, [isGuest, t.wsScheduleRunHistoryToast]);

  const handleSelectTab = (tab: string) => {
    if (!isRoutableTab(tab)) {
      setActiveTab('chat');
      return;
    }
    if (isGuest && tab !== 'chat') {
      openAuthModal(SUBVIEW_TITLES[tab] || 'Settings & Workspace Features');
      if (typeof window !== 'undefined' && window.innerWidth < 768) setSidebarOpen(false);
      return;
    }
    setActiveTab(tab);
    if (typeof window !== 'undefined' && window.innerWidth < 768) setSidebarOpen(false);
  };

  useMcpTelemetry(currentRole === 'admin');

  const currentSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];
  const prevSessionMsgRef = useRef<{ sessionId: string; count: number }>({
    sessionId: currentSession?.id || '',
    count: currentSession?.messages?.length || 0,
  });
  const wasStreamingRef = useRef(isStreaming);

  useEffect(() => {
    const sid = currentSession?.id || '';
    const count = currentSession?.messages?.length || 0;
    const prev = prevSessionMsgRef.current;
    if (
      (sid === prev.sessionId && count > prev.count) ||
      (!wasStreamingRef.current && isStreaming)
    ) {
      setSidebarOpen(false);
    }
    prevSessionMsgRef.current = { sessionId: sid, count };
    wasStreamingRef.current = isStreaming;
  }, [currentSession?.id, currentSession?.messages?.length, isStreaming]);

  const wasDockOpenRef = useRef(isDockOpen);
  useEffect(() => {
    if (!wasDockOpenRef.current && isDockOpen && window.innerWidth < 1200) {
      setSidebarOpen(false);
    }
    wasDockOpenRef.current = isDockOpen;
  }, [isDockOpen]);

  const launchProjectSession = (mode: 'chat' | 'review', project: UserProject) => {
    createNewSession();
    setActiveTab('chat');
    setSidebarOpen(false);
    void prepareGroundedProjectPrompt(mode, project).then((prompt) =>
      sendMessage(prompt, undefined, knowledgeDocs)
    );
  };
  const handleChatWithProject = (p: UserProject) => launchProjectSession('chat', p);
  const handleTriggerCodeReview = (p: UserProject) => launchProjectSession('review', p);

  const executeDashboardAction = (
    action: DashboardActionType,
    lang: 'en' | 'bn' | 'banglish',
    payload?: string
  ): boolean =>
    executeAppDashboardAction(action, lang, payload, {
      effectiveRole,
      createNewSession,
      setActiveTab: (tab) => setActiveTab(tab),
      handleSelectTab,
      setDockOpen,
      setSidebarOpen,
      handleToggleJarvis,
    });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          action?: DashboardActionType;
          language?: 'en' | 'bn' | 'banglish';
          payload?: string;
        }>
      )?.detail;
      if (detail?.action) {
        executeDashboardAction(detail.action, detail.language || 'en', detail.payload);
      }
    };
    window.addEventListener('supremeai-dashboard-action', handler);
    return () => window.removeEventListener('supremeai-dashboard-action', handler);
  });

  const handleSendMessageWrapper = async (
    text: string,
    attachment?: ChatAttachment,
    attachments?: ChatAttachment[],
    skipClarification = false,
    fromVoiceCommand = false,
    deepResearchOverride?: boolean,
    precomputedIntent?: IntentOrchestrationResult
  ) => {
    setPendingClarification(null);
    const trimmed = text.trim();
    const attCount = attachments?.length || (attachment ? 1 : 0);
    recordTokenUsage(Math.ceil(trimmed.length / 4) + attCount * 258);

    const intent =
      precomputedIntent ??
      (trimmed
        ? await orchestrateUserIntent({
            promptText: trimmed,
            attachment: attachments?.[0] || attachment,
            knowledgeDocs,
            recentMessages: currentSession?.messages || [],
            isAdmin: effectiveRole === 'admin',
            skipClarification: skipClarification || isLiveVoiceOpen,
            // বাংলা মন্তব্য: JARVIS/লাইভ ভয়েস থেকে আসা অনুরোধ → সার্ভারে একই ভয়েস-cleaner ও
            // intent-হিন্ট; ডায়ালেক্ট কোড (bn-ctg…) STT/ইনটেন্ট ভাষা-হিন্টে নরমালাইজ হয়।
            voice: fromVoiceCommand || isLiveVoiceOpen,
            language: appLanguage,
          })
        : undefined);

    if (intent && intent.dashboardAction !== 'none') {
      if (
        executeDashboardAction(
          intent.dashboardAction,
          intent.inferredLanguage,
          intent.actionPayload
        )
      ) {
        return;
      }
    }

    setSidebarOpen(false);

    if (
      intent?.needsClarification &&
      intent.clarificationQuestion &&
      intent.clarificationOptions &&
      intent.clarificationOptions.length >= 2
    ) {
      setPendingClarification({
        id: `clarify_${Date.now()}`,
        originalPrompt: trimmed,
        question: intent.clarificationQuestion,
        options: intent.clarificationOptions,
        language: intent.inferredLanguage,
        attachment,
        attachments,
      });
      return;
    }

    const speakLatestAssistantReply = () => {
      const updatedSession = useChatStore.getState().sessions.find((s) => s.id === activeSessionId);
      const lastMsg = updatedSession?.messages?.[updatedSession.messages.length - 1];
      if (lastMsg?.role === 'assistant' && lastMsg.content) {
        void liveVoice.speakFallbackText(lastMsg.content);
      }
    };

    if ((isLiveVoiceOpen || jarvisEnabled) && attCount === 0 && trimmed) {
      const looksLikeTask =
        fromVoiceCommand ||
        shouldRouteToAutonomousAgent({
          promptText: trimmed,
          intent,
          hasAttachments: false,
          deepResearch: Boolean(intent?.enableDeepResearch),
          workspaceFileCount: useWorkspaceStore.getState().projectFiles.length,
        }) ||
        (intent !== undefined && intent.primaryGoal !== 'chat');

      if ((jarvisEnabled || fromVoiceCommand) && looksLikeTask) {
        await sendMessage(trimmed, undefined, knowledgeDocs, undefined, undefined, intent);
        speakLatestAssistantReply();
        return;
      }
      if (isLiveVoiceOpen && !fromVoiceCommand) {
        appendVoiceTurn(trimmed, '');
        if (liveVoice.sendTextPrompt(trimmed, { recordUserTranscript: false })) return;
      }
      await sendMessage(trimmed, undefined, knowledgeDocs, undefined, undefined, intent);
      speakLatestAssistantReply();
      return;
    }

    await sendMessage(text, attachment, knowledgeDocs, deepResearchOverride, attachments, intent);
    if (isLiveVoiceOpen) speakLatestAssistantReply();
  };

  liveTurnCommittedHandlerRef.current = async (userText, assistantText, _voice, meta) => {
    // বাংলা মন্তব্য (root-fix): সিদ্ধান্ত-লজিক এখন `planLiveVoiceTurn`-এ (pure, tested) —
    // App.tsx কেবল executor। এতে App.tsx-এর লাইন-বাজেট অটুট থাকে এবং নতুন ভয়েস-ইনটেন্ট
    // (পেজ-কন্ট্রোল সহ) সেখানে যোগ করলেই হয়।
    const plan = planLiveVoiceTurn({
      userText,
      assistantText,
      fromTeardown: meta?.fromTeardown,
      classification: await classifySpokenJarvisCommand({
        transcript: userText,
        isAdmin: effectiveRole === 'admin',
        workspaceFileCount: useWorkspaceStore.getState().projectFiles.length,
        knowledgeDocs,
      }),
    });

    switch (plan.kind) {
      case 'ignore':
        return;
      case 'append':
        appendVoiceTurn(plan.user, plan.assistant);
        return;
      case 'disable_jarvis':
        liveVoice.interruptPlayback();
        handleToggleJarvis(false);
        return;
      case 'dashboard_action': {
        liveVoice.interruptPlayback();
        const handled = executeDashboardAction(plan.action, plan.language, plan.payload);
        const confirmMsg = buildDashboardActionConfirmation({
          action: plan.action,
          handled,
          language: plan.language,
        });
        appendVoiceTurn(plan.cleanedTranscript, confirmMsg);
        void liveVoice.speakFallbackText(confirmMsg);
        return;
      }
      case 'speech_control': {
        // বাংলা মন্তব্য: "একটু আস্তে বলো" টাস্ক নয় — চ্যাট/মডেল খরচ ছাড়া শুধু voice delivery বদলায়।
        const confirmation = liveVoice.applySpeechControl(plan.control);
        if (confirmation) void liveVoice.speakFallbackText(confirmation);
        appendVoiceTurn(plan.cleanedTranscript, confirmation || '');
        return;
      }
      case 'autonomous_task':
        liveVoice.interruptPlayback();
        jarvisService.notifyTaskAccepted(toChatLanguage(plan.language));
        void handleSendMessageWrapper(
          plan.cleanedTranscript,
          undefined,
          undefined,
          true,
          true,
          undefined,
          plan.intent
        );
        return;
    }
  };

  const handleSelectClarificationOption = (option: string) => {
    if (!pendingClarification) return;
    const refinedPrompt = `${pendingClarification.originalPrompt} — ${option}`;
    const { attachment, attachments } = pendingClarification;
    setPendingClarification(null);
    void handleSendMessageWrapper(refinedPrompt, attachment, attachments, true);
  };

  const handleSkipClarification = () => {
    if (!pendingClarification) return;
    const { originalPrompt, attachment, attachments } = pendingClarification;
    setPendingClarification(null);
    void handleSendMessageWrapper(originalPrompt, attachment, attachments, true);
  };

  const isChatEmpty = (currentSession?.messages?.length || 0) === 0 && !isStreaming;
  const totalUserMessages = sessions.reduce(
    (sum, s) => sum + (s.messages?.filter((m) => m.role === 'user').length || 0),
    0
  );
  const showAnnouncement =
    platformConfig.announcementBanner.active &&
    platformConfig.announcementBanner.message.trim().length > 0 &&
    dismissedBannerMessage !== platformConfig.announcementBanner.message;
  const isMaintenanceBlocked = platformConfig.maintenanceMode && effectiveRole !== 'admin';

  return (
    <ErrorBoundary>
      <div
        className={`theme-crossfade flex flex-col h-full w-full text-slate-900 dark:text-slate-100 font-sans antialiased overflow-hidden relative ${
          currentRole === 'admin' ? 'cyber-scanline' : ''
        }`}
      >
        <LiveScreenBackdrop isEmpty={isChatEmpty} isChatView={activeTab === 'chat'} />

        <AppSystemBanners
          impersonatedCustomer={impersonatedCustomer}
          onExitImpersonation={() => {
            exitImpersonation();
            setActiveTab('admin-overview');
          }}
          showAnnouncement={showAnnouncement}
          announcementLevel={platformConfig.announcementBanner.level}
          announcementMessage={platformConfig.announcementBanner.message}
          onDismissAnnouncement={dismissBanner}
        />

        <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden relative z-10">
          {isMaintenanceBlocked && (
            <AppMaintenanceOverlay
              maintenanceMessage={platformConfig.maintenanceMessage}
              canReturnToAdmin={Boolean(isAuthorizedAdmin || impersonatedCustomer)}
              isGuest={isGuest}
              onReturnToAdmin={() => {
                if (impersonatedCustomer) {
                  exitImpersonation();
                  setActiveTab('admin-overview');
                } else {
                  setRole('admin');
                }
              }}
              onAuthOrSignOut={() => (isGuest ? openAuthModal('Account Access') : handleSignOut())}
            />
          )}

          {isAdminScope ? (
            <AdminSidebarSlot
              isOpen={sidebarOpen}
              onToggleOpen={() => setSidebarOpen(!sidebarOpen)}
              activeTab={activeTab}
              onSelectTab={handleSelectTab}
            />
          ) : (
            <Sidebar
              sessions={sessions}
              activeSessionId={currentSession?.id || ''}
              onSelectSession={selectSession}
              onDeleteSession={deleteSession}
              onRenameSession={renameSession}
              onTogglePinSession={togglePinSession}
              onNewSession={createNewSession}
              isOpen={sidebarOpen}
              onToggleOpen={() => setSidebarOpen(!sidebarOpen)}
              onSelectTab={handleSelectTab}
              activeTab={activeTab}
              projectsCount={userProjects.length}
              authUser={authUser}
              onSignOut={handleSignOut}
              tokensUsed={userSettings.monthlyTokensUsed}
              tokensLimit={userSettings.monthlyTokensLimit}
              isGuest={isGuest}
              onRequestAuth={openAuthModal}
              generatingTitleIds={generatingTitleIds}
            />
          )}

          {activeTab === 'chat' ? (
            <AppChatWorkspace
              sidebarOpen={sidebarOpen}
              onOpenSidebar={() => setSidebarOpen(true)}
              sessions={sessions}
              currentSession={currentSession}
              activeSessionId={activeSessionId}
              userProjects={userProjects}
              generatingTitleIds={generatingTitleIds}
              onSelectSession={selectSession}
              onNewSession={createNewSession}
              onTogglePinSession={togglePinSession}
              onBranchSession={branchSession}
              onExportThread={exportThread}
              onClearCurrentThread={clearCurrentThread}
              isGuest={isGuest}
              displayUserName={userSettings.name?.trim() || authUser?.name || undefined}
              onOpenAuthModal={openAuthModal}
              isDockOpen={isDockOpen}
              isSharedArtifactView={isSharedArtifactView}
              hasGeneratedWorkspace={hasGeneratedWorkspace}
              onToggleDock={() => toggleDock()}
              isChatEmpty={isChatEmpty}
              activeRole={activeRole}
              activeModel={activeModel}
              onSelectModel={selectModel}
              isStreaming={isStreaming}
              streamingContent={streamingContent}
              inferenceError={inferenceError}
              onStopStreaming={stopStreaming}
              onOpenPromptLibrary={() =>
                isGuest ? openAuthModal('Prompt Library') : setIsPromptModalOpen(true)
              }
              onSendMessageWrapper={handleSendMessageWrapper}
              pendingClarification={pendingClarification}
              onSelectClarificationOption={handleSelectClarificationOption}
              onSkipClarification={handleSkipClarification}
              onCancelClarification={() => setPendingClarification(null)}
              pendingTaskApproval={pendingTaskApproval}
              onApprovePendingTask={approvePendingTask}
              onDismissPendingTask={dismissPendingTask}
              onClearPendingTaskApproval={clearPendingTaskApproval}
              isLiveVoiceOpen={isLiveVoiceOpen}
              jarvisEnabled={jarvisEnabled}
              onToggleJarvis={handleToggleJarvis}
              liveVoice={liveVoice}
            />
          ) : (
            <AppSubviewRouter
              activeTab={activeTab}
              onSetActiveTab={(tab) => setActiveTab(tab)}
              onSelectTab={handleSelectTab}
              sidebarOpen={sidebarOpen}
              onOpenSidebar={() => setSidebarOpen(true)}
              effectiveRole={effectiveRole}
              isProjectAdmin={isProjectAdmin}
              isAuthorizedAdmin={isAuthorizedAdmin}
              isGuest={isGuest}
              darkMode={darkMode}
              onChatWithProject={handleChatWithProject}
              onTriggerCodeReview={handleTriggerCodeReview}
              onOpenFeedbackSurvey={() => setIsSurveyForceOpen(true)}
              onOpenLiveVoiceFromSettings={() => {
                setActiveTab('chat');
                handleToggleJarvis(true);
              }}
              onPreviewVoice={(sampleText) => liveVoice.speakFallbackText(sampleText || '')}
            />
          )}
        </div>

        <AppGlobalModals
          isAdminAuthModalOpen={isAdminAuthModalOpen}
          onCloseAdminAuthModal={() => setIsAdminAuthModalOpen(false)}
          isTwoFactorModalOpen={isTwoFactorModalOpen}
          onCloseTwoFactorModal={() => setIsTwoFactorModalOpen(false)}
          isAuthorizedAdmin={isAuthorizedAdmin}
          isProjectAdmin={isProjectAdmin}
          effectiveRole={effectiveRole}
          userEmail={authUser?.email || ''}
          onGrantAdminSession={() => {
            setRole('admin');
            setActiveTab('admin-overview');
          }}
          hitl={hitl}
          isPromptModalOpen={isPromptModalOpen}
          onClosePromptModal={() => setIsPromptModalOpen(false)}
          onSelectPromptTemplate={(text) => void handleSendMessageWrapper(text)}
          isGuest={isGuest}
          authModal={authModal}
          onCloseAuthModal={() => setAuthModal({ open: false })}
          onLoginSuccess={(user) => {
            setAuthModal({ open: false });
            // বাংলা মন্তব্য (#585 E2E): ইনলাইন সাইন-ইনের মতো ডায়ালগেও অ্যাডমিন কনসোলে নামে
            const admin = user.isAdminEligible || isAuthorizedAdminEmail(user.email);
            setActiveTab(admin ? 'admin-overview' : 'chat');
          }}
          darkMode={darkMode}
          totalUserMessages={totalUserMessages}
          isSurveyForceOpen={isSurveyForceOpen}
          onCloseSurveyForceOpen={() => setIsSurveyForceOpen(false)}
          onSelectTab={handleSelectTab}
        />
      </div>
    </ErrorBoundary>
  );
}
