import React, { Suspense, useEffect, useState } from 'react';
import {
  ChevronRight,
  Download,
  GitFork,
  LogIn,
  MoreVertical,
  PanelLeft,
  PanelRight,
  Pin,
  Search,
  Share2,
  Trash2,
} from 'lucide-react';
import { ChatThread } from '../ChatThread';
import { ChatContextChip } from '../chat/ChatContextChip';
import { ChatEmptyState } from '../chat/ChatEmptyState';
import { ChatInput } from '../ChatInput';
import { GuestOnboardingCard } from '../chat/GuestOnboardingCard';
import { IntentClarificationCard } from '../chat/IntentClarificationCard';
import { SessionTaskApproval } from '../chat/SessionTaskApproval';
import { WorkspaceTipBar, type WorkspaceTipItem } from '../chat/WorkspaceTipsAndSurvey';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { shareService } from '../../services/shareService';
import type { PendingClarification } from '../../services/intentOrchestrator';
import { toast } from '../../stores/useToastStore';
import type { useChatStore } from '../../stores/useChatStore';
import { useI18n } from '../../utils/i18n';
import { safeStorage } from '../../utils/safeStorage';
import type { useLiveVoiceSession } from '../../hooks/useLiveVoiceSession';
import type { ChatAttachment, ChatSession, UserProject } from '../../types';

type ChatStoreState = ReturnType<typeof useChatStore.getState>;

// বাংলা মন্তব্য: মূল স্টুডিও চ্যাট ওয়ার্কস্পেস (টপ চ্যাট কন্ট্রোল, ৩-ডট মেনু, খালি ও সক্রিয় চ্যাট থ্রেড, LiveVoice এবং WorkspaceDock)।

const LiveVoicePanel = React.lazy(() =>
  import('../chat/LiveVoicePanel').then((m) => ({ default: m.LiveVoicePanel }))
);
const ChatBreadcrumb = React.lazy(() =>
  import('../chat/ChatBreadcrumb').then((m) => ({ default: m.ChatBreadcrumb }))
);
const MorningBriefingCard = React.lazy(() =>
  import('../chat/MorningBriefingCard').then((m) => ({ default: m.MorningBriefingCard }))
);
const WorkspaceDock = React.lazy(() =>
  import('../workspace/WorkspaceDock').then((m) => ({ default: m.WorkspaceDock }))
);

interface AppChatWorkspaceProps {
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  sessions: ChatSession[];
  currentSession: ChatSession | undefined;
  activeSessionId: string;
  userProjects: UserProject[];
  generatingTitleIds: string[];
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  onTogglePinSession: (id: string) => void;
  onBranchSession: (id: string) => void;
  onExportThread: (format: 'markdown' | 'text' | 'json') => void;
  onClearCurrentThread: () => void;
  isGuest: boolean;
  displayUserName?: string;
  onOpenAuthModal: (reason?: string) => void;
  isDockOpen: boolean;
  isSharedArtifactView: boolean;
  hasGeneratedWorkspace: boolean;
  onToggleDock: () => void;
  isChatEmpty: boolean;
  activeRole: ChatStoreState['activeRole'];
  activeModel: ChatStoreState['activeModel'];
  onSelectModel: ChatStoreState['selectModel'];
  isStreaming: boolean;
  streamingContent: string;
  inferenceError: string | null;
  onStopStreaming: () => void;
  onOpenPromptLibrary: () => void;
  onSendMessageWrapper: (
    text: string,
    attachment?: ChatAttachment,
    attachments?: ChatAttachment[],
    skipClarification?: boolean,
    fromVoiceCommand?: boolean,
    deepResearchOverride?: boolean
  ) => Promise<void>;
  pendingClarification: PendingClarification | null;
  onSelectClarificationOption: (option: string) => void;
  onSkipClarification: () => void;
  onCancelClarification: () => void;
  pendingTaskApproval: ChatStoreState['pendingTaskApproval'];
  onApprovePendingTask: () => Promise<void>;
  onDismissPendingTask: () => void;
  onClearPendingTaskApproval: () => void;
  isLiveVoiceOpen: boolean;
  jarvisEnabled: boolean;
  onToggleJarvis: (forceNext?: boolean) => void;
  liveVoice: ReturnType<typeof useLiveVoiceSession>;
}

