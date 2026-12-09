import type { AgentExecutionStep, ChatMessage, ChatSession } from '../types';
import { safeStorage } from './safeStorage';

/**
 * Shared long-task reliability constants and pure helpers for SupremeAI Studio.
 *
 * Keeps multi-minute inference, deep research, multi-pass sandbox self-healing,
 * context compaction, crash/reload checkpoint recovery, and seamless continuation
 * consistent across transport, store, and UI layers without duplicating logic.
 */

export const DEEP_RESEARCH_TIMEOUT_MS = 180_000;
export const AGENT_EXECUTE_TIMEOUT_MS = 120_000;
export const STREAM_IDLE_TIMEOUT_MS = 90_000;
export const SANDBOX_VERIFY_TIMEOUT_MS = 18_000;
export const MAX_AUTO_REPAIR_PASSES = 3;
export const SSE_KEEPALIVE_INTERVAL_MS = 15_000;
export const STREAM_CHECKPOINT_THROTTLE_MS = 1_500;
export const STREAM_CHECKPOINT_STORAGE_KEY = 'supremeai_stream_checkpoint_v1';
export const MAX_CHECKPOINT_CHARS = 120_000;
export const DEFAULT_CONTEXT_CHAR_BUDGET = 120_000;
export const DEFAULT_MIN_RECENT_MESSAGES = 10;

export interface StreamCheckpoint {
  conversationId: string;
  partialContent: string;
  modelId: string;
  roleName: string;
  agentSteps?: AgentExecutionStep[];
  updatedAt: number;
  targetMessageId?: string;
}

export interface ContextCompactionResult {
  messages: ChatMessage[];
  compactedCount: number;
  estimatedCharsBefore: number;
  estimatedCharsAfter: number;
}

export function isLongRunningApiPath(urlPath: string): boolean {
  const normalized = (urlPath || '').split('?')[0].toLowerCase();
  return (
    normalized.startsWith('/api/research/') ||
    normalized.startsWith('/api/agent/') ||
    normalized.startsWith('/api/runs') ||
    normalized.startsWith('/api/missions') ||
    normalized.startsWith('/api/v1/stream/') ||
    normalized === '/api/chat' ||
    normalized === '/v1/chat/completions'
  );
}

export function clampPositiveTimeoutMs(
  raw: string | undefined,
  fallbackMs: number,
  minMs = 5_000,
  maxMs = 300_000
): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallbackMs;
  return Math.min(maxMs, Math.max(minMs, Math.floor(parsed)));
}

export function normalizeFinishReason(raw: unknown): 'stop' | 'length' | 'other' | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const upper = raw.trim().toUpperCase();
  if (upper === 'LENGTH' || upper === 'MAX_TOKENS' || upper === 'MAX_OUTPUT_TOKENS') {
    return 'length';
  }
  if (upper === 'STOP' || upper === 'END_TURN' || upper === 'FINISH_REASON_STOP') {
    return 'stop';
  }
  return 'other';
}

export function saveStreamCheckpoint(checkpoint: StreamCheckpoint): void {
  if (!checkpoint.conversationId || !checkpoint.partialContent.trim()) return;
  const trimmedContent =
    checkpoint.partialContent.length > MAX_CHECKPOINT_CHARS
      ? checkpoint.partialContent.slice(-MAX_CHECKPOINT_CHARS)
      : checkpoint.partialContent;
  const payload: StreamCheckpoint = {
    conversationId: checkpoint.conversationId,
    partialContent: trimmedContent,
    modelId: checkpoint.modelId,
    roleName: checkpoint.roleName,
    updatedAt: checkpoint.updatedAt,
    ...(checkpoint.targetMessageId ? { targetMessageId: checkpoint.targetMessageId } : {}),
    ...(checkpoint.agentSteps && checkpoint.agentSteps.length > 0
      ? {
          agentSteps: checkpoint.agentSteps.slice(-16).map((s) => ({
            ...s,
            status: s.status === 'running' ? 'error' : s.status,
          })),
        }
      : {}),
  };
  safeStorage.setItem(STREAM_CHECKPOINT_STORAGE_KEY, JSON.stringify(payload));
}

