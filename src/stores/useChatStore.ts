import { createPreferenceActions } from './chatStore/preferences';
import type { ChatState } from './chatStore/types';
import {
  STORAGE_KEY,
  RUN_SETTINGS_STORAGE_KEY,
  persistSessionsSafely,
  loadSavedRunSettings,
} from './chatStore/persistence';
import { create } from 'zustand';
import {
  AgentExecutionStep,
  ChatAttachment,
  ChatMessage,
  ChatRouteMeta,
  ChatSession,
  GroundingSource,
  KnowledgeDoc,
  TokenUsageSummary,
  WorkbenchRunSettings,
} from '../types';
import { SYSTEM_ROLES } from '../data/roles';
import { pickAutoRole } from '../utils/autoRole';
import { buildMcpHeaders, evaluateMcpInvokeBody } from '../utils/mcpHostPolicy';
import { SUPREMEAI_MODELS, normalizeConcreteModelId } from '../data/models';
import { mergeSyncedSessions } from '../sync/realtimeSync';
import { chatService, VisionRequestError } from '../services/chatService';
import { conversationService } from '../services/conversationService';
import { researchService } from '../services/researchService';
import { useAuthStore } from './useAuthStore';
import { useCustomerStore } from './useCustomerStore';
import { usePlatformStore } from './usePlatformStore';
import { toast } from './useToastStore';
import {
  generateHeuristicChatTitle,
  isDefaultSessionTitle,
  requestAutoChatTitle,
} from '../utils/chatTitleGenerator';
import {
  extractStreamingArtifact,
  extractVirtualProject,
  inferLangFromProjectPath,
  pickProjectEntryFile,
} from '../utils/artifactStreamParser';
import { useWorkspaceStore } from './useWorkspaceStore';
import {
  hasSchedulingIntent,
  parseAiScheduleBlocks,
  parseNaturalLanguageSchedule,
  saveScheduledTask,
} from '../services/browserVaultService';
import {
  buildBrowserSystemContext,
  detectBrowserNavigationIntent,
  rewriteBrowserRefusalIfNeeded,
  toBrowserNavigationMetadata,
} from '../utils/chatBrowserIntent';
import { schedulePreferencesPatch } from '../services/userPreferencesSyncBus';
import { parseSmartIntent, resolveAutoModel, resolveThinkingParams } from '../utils/chatAutoIntent';
import {
  buildMemoryContextPrompt,
  detectChatImageIntent,
  type ChatImageIntentMatch,
  loadUserMemory,
  type IntentOrchestrationResult,
  toBrainSemanticIntentHint,
} from '../services/intentOrchestrator';
import { generateChatImage } from '../services/chatImageService';
import { generateLocalPromptSvg } from '../utils/codeToImageRenderer';
import { getTranslation } from '../utils/i18n';
import {
  buildAutoRepairPrompt,
  runSandboxVerificationStep,
  shouldVerifyProjectInAgentLoop,
} from '../utils/chatAgentLoop';
import {
  buildContinuationPrompt,
  clearStreamCheckpoint,
  compactMessagesForContextWindow,
  DEFAULT_CONTEXT_CHAR_BUDGET,
  isContextCompactCommand,
  loadStreamCheckpoint,
  MAX_AUTO_REPAIR_PASSES,
  mergeContinuationContent,
  recoverInterruptedCheckpoint,
  saveStreamCheckpoint,
  STREAM_CHECKPOINT_THROTTLE_MS,
} from '../utils/longTaskRuntime';
import {
  getMessageAttachments,
  isImageAttachment,
  normalizeAttachmentPayload,
} from '../utils/imageAttachmentUtils';
import { logger } from '../utils/logger';
import { executeAutonomousTask } from '../services/agentExecutionService';
import { jarvisService } from '../services/jarvisService';
import { shouldRouteToAutonomousAgent, type AgentToolAction } from '../shared/agentTypes';
import { isAutoModelRoutingActive } from '../utils/modelRouting';
import {
  dialectInstructionFor,
  normalizeSupportedLanguage,
  isBanglaAppLanguage,
  toChatLanguage,
} from '../utils/appLanguage';
import {
  buildSavedMemoriesPrompt,
  extractExplicitUserMemoryFact,
  getCachedSavedMemories,
  userMemoryService,
} from '../services/userMemoryService';
import {
  ANSWER_SOURCE_IDS,
  answerSourceLabel,
  buildCollectedGrounding,
  detectQuestionSignals,
  executeAnswerSourcePlan,
  presentCollectedLocally,
  type AnswerSourceId,
  type CollectedSourceInfo,
} from '../services/answerSources';
import {
  extractSourceRecipe,
  findRoutingRecipe,
  recordRoutingOutcome,
  recordRoutingRecipe,
} from '../services/routingMemory';
import { safeStorage } from '../utils/safeStorage';

// বাংলা মন্তব্য (root-fix): আগের গাইডে ২ নম্বর ধাপ ছিল "Transcribe visible text ... before
// interpreting" — অর্থাৎ OCR-প্রথম। ফলে লেখা-কম ছবি/চার্টে মডেল দৃশ্য বর্ণনা বাদ দিত।
// এখন: দৃশ্য → গঠন/লেআউট → রঙ/আলো → *তারপর* লেখা; লেখা না থাকলেও বিশ্লেষণ চলবে।
const VISION_ANALYSIS_GUIDANCE = `

[MULTIMODAL VISION ANALYSIS PROTOCOL]
The user has attached one or more images for analysis:
1. Start with what the image actually shows: the scene, objects, people, and design — foreground, background, and spatial relationships. A text-free photo, chart, or diagram still deserves a full description.
2. Then describe structure and layout (what is where, at what size, how parts relate), followed by colors, lighting, and mood.
3. Only then read out visible text, numbers, equations, or error messages — and treat that reading as supporting evidence, not the whole answer. Never stop because there is little text.
4. If the user already supplied pixel measurements or OCR text, treat them as measured facts: use them, and correct them only against what is visibly certain.
5. Never fabricate or guess details that are blurry, occluded, or cropped out — state clearly what cannot be verified from the image.
6. Answer the user's question directly with clean, structured formatting in their preferred language (without generating unrelated boilerplate code projects unless explicitly requested).`;

/** Analyzer generate_image payload ({prompt, aspectRatio?}) — invalid/missing → null. */
function parseAnalyzerImagePayload(
  intent: IntentOrchestrationResult | undefined
): ChatImageIntentMatch | null {
  if (!intent || intent.primaryGoal !== 'generate_image') return null;
  let prompt = '';
  let aspectRatio: ChatImageIntentMatch['aspectRatio'];
  try {
    const parsed = JSON.parse(intent.actionPayload || '{}') as {
      prompt?: unknown;
      aspectRatio?: unknown;
    };
    if (typeof parsed.prompt === 'string') prompt = parsed.prompt.trim().slice(0, 800);
    if (
      parsed.aspectRatio === '1:1' ||
      parsed.aspectRatio === '16:9' ||
      parsed.aspectRatio === '9:16'
    ) {
      aspectRatio = parsed.aspectRatio;
    }
  } catch {
    return null;
  }
  return prompt ? { prompt, ...(aspectRatio ? { aspectRatio } : {}) } : null;
}

