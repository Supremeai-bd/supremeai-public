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
import type { ChatMessage } from '../types';

/**
 * বাংলা মন্তব্য: "what do u know about me" — gateway HTTP 500 দিলেও raw error
 * banner নয়; ডিভাইসে থাকা saved memory থেকে local উত্তরই দেওয়া হয়। সফল হলে
 * model-ই উত্তর দেয়, তবে focused PERSONAL RECALL grounding সহ।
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

describe('useChatStore personal recall question', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(conversationService, 'createConversation').mockResolvedValue(null as never);
    vi.spyOn(conversationService, 'syncMessage').mockResolvedValue(undefined as never);
    // আসল list() চলবে (cache seed হয় ওটার ভেতরে) — শুধু transport mock
    vi.spyOn(apiClient, 'get').mockResolvedValue({ memories: MEMORIES } as never);
    useChatStore.getState().createNewSession();
    useChatStore.setState({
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

  it('answers from saved memories when the gateway errors — no inference banner', async () => {
    await userMemoryService.list(); // seed the in-memory cache the prompt builder reads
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

  it('sends focused recall grounding and keeps the model answer on success', async () => {
    await userMemoryService.list();
    let seenGrounding = '';
    vi.spyOn(chatService, 'streamChat').mockImplementation(async (options) => {
      seenGrounding = options.groundingContext ?? '';
      options.onChunk?.('model recall answer');
      options.onDone?.('model recall answer');
    });

    await useChatStore.getState().sendMessage('what do u know about me');

    expect(seenGrounding).toContain('[PERSONAL RECALL');
    expect(seenGrounding).toContain('Prefers Bangla answers');
    const assistant = activeMessages().filter((m) => m.role === 'assistant');
    expect(assistant[0]?.content).toBe('model recall answer');
    expect(useChatStore.getState().inferenceError).toBeNull();
  });

  it('still surfaces the error banner for ordinary questions', async () => {
    await userMemoryService.list();
    vi.spyOn(chatService, 'streamChat').mockImplementation(async (options) => {
      options.onError?.(new Error('The AI service hit a temporary error (HTTP 500).'));
    });

    await useChatStore.getState().sendMessage('what is the weather in Comilla today');

    expect(useChatStore.getState().inferenceError).toContain('HTTP 500');
    expect(activeMessages().filter((m) => m.role === 'assistant')).toHaveLength(0);
  });
});
