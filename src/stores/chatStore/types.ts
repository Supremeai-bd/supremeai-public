import type {
  AgentExecutionStep,
  ChatAttachment,
  ChatRouteMeta,
  ChatSession,
  GroundingSource,
  KnowledgeDoc,
  ModelDetail,
  RolePersona,
  TokenUsageSummary,
  WorkbenchRunSettings,
} from '../../types';
import type { ClassifiedVisionError } from '../../shared/visionRouting';
import type { IntentOrchestrationResult } from '../../services/intentOrchestrator';
import type { PendingTaskApproval } from '../../shared/agentTypes';

export interface ChatState {
  sessions: ChatSession[];
  activeSessionId: string;
  activeModel: ModelDetail;
  activeRole: RolePersona;
  customInstruction: string;
  runSettings: WorkbenchRunSettings;
  isStreaming: boolean;
  streamingContent: string;
  streamingAgentSteps: AgentExecutionStep[];
  streamingGroundingSources: GroundingSource[];
  streamingTokenUsage: TokenUsageSummary | null;
  streamingRouteMeta: ChatRouteMeta | null;
  lastPlanSummary: string | null;
  pendingTaskApproval: PendingTaskApproval | null;
  inferenceError: string | null;
  inferenceErrorMeta: ClassifiedVisionError | null;
  generatingTitleIds: string[];
  remotePinnedSessionIds: string[];
  isPromptModalOpen: boolean;

  // Session Management Actions
  selectSession: (id: string) => Promise<void> | void;
  deleteSession: (id: string) => void;
  renameSession: (id: string, newTitle: string) => void;
  togglePinSession: (id: string) => void;
  createNewSession: () => void;
  branchSession: (sourceSessionId?: string, upToMessageId?: string) => string;
  clearCurrentThread: () => void;
  exportThread: (format: 'markdown' | 'text' | 'json') => void;
  syncRemoteSessions: () => Promise<void>;
  applyRemoteSyncedSessions: (remoteSessions: ChatSession[]) => void;
  applyRemoteChatPrefs: (prefs: {
    selectedModelId?: string;
    autoModelRouting?: boolean;
    activeRoleId?: string;
    customInstruction?: string;
    runSettings?: Partial<WorkbenchRunSettings>;
    pinnedSessionIds?: string[];
  }) => void;
  resetAccountSessions: () => void;

  // Model & Role Actions
  selectModel: (model: ModelDetail) => void;
  setCustomInstruction: (instruction: string) => void;
  updateRunSettings: (patch: Partial<WorkbenchRunSettings>) => void;
  setIsPromptModalOpen: (open: boolean) => void;

  // Inference Actions
  sendMessage: (
    text: string,
    attachment?: ChatAttachment,
    groundingDocs?: KnowledgeDoc[],
    deepResearch?: boolean,
    extraAttachments?: ChatAttachment[],
    precomputedIntent?: IntentOrchestrationResult
  ) => Promise<void>;
  regenerateMessage: (assistantMessageId: string) => Promise<void>;
  continueMessage: (assistantMessageId: string) => Promise<void>;
  editAndResendMessage: (userMessageId: string, newText: string) => Promise<void>;
  appendVoiceTurn: (userText: string, assistantText: string, voiceName?: string) => void;
  stopStreaming: () => void;
  clearInferenceError: () => void;
  approvePendingTask: () => Promise<void>;
  dismissPendingTask: () => void;
  clearPendingTaskApproval: () => void;
}
