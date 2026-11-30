import { describe, expect, it } from 'vitest';
import {
  TOPOLOGY_ACTION_CATALOG,
  computeBlastRadiusHops,
  computeNeighborTopology,
  computeShortestPathBFS,
  isValidTopologyAction,
  type SimpleGraphEdge,
} from './topologyActions';

const SAMPLE_EDGES: SimpleGraphEdge[] = [
  { id: 'e1', source: 'fe-studio', target: 'prov-cloudflare' },
  { id: 'e2', source: 'prov-cloudflare', target: 'svc-api' },
  { id: 'e3', source: 'svc-api', target: 'prov-supabase' },
  { id: 'e4', source: 'tower-mcp', target: 'prov-supabase' },
  { id: 'e5', source: 'svc-api', target: 'fe-studio' }, // cycle guard test
];

describe('topologyActions catalog & graph math', () => {
  it('enforces honest queue mode and step-up for high-risk actions', () => {
    expect(TOPOLOGY_ACTION_CATALOG.restart_request.mode).toBe('queue');
    expect(TOPOLOGY_ACTION_CATALOG.restart_request.requiresStepUp).toBe(true);
    expect(TOPOLOGY_ACTION_CATALOG.restart_request.requiresReason).toBe(true);

    expect(TOPOLOGY_ACTION_CATALOG.rotate_secret.mode).toBe('queue');
    expect(TOPOLOGY_ACTION_CATALOG.rotate_secret.requiresStepUp).toBe(true);
    expect(TOPOLOGY_ACTION_CATALOG.probe.mode).toBe('execute');
    expect(TOPOLOGY_ACTION_CATALOG.probe.requiresStepUp).toBe(false);

    expect(isValidTopologyAction('probe')).toBe(true);
    expect(isValidTopologyAction('drop_database')).toBe(false);
  });

  it('computes upstream, downstream, and connected edge sets accurately', () => {
    const nb = computeNeighborTopology('svc-api', SAMPLE_EDGES);
    expect(nb.upstream).toEqual(['prov-cloudflare']);
    expect(nb.downstream).toEqual(['prov-supabase', 'fe-studio']);
    expect(nb.connectedEdgeIds.has('e2')).toBe(true);
    expect(nb.connectedEdgeIds.has('e3')).toBe(true);
    expect(nb.connectedEdgeIds.has('e4')).toBe(false);
  });

  it('computes cycle-safe BFS blast radius hops', () => {
    const hops = computeBlastRadiusHops('prov-supabase', SAMPLE_EDGES, 3);
    const hopMap = new Map(hops.map((h) => [h.nodeId, h.depth]));
    expect(hopMap.get('svc-api')).toBe(1);
    expect(hopMap.get('tower-mcp')).toBe(1);
    expect(hopMap.get('prov-cloudflare')).toBe(2);
    expect(hopMap.get('fe-studio')).toBe(2);
    expect(hopMap.has('prov-supabase')).toBe(false);
  });

  it('finds shortest path via cycle-safe BFS and handles same-node / disconnected graphs', () => {
    // fe-studio -> svc-api has direct cycle edge e5 (1 hop) vs 2 hops via prov-cloudflare
    const shortRes = computeShortestPathBFS('fe-studio', 'tower-mcp', SAMPLE_EDGES);
    expect(shortRes.found).toBe(true);
    expect(shortRes.nodeIds).toEqual(['fe-studio', 'svc-api', 'prov-supabase', 'tower-mcp']);
    expect(shortRes.edgeIds).toEqual(['e5', 'e3', 'e4']);

    const sameRes = computeShortestPathBFS('svc-api', 'svc-api', SAMPLE_EDGES);
    expect(sameRes).toEqual({ found: true, nodeIds: ['svc-api'], edgeIds: [] });

    const missingRes = computeShortestPathBFS('svc-api', 'isolated-node', SAMPLE_EDGES);
    expect(missingRes).toEqual({ found: false, nodeIds: [], edgeIds: [] });
  });
});

