import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatStore } from './useChatStore';
import { chatService } from '../services/chatService';
import { conversationService } from '../services/conversationService';
import {
  clearSavedMemoriesCache,
  userMemoryService,
  type SavedMemory,
} from '../services/userMemoryService';
import { apiClient } from '../services/apiClient';
import {
  clearRoutingMemory,
  loadRoutingMemory,
  recordRoutingRecipe,
} from '../services/routingMemory';
import type { ChatMessage } from '../types';
import type { IntentOrchestrationResult } from '../services/intentOrchestrator';

/**
 * বাংলা মন্তব্য: answer-source routing — যেকোনো প্রশ্নে system ঠিক করে উত্তর
 * কোথায় আছে (memories/history/…), সেখান থেকে collect করে grounding দেয়।
 * Gateway ব্যর্থ হলেও collected info থেকেই local উত্তর — raw 500 banner নয়।
 * (কোনো নির্দিষ্ট প্রশ্ন hardcode করা নয়; analyzer jsdom-এ unavailable বলে
 * signals fallback পথটাই এখানে যাচাই হয়।)
 */
const MEMORIES: SavedMemory[] = [
  {
    id: 'm1',
    content: 'Prefers Bangla answers',
    kind: 'preference',
    source: 'chatgpt',
    sourceRef: null,
    createdBy: 'user',
    status: 'confirmed',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'm2',
    content: 'Lives in Comilla',
    kind: 'fact',
    source: 'claude',
    sourceRef: null,
    createdBy: 'user',
    status: 'confirmed',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
];

describe('useChatStore answer-source routing', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(conversationService, 'createConversation').mockResolvedValue(null as never);
    vi.spyOn(conversationService, 'syncMessage').mockResolvedValue(undefined as never);
    // আসল list() চলবে (cache seed হয় ওটার ভেতরে) — শুধু transport mock
    vi.spyOn(apiClient, 'get').mockResolvedValue({ memories: MEMORIES } as never);
    clearRoutingMemory();
    useChatStore.getState().createNewSession();
    // আগের test-এর seed করা sessions যেন leak না করে — শুধু নতুন session রাখো
    const freshId = useChatStore.getState().activeSessionId;
    useChatStore.setState({
      sessions: useChatStore.getState().sessions.filter((s) => s.id === freshId),
      isStreaming: false,
      streamingContent: '',
      streamingAgentSteps: [],
      inferenceError: null,
      inferenceErrorMeta: null,
    });
  });

  afterEach(() => {
    clearSavedMemoriesCache();
    vi.restoreAllMocks();
  });

  const activeMessages = (): ChatMessage[] => {
    const { sessions, activeSessionId } = useChatStore.getState();
    return sessions.find((s) => s.id === activeSessionId)?.messages ?? [];
  };

  it('answers "what do u know about me" from local data when the gateway errors — no banner', async () => {
    await userMemoryService.list();
    vi.spyOn(chatService, 'streamChat').mockImplementation(async (options) => {
      options.onError?.(new Error('The AI service hit a temporary error (HTTP 500).'));
    });

    await useChatStore.getState().sendMessage('what do u know about me');

    const state = useChatStore.getState();
    expect(state.inferenceError).toBeNull();
    expect(state.isStreaming).toBe(false);
    const assistant = activeMessages().filter((m) => m.role === 'assistant');
    expect(assistant).toHaveLength(1);
    expect(assistant[0].content).toContain('Prefers Bangla answers');
    expect(assistant[0].content).toContain('Lives in Comilla');
  });

  it('collects memories into grounding and keeps the model answer on success', async () => {
    await userMemoryService.list();
    let seenGrounding = '';
    vi.spyOn(chatService, 'streamChat').mockImplementation(async (options) => {
      seenGrounding = options.groundingContext ?? '';
      options.onChunk?.('model answer');
      options.onDone?.('model answer');
    });

    await useChatStore.getState().sendMessage('what do u know about me');

    expect(seenGrounding).toContain("[INFORMATION COLLECTED FROM THE USER'S OWN DATA");
    expect(seenGrounding).toContain('Prefers Bangla answers');
    const assistant = activeMessages().filter((m) => m.role === 'assistant');
    expect(assistant[0]?.content).toBe('model answer');
    expect(useChatStore.getState().inferenceError).toBeNull();
  });

  it('finds beforementioned details in OTHER sessions for past-oriented questions', async () => {
    const oldSession = {
      id: 's-old',
      title: 'Export planning',
      model: 'supremeai-api',
      roleId: 'generalist',
      createdAt: Date.now() - 86_400_000,
      updatedAt: Date.now() - 86_400_000,
      messages: [
        {
          id: 'old-u1',
          role: 'user' as const,
          content: 'Can ZXQWIDGET handle 40kg cartons?',
          timestamp: Date.now() - 86_400_000,
        },
        {
          id: 'old-a1',
          role: 'assistant' as const,
          content: 'Yes, the ZXQWIDGET line supports 40kg cartons.',
          timestamp: Date.now() - 86_399_000,
        },
      ],
    };
    const { sessions, activeSessionId } = useChatStore.getState();
    useChatStore.setState({ sessions: [...sessions, oldSession as never] });
    expect(activeSessionId).toBeTruthy();

    let seenGrounding = '';
    let seenInstruction = '';
    vi.spyOn(chatService, 'streamChat').mockImplementation(async (options) => {
      seenGrounding = options.groundingContext ?? '';
      seenInstruction = options.systemInstruction ?? '';
      options.onChunk?.('It supports 40kg cartons.');
      options.onDone?.('It supports 40kg cartons.');
    });

    await useChatStore.getState().sendMessage('what did we discuss about ZXQWIDGET?');

    expect(seenGrounding).toContain('ZXQWIDGET');
    expect(seenGrounding).toContain('Export planning');
    // local collection সফল — teacher recipe চাওয়ার দরকার নেই
    expect(seenInstruction).not.toContain('TEACH THE LOCAL ROUTER');
  });

  it('learns a recipe from the teacher AI when local brain does not know', async () => {
    await userMemoryService.list();
    let seenInstruction = '';
    const teacherAnswer = [
      'The ZXQWIDGET supports 40kg cartons.',
      '',
      '```supreme-source-recipe',
      JSON.stringify({
        sources: ['history'],
        strategy: 'Past conversations recorded the ZXQWIDGET carton tests.',
        terms: ['ZXQWIDGET', 'cartons'],
        confidence: 0.9,
      }),
      '```',
    ].join('\n');
    vi.spyOn(chatService, 'streamChat').mockImplementation(async (options) => {
      seenInstruction = options.systemInstruction ?? '';
      options.onChunk?.(teacherAnswer);
      options.onDone?.(teacherAnswer);
    });

    await useChatStore.getState().sendMessage('what did we discuss about ZXQWIDGET?');

    expect(seenInstruction).toContain('TEACH THE LOCAL ROUTER');
    const assistant = activeMessages().filter((m) => m.role === 'assistant');
    expect(assistant[0]?.content).toBe('The ZXQWIDGET supports 40kg cartons.');
    // recipe জমেছে unverified হিসেবে
    const memory = loadRoutingMemory();
    expect(memory).toHaveLength(1);
    expect(memory[0].status).toBe('unverified');
    expect(memory[0].sources).toEqual(['history']);
    expect(memory[0].strategy).toContain('ZXQWIDGET');
  });

  it('applies a learned recipe on a similar question and verifies it after reuse', async () => {
    await userMemoryService.list();
    const learned = recordRoutingRecipe({
      question: 'do you remember where I live?',
      sources: ['memories'],
      strategy: 'Home city is a saved memory; search with the city term.',
      terms: ['comilla'],
      confidence: 0.8,
    });
    vi.spyOn(chatService, 'streamChat').mockImplementation(async (options) => {
      options.onError?.(new Error('The AI service hit a temporary error (HTTP 500).'));
    });

    await useChatStore.getState().sendMessage('where do I live?');

    // gateway down, তবু learned recipe + local memory থেকে উত্তর
    const assistant = activeMessages().filter((m) => m.role === 'assistant');
    expect(assistant.at(-1)?.content).toContain('Lives in Comilla');
    expect(useChatStore.getState().inferenceError).toBeNull();
    let entry = loadRoutingMemory().find((e) => e.id === learned.id);
    expect(entry?.successes).toBe(1);
    expect(entry?.status).toBe('unverified');

    await useChatStore.getState().sendMessage('where do I live?');
    entry = loadRoutingMemory().find((e) => e.id === learned.id);
    expect(entry?.successes).toBe(2);
    expect(entry?.status).toBe('verified');
  });

  it('still surfaces the error banner when nothing was collected (ordinary question)', async () => {
    await userMemoryService.list();
    vi.spyOn(chatService, 'streamChat').mockImplementation(async (options) => {
      options.onError?.(new Error('The AI service hit a temporary error (HTTP 500).'));
    });

    await useChatStore.getState().sendMessage('what is the weather in Comilla today');

    expect(useChatStore.getState().inferenceError).toContain('HTTP 500');
    expect(activeMessages().filter((m) => m.role === 'assistant')).toHaveLength(0);
  });
  const geminiIntent = (overrides: Record<string, unknown>): IntentOrchestrationResult =>
    ({
      source: 'gemini',
      dashboardAction: 'none',
      autoOpenDockTab: 'none',
      answerSources: [],
      enableProjectBuilder: false,
      enableDeepResearch: false,
      enableSearchGrounding: false,
      enableJsonOutput: false,
      enableRag: false,
      matchedDocs: [],
      ragReason: 'none',
      enableLiveArtifactSync: false,
      recommendedModelId: 'supreme-spark',
      recommendedThinkingLevel: 'LOW',
      needsClarification: false,
      planSummary: 'Smart Assistant',
      inferredLanguage: 'en',
      ...overrides,
    }) as IntentOrchestrationResult;

  it('analyzer schedule goal injects scheduling guidance without schedule keywords', async () => {
    let seenInstruction = '';
    vi.spyOn(chatService, 'streamChat').mockImplementation(async (options) => {
      seenInstruction = options.systemInstruction ?? '';
      options.onChunk?.('done');
      options.onDone?.('done');
    });
    await useChatStore
      .getState()
      .sendMessage(
        'ping me about the report every now and then',
        undefined,
        undefined,
        false,
        undefined,
        geminiIntent({ primaryGoal: 'schedule_task', autoOpenDockTab: 'schedule' })
      );
    expect(seenInstruction).toContain('[SCHEDULING CAPABILITY]');
  });

  it('analyzer chat goal suppresses keyword schedule injection', async () => {
    let seenInstruction = '';
    vi.spyOn(chatService, 'streamChat').mockImplementation(async (options) => {
      seenInstruction = options.systemInstruction ?? '';
      options.onChunk?.('done');
      options.onDone?.('done');
    });
    await useChatStore
      .getState()
      .sendMessage(
        'schedule a daily check every morning',
        undefined,
        undefined,
        false,
        undefined,
        geminiIntent({ primaryGoal: 'chat' })
      );
    expect(seenInstruction).not.toContain('[SCHEDULING CAPABILITY]');
  });
});
