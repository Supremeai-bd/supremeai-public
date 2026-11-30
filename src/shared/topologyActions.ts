// বাংলা মন্তব্য: টপোলজি নোড অ্যাকশন ক্যাটালগ (execute বনাম honest queue) ও BFS ব্লাস্ট-রেডিয়াস গ্রাফ হেল্পার।

export type TopologyActionId =
  | 'probe'
  | 'mute'
  | 'unmute'
  | 'maintenance_on'
  | 'maintenance_off'
  | 'note'
  | 'restart_request'
  | 'rotate_secret';

export type TopologyActionRisk = 'low' | 'medium' | 'high';
export type TopologyActionMode = 'execute' | 'queue';

export interface TopologyActionDefinition {
  id: TopologyActionId;
  label: string;
  summary: string;
  risk: TopologyActionRisk;
  mode: TopologyActionMode;
  requiresReason: boolean;
  requiresStepUp: boolean;
}

export const TOPOLOGY_ACTION_CATALOG: Record<TopologyActionId, TopologyActionDefinition> = {
  probe: {
    id: 'probe',
    label: 'Probe now',
    summary: 'Runs a fresh HTTP/MCP health check against this service and records latency.',
    risk: 'low',
    mode: 'execute',
    requiresReason: false,
    requiresStepUp: false,
  },
  mute: {
    id: 'mute',
    label: 'Mute alerts (1h)',
    summary: 'Suppresses noisy alert paging for this node for 60 minutes in audit state.',
    risk: 'low',
    mode: 'execute',
    requiresReason: false,
    requiresStepUp: false,
  },
  unmute: {
    id: 'unmute',
    label: 'Unmute alerts',
    summary: 'Restores normal alert notifications for this node.',
    risk: 'low',
    mode: 'execute',
    requiresReason: false,
    requiresStepUp: false,
  },
  note: {
    id: 'note',
    label: 'Add operator note',
    summary: 'Appends an audited investigation note to this service timeline.',
    risk: 'low',
    mode: 'execute',
    requiresReason: true,
    requiresStepUp: false,
  },
  maintenance_on: {
    id: 'maintenance_on',
    label: 'Enable maintenance',
    summary: 'Marks this service in planned maintenance so alert escalations are paused.',
    risk: 'medium',
    mode: 'execute',
    requiresReason: true,
    requiresStepUp: true,
  },
  maintenance_off: {
    id: 'maintenance_off',
    label: 'End maintenance',
    summary: 'Returns this service from maintenance back to normal monitoring.',
    risk: 'medium',
    mode: 'execute',
    requiresReason: true,
    requiresStepUp: true,
  },
  restart_request: {
    id: 'restart_request',
    label: 'Request restart',
    summary:
      'Queues an audited restart request for operator/CI approval. Does NOT directly restart a live container.',
    risk: 'high',
    mode: 'queue',
    requiresReason: true,
    requiresStepUp: true,
  },
  rotate_secret: {
    id: 'rotate_secret',
    label: 'Request secret rotation',
    summary:
      'Queues an audited credential rotation ticket for Infisical/provider execution. Does NOT directly overwrite live secrets.',
    risk: 'high',
    mode: 'queue',
    requiresReason: true,
    requiresStepUp: true,
  },
};

export const TOPOLOGY_ACTION_IDS = Object.keys(TOPOLOGY_ACTION_CATALOG) as TopologyActionId[];

export function isValidTopologyAction(value: unknown): value is TopologyActionId {
  return typeof value === 'string' && value in TOPOLOGY_ACTION_CATALOG;
}

export function getTopologyActionDef(actionId: TopologyActionId): TopologyActionDefinition {
  return TOPOLOGY_ACTION_CATALOG[actionId];
}

export interface SimpleGraphEdge {
  id: string;
  source: string;
  target: string;
}

export interface NeighborTopology {
  upstream: string[];
  downstream: string[];
  connectedNodeIds: Set<string>;
  connectedEdgeIds: Set<string>;
}

/**
 * বাংলা মন্তব্য: নির্বাচিত নোডের আপস্ট্রিম (যারা এই নোডের উপর নির্ভর করে বা কল করে) ও ডাউনস্ট্রিম প্রতিবেশী বের করে।
 */
