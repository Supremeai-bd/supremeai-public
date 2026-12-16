import type {
  AdminGraphDataInput,
  GraphEdgeItem,
  GraphLevelView,
  GraphNodeItem,
  SwimlaneDef,
} from '../adminGraphTypes';
import { computeStats } from './shared';
import { buildLevel1View } from './level1';
import { populateLevel2GroupsA } from './level2GroupsA';
import { populateLevel2GroupsB } from './level2GroupsB';

export function buildLevel2View(groupId: string, input: AdminGraphDataInput): GraphLevelView {
  const l1 = buildLevel1View(input);
  const groupNode = l1.nodes.find((n) => n.id === groupId);
  if (!groupNode) return l1;

  const lanes: SwimlaneDef[] = [
    { id: 'external-in', label: 'Upstream Groups', accent: '#64748b' },
    { id: 'edge-security', label: `${groupNode.title} · Core`, accent: '#38bdf8' },
    { id: 'control-runtime', label: `${groupNode.title} · Operations`, accent: '#a78bfa' },
    { id: 'external-out', label: 'Downstream Groups', accent: '#64748b' },
  ];

  const nodes: GraphNodeItem[] = [];
  const edges: GraphEdgeItem[] = [];
  const incomingL1 = l1.edges.filter((e) => e.target === groupId);
  const outgoingL1 = l1.edges.filter((e) => e.source === groupId);
  const seenBridges = new Set<string>();
  for (const e of incomingL1) {
    const src = l1.nodes.find((n) => n.id === e.source);
    if (!src || seenBridges.has(`in-${src.id}`)) continue;
    seenBridges.add(`in-${src.id}`);
    nodes.push({
      ...src,
      id: `bridge-in-${src.id}`,
      level: 2,
      parentId: groupId,
      lane: 'external-in',
      isExternalBridge: true,
      externalTargetPath: [src.id],
      subtitle: `External Group · ${e.label}`,
      canDrillDown: true,
    });
  }

  for (const e of outgoingL1) {
    const tgt = l1.nodes.find((n) => n.id === e.target);
    if (!tgt || seenBridges.has(`out-${tgt.id}`)) continue;
    seenBridges.add(`out-${tgt.id}`);
    nodes.push({
      ...tgt,
      id: `bridge-out-${tgt.id}`,
      level: 2,
      parentId: groupId,
      lane: 'external-out',
      isExternalBridge: true,
      externalTargetPath: [tgt.id],
      subtitle: `External Group · ${e.label}`,
      canDrillDown: true,
    });
  }

  const addBridgeLinks = (entryId: string, exitId: string) => {
    for (const e of incomingL1) {
      if (nodes.some((n) => n.id === `bridge-in-${e.source}`)) {
        edges.push({
          ...e,
          id: `l2-in-${e.id}`,
          source: `bridge-in-${e.source}`,
          target: entryId,
        });
      }
    }
    for (const e of outgoingL1) {
      if (nodes.some((n) => n.id === `bridge-out-${e.target}`)) {
        edges.push({
          ...e,
          id: `l2-out-${e.id}`,
          source: exitId,
          target: `bridge-out-${e.target}`,
        });
      }
    }
  };

  const ctx = { groupId, input, nodes, edges, addBridgeLinks };
  if (!populateLevel2GroupsA(ctx)) {
    populateLevel2GroupsB(ctx);
  }
  return {
    level: 2,
    path: [groupId],
    breadcrumbs: [
      { id: 'root', label: 'System Atlas', level: 0, path: [] },
      { id: groupId, label: groupNode.title, level: 1, path: [groupId] },
    ],
    title: groupNode.title,
    subtitle:
      'Click any sub-group node to drill into Level-3 live entities · click any connection to inspect',
    lanes: lanes.filter((l) => nodes.some((n) => n.lane === l.id)),
    nodes,
    edges,
    stats: computeStats(nodes, edges),
  };
}