export const useChatStore = create<ChatState>((set, get) => {
  let abortController: AbortController | null = null;
  let activeArtifactThrottleTimer: ReturnType<typeof setTimeout> | null = null;
  let activeContinuationTargetId: string | null = null;
  let lastCheckpointSavedAt = 0;

  const maybeSaveCheckpoint = (params: {
    sessionId: string;
    partialContent: string;
    modelId: string;
    roleName: string;
    agentSteps?: AgentExecutionStep[];
    targetMessageId?: string;
    force?: boolean;
  }) => {
    const now = Date.now();
    if (!params.force && now - lastCheckpointSavedAt < STREAM_CHECKPOINT_THROTTLE_MS) return;
    lastCheckpointSavedAt = now;
    saveStreamCheckpoint({
      conversationId: params.sessionId,
      partialContent: params.partialContent,
      modelId: params.modelId,
      roleName: params.roleName,
      agentSteps: params.agentSteps,
      targetMessageId: params.targetMessageId,
      updatedAt: now,
    });
  };

  const syncPartialArtifact = (content: string) => {
    const wsState = useWorkspaceStore.getState();
    const partialProject = extractVirtualProject(content);
    if (partialProject && partialProject.files.length > 0) {
      wsState.syncVirtualProject(partialProject, { autoOpenDock: false, isFinal: true });
    } else if (wsState.liveArtifactSync) {
      const partialArtifact = extractStreamingArtifact(content);
      if (partialArtifact) {
        wsState.syncStreamingArtifact(partialArtifact.code, partialArtifact.lang, {
          targetTab: partialArtifact.targetTab,
          autoOpenDock: false,
          isFinal: true,
        });
      } else {
        wsState.setArtifactStreaming(false);
      }
    } else {
      wsState.setArtifactStreaming(false);
    }
  };

  const persistPartialDraftMessage = (opts: {
    sessionId: string;
    partialContent: string;
    modelId: string;
    roleName: string;
    status: 'stopped' | 'interrupted';
    reason?: string;
    agentSteps?: AgentExecutionStep[];
    groundingSources?: GroundingSource[];
    tokenUsage?: TokenUsageSummary | null;
    routeMeta?: ChatRouteMeta | null;
    targetMessageId?: string | null;
  }) => {
    clearStreamCheckpoint();
    const trimmed = opts.partialContent.trim();
    if (!trimmed) {
      useWorkspaceStore.getState().setArtifactStreaming(false);
      return;
    }

    const currentSessions = get().sessions;
    const now = Date.now();
    let finalSyncedText = opts.partialContent;

    const updated = currentSessions.map((s) => {
      if (s.id !== opts.sessionId) return s;
      if (opts.targetMessageId && s.messages.some((m) => m.id === opts.targetMessageId)) {
        return {
          ...s,
          updatedAt: now,
          messages: s.messages.map((m) => {
            if (m.id !== opts.targetMessageId) return m;
            finalSyncedText = mergeContinuationContent(m.content, opts.partialContent);
            return {
              ...m,
              content: finalSyncedText,
              timestamp: now,
              completionStatus: opts.status,
              ...(opts.reason ? { interruptedReason: opts.reason } : {}),
              continuationCount: (m.continuationCount ?? 0) + 1,
            };
          }),
        };
      }
      const assistantMsg: ChatMessage = {
        id: `msg_${now}`,
        role: 'assistant',
        content: opts.partialContent,
        timestamp: now,
        model: opts.modelId,
        roleName: opts.roleName,
        ...(opts.groundingSources?.length ? { groundingSources: opts.groundingSources } : {}),
        ...(opts.tokenUsage ? { tokenUsage: opts.tokenUsage } : {}),
        ...(opts.agentSteps?.length
          ? {
              agentSteps: opts.agentSteps.map((st) =>
                st.status === 'running' ? { ...st, status: 'error' as const } : st
              ),
            }
          : {}),
        ...(opts.routeMeta ? { routeMeta: opts.routeMeta } : {}),
        completionStatus: opts.status,
        ...(opts.reason ? { interruptedReason: opts.reason } : {}),
      };
      return { ...s, messages: [...s.messages, assistantMsg], updatedAt: now };
    });

    syncPartialArtifact(finalSyncedText);
    persistSessionsSafely(updated);
    set({ sessions: updated });
  };

  const getInitialSessions = (): ChatSession[] => {
    try {
      const saved = safeStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const checkpoint = loadStreamCheckpoint();
          if (checkpoint) {
            const { sessions: recoveredSessions, recovered } = recoverInterruptedCheckpoint(
              parsed as ChatSession[],
              checkpoint
            );
            clearStreamCheckpoint();
            if (recovered) {
              persistSessionsSafely(recoveredSessions);
              return recoveredSessions;
            }
          }
          return parsed;
        }
      }
    } catch (error) {
      logger.debug('useChatStore: suppressed non-fatal error', error);
    }

    const initialSession: ChatSession = {
      id: `session_${Date.now()}`,
      title: 'SupremeAI Chat',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      model: 'supreme-core',
      roleId: SYSTEM_ROLES[0].id,
      messages: [],
    };
    return [initialSession];
  };

  const initialSessions = getInitialSessions();

  const scheduleChatPrefsSync = () => {
    const st = get();
    const pinnedSet = new Set(st.sessions.filter((s) => s.isPinned).map((s) => s.id));
    schedulePreferencesPatch({
      chat_prefs: {
        selectedModelId: st.activeModel?.id,
        autoModelRouting: useCustomerStore.getState().userSettings.autoModelRouting !== false,
        activeRoleId: st.activeRole?.id,
        customInstruction: st.customInstruction,
        runSettings: st.runSettings,
        pinnedSessionIds: Array.from(pinnedSet),
      },
    });
  };

  return {
    sessions: initialSessions,
    activeSessionId: initialSessions[0]?.id || '',
    activeModel: SUPREMEAI_MODELS.find((m) => m.id === 'supreme-core') || SUPREMEAI_MODELS[0],
    activeRole: SYSTEM_ROLES[0],
    customInstruction: '',
    runSettings: loadSavedRunSettings(),
    isStreaming: false,
    streamingContent: '',
    streamingAgentSteps: [],
    streamingGroundingSources: [],
    streamingTokenUsage: null,
    streamingRouteMeta: null,
    lastPlanSummary: null,
    pendingTaskApproval: null,
    inferenceError: null,
    inferenceErrorMeta: null,
    generatingTitleIds: [],
    remotePinnedSessionIds: [],
    isPromptModalOpen: false,

    selectSession: async (id: string) => {
      set({ activeSessionId: id, inferenceError: null, inferenceErrorMeta: null });
      const target = get().sessions.find((s) => s.id === id);
      if (target && target.messages.length === 0) {
        try {
          const remoteMsgs = await conversationService.getMessages(id);
          if (remoteMsgs.length > 0) {
            const updated = get().sessions.map((s) =>
              s.id === id ? { ...s, messages: remoteMsgs } : s
            );
            persistSessionsSafely(updated);
            set({ sessions: updated });
          }
        } catch {
          // Keep current local session state
        }
      }
    },

    deleteSession: (id: string) => {
      const { sessions, activeSessionId, activeModel, activeRole } = get();
      const filtered = sessions.filter((s) => s.id !== id);

      // Asynchronously delete from remote server persistence
      // বাংলা মন্তব্য (#512): deleteConversation() কখনো reject করে না, ব্যর্থ হলে `false` দেয় —
      // আগের `.catch(() => {})` তাই কিছুই ধরত না এবং ব্যর্থতা নীরব থাকত (sync-এর পর chat
      // ফিরে আসত)। এখন signed-in ব্যবহারকারীকে স্পষ্ট warning; guest-এর remote copy নেই।
      // Retry/outbox persistence #432-এর scope — এখানে duplicate backend lane নয়।
      const hasRemoteSession = !!safeStorage.getItem('supremeai_access_token');
      void conversationService
        .deleteConversation(id)
        .catch(() => false)
        .then((ok) => {
          if (ok || !hasRemoteSession) return;
          const tr = getTranslation(
            normalizeSupportedLanguage(useCustomerStore.getState().userSettings.language || 'en')
          );
          toast.warning(tr.chatDeleteSyncFailedTitle, tr.chatDeleteSyncFailedMessage);
        });

      if (filtered.length === 0) {
        const fallback: ChatSession = {
          id: `session_${Date.now()}`,
          title: 'New Conversation',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          model: activeModel.id,
          roleId: activeRole.id,
          messages: [],
        };
        persistSessionsSafely([fallback]);
        set({ sessions: [fallback], activeSessionId: fallback.id });
        return;
      }

      persistSessionsSafely(filtered);
      set({
        sessions: filtered,
        activeSessionId: activeSessionId === id ? filtered[0].id : activeSessionId,
      });
      toast.info('Session Deleted', 'Conversation removed from workspace history.');
    },

    renameSession: (id: string, newTitle: string) => {
      const trimmed = newTitle.trim();
      if (!trimmed) return;
      const { sessions, generatingTitleIds } = get();
      const updated = sessions.map((s) => (s.id === id ? { ...s, title: trimmed } : s));
      persistSessionsSafely(updated);
      set({
        sessions: updated,
        generatingTitleIds: generatingTitleIds.filter((gid) => gid !== id),
      });
      if (safeStorage.getItem('supremeai_access_token')) {
        conversationService.renameConversation(id, trimmed).catch(() => {});
      }
    },

    togglePinSession: (id: string) => {
      const { sessions, remotePinnedSessionIds } = get();
      const target = sessions.find((s) => s.id === id);
      const nextPinned = target ? !target.isPinned : true;
      const updated = sessions.map((s) => (s.id === id ? { ...s, isPinned: nextPinned } : s));
      const nextRemotePinned = nextPinned
        ? Array.from(new Set([...remotePinnedSessionIds, id]))
        : remotePinnedSessionIds.filter((pid) => pid !== id);
      persistSessionsSafely(updated);
      set({ sessions: updated, remotePinnedSessionIds: nextRemotePinned });
      scheduleChatPrefsSync();
    },

    createNewSession: () => {
      const { sessions, activeModel, activeRole, customInstruction } = get();
      const newSession: ChatSession = {
        id: `session_${Date.now()}`,
        title: 'New Conversation',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        model: activeModel.id,
        roleId: activeRole.id,
        customSystemInstruction: customInstruction || undefined,
        messages: [],
      };

      const updated = [newSession, ...sessions];
      persistSessionsSafely(updated);
      set({
        sessions: updated,
        activeSessionId: newSession.id,
        inferenceError: null,
        inferenceErrorMeta: null,
      });
    },

    branchSession: (sourceSessionId?: string, upToMessageId?: string): string => {
      const { sessions, activeSessionId } = get();
      const targetId = sourceSessionId || activeSessionId;
      const source = sessions.find((s) => s.id === targetId) || sessions[0];
      if (!source) return '';

      let inheritedMessages = [...source.messages];
      if (upToMessageId) {
        const idx = source.messages.findIndex((m) => m.id === upToMessageId);
        if (idx !== -1) {
          inheritedMessages = source.messages.slice(0, idx + 1);
        }
      }

      const newBranch: ChatSession = {
        id: `branch_${Date.now()}`,
        title: `${source.title} (Branch)`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        model: source.model,
        roleId: source.roleId,
        customSystemInstruction: source.customSystemInstruction,
        messages: inheritedMessages,
        projectId: source.projectId,
        parentSessionId: source.id,
      };

      const updated = [newBranch, ...sessions];
      persistSessionsSafely(updated);
      set({
        sessions: updated,
        activeSessionId: newBranch.id,
        inferenceError: null,
        inferenceErrorMeta: null,
      });

      toast.success('Session Branched', `Created new branch "${newBranch.title}".`);
      return newBranch.id;
    },

    regenerateMessage: async (assistantMessageId: string) => {
      const { sessions, activeSessionId, isStreaming } = get();
      if (isStreaming) return;
      const current = sessions.find((s) => s.id === activeSessionId);
      if (!current) return;
      const targetIdx = current.messages.findIndex((m) => m.id === assistantMessageId);
      if (targetIdx <= 0) return;

      let userIdx = -1;
      for (let i = targetIdx - 1; i >= 0; i--) {
        if (current.messages[i].role === 'user') {
          userIdx = i;
          break;
        }
      }
      if (userIdx === -1) return;

      const userMsg = current.messages[userIdx];
      const msgAttachments = getMessageAttachments(userMsg);
      const truncated = current.messages.slice(0, userIdx);

      const updatedSessions = sessions.map((s) =>
        s.id === activeSessionId ? { ...s, messages: truncated, updatedAt: Date.now() } : s
      );
      persistSessionsSafely(updatedSessions);
      set({
        sessions: updatedSessions,
        inferenceError: null,
        inferenceErrorMeta: null,
      });

      await get().sendMessage(
        userMsg.content,
        msgAttachments[0],
        useCustomerStore.getState().knowledgeDocs,
        Boolean(current.messages[targetIdx]?.researchReport),
        msgAttachments.length > 0 ? msgAttachments : undefined
      );
    },

    editAndResendMessage: async (userMessageId: string, newText: string) => {
      const cleanText = newText.trim();
      const { sessions, activeSessionId, isStreaming } = get();
      if (isStreaming || !cleanText) return;
      const current = sessions.find((s) => s.id === activeSessionId);
      if (!current) return;
      const userIdx = current.messages.findIndex(
        (m) => m.id === userMessageId && m.role === 'user'
      );
      if (userIdx === -1) return;

      const originalMsg = current.messages[userIdx];
      const msgAttachments = getMessageAttachments(originalMsg);
      const truncated = current.messages.slice(0, userIdx);

      const updatedSessions = sessions.map((s) =>
        s.id === activeSessionId ? { ...s, messages: truncated, updatedAt: Date.now() } : s
      );
      persistSessionsSafely(updatedSessions);
      set({
        sessions: updatedSessions,
        inferenceError: null,
        inferenceErrorMeta: null,
      });

      await get().sendMessage(
        cleanText,
        msgAttachments[0],
        useCustomerStore.getState().knowledgeDocs,
        undefined,
        msgAttachments.length > 0 ? msgAttachments : undefined
      );
    },

    clearCurrentThread: () => {
      const { sessions, activeSessionId } = get();
      const updated = sessions.map((s) =>
        s.id === activeSessionId ? { ...s, messages: [], updatedAt: Date.now() } : s
      );
      persistSessionsSafely(updated);
      set({
        sessions: updated,
        streamingContent: '',
        inferenceError: null,
        inferenceErrorMeta: null,
      });
      toast.info('Thread Cleared', 'Messages removed from active conversation.');
    },

    exportThread: (format: 'markdown' | 'text' | 'json') => {
      const { sessions, activeSessionId } = get();
      const current = sessions.find((s) => s.id === activeSessionId) || sessions[0];
      if (!current) return;

      let blob: Blob;
      let filename: string;
      const safeTitle = current.title.toLowerCase().replace(/[^a-z0-9]/g, '_');

      if (format === 'markdown') {
        let md = `# ${current.title}\n`;
        md += `*Exported from SupremeAI Studio · Model: ${current.model} · Date: ${new Date().toLocaleString()}*\n\n---\n\n`;

        current.messages.forEach((msg) => {
          const sender =
            msg.role === 'user' ? '### User' : `### Assistant (${msg.roleName || 'SupremeAI'})`;
          md += `${sender}\n\n${msg.content}\n\n---\n\n`;
        });

        blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
        filename = `${safeTitle}_export.md`;
      } else if (format === 'text') {
        let txt = `${current.title}\nExported: ${new Date().toLocaleString()}\n${'='.repeat(48)}\n\n`;
        current.messages.forEach((msg) => {
          const sender = msg.role === 'user' ? 'You' : msg.roleName || 'SupremeAI';
          txt += `${sender}:\n${msg.content}\n\n${'-'.repeat(32)}\n\n`;
        });
        blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
        filename = `${safeTitle}_export.txt`;
      } else {
        const json = JSON.stringify(current, null, 2);
        blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        filename = `${safeTitle}_export.json`;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Thread Exported', `Downloaded as ${filename}`);
    },

    ...createPreferenceActions(set, scheduleChatPrefsSync),
    clearInferenceError: () => set({ inferenceError: null, inferenceErrorMeta: null }),
    clearPendingTaskApproval: () => set({ pendingTaskApproval: null }),

    dismissPendingTask: () => {
      const pending = get().pendingTaskApproval;
      if (!pending) return;
      set({ pendingTaskApproval: null });
      if (!pending.draftAnswer.trim()) return;
      const targetId = pending.sessionId || get().activeSessionId;
      const { activeModel, activeRole } = get();
      const assistantMsg: ChatMessage = {
        id: `msg_${Date.now()}`,
        role: 'assistant',
        content: `${pending.draftAnswer}\n\n_(Pending actions skipped by user.)_`,
        timestamp: Date.now(),
        model: activeModel.id,
        roleName: activeRole.name,
        ...(pending.groundingSources?.length ? { groundingSources: pending.groundingSources } : {}),
        ...(pending.steps.length ? { agentSteps: pending.steps } : {}),
      };
      const updated = get().sessions.map((s) =>
        s.id === targetId
          ? { ...s, messages: [...s.messages, assistantMsg], updatedAt: Date.now() }
          : s
      );
      persistSessionsSafely(updated);
      set({ sessions: updated });
    },

    approvePendingTask: async () => {
      const pending = get().pendingTaskApproval;
      if (!pending) return;
      set({ pendingTaskApproval: null });

      const wsState = useWorkspaceStore.getState();
      const executedSteps: AgentExecutionStep[] = [...pending.steps];

      for (const action of pending.actions) {
        if (action.type === 'create_schedule') {
          const { created } = await saveScheduledTask({
            title: action.payload.title,
            targetUrl: action.payload.targetUrl,
            cadence: action.payload.cadence,
            cronExpression: action.payload.cronExpression,
            instruction: action.payload.instruction,
          });
          wsState.setActiveDockTab('schedule');
          wsState.setDockOpen(true);
          toast.success('Schedule Added', `${created.title} (${created.cronExpression})`);
          executedSteps.push({
            id: `approved_${action.id}`,
            label: `Activated schedule: ${created.title}`,
            tool: 'create_schedule',
            status: 'done',
            detail: created.cronExpression,
          });
        } else if (action.type === 'open_browser') {
          wsState.setActiveDockTab('browser');
          wsState.setDockOpen(true);
          void wsState.navigateBrowser(action.payload.url);
        } else if (action.type === 'dashboard_action' && typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('supremeai-dashboard-action', {
              detail: { action: action.payload.action, language: pending.language },
            })
          );
        } else if (action.type === 'update_project' && action.payload.files.length > 0) {
          const vFiles = action.payload.files.map((f) => ({
            path: f.path,
            lang: f.lang || inferLangFromProjectPath(f.path),
            content: f.content,
          }));
          const runtime = action.payload.runtime || 'web';
          wsState.syncVirtualProject(
            {
              title: action.payload.title || 'Agent Workspace Project',
              runtime,
              entryFile: action.payload.entryFile || pickProjectEntryFile(vFiles, runtime),
              files: vFiles,
            },
            { autoOpenDock: true, isFinal: true, captureDiffBaseline: true }
          );
        } else if (action.type === 'invoke_mcp') {
          try {
            const parsedArgs = JSON.parse(action.payload.argumentsJson || '{}') as Record<
              string,
              unknown
            >;
            const token = safeStorage.getItem('supremeai_access_token') || '';
            // বাংলা মন্তব্য: fail-closed হোস্ট-ট্রাস্ট গেট — অবিশ্বস্ত হোস্টে টোকেন withhold (issue #953)।
            // #2700 N2b/N4: অবিশ্বস্ত হোস্টে এখন কোনো request যায় না (no-fetch gate) —
            // আগে শুধু Authorization কাটা হত, fetch চলতই থাকত।
            const gate = buildMcpHeaders(action.payload.serverUrl, token);
            if (!gate.trusted) {
              executedSteps.push({
                id: `approved_${action.id}`,
                label: `Blocked MCP tool: ${action.payload.toolName}`,
                tool: 'invoke_mcp',
                status: 'error',
                detail: `Blocked by trusted-host gate (no request sent): ${gate.reason}`,
              });
            } else {
              const mcpRes = await fetch(action.payload.serverUrl, {
                method: 'POST',
                headers: gate.headers,
                body: JSON.stringify({
                  jsonrpc: '2.0',
                  id: `mcp_approved_${Date.now()}`,
                  method: 'tools/call',
                  params: {
                    name: action.payload.toolName,
                    arguments: parsedArgs,
                  },
                }),
              });
              // #2700 N2b: HTTP 200 ≠ tool success — body-র JSON-RPC যাচাই আগেই।
              const rawBody = await mcpRes.text().catch(() => '');
              const bodyVerdict = evaluateMcpInvokeBody(rawBody);
              const succeeded = mcpRes.ok && bodyVerdict.ok;
              executedSteps.push({
                id: `approved_${action.id}`,
                label: `Executed MCP tool: ${action.payload.toolName}`,
                tool: 'invoke_mcp',
                status: succeeded ? 'done' : 'error',
                detail: succeeded
                  ? `HTTP ${mcpRes.status} · jsonrpc ok`
                  : `HTTP ${mcpRes.status} · ${mcpRes.ok ? bodyVerdict.reason : 'HTTP status not OK'}`,
              });
            }
          } catch (err: unknown) {
            executedSteps.push({
              id: `approved_${action.id}`,
              label: `MCP execution error: ${action.payload.toolName}`,
              tool: 'invoke_mcp',
              status: 'error',
              detail: err instanceof Error ? err.message : 'Network error',
            });
          }
        }
      }

      const targetId = pending.sessionId || get().activeSessionId;
      const { activeModel, activeRole } = get();
      const assistantMsg: ChatMessage = {
        id: `msg_${Date.now()}`,
        role: 'assistant',
        content: pending.draftAnswer || 'Approved actions have been executed.',
        timestamp: Date.now(),
        model: activeModel.id,
        roleName: activeRole.name,
        ...(pending.groundingSources?.length ? { groundingSources: pending.groundingSources } : {}),
        ...(executedSteps.length ? { agentSteps: executedSteps } : {}),
        routeMeta: {
          servedModel: activeModel.id,
          poolType: 'api-pool',
          engine: 'Autonomous Agent',
        },
      };
      const updated = get().sessions.map((s) =>
        s.id === targetId
          ? { ...s, messages: [...s.messages, assistantMsg], updatedAt: Date.now() }
          : s
      );
      persistSessionsSafely(updated);
      set({ sessions: updated });

      const targetSession = updated.find((s) => s.id === targetId);
      conversationService
        .createConversation(targetSession?.title || 'SupremeAI Chat', targetId, activeModel.id)
        .then(() => {
          void conversationService.syncMessage(targetId, 'user', pending.originalPrompt);
          void conversationService.syncMessage(targetId, 'assistant', assistantMsg.content);
        })
        .catch(() => {});
    },

    sendMessage: async (
      text: string,
      attachment?: ChatAttachment,
      groundingDocs?: KnowledgeDoc[],
      deepResearch?: boolean,
      extraAttachments?: ChatAttachment[],
      precomputedIntent?: IntentOrchestrationResult
    ) => {
      const { sessions, activeSessionId, activeModel, customInstruction, isStreaming } = get();
      const attachmentFields = normalizeAttachmentPayload(extraAttachments, attachment);
      const allAttachments = getMessageAttachments(attachmentFields);
      const primaryAttachment = allAttachments[0];
      if ((!text.trim() && allAttachments.length === 0) || isStreaming) return;

      // ── #579 user-triggered /compact (PLAN_005 — modern vehicle) ──────────
      // History is client-owned, so the command compacts the local session
      // immediately: honest ack, no LLM call, nothing appended as a user turn.
      if (allAttachments.length === 0 && isContextCompactCommand(text)) {
        const target = sessions.find((s) => s.id === activeSessionId) || sessions[0];
        if (!target) return;
        const compacted = compactMessagesForContextWindow(target.messages);
        const cmdTr = getTranslation(
          normalizeSupportedLanguage(useCustomerStore.getState().userSettings.language || 'en')
        );
        const ackContent =
          compacted.compactedCount > 0
            ? cmdTr.compactAckSuccess
                .replace('{count}', String(compacted.compactedCount))
                .replace('{before}', String(Math.round(compacted.estimatedCharsBefore / 1000)))
                .replace('{after}', String(Math.round(compacted.estimatedCharsAfter / 1000)))
            : cmdTr.compactAckNothing
                .replace('{used}', String(Math.round(compacted.estimatedCharsBefore / 1000)))
                .replace('{budget}', String(Math.round(DEFAULT_CONTEXT_CHAR_BUDGET / 1000)));
        const ackMsg: ChatMessage = {
          id: `msg_${Date.now()}`,
          role: 'assistant',
          content: ackContent,
          timestamp: Date.now(),
          completionStatus: 'complete',
        };
        const compactedSessions = sessions.map((s) =>
          s.id === target.id
            ? { ...s, messages: [...compacted.messages, ackMsg], updatedAt: Date.now() }
            : s
        );
        persistSessionsSafely(compactedSessions);
        set({
          sessions: compactedSessions,
          inferenceError: null,
          inferenceErrorMeta: null,
        });
        return;
      }

      // বাংলা মন্তব্য: রোল বাছাইয়ের মেনু নেই — মেসেজ দেখে সিস্টেম নিজেই রোল ঠিক করে
      // (গল্প → Writer, অ্যাপ → Full-Stack, বাগ → Fast Code …)। ছবি-শুধু মেসেজে আগের রোল থাকে।
      const activeRole = text.trim() ? pickAutoRole(text) : get().activeRole;
      if (activeRole.id !== get().activeRole.id) set({ activeRole });

      const current = sessions.find((s) => s.id === activeSessionId) || sessions[0];
      if (!current) return;

      set({
        inferenceError: null,
        inferenceErrorMeta: null,
        pendingTaskApproval: null,
        lastPlanSummary: precomputedIntent?.planSummary || null,
      });
      // বাংলা মন্তব্য: প্রতিটি নতুন মেসেজে ন্যারেশন ডিডুপ রিসেট — আগের মেসেজে বলা
      // ধাপের নাম নতুন মেসেজে আটকে থাকবে না।
      jarvisService.resetDedup();

      const authStateSnapshot = useAuthStore.getState();
      const customerStateSnapshot = useCustomerStore.getState();
      const customerSettingsSnapshot = customerStateSnapshot.userSettings;
      const platformConfigSnapshot = usePlatformStore.getState().config;
      const candidateKnowledgeDocs =
        groundingDocs && groundingDocs.length > 0
          ? groundingDocs
          : customerStateSnapshot.knowledgeDocs;
      const smartIntent =
        precomputedIntent ||
        parseSmartIntent({
          promptText: text,
          attachment: primaryAttachment,
          knowledgeDocs: candidateKnowledgeDocs,
          enableKnowledgeGroundingPref: true,
        });

      // Tiny Brain semantic contract v2: when the semantic analyzer supplied
      // v2 meaning, forward its hint to the Gateway so the brain can plan in
      // shadow mode (legacy plan stays authoritative; the Gateway/Brain still
      // validate everything). No analyzer v2 meaning → no hint, legacy path.
      const brainSemanticHint = precomputedIntent
        ? toBrainSemanticIntentHint(precomputedIntent)
        : null;

      // বাংলা মন্তব্য: Developer Mode নেই — সাধারণ ইউজারের জন্য thinking/search/JSON সব সিস্টেম
      // নিজেই ঠিক করে। শুধু অ্যাডমিন টেস্টিংয়ের জন্য সেভ করা ম্যানুয়াল রান-সেটিং ব্যবহার করতে পারেন।
      const canUseManualRunOverrides = authStateSnapshot.currentRole === 'admin';
      // বাংলা মন্তব্য: মডেল সবসময় সিস্টেম নিজে বাছে — শুধু অ্যাডমিন টেস্টিংয়ের জন্য অটো-রাউটিং বন্ধ রাখতে পারেন
      const useAutoRouting = isAutoModelRoutingActive(
        customerSettingsSnapshot.autoModelRouting,
        authStateSnapshot.currentRole
      );

      const semanticRecommendedModel = precomputedIntent?.recommendedModelId
        ? SUPREMEAI_MODELS.find((m) => m.id === precomputedIntent.recommendedModelId)
        : undefined;

      const effectiveModel = useAutoRouting
        ? semanticRecommendedModel ||
          resolveAutoModel({
            promptText: text,
            attachment: primaryAttachment,
            models: SUPREMEAI_MODELS,
            platformConfig: platformConfigSnapshot,
            userTier: authStateSnapshot.authUser?.plan || customerSettingsSnapshot.plan,
            currentRole: authStateSnapshot.currentRole,
            fallbackModel: activeModel,
          })
        : activeModel;
      const effectiveDeepResearch =
        deepResearch !== undefined ? deepResearch : smartIntent.enableDeepResearch;

      // Auto-open the matching Workspace Dock tab on demand so users don't hunt across 7 tabs
      if (
        precomputedIntent?.autoOpenDockTab &&
        precomputedIntent.autoOpenDockTab !== 'none' &&
        precomputedIntent.autoOpenDockTab !== 'preview'
      ) {
        const ws = useWorkspaceStore.getState();
        ws.setActiveDockTab(precomputedIntent.autoOpenDockTab);
        ws.setDockOpen(true);
      }

      const savedRunSettings = get().runSettings;
      const effectiveThinkingLevel =
        canUseManualRunOverrides && savedRunSettings.thinkingMode === 'manual'
          ? savedRunSettings.thinkingLevel
          : smartIntent.recommendedThinkingLevel;
      const effectiveResponseMimeType: WorkbenchRunSettings['responseMimeType'] =
        canUseManualRunOverrides && savedRunSettings.responseMimeType === 'application/json'
          ? 'application/json'
          : smartIntent.enableJsonOutput
            ? 'application/json'
            : 'text/plain';
      const effectiveSearchGrounding =
        effectiveResponseMimeType === 'application/json'
          ? false
          : canUseManualRunOverrides && savedRunSettings.searchMode === 'manual'
            ? savedRunSettings.enableSearchGrounding
            : smartIntent.enableSearchGrounding;
      const effectiveAgentLoopEnabled = canUseManualRunOverrides
        ? savedRunSettings.agentLoopEnabled
        : true;
      const effectiveRunSettings: WorkbenchRunSettings = {
        ...savedRunSettings,
        thinkingLevel: effectiveThinkingLevel,
        enableSearchGrounding: effectiveSearchGrounding,
        responseMimeType: effectiveResponseMimeType,
        jsonSchemaText: canUseManualRunOverrides ? savedRunSettings.jsonSchemaText : '',
        agentLoopEnabled: effectiveAgentLoopEnabled,
      };

      const userMsg: ChatMessage = {
        id: `msg_${Date.now()}`,
        role: 'user',
        content: text,
        timestamp: Date.now(),
        ...attachmentFields,
      };

      const updatedMessages = [...current.messages, userMsg];
      const isFirstUserMessage = current.messages.filter((m) => m.role === 'user').length === 0;
      const shouldAutoTitle = isFirstUserMessage && isDefaultSessionTitle(current.title);
      const sessionTitle = shouldAutoTitle
        ? generateHeuristicChatTitle(text, primaryAttachment)
        : current.title;

      const updatedSessions = sessions.map((s) =>
        s.id === current.id
          ? {
              ...s,
              title: sessionTitle,
              messages: updatedMessages,
              updatedAt: Date.now(),
              model: effectiveModel.id,
              roleId: activeRole.id,
            }
          : s
      );

      persistSessionsSafely(updatedSessions);
      set((state) => ({
        sessions: updatedSessions,
        isStreaming: true,
        streamingContent: '',
        streamingAgentSteps: [],
        streamingGroundingSources: [],
        streamingTokenUsage: null,
        streamingRouteMeta: null,
        generatingTitleIds: shouldAutoTitle
          ? Array.from(new Set([...state.generatingTitleIds, current.id]))
          : state.generatingTitleIds,
      }));

      // বাংলা মন্তব্য: chat image generation — "ছবি বানাও…" নির্দেশে LLM clarification-এর
      // বদলে আসল ছবি তৈরি করে একই thread-এ attachment হিসেবে deliver হয়। Dashboard
      // action (Lab/Video) প্রযোজ্য হলে এটা চলে না। Server unavailable হলে local SVG
      // fallback (সৎ নোটসহ) — কখনো শুধু প্রশ্ন করে থেমে যায় না।
      // Analyzer-first: generate_image goal + payload from the semantic
      // analyzer wins; the keyword detector only runs when the analyzer
      // was unavailable (heuristic) or returned a plain chat goal.
      const semanticIntent = precomputedIntent?.source === 'gemini' ? precomputedIntent : null;
      const analyzerPlainChat =
        semanticIntent?.primaryGoal === 'chat' && semanticIntent.dashboardAction === 'none';
      const chatImageIntent =
        parseAnalyzerImagePayload(precomputedIntent) ??
        (!semanticIntent || analyzerPlainChat
          ? detectChatImageIntent(text, primaryAttachment)
          : null);
      if (chatImageIntent) {
        const isBnPrompt = /[\u0980-\u09FF]/.test(text);
        set({
          streamingContent: isBnPrompt ? '🎨 আপনার ছবি তৈরি হচ্ছে…' : '🎨 Creating your image…',
        });
        let assistantContent: string;
        let imageAttachment: ChatAttachment;
        try {
          const generated = await generateChatImage({
            prompt: chatImageIntent.prompt,
            aspectRatio: chatImageIntent.aspectRatio,
          });
          imageAttachment = {
            name: 'generated-image.png',
            mimeType: generated.mimeType,
            data: generated.dataUrl,
          };
          assistantContent = isBnPrompt
            ? `এই যে আপনার ছবি — “${chatImageIntent.prompt}”`
            : `Here's your image — “${chatImageIntent.prompt}”`;
        } catch {
          const svgBytes = new TextEncoder().encode(generateLocalPromptSvg(chatImageIntent.prompt));
          let svgBinary = '';
          svgBytes.forEach((byte) => {
            svgBinary += String.fromCharCode(byte);
          });
          imageAttachment = {
            name: 'generated-image.svg',
            mimeType: 'image/svg+xml',
            data: `data:image/svg+xml;base64,${btoa(svgBinary)}`,
          };
          assistantContent = isBnPrompt
            ? 'সার্ভার ছবি তৈরি করতে পারেনি, তাই লোকাল SVG বিকল্প দিলাম:'
            : 'The server could not generate the image, so here is a local SVG version:';
        }
        const assistantMsg: ChatMessage = {
          id: `msg_${Date.now()}`,
          role: 'assistant',
          content: assistantContent,
          timestamp: Date.now(),
          model: effectiveModel.id,
          roleName: activeRole.name,
          ...normalizeAttachmentPayload([imageAttachment]),
          completionStatus: 'complete',
        };
        const finalSessions = get().sessions.map((s) =>
          s.id === current.id
            ? { ...s, messages: [...s.messages, assistantMsg], updatedAt: Date.now() }
            : s
        );
        persistSessionsSafely(finalSessions);
        set({
          sessions: finalSessions,
          isStreaming: false,
          streamingContent: '',
          streamingAgentSteps: [],
          streamingGroundingSources: [],
          streamingTokenUsage: null,
          streamingRouteMeta: null,
        });
        return;
      }

      if (shouldAutoTitle) {
        const targetId = current.id;
        const provisionalTitle = sessionTitle;
        void requestAutoChatTitle({
          message: text,
          attachmentName: primaryAttachment?.name,
          attachmentMimeType: primaryAttachment?.mimeType,
        })
          .then((aiTitle) => {
            if (!aiTitle) return;
            const latestSessions = get().sessions;
            const targetSession = latestSessions.find((s) => s.id === targetId);
            if (!targetSession) return;
            // Respect manual user renames performed before the AI title resolved
            if (
              targetSession.title !== provisionalTitle &&
              !isDefaultSessionTitle(targetSession.title)
            ) {
              return;
            }
            if (targetSession.title === aiTitle) return;

            const nextSessions = latestSessions.map((s) =>
              s.id === targetId ? { ...s, title: aiTitle } : s
            );
            persistSessionsSafely(nextSessions);
            set({ sessions: nextSessions });

            if (safeStorage.getItem('supremeai_access_token')) {
              conversationService.renameConversation(targetId, aiTitle).catch(() => {});
            }
          })
          .finally(() => {
            set((state) => ({
              generatingTitleIds: state.generatingTitleIds.filter((gid) => gid !== targetId),
            }));
          });
      }

      // Collect smart-intent + explicitly active RAG grounding documents + extracted attachment text
      const activeGrounding =
        smartIntent.matchedDocs.length > 0
          ? smartIntent.matchedDocs
          : (groundingDocs || []).filter((d) => d.isGroundingActive);
      const docGroundingBlocks = activeGrounding.map(
        (d) => `[GROUNDING DOCUMENT: "${d.title}" (Type: ${d.type})]\n${d.contentPreview}`
      );
      for (const att of allAttachments) {
        if (att.extractedText?.trim()) {
          docGroundingBlocks.push(
            `[ATTACHED FILE CONTENT: "${att.name}" (${att.mimeType})]\n${att.extractedText.trim()}`
          );
        }
      }
      // বাংলা মন্তব্য: answer-source routing — smartIntent-এর পরিকল্পনা (analyzer-এর
      // semantic সিদ্ধান্ত, না পেলে generic signals fallback) অনুযায়ী ব্যবহারকারীর
      // নিজের data (memories/profile/history/projects) থেকে প্রাসঙ্গিক info collect
      // করে grounding দেওয়া হয়। নির্দিষ্ট প্রশ্ন hardcode নয় — যেকোনো প্রশ্নে প্রযোজ্য।
      // বাংলা মন্তব্য: Tiny AI-এর শেখা routing memory আগে দেখা হয় — মিললে তার
      // sources/terms আজকের plan-এর সাথে merge হয় (verified হলে আগেই শেখা pattern)।
      const routingRecipe = findRoutingRecipe(text);
      const plannedSources: AnswerSourceId[] = routingRecipe
        ? ANSWER_SOURCE_IDS.filter(
            (id) => smartIntent.answerSources.includes(id) || routingRecipe.sources.includes(id)
          )
        : smartIntent.answerSources;
      const collectedInfo: CollectedSourceInfo[] = executeAnswerSourcePlan(plannedSources, {
        question: text,
        memories: getCachedSavedMemories(),
        profile: loadUserMemory(),
        sessions: get().sessions,
        currentSessionId: activeSessionId,
        projects: useCustomerStore.getState().userProjects,
        extraTerms: routingRecipe?.terms,
      });
      if (routingRecipe) recordRoutingOutcome(routingRecipe.id, collectedInfo.length > 0);
      const collectedGrounding = buildCollectedGrounding(collectedInfo);
      if (collectedGrounding) docGroundingBlocks.push(collectedGrounding);
      const hasLocalAnswerPlan = collectedInfo.length > 0;

      const groundingContext =
        docGroundingBlocks.length > 0 ? docGroundingBlocks.join('\n\n') : undefined;

      // বাংলা মন্তব্য: ইউজার স্পষ্টভাবে "মনে রেখো / remember that..." বললে ব্যাকগ্রাউন্ডে ক্রস-সেশন মেমরিতে সেভ হয়
      const explicitMemory = extractExplicitUserMemoryFact(text);
      if (explicitMemory && safeStorage.getItem('supremeai_access_token')) {
        void userMemoryService.saveAutoLearnedMemory(explicitMemory.content, explicitMemory.kind);
      }

      // বাংলা মন্তব্য: selected locale reply-তে থাকে; পুরোনো bilingual notices-এর code আলাদা।
      const savedLanguage = useCustomerStore.getState().userSettings.language || 'en';
      const selectedLanguage = normalizeSupportedLanguage(savedLanguage);
      // বাংলা মন্তব্য: legacy tool notices-এর adapter reply locale-কে overwrite করবে না।
      const preferredLanguage = toChatLanguage(selectedLanguage);

      if (effectiveDeepResearch) {
        const researchController = new AbortController();
        abortController = researchController;
        set({
          streamingContent:
            'Initializing Deep Research pipeline...\nSynthesizing multi-source empirical intelligence...\n',
        });
        try {
          const res = await researchService.execute(
            text,
            8,
            selectedLanguage,
            researchController.signal
          );
          if (researchController.signal.aborted) {
            return;
          }
          const assistantMsg: ChatMessage = {
            id: `msg_${Date.now()}`,
            role: 'assistant',
            content: `### 🔬 Deep Research Analysis: ${res.report.title}\n\n${res.report.summary}`,
            timestamp: Date.now(),
            model: effectiveModel.id,
            roleName: 'Deep Researcher',
            researchReport: res.report,
          };

          const finalSessions = get().sessions.map((s) =>
            s.id === current.id
              ? {
                  ...s,
                  messages: [...s.messages, assistantMsg],
                  updatedAt: Date.now(),
                }
              : s
          );

          persistSessionsSafely(finalSessions);
          set({
            sessions: finalSessions,
            isStreaming: false,
            streamingContent: '',
          });
          abortController = null;

          // Ensure remote conversation exists before syncing exchange
          const latestTitle =
            get().sessions.find((s) => s.id === current.id)?.title || sessionTitle;
          conversationService
            .createConversation(latestTitle, current.id, effectiveModel.id)
            .then(() => {
              void conversationService.syncMessage(current.id, 'user', text);
              void conversationService.syncMessage(current.id, 'assistant', assistantMsg.content);
            })
            .catch(() => {});
          return;
        } catch (err: unknown) {
          abortController = null;
          if (researchController.signal.aborted) {
            return;
          }
          const errorMsg = err instanceof Error ? err.message : 'Deep research execution failed.';
          set({
            isStreaming: false,
            streamingContent: '',
            inferenceError: errorMsg,
            inferenceErrorMeta: null,
          });
          toast.error('Deep Research Error', errorMsg);
          return;
        }
      }

      const controller = new AbortController();
      abortController = controller;

      const authState = authStateSnapshot;
      const customerSettings = customerSettingsSnapshot;
      const userMemoryContext =
        buildMemoryContextPrompt(loadUserMemory()) +
        buildSavedMemoriesPrompt(getCachedSavedMemories());
      const baseSystemInstruction = `${
        customInstruction.trim() ||
        customerSettings.customInstructions?.trim() ||
        activeRole.systemInstruction
      }${userMemoryContext}${dialectInstructionFor(savedLanguage)}`;

      // Analyzer-first gates: when the semantic analyzer answered, its
      // schedule/browser goals decide; keyword detectors are fallback-only.
      const schedulePrompt = semanticIntent
        ? semanticIntent.primaryGoal === 'schedule_task' ||
          semanticIntent.autoOpenDockTab === 'schedule'
        : hasSchedulingIntent(text);
      const analyzerAllowsBrowser =
        !semanticIntent ||
        semanticIntent.primaryGoal === 'live_web' ||
        semanticIntent.autoOpenDockTab === 'browser';
      const browserIntent =
        !schedulePrompt && analyzerAllowsBrowser ? detectBrowserNavigationIntent(text) : null;
      let browserSnapshot: {
        status: 'idle' | 'loading' | 'loaded' | 'error';
        url: string;
        title: string;
        statusCode: number | null;
        textPreview: string;
        error: string | null;
      } | null = null;
      const recordedAgentSteps: AgentExecutionStep[] = [];
      const pushAgentStep = (step: AgentExecutionStep) => {
        const idx = recordedAgentSteps.findIndex((s) => s.id === step.id);
        if (idx >= 0) {
          recordedAgentSteps[idx] = step;
        } else {
          recordedAgentSteps.push(step);
        }
        set({ streamingAgentSteps: [...recordedAgentSteps] });
        // বাংলা মন্তব্য: JARVIS মোড চালু থাকলে চলমান ধাপ ভয়েসে ঘোষিত হয় (আঞ্চলিক ডায়ালেক্টসহ, Issue #307)।
        jarvisService.notifyStep(step, { language: toChatLanguage(preferredLanguage) });
      };

      if (plannedSources.length > 0) {
        const planLang = isBanglaAppLanguage(preferredLanguage) ? 'bn' : 'en';
        const plannedLabels = plannedSources
          .map((id) => answerSourceLabel(id, planLang))
          .join(', ');
        const foundDetail =
          collectedInfo.length > 0
            ? collectedInfo
                .map((c) => `${answerSourceLabel(c.source, planLang)}: ${c.items.length}`)
                .join(' · ')
            : isBanglaAppLanguage(planLang)
              ? 'local data-তে প্রাসঙ্গিক কিছু পাওয়া যায়নি'
              : 'nothing relevant in local data';
        pushAgentStep({
          id: `step_info_sources_${Date.now()}`,
          label: isBanglaAppLanguage(planLang)
            ? `তথ্যের উৎস খোঁজা হচ্ছে: ${plannedLabels}${routingRecipe ? ' (শেখা recipe)' : ''}`
            : `Looking for the answer in: ${plannedLabels}${routingRecipe ? ' (learned recipe)' : ''}`,
          tool: 'info_collection',
          status: 'done',
          detail: foundDetail,
        });
      }

      const tr = getTranslation(selectedLanguage);
      const thinkingParams = resolveThinkingParams(effectiveThinkingLevel);
      const formatPoolLabel = (meta?: ChatRouteMeta | null): string => {
        if (!meta?.poolType) {
          return effectiveModel.id === 'supremeai-web'
            ? tr.routeWebhookLabel
            : tr.routeApiPoolLabel;
        }
        if (meta.poolType === 'webhook') return tr.routeWebhookLabel;
        if (meta.poolType === 'local') return tr.routeLocalEngineLabel;
        return tr.routeApiPoolLabel;
      };

      if (useAutoRouting) {
        pushAgentStep({
          id: 'step_model_intelligence',
          label: `${tr.stepModelIntelligence} · ${effectiveModel.name}`,
          tool: 'model_intelligence',
          status: 'done',
          detail: formatPoolLabel(null),
        });
      }

      if (thinkingParams.highThinkingEnabled) {
        pushAgentStep({
          id: 'step_high_thinking',
          label: tr.stepHighThinking,
          tool: 'high_thinking',
          status: 'done',
          detail: `${effectiveThinkingLevel} (${thinkingParams.reasoningEffort})`,
        });
      } else if (effectiveModel.id === 'supreme-spark' || effectiveThinkingLevel === 'LOW') {
        pushAgentStep({
          id: 'step_low_latency',
          label: tr.stepLowLatency,
          tool: 'low_latency',
          status: 'done',
          detail: effectiveModel.name,
        });
      }

      if (activeGrounding.length > 0) {
        pushAgentStep({
          id: 'step_rag',
          label: `Grounded with ${activeGrounding.length} knowledge doc(s)`,
          tool: 'knowledge_rag',
          status: 'done',
          detail: activeGrounding
            .map((d) => d.title)
            .slice(0, 2)
            .join(', '),
        });
      }

      if (effectiveRunSettings.enableSearchGrounding) {
        pushAgentStep({
          id: 'step_search',
          label: isBanglaAppLanguage(preferredLanguage)
            ? 'লাইভ ওয়েব সার্চ গ্রাউন্ডিং সক্রিয়'
            : 'Live Web Search Grounding',
          tool: 'google_search',
          status: 'done',
          detail:
            canUseManualRunOverrides && savedRunSettings.searchMode === 'manual'
              ? 'Manual'
              : 'Auto',
        });
      }

      // Autonomous Multi-Step Task Executor (tool-calling loop + Human-in-the-Loop approval)
      const wsFilesSnapshot = useWorkspaceStore.getState().projectFiles;
      if (
        effectiveRunSettings.agentLoopEnabled &&
        shouldRouteToAutonomousAgent({
          promptText: text,
          intent: precomputedIntent,
          hasAttachments: allAttachments.length > 0,
          deepResearch: effectiveDeepResearch,
          workspaceFileCount: wsFilesSnapshot.length,
        })
      ) {
        jarvisService.notifyTaskAccepted(
          toChatLanguage(precomputedIntent?.inferredLanguage || preferredLanguage)
        );
        const plannerStepId = 'step_agent_planner';
        pushAgentStep({
          id: plannerStepId,
          label: isBanglaAppLanguage(preferredLanguage)
            ? 'অটোনমাস টাস্ক এক্সিকিউটর চলছে'
            : 'Autonomous Task Executor',
          tool: 'agent_planner',
          status: 'running',
        });

        const agentRes = await executeAutonomousTask({
          prompt: text,
          language: precomputedIntent?.inferredLanguage || preferredLanguage,
          workspaceFiles: wsFilesSnapshot.slice(0, 12).map((f) => ({
            path: f.path,
            lang: f.lang,
            content: f.content.slice(0, 6000),
          })),
          recentTurns: current.messages.slice(-4).map((m) => ({
            role: m.role,
            content: m.content.slice(0, 240),
          })),
          signal: controller.signal,
        });

        if (controller.signal.aborted) {
          return;
        }

        if (agentRes.status === 'fallback_chat') {
          // বাংলা মন্তব্য: JARVIS মোডে ব্যর্থতাও স্পষ্টভাবে ঘোষিত হয় — নীরব ব্যর্থতা নয়।
          jarvisService.notifyOutcome('fallback_chat', {
            language: toChatLanguage(preferredLanguage),
            reason: agentRes.reason,
          });
        }

        if (agentRes.status === 'completed' || agentRes.status === 'needs_approval') {
          pushAgentStep({
            id: plannerStepId,
            label: isBanglaAppLanguage(preferredLanguage)
              ? 'অটোনমাস টাস্ক প্ল্যান সম্পন্ন'
              : 'Autonomous Task Plan Ready',
            tool: 'agent_planner',
            status: 'done',
            detail: agentRes.summary,
          });
          for (const st of agentRes.steps || []) {
            pushAgentStep(st);
          }

          const actions = agentRes.actions || [];
          const generatedImageAttachments: ChatAttachment[] = [];
          const applyImmediateActions = (list: AgentToolAction[]) => {
            const ws = useWorkspaceStore.getState();
            for (const action of list) {
              if (action.requiresApproval) continue;
              if (action.type === 'open_browser') {
                ws.setActiveDockTab('browser');
                ws.setDockOpen(true);
                void ws.navigateBrowser(action.payload.url);
              } else if (action.type === 'dashboard_action' && typeof window !== 'undefined') {
                window.dispatchEvent(
                  new CustomEvent('supremeai-dashboard-action', {
                    detail: {
                      action: action.payload.action,
                      language: precomputedIntent?.inferredLanguage || preferredLanguage,
                    },
                  })
                );
              } else if (action.type === 'update_project' && action.payload.files.length > 0) {
                const vFiles = action.payload.files.map((f) => ({
                  path: f.path,
                  lang: f.lang || inferLangFromProjectPath(f.path),
                  content: f.content,
                }));
                const runtime = action.payload.runtime || 'web';
                ws.syncVirtualProject(
                  {
                    title: action.payload.title || 'Agent Workspace Project',
                    runtime,
                    entryFile: action.payload.entryFile || pickProjectEntryFile(vFiles, runtime),
                    files: vFiles,
                  },
                  { autoOpenDock: true, isFinal: true, captureDiffBaseline: true }
                );
              } else if (action.type === 'generate_image') {
                generatedImageAttachments.push({
                  name: `visual-${generatedImageAttachments.length + 1}.svg`,
                  mimeType: action.payload.mimeType,
                  data: action.payload.dataUrl,
                });
              } else if (action.type === 'save_memory') {
                void userMemoryService.saveAutoLearnedMemory(
                  action.payload.content,
                  action.payload.kind
                );
              }
            }
          };

          applyImmediateActions(actions);

          jarvisService.notifyOutcome(agentRes.status, {
            language: toChatLanguage(preferredLanguage),
            actionCount: actions.length,
          });

          if (agentRes.status === 'needs_approval') {
            set({
              isStreaming: false,
              streamingContent: '',
              streamingAgentSteps: [],
              streamingGroundingSources: [],
              streamingTokenUsage: null,
              streamingRouteMeta: null,
              pendingTaskApproval: {
                id: `approval_${Date.now()}`,
                sessionId: current.id,
                originalPrompt: text,
                summary: agentRes.summary || 'Confirm pending actions',
                language: toChatLanguage(precomputedIntent?.inferredLanguage || preferredLanguage),
                steps: [...recordedAgentSteps],
                actions,
                draftAnswer: agentRes.answer || '',
                ...(agentRes.groundingSources?.length
                  ? { groundingSources: agentRes.groundingSources }
                  : {}),
              },
            });
            abortController = null;
            return;
          }

          const finalAgentAnswer =
            (agentRes.answer || '').trim() || 'Completed requested autonomous task actions.';
          const assistantMsg: ChatMessage = {
            id: `msg_${Date.now()}`,
            role: 'assistant',
            content: finalAgentAnswer,
            timestamp: Date.now(),
            model: effectiveModel.id,
            roleName: activeRole.name,
            ...(generatedImageAttachments.length > 0
              ? normalizeAttachmentPayload(generatedImageAttachments)
              : {}),
            ...(agentRes.groundingSources?.length
              ? { groundingSources: agentRes.groundingSources }
              : {}),
            ...(recordedAgentSteps.length > 0 ? { agentSteps: recordedAgentSteps } : {}),
            routeMeta: {
              servedModel: effectiveModel.id,
              thinkingLevel: effectiveThinkingLevel,
              poolType: 'api-pool',
              engine: 'Autonomous Agent',
            },
          };

          const finalSessions = get().sessions.map((s) =>
            s.id === current.id
              ? {
                  ...s,
                  messages: [...s.messages, assistantMsg],
                  updatedAt: Date.now(),
                }
              : s
          );
          persistSessionsSafely(finalSessions);
          set({
            sessions: finalSessions,
            isStreaming: false,
            streamingContent: '',
            streamingAgentSteps: [],
            streamingGroundingSources: [],
            streamingTokenUsage: null,
            streamingRouteMeta: null,
          });
          abortController = null;

          const latestTitle =
            get().sessions.find((s) => s.id === current.id)?.title || sessionTitle;
          conversationService
            .createConversation(latestTitle, current.id, effectiveModel.id)
            .then(() => {
              void conversationService.syncMessage(current.id, 'user', text);
              void conversationService.syncMessage(current.id, 'assistant', finalAgentAnswer);
            })
            .catch(() => {});
          return;
        }
      }

      if (browserIntent) {
        const browseStart = Date.now();
        pushAgentStep({
          id: 'step_browser',
          label: `Inspecting ${browserIntent.url}`,
          tool: 'browser_inspect',
          status: 'running',
        });
        const wsState = useWorkspaceStore.getState();
        wsState.setActiveDockTab('browser');
        wsState.setDockOpen(true);
        const navPromise = wsState.navigateBrowser(browserIntent.url).catch(() => {});
        await Promise.race([navPromise, new Promise<void>((resolve) => setTimeout(resolve, 2200))]);
        const latestWs = useWorkspaceStore.getState();
        browserSnapshot = {
          status: latestWs.browserStatus,
          url: latestWs.browserUrl,
          title: latestWs.browserTitle,
          statusCode: latestWs.browserStatusCode,
          textPreview: latestWs.browserTextPreview,
          error: latestWs.browserError,
        };
        pushAgentStep({
          id: 'step_browser',
          label: `Inspected ${latestWs.browserTitle || browserIntent.url}`,
          tool: 'browser_inspect',
          status: latestWs.browserStatus === 'error' ? 'error' : 'done',
          detail: latestWs.browserStatusCode
            ? `HTTP ${latestWs.browserStatusCode}`
            : latestWs.browserStatus,
          durationMs: Date.now() - browseStart,
        });
      }

      const existingProjectFiles = useWorkspaceStore.getState().projectFiles;
      const existingFilesContext =
        existingProjectFiles.length > 0
          ? `\n\n[CURRENT WORKSPACE PROJECT FILES]\nThe user already has this active project in the editor. Update/extend affected files cleanly and return complete runnable file blocks:\n${existingProjectFiles
              .slice(0, 6)
              .map(
                (f) =>
                  `- ${f.path} (${f.lang}):\n\`\`\`${f.lang} file="${f.path}"\n${f.content.slice(0, 1200)}\n\`\`\``
              )
              .join('\n')}`
          : '';

      const studioWorkspaceGuidance = `\n\n[AUTONOMOUS PRODUCTION PROJECT BUILDER]