export function loadStreamCheckpoint(): StreamCheckpoint | null {
  try {
    const raw = safeStorage.getItem(STREAM_CHECKPOINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StreamCheckpoint> | null;
    if (
      !parsed ||
      typeof parsed.conversationId !== 'string' ||
      !parsed.conversationId ||
      typeof parsed.partialContent !== 'string' ||
      !parsed.partialContent.trim()
    ) {
      return null;
    }
    return {
      conversationId: parsed.conversationId,
      partialContent: parsed.partialContent,
      modelId: typeof parsed.modelId === 'string' ? parsed.modelId : 'supreme-core',
      roleName: typeof parsed.roleName === 'string' ? parsed.roleName : 'SupremeAI',
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      ...(typeof parsed.targetMessageId === 'string' && parsed.targetMessageId
        ? { targetMessageId: parsed.targetMessageId }
        : {}),
      ...(Array.isArray(parsed.agentSteps) ? { agentSteps: parsed.agentSteps } : {}),
    };
  } catch {
    return null;
  }
}

export function clearStreamCheckpoint(): void {
  safeStorage.removeItem(STREAM_CHECKPOINT_STORAGE_KEY);
}

/**
 * Merges a leftover in-flight streaming checkpoint (e.g. after a browser reload
 * or tab crash) into its saved session as an interrupted assistant message so
 * long-running progress is preserved and immediately resumable.
 */
export function recoverInterruptedCheckpoint(
  sessions: ChatSession[],
  checkpoint: StreamCheckpoint | null
): { sessions: ChatSession[]; recovered: boolean } {
  if (!checkpoint || !checkpoint.partialContent.trim()) {
    return { sessions, recovered: false };
  }
  const targetIdx = sessions.findIndex((s) => s.id === checkpoint.conversationId);
  if (targetIdx === -1) {
    return { sessions, recovered: false };
  }

  const targetSession = sessions[targetIdx];
  const reason = 'Interrupted before completion (recovered from local checkpoint).';
  const recoveredMessage: ChatMessage = {
    id: `msg_recovered_${checkpoint.updatedAt}`,
    role: 'assistant',
    content: checkpoint.partialContent,
    timestamp: checkpoint.updatedAt,
    model: checkpoint.modelId,
    roleName: checkpoint.roleName,
    ...(checkpoint.agentSteps?.length ? { agentSteps: checkpoint.agentSteps } : {}),
    completionStatus: 'interrupted',
    interruptedReason: reason,
  };

  let nextMessages: ChatMessage[];
  const hasTarget =
    Boolean(checkpoint.targetMessageId) &&
    targetSession.messages.some((m) => m.id === checkpoint.targetMessageId);
  if (hasTarget) {
    nextMessages = targetSession.messages.map((m) =>
      m.id === checkpoint.targetMessageId
        ? {
            ...m,
            content: mergeContinuationContent(m.content, checkpoint.partialContent),
            timestamp: checkpoint.updatedAt,
            completionStatus: 'interrupted',
            interruptedReason: reason,
          }
        : m
    );
  } else {
    const lastMsg = targetSession.messages[targetSession.messages.length - 1];
    if (
      !checkpoint.targetMessageId &&
      lastMsg?.role === 'assistant' &&
      lastMsg.content === checkpoint.partialContent
    ) {
      return { sessions, recovered: false };
    }
    nextMessages = [...targetSession.messages, recoveredMessage];
  }

  const nextSessions = sessions.map((s, idx) =>
    idx === targetIdx
      ? {
          ...s,
          messages: nextMessages,
          updatedAt: Math.max(s.updatedAt, checkpoint.updatedAt),
        }
      : s
  );
  return { sessions: nextSessions, recovered: true };
}

function estimateMessageChars(msg: ChatMessage): number {
  let len = (msg.content || '').length;
  if (msg.attachment?.extractedText) len += msg.attachment.extractedText.length;
  if (Array.isArray(msg.attachments)) {
    for (const att of msg.attachments) {
      if (att.extractedText) len += att.extractedText.length;
    }
  }
  return len;
}

function summarizeCompactedTurn(msg: ChatMessage, index: number): string {
  const roleLabel =
    msg.role === 'user' ? 'User' : msg.role === 'assistant' ? 'Assistant' : 'System';
  const raw = (msg.content || '').replace(/\s+/g, ' ').trim();
  const fileMatches = Array.from(
    new Set(
      (msg.content || '').match(
        /file="([^"]{1,80})"|(?:src|functions|scripts)\/[^\s`"')>]{2,60}/g
      ) || []
    )
  ).slice(0, 5);
  const snippet = raw.length > 220 ? `${raw.slice(0, 220)}…` : raw || '(empty)';
  const filesNote = fileMatches.length > 0 ? ` [files: ${fileMatches.join(', ')}]` : '';
  return `${index}. ${roleLabel}: ${snippet}${filesNote}`;
}

/**
 * User-triggered compaction command (#579 / PLAN_005 modern vehicle).
 *
 * Exact match only: history is client-owned, so `/compact` runs
 * {@link compactMessagesForContextWindow} locally instead of calling the LLM.
 * `/compact <instructions>` is NOT a command in v1 — it chats normally rather
 * than silently ignoring the instructions.
 */
export function isContextCompactCommand(text: string): boolean {
  return text.trim() === '/compact';
}

