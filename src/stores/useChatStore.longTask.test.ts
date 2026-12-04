import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatStore } from './useChatStore';
import { chatService } from '../services/chatService';
import { researchService } from '../services/researchService';
import { apiClient } from '../services/apiClient';
import { executeAutonomousTask } from '../services/agentExecutionService';
import { conversationService } from '../services/conversationService';
import * as chatAgentLoop from '../utils/chatAgentLoop';
import { clearStreamCheckpoint, DEEP_RESEARCH_TIMEOUT_MS } from '../utils/longTaskRuntime';

describe('useChatStore long-task resilience', () => {
  beforeEach(() => {
    clearStreamCheckpoint();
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
    clearStreamCheckpoint();
  });

  it('preserves partial streamed content as an interrupted message on mid-stream error', async () => {
    vi.spyOn(chatService, 'streamChat').mockImplementation(async (opts) => {
      opts.onChunk('Step 1 completed.\n');
      opts.onChunk('Step 2 in progress...');
      opts.onError(new Error('Stream stalled with no data for 90s.'));
    });

    await useChatStore.getState().sendMessage('Write a long architecture guide');

    const session = useChatStore
      .getState()
      .sessions.find((s) => s.id === useChatStore.getState().activeSessionId);
    const assistant = session?.messages.find((m) => m.role === 'assistant');
    expect(assistant).toBeDefined();
    expect(assistant?.content).toBe('Step 1 completed.\nStep 2 in progress...');
    expect(assistant?.completionStatus).toBe('interrupted');
    expect(assistant?.interruptedReason).toContain('stalled');
    expect(useChatStore.getState().isStreaming).toBe(false);
  });

  it('marks length-capped responses as truncated and merges seamless continuation via continueMessage', async () => {
    vi.spyOn(chatService, 'streamChat')
      .mockImplementationOnce(async (opts) => {
        opts.onChunk('Section 1: Overview of the entire cluster design.');
        opts.onMeta?.({ finishReason: 'length' });
        opts.onDone('Section 1: Overview of the entire cluster design.');
      })
      .mockImplementationOnce(async (opts) => {
        const lastMsg = opts.messages[opts.messages.length - 1];
        expect(lastMsg.content).toContain('[SEAMLESS CONTINUATION REQUEST]');
        opts.onChunk('entire cluster design.\nSection 2: Failover drills.');
        opts.onMeta?.({ finishReason: 'stop' });
        opts.onDone('entire cluster design.\nSection 2: Failover drills.');
      });

    await useChatStore.getState().sendMessage('Explain cluster failover');
    const getActive = () =>
      useChatStore
        .getState()
        .sessions.find((s) => s.id === useChatStore.getState().activeSessionId)!;

    const firstAssistant = getActive().messages.find((m) => m.role === 'assistant')!;
    expect(firstAssistant.completionStatus).toBe('truncated');

    await useChatStore.getState().continueMessage(firstAssistant.id);
    const continued = getActive().messages.find((m) => m.id === firstAssistant.id)!;
    expect(continued.content).toBe(
      'Section 1: Overview of the entire cluster design.\nSection 2: Failover drills.'
    );
    expect(continued.completionStatus).toBe('complete');
    expect(continued.continuationCount).toBe(1);
  });

  it('runs bounded multi-pass auto-repair until verified on pass 2', async () => {
    const brokenV1 = '```python file="app.py"\nprint(1/0)\n```';
    const brokenV2 = '```python file="app.py"\nprint(missing_var)\n```';
    const fixedV3 = '```python file="app.py"\nprint("healthy")\n```';

    vi.spyOn(chatService, 'streamChat')
      .mockImplementationOnce(async (opts) => {
        opts.onChunk(brokenV1);
        opts.onDone(brokenV1);
      })
      .mockImplementationOnce(async (opts) => {
        opts.onChunk(brokenV2);
        opts.onDone(brokenV2);
      })
      .mockImplementationOnce(async (opts) => {
        opts.onChunk(fixedV3);
        opts.onDone(fixedV3);
      });

    const verifySpy = vi
      .spyOn(chatAgentLoop, 'runSandboxVerificationStep')
      .mockResolvedValueOnce({
        verified: false,
        needsRepair: true,
        supported: true,
        exitCode: 1,
        stdout: '',
        stderr: 'ZeroDivisionError: division by zero',
        durationMs: 12,
        step: { id: 'v1', label: 'err1', tool: 'sandbox_verify', status: 'error' },
      })
      .mockResolvedValueOnce({
        verified: false,
        needsRepair: true,
        supported: true,
        exitCode: 1,
        stdout: '',
        stderr: 'NameError: name missing_var is not defined',
        durationMs: 11,
        step: { id: 'v2', label: 'err2', tool: 'sandbox_verify', status: 'error' },
      })
      .mockResolvedValueOnce({
        verified: true,
        needsRepair: false,
        supported: true,
        exitCode: 0,
        stdout: 'healthy',
        stderr: '',
        durationMs: 10,
        step: { id: 'v3', label: 'ok', tool: 'sandbox_verify', status: 'done' },
      });

    await useChatStore.getState().sendMessage('Write a quick python health script');
    expect(verifySpy).toHaveBeenCalledTimes(3);

    const session = useChatStore
      .getState()
      .sessions.find((s) => s.id === useChatStore.getState().activeSessionId)!;
    const assistant = session.messages.find((m) => m.role === 'assistant')!;
    expect(assistant.content).toBe(fixedV3);
  });

  it('passes 180s timeoutMs and AbortSignal from researchService.execute to apiClient.post', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      id: 'res_1',
      steps_completed: 8,
      total_sources: 4,
      report: { title: 'T', summary: 'S', sections: [], sources: [] },
    });
    const ctrl = new AbortController();
    await researchService.execute('long benchmark', 8, 'en', ctrl.signal);
    expect(postSpy).toHaveBeenCalledWith(
      '/api/research/deep',
      expect.objectContaining({ query: 'long benchmark', max_steps: 8 }),
      expect.objectContaining({ timeoutMs: DEEP_RESEARCH_TIMEOUT_MS, signal: ctrl.signal })
    );
  });

  it('reports explicit timeout reason from executeAutonomousTask when fetch stalls', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'));
          });
        })
    );
    const res = await executeAutonomousTask({ prompt: 'long agent task', timeoutMs: 25 });
    expect(res).toEqual({ status: 'fallback_chat', reason: 'timeout' });
  });

  it('aborts stalled SSE stream cleanly when idleTimeoutMs expires', async () => {
    const encoder = new TextEncoder();
    const stalledStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"text":"Hello "}\n\n'));
      },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(stalledStream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    );

    const chunks: string[] = [];
    const errors: string[] = [];
    await chatService.streamChat({
      model: 'supreme-core',
      messages: [{ id: 'u1', role: 'user', content: 'hi', timestamp: 1 }],
      idleTimeoutMs: 40,
      onChunk: (c) => chunks.push(c),
      onDone: () => {},
      onError: (err) => errors.push(err.message),
    });

    expect(chunks).toEqual(['Hello ']);
    expect(errors[0]).toContain('Stream stalled');
  });
});
