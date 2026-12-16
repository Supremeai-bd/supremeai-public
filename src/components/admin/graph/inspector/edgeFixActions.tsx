import React from 'react';
import { ArrowRight, Play, ShieldAlert } from 'lucide-react';
import type { GraphEdgeItem, GraphLevelView, GraphNodeItem } from '../adminGraphTypes';
import { adminIncidentService } from '../../../../services/adminIncidentService';

export interface GraphEdgeFixActionsProps {
  edge: GraphEdgeItem;
  view: GraphLevelView;
  busyAction: string | null;
  runAction: (key: string, fn: () => Promise<string>) => Promise<void>;
  probeCluster: () => void | Promise<unknown>;
  retryAllDlq: () => void | Promise<unknown>;
  runParitySync: () => void | Promise<unknown>;
  onDrillDown: (node: GraphNodeItem) => void;
  onSelectNode: (node: GraphNodeItem) => void;
  onNavigateTab?: (tabId: string) => void;
  onRefreshAll: () => Promise<void> | void;
}

export const GraphEdgeFixActions: React.FC<GraphEdgeFixActionsProps> = ({
  edge,
  view,
  busyAction,
  runAction,
  probeCluster,
  retryAllDlq,
  runParitySync,
  onDrillDown,
  onSelectNode,
  onNavigateTab,
  onRefreshAll,
}) => {
  const srcNode = view.nodes.find((n) => n.id === edge.source) ?? null;
  const tgtNode = view.nodes.find((n) => n.id === edge.target) ?? null;
  return (
    <div className="space-y-2.5">
      {edge.fixAction && (
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => {
            const fa = edge.fixAction!;
            if (fa.kind === 'probe-cluster') {
              void runAction('edge-probe', async () => {
                await probeCluster();
                await onRefreshAll();
                return 'Cluster probe completed';
              });
            } else if (fa.kind === 'retry-dlq') {
              void runAction('edge-dlq', async () => {
                await retryAllDlq();
                await onRefreshAll();
                return 'Re-queued all failed DLQ jobs';
              });
            } else if (fa.kind === 'sync-schema') {
              void runAction('edge-schema', async () => {
                await runParitySync();
                await onRefreshAll();
                return 'Schema parity sync executed';
              });
            } else if (fa.kind === 'drill-node' && fa.targetId) {
              const target = view.nodes.find((n) => n.id === fa.targetId);
              if (target) onDrillDown(target);
            } else if (fa.kind === 'open-tab' && fa.targetId && onNavigateTab) {
              onNavigateTab(fa.targetId);
            } else {
              void runAction('edge-refresh', async () => {
                await onRefreshAll();
                return 'Telemetry refreshed';
              });
            }
          }}
          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-500 text-white transition-colors disabled:opacity-50"
        >
          <Play className="w-3.5 h-3.5" />
          {busyAction ? 'Executing…' : edge.fixAction.label}
        </button>
      )}

      <div className="grid grid-cols-1 gap-2">
        {srcNode && (
          <button
            type="button"
            onClick={() => (srcNode.canDrillDown ? onDrillDown(srcNode) : onSelectNode(srcNode))}
            className="flex items-center justify-between px-3 py-2 rounded-lg text-xs border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200"
          >
            <span>Source: {srcNode.title}</span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          </button>
        )}
        {tgtNode && (
          <button
            type="button"
            onClick={() => (tgtNode.canDrillDown ? onDrillDown(tgtNode) : onSelectNode(tgtNode))}
            className="flex items-center justify-between px-3 py-2 rounded-lg text-xs border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200"
          >
            <span>Target: {tgtNode.title}</span>
            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
          </button>
        )}
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() =>
            void runAction('edge-incident', async () => {
              await adminIncidentService.create({
                title: `Connection fault: ${edge.label}`,
                description: edge.problemReason || edge.metricText,
                severity: edge.health === 'error' ? 'critical' : 'medium',
                service: tgtNode?.title || edge.target,
              });
              await onRefreshAll();
              return 'Incident opened and linked to ops queue';
            })
          }
          className="flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-medium border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          Open Incident for This Connection
        </button>
      </div>
    </div>
  );
};
