import type { AgentExecuteResponse } from '../shared/agentTypes';
import { resolveApiUrl } from '../config/env';
import { getWorkspaceAuthHeaders } from '../utils/workspaceAuth';
import { AGENT_EXECUTE_TIMEOUT_MS } from '../utils/longTaskRuntime';

export interface ExecuteAutonomousTaskParams {
  prompt: string;
  language?: string;
  workspaceFiles?: Array<{ path: string; lang: string; content: string }>;
  recentTurns?: Array<{ role: string; content: string }>;
  approvedActionIds?: string[];
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function executeAutonomousTask(
  params: ExecuteAutonomousTaskParams
): Promise<AgentExecuteResponse> {
  if (typeof fetch === 'undefined') {
    return { status: 'fallback_chat', reason: 'fetch_unavailable' };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutMs = params.timeoutMs ?? AGENT_EXECUTE_TIMEOUT_MS;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  if (params.signal?.aborted) {
    clearTimeout(timer);
    return { status: 'fallback_chat', reason: 'aborted' };
  }
  params.signal?.addEventListener('abort', onCallerAbort, { once: true });

  try {
    const res = await fetch(resolveApiUrl('/api/agent/execute'), {
      method: 'POST',
      headers: getWorkspaceAuthHeaders({ 'Content-Type': 'application/json' }),
      signal: controller.signal,
      body: JSON.stringify({
        prompt: params.prompt,
        language: params.language || 'en',
        workspaceFiles: params.workspaceFiles || [],
        recentTurns: params.recentTurns || [],
        approvedActionIds: params.approvedActionIds || [],
      }),
    });

    if (!res.ok) {
      return { status: 'fallback_chat', reason: `http_${res.status}` };
    }

    const data = (await res.json().catch(() => null)) as AgentExecuteResponse | null;
    if (!data || !data.status) {
      return { status: 'fallback_chat', reason: 'invalid_agent_response' };
    }
    return data;
  } catch (err: unknown) {
    if (timedOut) {
      return { status: 'fallback_chat', reason: 'timeout' };
    }
    if (
      params.signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError') ||
      (err instanceof DOMException && err.name === 'AbortError')
    ) {
      return { status: 'fallback_chat', reason: 'aborted' };
    }
    return {
      status: 'fallback_chat',
      reason: err instanceof Error ? err.message : 'network_error',
    };
  } finally {
    clearTimeout(timer);
    params.signal?.removeEventListener('abort', onCallerAbort);
  }
}