export function computeNeighborTopology(
  nodeId: string,
  edges: SimpleGraphEdge[]
): NeighborTopology {
  const upstreamSet = new Set<string>();
  const downstreamSet = new Set<string>();
  const connectedNodeIds = new Set<string>([nodeId]);
  const connectedEdgeIds = new Set<string>();

  for (const edge of edges) {
    if (edge.source === nodeId) {
      downstreamSet.add(edge.target);
      connectedNodeIds.add(edge.target);
      connectedEdgeIds.add(edge.id);
    } else if (edge.target === nodeId) {
      upstreamSet.add(edge.source);
      connectedNodeIds.add(edge.source);
      connectedEdgeIds.add(edge.id);
    }
  }

  return {
    upstream: Array.from(upstreamSet),
    downstream: Array.from(downstreamSet),
    connectedNodeIds,
    connectedEdgeIds,
  };
}

export interface BlastRadiusHop {
  nodeId: string;
  depth: number;
  via: string;
}

/**
 * বাংলা মন্তব্য: BFS ব্যবহার করে কোনো নোড অচল হলে কত ধাপে কোন কোন আপস্ট্রিম/ডিপেন্ডেন্ট নোড প্রভাবিত হবে তা নির্ণয় করে।
 */
export function computeBlastRadiusHops(
  originNodeId: string,
  edges: SimpleGraphEdge[],
  maxDepth = 4
): BlastRadiusHop[] {
  // Build undirected-aware dependent traversal: if A -> B (A depends on / calls B),
  // a failure in B propagates upstream to A; and if A deploys/controls B, failure in A affects B.
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const rev = adjacency.get(edge.target) ?? [];
    rev.push(edge.source);
    adjacency.set(edge.target, rev);

    const fwd = adjacency.get(edge.source) ?? [];
    fwd.push(edge.target);
    adjacency.set(edge.source, fwd);
  }

  const visited = new Set<string>([originNodeId]);
  const queue: Array<{ id: string; depth: number }> = [{ id: originNodeId, depth: 0 }];
  const hops: BlastRadiusHop[] = [];

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= maxDepth) continue;
    const neighbors = adjacency.get(current.id) ?? [];
    for (const next of neighbors) {
      if (visited.has(next)) continue;
      visited.add(next);
      hops.push({ nodeId: next, depth: current.depth + 1, via: current.id });
      queue.push({ id: next, depth: current.depth + 1 });
    }
  }

  return hops;
}

export interface ShortestPathResult {
  found: boolean;
  nodeIds: string[];
  edgeIds: string[];
}

/**
 * বাংলা মন্তব্য: দুটি টপোলজি নোডের মধ্যে সবচেয়ে সংক্ষিপ্ত সংযোগ পথ (Shortest Path) নির্ণয়ের জন্য
 * সাইকেল-সেফ BFS ট্রাভার্সাল — উভয় দিকের এজ ধরে নোড ও এজ আইডি রিটার্ন করে।
 */
export function computeShortestPathBFS(
  startId: string,
  endId: string,
  edges: SimpleGraphEdge[]
): ShortestPathResult {
  if (!startId || !endId) {
    return { found: false, nodeIds: [], edgeIds: [] };
  }
  if (startId === endId) {
    return { found: true, nodeIds: [startId], edgeIds: [] };
  }

  const adj = new Map<string, Array<{ neighbor: string; edgeId: string }>>();
  for (const edge of edges) {
    const fwd = adj.get(edge.source) ?? [];
    fwd.push({ neighbor: edge.target, edgeId: edge.id });
    adj.set(edge.source, fwd);

    const rev = adj.get(edge.target) ?? [];
    rev.push({ neighbor: edge.source, edgeId: edge.id });
    adj.set(edge.target, rev);
  }

  const visited = new Set<string>([startId]);
  const queue: Array<{ nodeId: string; nodeIds: string[]; edgeIds: string[] }> = [
    { nodeId: startId, nodeIds: [startId], edgeIds: [] },
  ];

  while (queue.length > 0) {
    const current = queue.shift()!;
    const neighbors = adj.get(current.nodeId) ?? [];
    for (const next of neighbors) {
      if (visited.has(next.neighbor)) continue;
      const nextNodeIds = [...current.nodeIds, next.neighbor];
      const nextEdgeIds = [...current.edgeIds, next.edgeId];
      if (next.neighbor === endId) {
        return { found: true, nodeIds: nextNodeIds, edgeIds: nextEdgeIds };
      }
      visited.add(next.neighbor);
      queue.push({ nodeId: next.neighbor, nodeIds: nextNodeIds, edgeIds: nextEdgeIds });
    }
  }

  return { found: false, nodeIds: [], edgeIds: [] };
}

