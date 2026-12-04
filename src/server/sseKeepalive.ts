import type { Response } from 'express';
import { SSE_KEEPALIVE_INTERVAL_MS } from '../utils/longTaskRuntime';

export interface SseKeepaliveHandle {
  touch: () => void;
  stop: () => void;
}

/**
 * Emits SSE `: keepalive` comments only while the upstream stream is genuinely
 * idle, keeping Cloudflare / Render / reverse-proxy connections alive during
 * long reasoning phases without interleaving inside active token bursts.
 */
export function startSseKeepalive(
  res: Response,
  intervalMs = SSE_KEEPALIVE_INTERVAL_MS
): SseKeepaliveHandle {
  let lastActivityAt = Date.now();
  const timer = setInterval(() => {
    if (!res.writableEnded && !res.destroyed && Date.now() - lastActivityAt >= intervalMs - 250) {
      res.write(': keepalive\n\n');
      lastActivityAt = Date.now();
    }
  }, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return {
    touch: () => {
      lastActivityAt = Date.now();
    },
    stop: () => {
      clearInterval(timer);
    },
  };
}