/**
 * Deterministically compacts middle turns of long conversations once total text
 * exceeds `maxTotalChars`, preserving the original task anchor (first user turn)
 * and the most recent turns verbatim so multi-step tasks never blow context caps.
 */
export function compactMessagesForContextWindow(
  messages: ChatMessage[],
  options: { maxTotalChars?: number; minRecentMessages?: number } = {}
): ContextCompactionResult {
  const maxTotalChars = options.maxTotalChars ?? DEFAULT_CONTEXT_CHAR_BUDGET;
  const minRecentMessages = Math.max(2, options.minRecentMessages ?? DEFAULT_MIN_RECENT_MESSAGES);
  const estimatedCharsBefore = messages.reduce((sum, m) => sum + estimateMessageChars(m), 0);

  if (estimatedCharsBefore <= maxTotalChars || messages.length <= minRecentMessages + 2) {
    return {
      messages,
      compactedCount: 0,
      estimatedCharsBefore,
      estimatedCharsAfter: estimatedCharsBefore,
    };
  }

  const firstUserIdx = messages.findIndex((m) => m.role === 'user');
  const headEnd = firstUserIdx >= 0 ? firstUserIdx + 1 : 1;
  const tailStart = Math.max(headEnd + 1, messages.length - minRecentMessages);

  if (tailStart <= headEnd) {
    return {
      messages,
      compactedCount: 0,
      estimatedCharsBefore,
      estimatedCharsAfter: estimatedCharsBefore,
    };
  }

  const head = messages.slice(0, headEnd);
  const middle = messages.slice(headEnd, tailStart);
  let tail = messages.slice(tailStart);

  // If tail + head still exceed budget significantly, shrink older middle-adjacent turns into middle
  let keptChars = [...head, ...tail].reduce((sum, m) => sum + estimateMessageChars(m), 0);
  while (keptChars > maxTotalChars && tail.length > 4) {
    const moved = tail[0];
    middle.push(moved);
    tail = tail.slice(1);
    keptChars -= estimateMessageChars(moved);
  }

  const digestLines = middle.map((m, i) => summarizeCompactedTurn(m, i + 1));
  const summaryBody = digestLines.join('\n').slice(0, 8_000);
  const summaryMessage: ChatMessage = {
    id: `msg_compacted_${middle.length}`,
    role: 'system',
    timestamp: middle[middle.length - 1]?.timestamp ?? Date.now(),
    content: `[EARLIER CONTEXT SUMMARY — ${middle.length} earlier turns compacted to preserve context budget]\n${summaryBody}\n[END COMPACTED SUMMARY — continue faithfully with the recent turns below]`,
  };

  const compacted = [...head, summaryMessage, ...tail];
  const estimatedCharsAfter = compacted.reduce((sum, m) => sum + estimateMessageChars(m), 0);
  return {
    messages: compacted,
    compactedCount: middle.length,
    estimatedCharsBefore,
    estimatedCharsAfter,
  };
}

export function buildContinuationPrompt(partialContent: string): string {
  const tail = partialContent.slice(-600);
  const fenceCount = (partialContent.match(/^```/gm) || []).length;
  const openFenceNote =
    fenceCount % 2 === 1
      ? ' Note: the previous output ended inside an open fenced code block — resume the code directly without re-opening the fence, and close it with ``` when finished.'
      : '';
  return [
    '[SEAMLESS CONTINUATION REQUEST]',
    'Your previous response stopped before finishing. Continue EXACTLY from where it left off without repeating text or restarting headings/code already written.' +
      openFenceNote,
    `Exact ending tail:\n"""\n${tail}\n"""`,
    'Output only the remaining continuation.',
  ].join('\n\n');
}

/**
 * Joins a continuation chunk onto prior partial assistant output while trimming
 * minor duplicated boundary text if the model repeats the last sentence/line.
 */
export function mergeContinuationContent(existing: string, continuation: string): string {
  if (!existing) return continuation;
  if (!continuation) return existing;

  const trimmedCont = continuation.replace(/^\n+/, '');
  const probeWindow = Math.min(240, existing.length, trimmedCont.length);
  let overlap = 0;
  for (let len = probeWindow; len >= 16; len -= 1) {
    if (existing.endsWith(trimmedCont.slice(0, len))) {
      overlap = len;
      break;
    }
  }
  if (overlap > 0) {
    return existing + trimmedCont.slice(overlap);
  }

  const needsSeparator =
    !/[\s\n`([{\-—/]$/.test(existing) && !/^[\s\n.,;:!?)\]}'"]/.test(continuation);
  return needsSeparator ? `${existing}\n${continuation}` : `${existing}${continuation}`;
}

export function formatElapsedDuration(elapsedMs: number): string {
  const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(secs)}`;
  return `${mins}:${pad(secs)}`;
}