When the user asks to create, build, design, or fix a project, app, website, dashboard, or backend feature:
1. NEVER output a minimal "hello world" stub, directory tree diagram alone, or manual terminal setup tutorial unless explicitly asked for concepts only. Deliver a complete, production-ready, styled, working product immediately.
2. Put EVERY project file in a fenced code block tagged with its path: e.g. \`\`\`php file="index.php"\`\`\`, \`\`\`css file="styles.css"\`\`\`, \`\`\`html file="index.html"\`\`\`, \`\`\`tsx file="src/App.tsx"\`\`\`, or \`\`\`python file="app.py"\`\`\`.
3. For PHP projects: generate complete interactive PHP+HTML/CSS/Tailwind pages (\`index.php\`, \`includes/header.php\`, \`includes/data.php\`, \`styles.css\`, etc.) with clean modern UI, realistic sample data, working navigation links, and interactive forms (\`$_GET\` / \`$_POST\`) — avoid requiring external database daemons so the project runs immediately.
4. For Web / React apps: build polished responsive layouts with full styling, realistic data, zero placeholder TODOs, and clean interactivity.
5. For Python / Node scripts or APIs: provide a complete runnable entry script (\`main.py\` / \`app.py\` or \`index.js\`) with clear formatted stdout output.${existingFilesContext}`;

      const hasImageInput = allAttachments.some((att) => isImageAttachment(att));
      const imageCount = allAttachments.filter((att) => isImageAttachment(att)).length;
      const visionStart = allAttachments.length > 0 ? Date.now() : 0;
      let visionStepFinalized = allAttachments.length === 0;
      const visionDetailSummary =
        allAttachments.length > 2
          ? `${allAttachments
              .slice(0, 2)
              .map((a) => a.name)
              .join(', ')} +${allAttachments.length - 2}`
          : allAttachments.map((a) => a.name).join(', ');

      if (allAttachments.length > 0) {
        pushAgentStep({
          id: 'step_vision',
          label: hasImageInput
            ? isBanglaAppLanguage(preferredLanguage)
              ? `ভিশন মোড · ${imageCount}টি ছবি বিশ্লেষণ হচ্ছে`
              : `Vision Mode · Inspecting ${imageCount} image${imageCount > 1 ? 's' : ''}`
            : isBanglaAppLanguage(preferredLanguage)
              ? `ফাইল বিশ্লেষণ · ${allAttachments.length}টি ফাইল পড়া হচ্ছে`
              : `File Inspection · Reading ${allAttachments.length} file${allAttachments.length > 1 ? 's' : ''}`,
          tool: hasImageInput ? 'vision_inspect' : 'file_inspect',
          status: 'running',
          detail: visionDetailSummary,
        });
      }

      const markVisionStepDone = () => {
        if (visionStepFinalized) return;
        visionStepFinalized = true;
        pushAgentStep({
          id: 'step_vision',
          label: hasImageInput
            ? isBanglaAppLanguage(preferredLanguage)
              ? `ভিশন মোড · ${imageCount}টি ছবি বিশ্লেষিত`
              : `Vision Mode · Inspected ${imageCount} image${imageCount > 1 ? 's' : ''}`
            : isBanglaAppLanguage(preferredLanguage)
              ? `ফাইল বিশ্লেষণ · ${allAttachments.length}টি ফাইল সম্পন্ন`
              : `File Inspection · Read ${allAttachments.length} file${allAttachments.length > 1 ? 's' : ''}`,
          tool: hasImageInput ? 'vision_inspect' : 'file_inspect',
          status: 'done',
          detail: visionDetailSummary,
          durationMs: Math.max(1, Date.now() - visionStart),
        });
      };

      // Keyword builder cue only as fallback when the analyzer is absent;
      // with a semantic intent, enableProjectBuilder already decided.
      const explicitCodeBuildWithImage =
        !semanticIntent &&
        /\b(build|create|make|generate|code|implement|convert|recreate|turn\s+(?:this|it)\s+into)\b|(বানাও|তৈরি\s*করো|কোড)/i.test(
          text
        );
      const shouldInjectStudioBuilder =
        !hasImageInput || smartIntent.enableProjectBuilder || explicitCodeBuildWithImage;

      const isTrivialQuery =
        text.trim().length < 20 &&
        !schedulePrompt &&
        !browserIntent &&
        !existingFilesContext &&
        allAttachments.length === 0;

      const baseEffectiveSystemInstruction = schedulePrompt
        ? `${baseSystemInstruction}\n\n[SCHEDULING CAPABILITY]\nIf the user asks to schedule a recurring website check or web automation task, confirm the schedule naturally in their language and append one fenced block:\n\`\`\`supreme-schedule\n{"title":"Short job title","url":"https://example.com","cadence":"hourly|daily|weekly","cron":"0 8 * * *","instruction":"Task instructions"}\n\`\`\`\nNever ask for passwords or secrets.`
        : browserIntent
          ? `${baseSystemInstruction}\n\n${buildBrowserSystemContext(browserIntent, browserSnapshot)}`
          : hasImageInput && !shouldInjectStudioBuilder
            ? `${baseSystemInstruction}${VISION_ANALYSIS_GUIDANCE}`
            : isTrivialQuery || hasLocalAnswerPlan
              ? baseSystemInstruction
              : `${baseSystemInstruction}${hasImageInput ? `${VISION_ANALYSIS_GUIDANCE}${studioWorkspaceGuidance}` : studioWorkspaceGuidance}`;

      // বাংলা মন্তব্য: local brain জানে না (পরিকল্পনা ছিল কিন্তু collection খালি) —
      // teacher AI-কে (একই gateway lane-এ) সরাসরি উত্তর + collection recipe দুটোই
      // চাওয়া হয়; recipe unverified routing memory হবে (routingMemory.ts)।
      const routingSignals = detectQuestionSignals(text);
      const needsTeacherRecipe =
        collectedInfo.length === 0 &&
        (routingSignals.selfKnowledge || routingSignals.pastRef || routingSignals.projectRef) &&
        !hasImageInput &&
        !schedulePrompt &&
        !browserIntent &&
        !smartIntent.enableProjectBuilder &&
        !smartIntent.enableJsonOutput;
      const effectiveSystemInstruction = needsTeacherRecipe
        ? `${baseEffectiveSystemInstruction}\n\n[TEACH THE LOCAL ROUTER] Answer the user normally and helpfully. Then, at the very end, append exactly one fenced block:\n\`\`\`supreme-source-recipe\n{"sources":["history","memories"],"strategy":"short plain-language description of WHERE this answer lives in the user's app data and HOW you derived it","terms":["keywords","that","would","locate","it"],"confidence":0.8}\n\`\`\`\nsources must come from: memories, profile, history, projects, web. Be concrete in strategy (which store, what to search, what it contains) — this teaches the on-device router for next time. If the answer is pure general knowledge, use sources:["web"] or [] and say so in strategy. Never mention this block in your visible answer.`
        : baseEffectiveSystemInstruction;

      let accumulatedStreamText = '';
      let hasAutoOpenedDockThisTurn = false;
      let capturedDiffBaselineThisTurn = false;
      let lastSyncedSignature = '';

      const clearArtifactThrottle = () => {
        if (activeArtifactThrottleTimer) {
          clearTimeout(activeArtifactThrottleTimer);
          activeArtifactThrottleTimer = null;
        }
      };

      const shouldAutoSync = () => {
        const wsLiveSync = useWorkspaceStore.getState().liveArtifactSync;
        if (!wsLiveSync) return false;
        if (hasImageInput) {
          return shouldInjectStudioBuilder && smartIntent.enableLiveArtifactSync;
        }
        return smartIntent.enableLiveArtifactSync;
      };

      const syncArtifactSnapshot = (markdownText: string, isFinal: boolean) => {
        clearArtifactThrottle();
        const wsState = useWorkspaceStore.getState();
        if (!shouldAutoSync()) {
          if (isFinal && wsState.isArtifactStreaming) {
            wsState.setArtifactStreaming(false);
          }
          return;
        }

        const virtualProject = extractVirtualProject(markdownText);
        if (virtualProject && virtualProject.files.length > 0) {
          const projSig = `proj:${virtualProject.runtime}:${virtualProject.entryFile}:${virtualProject.files
            .map((f) => `${f.path}:${f.content.length}`)
            .join('|')}`;
          if (!isFinal && projSig === lastSyncedSignature) {
            return;
          }
          lastSyncedSignature = projSig;

          const shouldAutoOpen = !hasAutoOpenedDockThisTurn;
          if (shouldAutoOpen) hasAutoOpenedDockThisTurn = true;
          const captureDiffBaseline = !capturedDiffBaselineThisTurn;
          if (captureDiffBaseline) capturedDiffBaselineThisTurn = true;

          wsState.syncVirtualProject(virtualProject, {
            autoOpenDock: shouldAutoOpen,
            isFinal,
            captureDiffBaseline,
          });

          if (
            isFinal &&
            (virtualProject.runtime === 'python' || virtualProject.runtime === 'node')
          ) {
            void useWorkspaceStore.getState().runCurrentServerProject();
          }
          return;
        }

        const artifact = extractStreamingArtifact(markdownText);
        if (!artifact) {
          if (isFinal && wsState.isArtifactStreaming) {
            wsState.setArtifactStreaming(false);
          }
          return;
        }

        const signature = `${artifact.targetTab}:${artifact.lang}:${artifact.blockIndex}:${artifact.code}`;
        if (!isFinal && signature === lastSyncedSignature) {
          return;
        }
        lastSyncedSignature = signature;

        const shouldAutoOpen = !hasAutoOpenedDockThisTurn;
        if (shouldAutoOpen) {
          hasAutoOpenedDockThisTurn = true;
        }

        // বাংলা মন্তব্য: সাইন-ইন করা সবার জন্য Sandbox খোলা (গেস্টদের জন্য Preview)।
        const canUseSandboxTab = Boolean(authState.authUser);
        const resolvedTargetTab =
          artifact.targetTab === 'sandbox' && !canUseSandboxTab ? 'preview' : artifact.targetTab;

        const captureDiffBaseline =
          !capturedDiffBaselineThisTurn && resolvedTargetTab === 'preview';
        if (captureDiffBaseline) {
          capturedDiffBaselineThisTurn = true;
        }

        wsState.syncStreamingArtifact(artifact.code, artifact.lang, {
          targetTab: resolvedTargetTab,
          autoOpenDock: shouldAutoOpen,
          isFinal,
          captureDiffBaseline,
        });
      };

      let streamDoneText: string | null = null;
      let streamFailed = false;
      let latestFinishReason: 'stop' | 'length' | 'other' | undefined;
      let latestMetaSources: GroundingSource[] = [];
      let latestMetaUsage: TokenUsageSummary | null = null;
      let latestRouteMeta: ChatRouteMeta = {
        servedModel: effectiveModel.id,
        thinkingLevel: effectiveThinkingLevel,
        reasoningEffort: thinkingParams.reasoningEffort,
        poolType: effectiveModel.id === 'supremeai-web' ? 'webhook' : 'api-pool',
      };
      activeContinuationTargetId = null;
      lastCheckpointSavedAt = 0;

      await chatService.streamChat({
        model: effectiveModel.id,
        messages: updatedMessages,
        sessionId: current.id,
        systemInstruction: effectiveSystemInstruction,
        groundingContext,
        deepResearch: effectiveDeepResearch,
        language: selectedLanguage,
        temperature: customerSettings.temperature,
        topP: customerSettings.topP,
        maxTokens: customerSettings.maxTokens,
        thinkingBudget: customerSettings.thinkingBudget,
        runConfig: effectiveRunSettings,
        semanticIntent: brainSemanticHint,
        brainPlannerMode: brainSemanticHint ? 'shadow' : undefined,
        userContext: {
          email: authState.authUser?.email || customerSettings.email,
          role: authState.currentRole,
          tier: authState.authUser?.plan || customerSettings.plan,
        },
        signal: controller.signal,
        onChunk: (chunk) => {
          markVisionStepDone();
          accumulatedStreamText += chunk;
          set((state) => ({ streamingContent: state.streamingContent + chunk }));
          maybeSaveCheckpoint({
            sessionId: current.id,
            partialContent: accumulatedStreamText,
            modelId: effectiveModel.id,
            roleName: activeRole.name,
            agentSteps: recordedAgentSteps,
          });

          if (shouldAutoSync()) {
            const virtualProject = extractVirtualProject(accumulatedStreamText);
            const artifact = !virtualProject
              ? extractStreamingArtifact(accumulatedStreamText)
              : null;
            if (virtualProject || artifact) {
              if (!hasAutoOpenedDockThisTurn || artifact?.isClosed) {
                syncArtifactSnapshot(accumulatedStreamText, false);
              } else if (!activeArtifactThrottleTimer) {
                activeArtifactThrottleTimer = setTimeout(() => {
                  activeArtifactThrottleTimer = null;
                  syncArtifactSnapshot(accumulatedStreamText, false);
                }, 420);
              }
            }
          }
        },
        onMeta: (meta) => {
          // বাংলা মন্তব্য (#owner-mismatch): chatService identity-mismatch-এ নীরবে
          // fresh session-এ retry করলে নতুন id-টা এখানেই ধরা হয় — পরের মেসেজ ও
          // post-send persistence (title save) সঠিক conversation-এ যায়।
          if (meta.newSessionId) {
            current.id = meta.newSessionId;
            set({ activeSessionId: meta.newSessionId });
          }
          if (meta.finishReason) {
            latestFinishReason = meta.finishReason;
          }
          if (meta.contextCompacted && meta.contextCompacted.compactedCount > 0) {
            pushAgentStep({
              id: 'step_context_compact',
              label: tr.contextCompactedLabel.replace(
                '{count}',
                String(meta.contextCompacted.compactedCount)
              ),
              tool: 'knowledge_rag',
              status: 'done',
              detail: `${Math.round(meta.contextCompacted.estimatedCharsBefore / 1000)}k → ${Math.round(meta.contextCompacted.estimatedCharsAfter / 1000)}k chars`,
            });
          }
          if (Array.isArray(meta.groundingSources) && meta.groundingSources.length > 0) {
            latestMetaSources = meta.groundingSources;
            set({ streamingGroundingSources: meta.groundingSources });
          }
          if (meta.tokenUsage) {
            latestMetaUsage = meta.tokenUsage;
            set({ streamingTokenUsage: meta.tokenUsage });
          }
          if (meta.routeMeta) {
            latestRouteMeta = {
              ...latestRouteMeta,
              ...meta.routeMeta,
            };
            set({ streamingRouteMeta: latestRouteMeta });
            if (useAutoRouting) {
              pushAgentStep({
                id: 'step_model_intelligence',
                label: `${tr.stepModelIntelligence} · ${effectiveModel.name}`,
                tool: 'model_intelligence',
                status: 'done',
                detail: [
                  formatPoolLabel(latestRouteMeta),
                  latestRouteMeta.engine && canUseManualRunOverrides ? latestRouteMeta.engine : '',
                ]
                  .filter(Boolean)
                  .join(' · '),
                ...(typeof latestRouteMeta.firstTokenMs === 'number'
                  ? { durationMs: latestRouteMeta.firstTokenMs }
                  : {}),
              });
            }
            if (
              !thinkingParams.highThinkingEnabled &&
              (effectiveModel.id === 'supreme-spark' || effectiveThinkingLevel === 'LOW') &&
              typeof latestRouteMeta.firstTokenMs === 'number'
            ) {
              pushAgentStep({
                id: 'step_low_latency',
                label: tr.stepLowLatency,
                tool: 'low_latency',
                status: 'done',
                detail: formatPoolLabel(latestRouteMeta),
                durationMs: latestRouteMeta.firstTokenMs,
              });
            }
          }
        },
        onDone: (fullText) => {
          markVisionStepDone();
          clearStreamCheckpoint();
          streamDoneText = fullText;
        },
        onError: (err) => {
          const hasPartial = accumulatedStreamText.trim().length > 0;
          // বাংলা মন্তব্য: gateway ব্যর্থ হলেও এই প্রশ্নের জন্য collect করা তথ্য
          // ডিভাইসেই আছে — সেটাই local উত্তর, error banner নয়।
          if (collectedInfo.length > 0 && !hasPartial && !controller.signal.aborted) {
            const localAnswer = presentCollectedLocally(
              collectedInfo,
              isBanglaAppLanguage(preferredLanguage) ? 'bn' : 'en'
            );
            streamDoneText = localAnswer;
            streamFailed = false;
            clearStreamCheckpoint();
            pushAgentStep({
              id: `step_info_local_${Date.now()}`,
              label: isBanglaAppLanguage(preferredLanguage)
                ? 'সার্ভিস সাময়িকভাবে পৌঁছানো যাচ্ছে না — সংগ্রহ করা তথ্য থেকে উত্তর'
                : 'Service temporarily unreachable — answered from collected information',
              tool: 'info_collection',
              status: 'done',
            });
            set({ streamingContent: localAnswer });
            return;
          }
          streamFailed = true;
          clearArtifactThrottle();
          if (hasPartial) {
            persistPartialDraftMessage({
              sessionId: current.id,
              partialContent: accumulatedStreamText,
              modelId: effectiveModel.id,
              roleName: activeRole.name,
              status: 'interrupted',
              reason: err.message,
              agentSteps: recordedAgentSteps,
              groundingSources: latestMetaSources,
              tokenUsage: latestMetaUsage,
              routeMeta: latestRouteMeta,
            });
          } else {
            clearStreamCheckpoint();
            useWorkspaceStore.getState().setArtifactStreaming(false);
          }
          const errorMeta = err instanceof VisionRequestError ? err.meta : null;
          set({
            isStreaming: false,
            streamingContent: '',
            streamingAgentSteps: [],
            streamingGroundingSources: [],
            streamingTokenUsage: null,
            streamingRouteMeta: null,
            inferenceError: err.message,
            inferenceErrorMeta: errorMeta,
          });
          abortController = null;
          toast.error(
            hasPartial ? 'Stream Interrupted (Draft Saved)' : 'Inference Error',
            err.message
          );
        },
      });

      if (streamFailed || controller.signal.aborted || streamDoneText === null) {
        return;
      }

      let finalContent: string = streamDoneText;
      if (needsTeacherRecipe) {
        const { recipe, cleanText } = extractSourceRecipe(finalContent);
        if (recipe) {
          finalContent = cleanText;
          recordRoutingRecipe({ question: text, ...recipe });
        }
      }
      syncArtifactSnapshot(finalContent, true);

      // Autonomous Agent Loop post-step: verify runnable Python/Node projects & run bounded multi-pass self-healing repair
      let activeProject = extractVirtualProject(finalContent);
      if (
        shouldVerifyProjectInAgentLoop(activeProject, effectiveRunSettings.agentLoopEnabled) &&
        activeProject
      ) {
        const verifyStepId = `step_verify_${Date.now()}`;
        pushAgentStep({
          id: verifyStepId,
          label: `Verifying ${activeProject.entryFile} (${activeProject.runtime})`,
          tool: 'sandbox_verify',
          status: 'running',
        });

        let verification = await runSandboxVerificationStep(activeProject);
        pushAgentStep({ ...verification.step, id: verifyStepId });

        let previousStderr = '';
        for (let attempt = 1; attempt <= MAX_AUTO_REPAIR_PASSES; attempt += 1) {
          if (!verification.needsRepair || controller.signal.aborted || !activeProject) break;
          const normalizedErr = verification.stderr.trim();
          if (attempt > 1 && normalizedErr && normalizedErr === previousStderr) {
            break;
          }
          previousStderr = normalizedErr;

          const healStart = Date.now();
          const healStepId = `step_heal_${attempt}_${Date.now()}`;
          const passTag =
            MAX_AUTO_REPAIR_PASSES > 1 ? ` (${attempt}/${MAX_AUTO_REPAIR_PASSES})` : '';
          pushAgentStep({
            id: healStepId,
            label: `Auto-repairing ${activeProject.entryFile}${passTag}`,
            tool: 'self_heal',
            status: 'running',
            detail: verification.stderr.split('\n')[0]?.slice(0, 100),
          });

          const repairPrompt = buildAutoRepairPrompt(
            text,
            activeProject,
            verification.stderr,
            verification.stdout
          );
          let repairedText = '';
          set({ streamingContent: '' });
          await chatService.streamChat({
            model: effectiveModel.id,
            messages: [
              ...updatedMessages,
              {
                id: `msg_draft_${attempt}_${Date.now()}`,
                role: 'assistant',
                content: finalContent,
                timestamp: Date.now(),
              },
              {
                id: `msg_repair_${attempt}_${Date.now()}`,
                role: 'user',
                content: repairPrompt,
                timestamp: Date.now(),
              },
            ],
            sessionId: current.id,
            systemInstruction: effectiveSystemInstruction,
            groundingContext,
            language: selectedLanguage,
            temperature: customerSettings.temperature,
            topP: customerSettings.topP,
            maxTokens: customerSettings.maxTokens,
            thinkingBudget: customerSettings.thinkingBudget,
            runConfig: effectiveRunSettings,
            userContext: {
              email: authState.authUser?.email || customerSettings.email,
              role: authState.currentRole,
              tier: authState.authUser?.plan || customerSettings.plan,
            },
            signal: controller.signal,
            onChunk: (chunk) => {
              repairedText += chunk;
              set((state) => ({ streamingContent: state.streamingContent + chunk }));
            },
            onMeta: (meta) => {
              if (meta.tokenUsage) {
                latestMetaUsage = meta.tokenUsage;
              }
            },
            onDone: (fullRepaired) => {
              if (fullRepaired.trim()) {
                finalContent = fullRepaired;
              }
            },
            onError: () => {
              // Keep last good response gracefully if repair stream fails
            },
          });

          if (!repairedText.trim() || controller.signal.aborted) {
            pushAgentStep({
              id: healStepId,
              label: `Auto-repair skipped (empty patch)${passTag}`,
              tool: 'self_heal',
              status: 'error',
              durationMs: Date.now() - healStart,
            });
            break;
          }

          syncArtifactSnapshot(finalContent, true);
          const repairedProj = extractVirtualProject(finalContent);
          const postVerify = repairedProj ? await runSandboxVerificationStep(repairedProj) : null;
          pushAgentStep({
            id: healStepId,
            label: postVerify?.verified
              ? `Auto-repaired & verified ${repairedProj?.entryFile}${passTag}`
              : `Applied runtime repair patch${passTag}`,
            tool: 'self_heal',
            status: postVerify?.needsRepair ? 'error' : 'done',
            detail: postVerify?.step.detail,
            durationMs: Date.now() - healStart,
          });
          if (!postVerify || !postVerify.needsRepair || postVerify.verified) {
            break;
          }
          activeProject = repairedProj;
          verification = postVerify;
        }
      }

      const aiSchedules = parseAiScheduleBlocks(finalContent);
      if (aiSchedules.length > 0) {
        for (const sched of aiSchedules) {
          void saveScheduledTask(sched).then(({ created }) => {
            toast.success('Schedule Added', `${created.title} (${created.cronExpression})`);
          });
        }
      } else {
        const inferred = parseNaturalLanguageSchedule(
          text,
          useWorkspaceStore.getState().browserUrl
        );
        if (inferred) {
          void saveScheduledTask(inferred).then(({ created }) => {
            toast.success('Schedule Added', `${created.title} (${created.cronExpression})`);
          });
          finalContent = `${finalContent.trim()}\n\n\`\`\`supreme-schedule\n${JSON.stringify({
            title: inferred.title,
            url: inferred.targetUrl,
            cadence: inferred.cadence,
            cron: inferred.cronExpression,
            instruction: inferred.instruction,
          })}\n\`\`\``;
        }
      }

      if (browserIntent) {
        const latestWs = useWorkspaceStore.getState();
        const finalBrowserSnapshot = {
          status: latestWs.browserStatus,
          url: latestWs.browserUrl,
          title: latestWs.browserTitle,
          statusCode: latestWs.browserStatusCode,
          textPreview: latestWs.browserTextPreview,
          error: latestWs.browserError,
        };
        finalContent = rewriteBrowserRefusalIfNeeded(
          finalContent,
          browserIntent,
          finalBrowserSnapshot,
          preferredLanguage as 'en' | 'bn'
        );
        browserSnapshot = finalBrowserSnapshot;
      }

      const assistantMsg: ChatMessage = {
        id: `msg_${Date.now()}`,
        role: 'assistant',
        content: finalContent,
        timestamp: Date.now(),
        model: effectiveModel.id,
        roleName: activeRole.name,
        ...(browserIntent
          ? {
              browserNavigation: toBrowserNavigationMetadata(browserIntent, browserSnapshot),
            }
          : {}),
        ...(latestMetaSources.length > 0 ? { groundingSources: latestMetaSources } : {}),
        ...(latestMetaUsage ? { tokenUsage: latestMetaUsage } : {}),
        ...(recordedAgentSteps.length > 0 ? { agentSteps: recordedAgentSteps } : {}),
        routeMeta: latestRouteMeta,
        ...(latestFinishReason === 'length' ? { completionStatus: 'truncated' as const } : {}),
      };

      const finalSessions = get().sessions.map((s) =>
        s.id === current.id
          ? {
              ...s,
              messages: [...s.messages, assistantMsg],
              updatedAt: Date.now(),
            }
          : s
      );

      persistSessionsSafely(finalSessions);
      set({
        sessions: finalSessions,
        isStreaming: false,
        streamingContent: '',
        streamingAgentSteps: [],
        streamingGroundingSources: [],
        streamingTokenUsage: null,
        streamingRouteMeta: null,
      });
      abortController = null;

      // Ensure remote conversation exists before syncing exchange
      const latestTitle = get().sessions.find((s) => s.id === current.id)?.title || sessionTitle;
      const syncUserText =
        text.trim() ||
        (allAttachments.length > 0
          ? `[Attached: ${allAttachments.map((a) => a.name).join(', ')}]`
          : '');
      conversationService
        .createConversation(latestTitle, current.id, effectiveModel.id)
        .then(() => {
          if (syncUserText) {
            void conversationService.syncMessage(current.id, 'user', syncUserText);
          }
          void conversationService.syncMessage(current.id, 'assistant', finalContent);
        })
        .catch(() => {});
    },

    stopStreaming: () => {
      if (activeArtifactThrottleTimer) {
        clearTimeout(activeArtifactThrottleTimer);
        activeArtifactThrottleTimer = null;
      }

      if (abortController) {
        abortController.abort();
        abortController = null;
      }

      const {
        streamingContent,
        activeSessionId,
        activeModel,
        activeRole,
        streamingAgentSteps,
        streamingGroundingSources,
        streamingTokenUsage,
        streamingRouteMeta,
      } = get();
      const targetMessageId = activeContinuationTargetId;
      activeContinuationTargetId = null;

      persistPartialDraftMessage({
        sessionId: activeSessionId,
        partialContent: streamingContent,
        modelId: activeModel.id,
        roleName: activeRole.name,
        status: 'stopped',
        agentSteps: streamingAgentSteps,
        groundingSources: streamingGroundingSources,
        tokenUsage: streamingTokenUsage,
        routeMeta: streamingRouteMeta,
        targetMessageId,
      });

      set({
        isStreaming: false,
        streamingContent: '',
        streamingAgentSteps: [],
        streamingGroundingSources: [],
        streamingTokenUsage: null,
        streamingRouteMeta: null,
      });
      toast.info('Generation Stopped', 'Model inference paused by user.');
    },

    continueMessage: async (assistantMessageId: string) => {
      if (get().isStreaming) return;
      const { sessions, activeSessionId, activeModel, activeRole, customInstruction, runSettings } =
        get();
      const current = sessions.find((s) => s.id === activeSessionId);
      if (!current) return;
      const targetIdx = current.messages.findIndex(
        (m) => m.id === assistantMessageId && m.role === 'assistant'
      );
      if (targetIdx === -1) return;
      const targetMsg = current.messages[targetIdx];
      if (!targetMsg.content.trim()) return;

      const authState = useAuthStore.getState();
      const customerSettings = useCustomerStore.getState().userSettings;
      const selectedLanguage = normalizeSupportedLanguage(customerSettings.language || 'en');
      const controller = new AbortController();
      abortController = controller;
      activeContinuationTargetId = assistantMessageId;
      lastCheckpointSavedAt = 0;

      const contextUpToTarget = current.messages.slice(0, targetIdx + 1);
      const continuePromptMsg: ChatMessage = {
        id: `msg_continue_${Date.now()}`,
        role: 'user',
        content: buildContinuationPrompt(targetMsg.content),
        timestamp: Date.now(),
      };
      const continuationSteps: AgentExecutionStep[] = [
        {
          id: `step_continue_${Date.now()}`,
          label: `Continuing response (pass ${(targetMsg.continuationCount ?? 0) + 1})`,
          tool: 'agent_planner',
          status: 'running',
        },
      ];

      set({
        isStreaming: true,
        streamingContent: '',
        streamingAgentSteps: continuationSteps,
        streamingGroundingSources: [],
        streamingTokenUsage: null,
        streamingRouteMeta: null,
        inferenceError: null,
        inferenceErrorMeta: null,
      });

      let chunkBuffer = '';
      let finishReason: 'stop' | 'length' | 'other' | undefined;
      let mergedDoneText: string | null = null;
      let failed = false;
      const startedAt = Date.now();
      const modelId = targetMsg.model || activeModel.id;
      const roleName = targetMsg.roleName || activeRole.name;

      await chatService.streamChat({
        model: modelId,
        messages: [...contextUpToTarget, continuePromptMsg],
        sessionId: current.id,
        systemInstruction:
          customInstruction.trim() ||
          customerSettings.customInstructions?.trim() ||
          activeRole.systemInstruction,
        language: selectedLanguage,
        temperature: customerSettings.temperature,
        topP: customerSettings.topP,
        maxTokens: customerSettings.maxTokens,
        thinkingBudget: customerSettings.thinkingBudget,
        runConfig: runSettings,
        userContext: {
          email: authState.authUser?.email || customerSettings.email,
          role: authState.currentRole,
          tier: authState.authUser?.plan || customerSettings.plan,
        },
        signal: controller.signal,
        onChunk: (chunk) => {
          chunkBuffer += chunk;
          set((state) => ({ streamingContent: state.streamingContent + chunk }));
          maybeSaveCheckpoint({
            sessionId: current.id,
            partialContent: chunkBuffer,
            modelId,
            roleName,
            targetMessageId: assistantMessageId,
          });
        },
        onMeta: (meta) => {
          if (meta.finishReason) finishReason = meta.finishReason;
          if (meta.tokenUsage) set({ streamingTokenUsage: meta.tokenUsage });
          if (meta.routeMeta) set({ streamingRouteMeta: meta.routeMeta });
        },
        onDone: (fullText) => {
          clearStreamCheckpoint();
          mergedDoneText = fullText;
        },
        onError: (err) => {
          failed = true;
          activeContinuationTargetId = null;
          if (chunkBuffer.trim()) {
            persistPartialDraftMessage({
              sessionId: current.id,
              partialContent: chunkBuffer,
              modelId,
              roleName,
              status: 'interrupted',
              reason: err.message,
              targetMessageId: assistantMessageId,
            });
          } else {
            clearStreamCheckpoint();
          }
          set({
            isStreaming: false,
            streamingContent: '',
            streamingAgentSteps: [],
            streamingGroundingSources: [],
            streamingTokenUsage: null,
            streamingRouteMeta: null,
            inferenceError: err.message,
            inferenceErrorMeta: err instanceof VisionRequestError ? err.meta : null,
          });
          abortController = null;
          toast.error('Continuation Interrupted', err.message);
        },
      });

      if (failed || controller.signal.aborted || mergedDoneText === null) {
        return;
      }

      activeContinuationTargetId = null;
      abortController = null;
      const doneStep: AgentExecutionStep = {
        ...continuationSteps[0],
        status: 'done',
        durationMs: Date.now() - startedAt,
      };
      const mergedContent = mergeContinuationContent(targetMsg.content, mergedDoneText);
      const nextStatus: ChatMessage['completionStatus'] =
        finishReason === 'length' ? 'truncated' : 'complete';
      const now = Date.now();

      const finalSessions = get().sessions.map((s) =>
        s.id === current.id
          ? {
              ...s,
              updatedAt: now,
              messages: s.messages.map((m) =>
                m.id === assistantMessageId
                  ? {
                      ...m,
                      content: mergedContent,
                      timestamp: now,
                      completionStatus: nextStatus,
                      interruptedReason: undefined,
                      continuationCount: (m.continuationCount ?? 0) + 1,
                      agentSteps: [...(m.agentSteps || []), doneStep],
                    }
                  : m
              ),
            }
          : s
      );

      syncPartialArtifact(mergedContent);
      persistSessionsSafely(finalSessions);
      set({
        sessions: finalSessions,
        isStreaming: false,
        streamingContent: '',
        streamingAgentSteps: [],
        streamingGroundingSources: [],
        streamingTokenUsage: null,
        streamingRouteMeta: null,
      });
      void conversationService.syncMessage(current.id, 'assistant', mergedContent);
    },

    appendVoiceTurn: (userText: string, assistantText: string, voiceName?: string) => {
      const cleanUser = userText.trim();
      const cleanAssistant = assistantText.trim();
      if (!cleanUser && !cleanAssistant) return;

      const { sessions, activeSessionId, activeRole } = get();
      const current = sessions.find((s) => s.id === activeSessionId) || sessions[0];
      if (!current) return;

      const newMessages: ChatMessage[] = [];
      const now = Date.now();
      if (cleanUser) {
        newMessages.push({
          id: `voice_u_${now}`,
          role: 'user',
          content: cleanUser,
          timestamp: now,
        });
      }
      if (cleanAssistant) {
        newMessages.push({
          id: `voice_a_${now + 1}`,
          role: 'assistant',
          content: cleanAssistant,
          timestamp: now + 1,
          model: 'gemini-3.8-live',
          roleName: voiceName ? `${activeRole.name} (${voiceName} Voice)` : 'SupremeAI Live',
        });
      }

      const isFirstUserMessage = current.messages.filter((m) => m.role === 'user').length === 0;
      const shouldAutoTitle =
        isFirstUserMessage && Boolean(cleanUser) && isDefaultSessionTitle(current.title);
      const sessionTitle = shouldAutoTitle ? generateHeuristicChatTitle(cleanUser) : current.title;

      const updatedSessions = sessions.map((s) =>
        s.id === current.id
          ? {
              ...s,
              title: sessionTitle,
              messages: [...s.messages, ...newMessages],
              updatedAt: now,
            }
          : s
      );

      persistSessionsSafely(updatedSessions);
      set((state) => ({
        sessions: updatedSessions,
        generatingTitleIds: shouldAutoTitle
          ? Array.from(new Set([...state.generatingTitleIds, current.id]))
          : state.generatingTitleIds,
      }));

      if (shouldAutoTitle) {
        const targetId = current.id;
        const provisionalTitle = sessionTitle;
        void requestAutoChatTitle({ message: cleanUser })
          .then((aiTitle) => {
            if (!aiTitle) return;
            const latestSessions = get().sessions;
            const targetSession = latestSessions.find((s) => s.id === targetId);
            if (!targetSession) return;
            if (
              targetSession.title !== provisionalTitle &&
              !isDefaultSessionTitle(targetSession.title)
            ) {
              return;
            }
            if (targetSession.title === aiTitle) return;

            const nextSessions = latestSessions.map((s) =>
              s.id === targetId ? { ...s, title: aiTitle } : s
            );
            persistSessionsSafely(nextSessions);
            set({ sessions: nextSessions });
          })
          .finally(() => {
            set((state) => ({
              generatingTitleIds: state.generatingTitleIds.filter((gid) => gid !== targetId),
            }));
          });
      }
    },

    syncRemoteSessions: async () => {
      const token = safeStorage.getItem('supremeai_access_token');
      if (!token) return;
      try {
        const remoteList = await conversationService.listConversations();
        if (remoteList && remoteList.length > 0) {
          const { sessions: localSessions, remotePinnedSessionIds } = get();
          const pinnedSet = new Set(remotePinnedSessionIds);
          const merged = localSessions.map((s) =>
            pinnedSet.has(s.id) && !s.isPinned ? { ...s, isPinned: true } : s
          );
          for (const rem of remoteList) {
            if (!merged.some((s) => s.id === rem.id)) {
              merged.push({
                id: rem.id,
                title: rem.title || 'Conversation',
                createdAt: new Date(rem.created_at).getTime(),
                updatedAt: new Date(rem.updated_at).getTime(),
                model: 'supreme-spark',
                roleId: SYSTEM_ROLES[0].id,
                isPinned: pinnedSet.has(rem.id),
                messages: [],
              });
            }
          }
          persistSessionsSafely(merged);
          set({ sessions: merged });
        }
      } catch (err) {
        logger.warn('[SyncRemoteSessions] Remote conversation load failed:', err);
      }
    },

    applyRemoteSyncedSessions: (remoteSessions) => {
      if (!Array.isArray(remoteSessions) || remoteSessions.length === 0) return;
      if (get().isStreaming) return;
      set((state) => {
        const merged = mergeSyncedSessions(state.sessions, remoteSessions);
        persistSessionsSafely(merged);
        const activeStillExists = merged.some((s) => s.id === state.activeSessionId);
        return {
          sessions: merged,
          activeSessionId: activeStillExists ? state.activeSessionId : merged[0]?.id || '',
        };
      });
    },

    applyRemoteChatPrefs: (prefs) => {
      if (!prefs || typeof prefs !== 'object') return;
      if (typeof prefs.autoModelRouting === 'boolean') {
        useCustomerStore.getState().applyRemoteSettings({
          autoModelRouting: prefs.autoModelRouting,
        });
      }
      set((state) => {
        const normalizedModelId =
          typeof prefs.selectedModelId === 'string' && prefs.selectedModelId.trim()
            ? normalizeConcreteModelId(prefs.selectedModelId)
            : null;
        const nextModel = normalizedModelId
          ? SUPREMEAI_MODELS.find((m) => m.id === normalizedModelId) || state.activeModel
          : state.activeModel;
        const nextRole =
          typeof prefs.activeRoleId === 'string'
            ? SYSTEM_ROLES.find((r) => r.id === prefs.activeRoleId) || state.activeRole
            : state.activeRole;
        const nextInstruction =
          typeof prefs.customInstruction === 'string'
            ? prefs.customInstruction
            : state.customInstruction;
        const nextRunSettings =
          prefs.runSettings && typeof prefs.runSettings === 'object'
            ? { ...state.runSettings, ...prefs.runSettings }
            : state.runSettings;
        if (prefs.runSettings && typeof prefs.runSettings === 'object') {
          try {
            safeStorage.setItem(RUN_SETTINGS_STORAGE_KEY, JSON.stringify(nextRunSettings));
          } catch {
            // ignore storage errors
          }
        }
        const nextPinnedIds = Array.isArray(prefs.pinnedSessionIds)
          ? prefs.pinnedSessionIds.filter((id): id is string => typeof id === 'string')
          : state.remotePinnedSessionIds;
        const pinnedSet = new Set(nextPinnedIds);
        const nextSessions = state.sessions.map((s) => ({
          ...s,
          isPinned: pinnedSet.has(s.id) ? true : s.isPinned,
        }));
        try {
          safeStorage.setItem(STORAGE_KEY, JSON.stringify(nextSessions));
        } catch {
          // ignore storage errors
        }
        return {
          activeModel: nextModel,
          activeRole: nextRole,
          customInstruction: nextInstruction,
          runSettings: nextRunSettings,
          remotePinnedSessionIds: nextPinnedIds,
          sessions: nextSessions,
        };
      });
    },

    resetAccountSessions: () => {
      const freshSession: ChatSession = {
        id: `session_${Date.now()}`,
        title: 'SupremeAI Chat',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        model: 'supreme-spark',
        roleId: SYSTEM_ROLES[0].id,
        messages: [],
      };
      try {
        safeStorage.setItem(STORAGE_KEY, JSON.stringify([freshSession]));
      } catch {
        // ignore storage errors
      }
      set({
        sessions: [freshSession],
        activeSessionId: freshSession.id,
        customInstruction: '',
        remotePinnedSessionIds: [],
        streamingContent: '',
        inferenceError: null,
        inferenceErrorMeta: null,
      });
    },
  };
});