export const AppChatWorkspace: React.FC<AppChatWorkspaceProps> = ({
  sidebarOpen,
  onOpenSidebar,
  sessions,
  currentSession,
  activeSessionId,
  userProjects,
  generatingTitleIds,
  onSelectSession,
  onNewSession,
  onTogglePinSession,
  onBranchSession,
  onExportThread,
  onClearCurrentThread,
  isGuest,
  displayUserName,
  onOpenAuthModal,
  isDockOpen,
  isSharedArtifactView,
  hasGeneratedWorkspace,
  onToggleDock,
  isChatEmpty,
  activeRole,
  activeModel,
  onSelectModel,
  isStreaming,
  streamingContent,
  inferenceError,
  onStopStreaming,
  onOpenPromptLibrary,
  onSendMessageWrapper,
  pendingClarification,
  onSelectClarificationOption,
  onSkipClarification,
  onCancelClarification,
  pendingTaskApproval,
  onApprovePendingTask,
  onDismissPendingTask,
  onClearPendingTaskApproval,
  isLiveVoiceOpen,
  jarvisEnabled,
  onToggleJarvis,
  liveVoice,
}) => {
  const { t, lang: appLang } = useI18n();

  // Feature tip bar (replaces the quick-start cards under the composer):
  // rotating feature-discovery tips with Skip / Learn more. Mute is
  // persisted so the bar stays gone once dismissed for good.
  const [tipsMuted, setTipsMuted] = useState(
    () => safeStorage.getItem('supremeai_feature_tips_muted_v1') === '1'
  );
  const handleMuteTips = () => {
    setTipsMuted(true);
    try {
      safeStorage.setItem('supremeai_feature_tips_muted_v1', '1');
    } catch {
      // Storage unavailable — the session-only mute above still applies.
    }
  };
  const insertTipPrompt = (text: string) => {
    window.dispatchEvent(
      new CustomEvent('supremeai-insert-chat-prompt', { detail: { text, focus: true } })
    );
  };
  const dispatchTipDashboardAction = (action: string) => {
    const lang = appLang.startsWith('bn') ? 'bn' : appLang === 'banglish' ? 'banglish' : 'en';
    window.dispatchEvent(
      new CustomEvent('supremeai-dashboard-action', { detail: { action, language: lang } })
    );
  };
  const handleTipAction = (actionType: WorkspaceTipItem['actionType'], prompt?: string) => {
    switch (actionType) {
      case 'try-voice':
        onToggleJarvis();
        break;
      case 'open-recipes':
        onOpenPromptLibrary();
        break;
      case 'open-settings':
        dispatchTipDashboardAction('open_settings');
        break;
      case 'open-knowledge':
        dispatchTipDashboardAction('open_knowledge');
        break;
      case 'open-video-studio':
        dispatchTipDashboardAction('open_video_studio');
        break;
      case 'open-ai-lab':
        dispatchTipDashboardAction('open_ai_lab');
        break;
      case 'open-schedule':
        window.dispatchEvent(new CustomEvent('supremeai-open-schedule-tab'));
        break;
      case 'prefill-research':
        insertTipPrompt(t.starterResearchPrompt);
        break;
      case 'insert-prompt':
        if (prompt) insertTipPrompt(prompt);
        break;
    }
  };
  const [showChatMenu, setShowChatMenu] = useState(false);
  const [showExportSubmenu, setShowExportSubmenu] = useState(false);
  const [isChatSearchOpen, setIsChatSearchOpen] = useState(false);

  useEffect(() => {
    setIsChatSearchOpen(false);
    setShowChatMenu(false);
    setShowExportSubmenu(false);
  }, [activeSessionId]);

  // বাংলা মন্তব্য: Chat options menu খোলা থাকলে Escape দিয়ে বন্ধ (backdrop-click-এর বিকল্প)।
  useEffect(() => {
    if (!showChatMenu) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setShowChatMenu(false);
      setShowExportSubmenu(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showChatMenu]);

  const hasMessages = (currentSession?.messages?.length || 0) > 0;

  const sharedChatInputProps: React.ComponentProps<typeof ChatInput> = {
    onSendMessage: (txt, att, atts, deepResearch) =>
      void onSendMessageWrapper(txt, att, atts, false, false, deepResearch),
    onStopStreaming,
    isStreaming,
    activeModel,
    onSelectModel,
    onOpenPromptLibrary,
    onOpenLiveVoice: () => onToggleJarvis(),
    isLiveVoiceOpen,
    voiceStatus: liveVoice.status,
    jarvisEnabled,
    onToggleJarvis: () => onToggleJarvis(),
  };

  const renderPendingComposerCards = (wrapperClassName: string) => (
    <>
      {pendingClarification && (
        <div className={wrapperClassName}>
          <IntentClarificationCard
            key={pendingClarification.id}
            clarification={pendingClarification}
            onSelectOption={onSelectClarificationOption}
            onSkip={onSkipClarification}
            onCancel={onCancelClarification}
          />
        </div>
      )}
      {pendingTaskApproval && (
        <div className={wrapperClassName}>
          <SessionTaskApproval
            approval={pendingTaskApproval}
            activeSessionId={activeSessionId}
            sourceSessionExists={sessions.some(
              (session) => session.id === pendingTaskApproval.sessionId
            )}
            onSelectSession={onSelectSession}
            onApprove={() => void onApprovePendingTask()}
            onSkip={onDismissPendingTask}
            onCancel={onClearPendingTaskApproval}
          />
        </div>
      )}
    </>
  );

  return (
    <>
      {!sidebarOpen && (
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label="Expand sidebar"
          title="Expand sidebar"
          className="absolute top-3.5 left-3.5 z-30 p-2 rounded-xl bg-white/85 dark:bg-slate-900/85 backdrop-blur-md border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white shadow-xs transition-colors cursor-pointer"
        >
          <PanelLeft className="w-4 h-4" />
        </button>
      )}

      <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden relative">
        <main className="@container/chat flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden relative bg-transparent">
          <div
            className={`relative z-20 px-3 sm:px-4 pt-3 flex items-center justify-between gap-2 flex-wrap pointer-events-none shrink-0 ${
              !sidebarOpen ? 'pl-14' : ''
            }`}
          >
            {currentSession?.parentSessionId || currentSession?.projectId ? (
              <div className="pointer-events-auto min-w-0">
                <Suspense fallback={null}>
                  <ChatBreadcrumb
                    sessions={sessions}
                    currentSession={currentSession}
                    projects={userProjects}
                    generatingTitleIds={generatingTitleIds}
                    onSelectSession={onSelectSession}
                    onOpenHistory={onOpenSidebar}
                    onNewSession={onNewSession}
                  />
                </Suspense>
              </div>
            ) : (
              hasMessages && (
                <div className="pointer-events-auto min-w-0 flex-1 basis-0">
                  <ChatContextChip
                    title={currentSession?.title}
                    activeModel={activeModel}
                    isGeneratingTitle={
                      !!currentSession?.id && generatingTitleIds.includes(currentSession.id)
                    }
                  />
                </div>
              )
            )}

            <div className="pointer-events-auto flex items-center gap-1.5 flex-wrap justify-end shrink-0 ml-auto">
              <PWAInstallButton />
              {/* বাংলা মন্তব্য (#512): sidebar খোলা থাকলে তার footer-ই একমাত্র primary login CTA। */}
              {isGuest && !sidebarOpen && (
                <button
                  type="button"
                  onClick={() => onOpenAuthModal('Settings & Full Workspace')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold theme-btn-primary cursor-pointer shadow-xs"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>{t.signInSignUp}</span>
                </button>
              )}

              {(!isGuest || isSharedArtifactView || hasGeneratedWorkspace) && (
                <button
                  type="button"
                  data-testid="focus-dock-toggle-btn"
                  onClick={onToggleDock}
                  aria-label={isDockOpen ? 'Close workspace dock' : 'Open workspace dock'}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium backdrop-blur-md border transition-all cursor-pointer shadow-xs ${
                    isDockOpen
                      ? 'theme-accent-active'
                      : 'bg-white/80 dark:bg-slate-900/80 border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <PanelRight className="w-3.5 h-3.5" />
                  <span>{isDockOpen ? t.closeDock : t.workspaceDock}</span>
                </button>
              )}

              {hasMessages && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setShowChatMenu((prev) => {
                        const next = !prev;
                        if (!next) setShowExportSubmenu(false);
                        return next;
                      });
                    }}
                    aria-label={t.chatActionsMenu}
                    aria-expanded={showChatMenu}
                    title={t.chatActionsMenu}
                    className={`p-2 rounded-xl backdrop-blur-md border transition-colors cursor-pointer shadow-xs ${
                      showChatMenu
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white'
                        : 'bg-white/80 dark:bg-slate-900/80 border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>

                  {showChatMenu && (
                    <>
                      <div
                        className="fixed inset-0 z-30"
                        onClick={() => {
                          setShowChatMenu(false);
                          setShowExportSubmenu(false);
                        }}
                      />
                      <div className="absolute right-0 top-full mt-1.5 w-60 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-2xl shadow-2xl z-40 p-1.5 text-xs space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setIsChatSearchOpen((prev) => !prev);
                            setShowChatMenu(false);
                            setShowExportSubmenu(false);
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-xl flex items-center justify-between transition-colors cursor-pointer ${
                            isChatSearchOpen
                              ? 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 font-medium'
                              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <Search className="w-3.5 h-3.5 text-cyan-500" />
                            <span>{t.searchInChat}</span>
                          </span>
                          {isChatSearchOpen && (
                            <span className="text-[10px] font-mono font-semibold">
                              {t.activeBadge}
                            </span>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            if (isGuest) {
                              setShowChatMenu(false);
                              onOpenAuthModal('Pinned Conversations');
                              return;
                            }
                            if (currentSession?.id) {
                              onTogglePinSession(currentSession.id);
                            }
                            setShowChatMenu(false);
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-xl flex items-center gap-2 transition-colors cursor-pointer ${
                            currentSession?.isPinned
                              ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 font-medium'
                              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <Pin className="w-3.5 h-3.5 text-amber-500" />
                          <span>{currentSession?.isPinned ? t.pinned : t.pin}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            if (currentSession?.id) {
                              onBranchSession(currentSession.id);
                            }
                            setShowChatMenu(false);
                          }}
                          className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-2 transition-colors cursor-pointer"
                        >
                          <GitFork className="w-3.5 h-3.5 text-violet-500" />
                          <span>{t.branch}</span>
                        </button>

                        <button
                          type="button"
                          onClick={async () => {
                            setShowChatMenu(false);
                            if (isGuest) {
                              onOpenAuthModal('Sharing Conversations');
                              return;
                            }
                            if (currentSession?.id) {
                              try {
                                const res = await shareService.generateShareLink(currentSession.id);
                                await navigator.clipboard.writeText(res.share_url);
                                toast.success('Share Link Copied', res.share_url);
                              } catch {
                                toast.error('Share Failed', 'Could not generate share link');
                              }
                            }
                          }}
                          className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-2 transition-colors cursor-pointer"
                        >
                          <Share2 className="w-3.5 h-3.5 text-blue-500" />
                          <span>{t.share}</span>
                        </button>

                        <div>
                          <button
                            type="button"
                            onClick={() => setShowExportSubmenu((prev) => !prev)}
                            className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-between transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <Download className="w-3.5 h-3.5 text-emerald-500" />
                              <span>{t.exportBtn}</span>
                            </span>
                            <ChevronRight
                              className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                                showExportSubmenu ? 'rotate-90' : ''
                              }`}
                            />
                          </button>

                          {showExportSubmenu && (
                            <div className="pl-7 pr-1 py-1 space-y-0.5">
                              {(
                                [
                                  ['markdown', t.exportMarkdown],
                                  ['text', t.exportPlainText],
                                  ['json', t.exportJson],
                                ] as const
                              ).map(([fmt, label]) => (
                                <button
                                  key={fmt}
                                  type="button"
                                  onClick={() => {
                                    onExportThread(fmt);
                                    setShowExportSubmenu(false);
                                    setShowChatMenu(false);
                                  }}
                                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="border-t border-slate-100 dark:border-slate-800 my-1" />

                        <button
                          type="button"
                          onClick={() => {
                            setIsChatSearchOpen(false);
                            setShowChatMenu(false);
                            setShowExportSubmenu(false);
                            onClearCurrentThread();
                          }}
                          className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center gap-2 transition-colors cursor-pointer font-medium"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t.clear}</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {isChatEmpty ? (
            <div className="relative z-10 flex-1 min-h-0 overflow-y-auto chat-scroll-clean px-4 pt-6 pb-3 sm:pb-6 flex flex-col">
              {/*
               * বাংলা মন্তব্য (#512 thumb reach): মোবাইলে hero মাঝখানে, composer নিচে (আগে মাঝখানে ভাসত,
               * নিচে ~200px ফাঁকা)। sm+ এ আগের মতো hero + composer একসাথে কেন্দ্রে।
               */}
              <div
                data-testid="chat-empty-layout"
                className="flex-1 sm:flex-none sm:my-auto w-full flex flex-col items-center"
              >
                <div className="my-auto sm:my-0 w-full flex flex-col items-center chat-hero-legibility">
                  <ChatEmptyState
                    activeRole={activeRole}
                    activeModel={activeModel}
                    userName={isGuest ? 'Guest' : displayUserName}
                  />
                  {!isGuest && (
                    <div className="w-full px-2 mt-3">
                      <Suspense fallback={null}>
                        <MorningBriefingCard visible userName={displayUserName} />
                      </Suspense>
                    </div>
                  )}
                  {isGuest && (
                    <div className="w-full px-2 mt-3">
                      <GuestOnboardingCard
                        visible
                        onTryVoice={() => onToggleJarvis()}
                        onTryCode={() =>
                          window.dispatchEvent(
                            new CustomEvent('supremeai-insert-chat-prompt', {
                              detail: {
                                text: 'Generate a full-stack starter app with authentication, a dashboard and tests.',
                                focus: true,
                              },
                            })
                          )
                        }
                      />
                    </div>
                  )}
                  {renderPendingComposerCards('w-full px-2 mb-3')}
                </div>
                <div data-testid="chat-empty-composer" className="workspace-input-container mt-2">
                  <ChatInput {...sharedChatInputProps} />
                  <WorkspaceTipBar
                    visible={!tipsMuted}
                    onAction={handleTipAction}
                    onMuteTips={handleMuteTips}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="relative z-10 flex-1 min-h-0 flex flex-col overflow-hidden">
              <ChatThread
                messages={currentSession?.messages || []}
                activeRole={activeRole}
                activeModel={activeModel}
                isStreaming={isStreaming}
                streamingContent={streamingContent}
                onSendPrompt={onSendMessageWrapper}
                error={inferenceError}
                userName={displayUserName || (isGuest ? 'Guest' : undefined)}
                onSpeakText={(txt) => liveVoice.speakFallbackText(txt)}
                isSearchOpen={isChatSearchOpen}
                onCloseSearch={() => setIsChatSearchOpen(false)}
              />

              {renderPendingComposerCards('px-3 pb-2')}
              <ChatInput {...sharedChatInputProps} />
            </div>
          )}
        </main>

        {isLiveVoiceOpen && (
          <Suspense fallback={null}>
            <LiveVoicePanel
              isOpen={isLiveVoiceOpen}
              status={liveVoice.status}
              voiceName={liveVoice.voiceName}
              liveModelText={liveVoice.liveModelText}
              levelsRef={liveVoice.levelsRef}
              isMuted={liveVoice.isMuted}
              visionMode={liveVoice.visionMode}
              latestVisionDataUrl={liveVoice.latestVisionDataUrl}
              onToggleMute={liveVoice.toggleMute}
              onToggleVision={liveVoice.toggleVisionShare}
              onClose={() => onToggleJarvis(false)}
            />
          </Suspense>
        )}

        {(!isGuest || isSharedArtifactView || hasGeneratedWorkspace) && (
          <Suspense fallback={null}>
            <WorkspaceDock isGuest={isGuest} />
          </Suspense>
        )}
      </div>
    </>
  );
};
