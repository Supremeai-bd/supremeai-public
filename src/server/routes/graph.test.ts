// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../mcpHealthCollector', () => ({
  getLiveMcpTowerServices: vi.fn(async () => {
    throw new Error('tower offline');
  }),
}));

import { registerGraphRoutes } from './graph';

describe('src/server/routes/graph — topology graph & shortest-path BFS', () => {
  let srv: http.Server;
  let url = '';

  beforeAll(async () => {
    const app = express();
    registerGraphRoutes(app, {
      mcpClusterServices: [
        {
          id: 'core',
          displayName: 'Core Router',
          status: 'healthy',
          port: 4001,
          latencyMs: 12,
          cpuPercent: 18,
        },
      ],
    });
    srv = http.createServer(app);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => srv.close(() => r()));
  });

  it('falls back to static mcpClusterServices on /api/v1/graph/skills when live probe fails', async () => {
    const data = (await (await fetch(`${url}/api/v1/graph/skills`)).json()) as {
      nodes: Array<{ id: string }>;
      edges: Array<{ source: string; target: string }>;
    };
    expect(data.nodes.some((n) => n.id === 'svc-core')).toBe(true);
    expect(data.edges.some((e) => e.target === 'svc-core')).toBe(true);
  });

  it('computes BFS shortest path, rejects missing params (400), and returns empty path for nonexistent self-node', async () => {
    expect((await fetch(`${url}/api/v1/graph/path?start_skill=studio-ui`)).status).toBe(400);

    const shortest = (await (
      await fetch(`${url}/api/v1/graph/path?start_skill=studio-ui&end_skill=svc-core`)
    ).json()) as { path: string[] };
    expect(shortest.path).toEqual(['studio-ui', 'express-gateway', 'svc-core']);

    const validSelf = (await (
      await fetch(`${url}/api/v1/graph/path?start_skill=studio-ui&end_skill=studio-ui`)
    ).json()) as { path: string[] };
    expect(validSelf.path).toEqual(['studio-ui']);

    const bogusSelf = (await (
      await fetch(`${url}/api/v1/graph/path?start_skill=does-not-exist&end_skill=does-not-exist`)
    ).json()) as { path: string[] };
    expect(bogusSelf.path).toEqual([]);
  });
});
