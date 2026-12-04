// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';
import { startSseKeepalive } from './sseKeepalive';

describe('startSseKeepalive', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('emits keepalive comments only when idle and stops cleanly', () => {
    vi.useFakeTimers();
    const writes: string[] = [];
    const mockRes = {
      writableEnded: false,
      destroyed: false,
      write: (chunk: string) => {
        writes.push(chunk);
        return true;
      },
    } as unknown as Response;

    const handle = startSseKeepalive(mockRes, 1_000);
    vi.advanceTimersByTime(600);
    handle.touch();
    vi.advanceTimersByTime(400);
    expect(writes).toEqual([]);

    vi.advanceTimersByTime(1_000);
    expect(writes).toEqual([': keepalive\n\n']);

    handle.stop();
    vi.advanceTimersByTime(5_000);
    expect(writes).toEqual([': keepalive\n\n']);
  });
});
