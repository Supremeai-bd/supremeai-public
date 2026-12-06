import { SSE_KEEPALIVE_INTERVAL_MS } from '../utils/longTaskRuntime';

export interface SseKeepaliveHandle {
  touch: () => void;
  stop: () => void;
}

/**
 * বাংলা মন্তব্য: Express `Response` নয় — যেকোনো SSE sink (Express res, Hono/Web
 * `ReadableStream` controller-এর adapter)। Express structurally এই shape পূরণ করে,
 * তাই পুরোনো call-site অক্ষত।
 */
export interface SseKeepaliveSink {
  write: (chunk: string) => unknown;
  readonly writableEnded: boolean;
  readonly destroyed: boolean;
}

/**
 * Emits SSE `: keepalive` comments only while the upstream stream is genuinely
 * idle, keeping Cloudflare / Render / reverse-proxy connections alive during
 * long reasoning phases without interleaving inside active token bursts.
 */
export function startSseKeepalive(
  sink: SseKeepaliveSink,
  intervalMs = SSE_KEEPALIVE_INTERVAL_MS
): SseKeepaliveHandle {
  let lastActivityAt = Date.now();
  const timer = setInterval(() => {
    if (!sink.writableEnded && !sink.destroyed && Date.now() - lastActivityAt >= intervalMs - 250) {
      sink.write(': keepalive\n\n');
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
