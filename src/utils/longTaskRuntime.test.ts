import { afterEach, describe, expect, it } from 'vitest';
import type { ChatMessage, ChatSession } from '../types';
import {
  buildContinuationPrompt,
  clampPositiveTimeoutMs,
  clearStreamCheckpoint,
  compactMessagesForContextWindow,
  formatElapsedDuration,
  isLongRunningApiPath,
  loadStreamCheckpoint,
  MAX_CHECKPOINT_CHARS,
  mergeContinuationContent,
  normalizeFinishReason,
  recoverInterruptedCheckpoint,
  saveStreamCheckpoint,
} from './longTaskRuntime';

function makeMsg(id: string, role: ChatMessage['role'], content: string): ChatMessage {
  return { id, role, content, timestamp: 1000 };
}

function makeSession(id: string, messages: ChatMessage[] = []): ChatSession {
  return {
    id,
    title: 'Long Task Session',
    createdAt: 1000,
    updatedAt: 1000,
    model: 'supreme-core',
    roleId: 'default',
    messages,
  };
}

describe('longTaskRuntime', () => {
  afterEach(() => {
    clearStreamCheckpoint();
  });

  it('identifies long-running API paths accurately', () => {
    expect(isLongRunningApiPath('/api/research/deep')).toBe(true);
    expect(isLongRunningApiPath('/api/agent/execute?lang=bn')).toBe(true);
    expect(isLongRunningApiPath('/api/runs/run_123/stream')).toBe(true);
    expect(isLongRunningApiPath('/api/missions')).toBe(true);
    expect(isLongRunningApiPath('/api/v1/stream/chat')).toBe(true);
    expect(isLongRunningApiPath('/api/chat')).toBe(true);
    expect(isLongRunningApiPath('/api/health')).toBe(false);
    expect(isLongRunningApiPath('/api/models')).toBe(false);
  });

  it('clamps configurable timeout env values safely', () => {
    expect(clampPositiveTimeoutMs(undefined, 60_000)).toBe(60_000);
    expect(clampPositiveTimeoutMs('not-a-number', 60_000)).toBe(60_000);
    expect(clampPositiveTimeoutMs('100', 60_000, 5_000, 180_000)).toBe(5_000);
    expect(clampPositiveTimeoutMs('999999', 60_000, 5_000, 180_000)).toBe(180_000);
    expect(clampPositiveTimeoutMs('90000', 60_000, 5_000, 180_000)).toBe(90_000);
  });

  it('normalizes OpenAI and Gemini finish reasons', () => {
    expect(normalizeFinishReason('length')).toBe('length');
    expect(normalizeFinishReason('MAX_TOKENS')).toBe('length');
    expect(normalizeFinishReason('max_output_tokens')).toBe('length');
    expect(normalizeFinishReason('stop')).toBe('stop');
    expect(normalizeFinishReason('END_TURN')).toBe('stop');
    expect(normalizeFinishReason('SAFETY')).toBe('other');
    expect(normalizeFinishReason(null)).toBeUndefined();
  });

  it('saves, bounds, loads, clears, and recovers in-flight stream checkpoints', () => {
    const oversized = 'A'.repeat(MAX_CHECKPOINT_CHARS + 500);
    saveStreamCheckpoint({
      conversationId: 'sess_1',
      partialContent: oversized,
      modelId: 'supreme-reason',
      roleName: 'Architect',
      agentSteps: [{ id: 's1', label: 'Running', tool: 'agent_planner', status: 'running' }],
      updatedAt: 2000,
    });

    const loaded = loadStreamCheckpoint();
    expect(loaded).not.toBeNull();
    expect(loaded?.partialContent.length).toBe(MAX_CHECKPOINT_CHARS);
    expect(loaded?.agentSteps?.[0].status).toBe('error');

    const { sessions, recovered } = recoverInterruptedCheckpoint([makeSession('sess_1')], loaded);
    expect(recovered).toBe(true);
    expect(sessions[0].messages).toHaveLength(1);
    expect(sessions[0].messages[0].completionStatus).toBe('interrupted');

    clearStreamCheckpoint();
    expect(loadStreamCheckpoint()).toBeNull();
  });

  it('merges recovered continuation checkpoint into the existing target message', () => {
    const base = makeSession('sess_1', [
      makeMsg('u1', 'user', 'Write full spec'),
      {
        ...makeMsg('a1', 'assistant', 'Part 1: architecture overview.'),
        completionStatus: 'stopped',
      },
    ]);
    const { sessions, recovered } = recoverInterruptedCheckpoint([base], {
      conversationId: 'sess_1',
      partialContent: 'Part 2: deployment topology.',
      modelId: 'supreme-core',
      roleName: 'SupremeAI',
      updatedAt: 5000,
      targetMessageId: 'a1',
    });
    expect(recovered).toBe(true);
    expect(sessions[0].messages).toHaveLength(2);
    expect(sessions[0].messages[1].content).toContain('Part 1: architecture overview.');
    expect(sessions[0].messages[1].content).toContain('Part 2: deployment topology.');
    expect(sessions[0].messages[1].completionStatus).toBe('interrupted');
  });

  it('leaves short conversations untouched and compacts middle turns when exceeding char budget', () => {
    const short = [makeMsg('1', 'user', 'hi'), makeMsg('2', 'assistant', 'hello')];
    const shortRes = compactMessagesForContextWindow(short, { maxTotalChars: 1000 });
    expect(shortRes.compactedCount).toBe(0);
    expect(shortRes.messages).toBe(short);

    const longMsgs: ChatMessage[] = [
      makeMsg('u0', 'user', 'PRIMARY GOAL: build a distributed scheduler in src/scheduler.ts'),
    ];
    for (let i = 1; i <= 16; i += 1) {
      longMsgs.push(
        makeMsg(
          `m${i}`,
          i % 2 === 1 ? 'assistant' : 'user',
          `Turn ${i} working on file="src/worker_${i}.ts" ` + 'x'.repeat(400)
        )
      );
    }

    const res = compactMessagesForContextWindow(longMsgs, {
      maxTotalChars: 3000,
      minRecentMessages: 6,
    });
    expect(res.compactedCount).toBeGreaterThan(0);
    expect(res.estimatedCharsAfter).toBeLessThan(res.estimatedCharsBefore);
    expect(res.messages[0].id).toBe('u0');
    expect(res.messages[1].role).toBe('system');
    expect(res.messages[1].content).toContain('EARLIER CONTEXT SUMMARY');
    expect(res.messages[res.messages.length - 1].id).toBe('m16');
  });

  it('builds continuation prompt noting unclosed code fences and deduplicates boundary overlap', () => {
    const openFence = '```ts\nexport function fib(n: number) {\n  if (n <= 1) return n;';
    const prompt = buildContinuationPrompt(openFence);
    expect(prompt).toContain('open fenced code block');
    expect(prompt).toContain('return n;');

    const merged = mergeContinuationContent(
      'The quick brown fox jumps over the lazy dog and rests.',
      'over the lazy dog and rests. Next morning it ran east.'
    );
    expect(merged).toBe(
      'The quick brown fox jumps over the lazy dog and rests. Next morning it ran east.'
    );
  });

  it('formats elapsed durations cleanly for seconds, minutes, and hours', () => {
    expect(formatElapsedDuration(0)).toBe('0:00');
    expect(formatElapsedDuration(9_400)).toBe('0:09');
    expect(formatElapsedDuration(125_000)).toBe('2:05');
    expect(formatElapsedDuration(3_661_000)).toBe('1:01:01');
  });
});
