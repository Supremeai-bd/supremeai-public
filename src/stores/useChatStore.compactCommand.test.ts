import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatStore } from './useChatStore';
import { chatService } from '../services/chatService';
import { conversationService } from '../services/conversationService';
import { isContextCompactCommand } from '../utils/longTaskRuntime';
import type { ChatMessage } from '../types';

/**
 * #579 user-triggered /compact (PLAN_005's modern vehicle — history is
 * client-owned, so the command compacts the local session and acks honestly
 * without any LLM round-trip).
 */
describe('useChatStore /compact command', () => {
  beforeEach(() => {
    vi.spyOn(conversationService, 'createConversation').mockResolvedValue(null as never);
    vi.spyOn(conversationService, 'syncMessage').mockResolvedValue(undefined as never);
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
    vi.restoreAllMocks();
  });

  const activeMessages = (): ChatMessage[] => {
    const { sessions, activeSessionId } = useChatStore.getState();
    return sessions.find((s) => s.id === activeSessionId)?.messages ?? [];
  };

  const seedMessages = (messages: ChatMessage[]) => {
    const { sessions, activeSessionId } = useChatStore.getState();
    useChatStore.setState({
      sessions: sessions.map((s) =>
        s.id === activeSessionId ? { ...s, messages, updatedAt: Date.now() } : s
      ),
    });
  };

  const bigSession = (): ChatMessage[] =>
    Array.from({ length: 30 }, (_, i) => ({
      id: `seed_${i}`,
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `turn ${i} ` + 'x'.repeat(6_000),
      timestamp: 1_700_000_000_000 + i,
    }));

  it('compacts an over-budget session locally and acks without any LLM call', async () => {
    const streamSpy = vi.spyOn(chatService, 'streamChat');
    seedMessages(bigSession());

    await useChatStore.getState().sendMessage('/compact');

    expect(streamSpy).not.toHaveBeenCalled();
    expect(useChatStore.getState().isStreaming).toBe(false);

    const messages = activeMessages();
    // 30 seeded turns → head + digest + tail, then the ack.
    expect(messages.length).toBeLessThan(30);
    expect(
      messages.some((m) => m.role === 'system' && m.content.includes('EARLIER CONTEXT SUMMARY'))
    ).toBe(true);
    const ack = messages[messages.length - 1];
    expect(ack.role).toBe('assistant');
    expect(ack.content).toContain('Context compacted');
    expect(ack.content).toContain('19 earlier turns');
    expect(ack.completionStatus).toBe('complete');
    // The /compact text itself is never appended as a user turn.
    expect(messages.some((m) => m.role === 'user' && m.content === '/compact')).toBe(false);
  });

  it('gives an honest "nothing to compact" ack on a short session', async () => {
    const streamSpy = vi.spyOn(chatService, 'streamChat');
    seedMessages([
      { id: 's1', role: 'user', content: 'hi', timestamp: 1 },
      { id: 's2', role: 'assistant', content: 'hello', timestamp: 2 },
    ]);

    await useChatStore.getState().sendMessage('/compact');

    expect(streamSpy).not.toHaveBeenCalled();
    const messages = activeMessages();
    expect(messages.length).toBe(3);
    expect(messages[0].content).toBe('hi');
    expect(messages[1].content).toBe('hello');
    const ack = messages[2];
    expect(ack.role).toBe('assistant');
    expect(ack.content).toContain('Nothing to compact');
    expect(ack.content).toContain('of 120k chars');
  });

  it('treats /compact with extra text as a normal message (exact match only)', async () => {
    const streamSpy = vi.spyOn(chatService, 'streamChat').mockImplementation(async (opts) => {
      opts.onChunk('reply');
      opts.onDone('reply');
    });

    await useChatStore.getState().sendMessage('/compact keep the code decisions');

    expect(streamSpy).toHaveBeenCalledTimes(1);
    const messages = activeMessages();
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    expect(lastUser?.content).toBe('/compact keep the code decisions');
    expect(messages[messages.length - 1].content).not.toContain('Nothing to compact');
  });

  it('isContextCompactCommand is exact-match', () => {
    expect(isContextCompactCommand('/compact')).toBe(true);
    expect(isContextCompactCommand('  /compact  ')).toBe(true);
    expect(isContextCompactCommand('/compact now')).toBe(false);
    expect(isContextCompactCommand('/compactx')).toBe(false);
    expect(isContextCompactCommand('please /compact')).toBe(false);
  });
});
