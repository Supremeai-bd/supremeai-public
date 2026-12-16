import type { GraphNodeStatus } from '../adminGraphTypes';
import {
  avgLatency,
  connStatusToNode,
  filterLogsByKeywords,
  mapAdminLog,
  normalizeStatusText,
  resolveConnectionProbes,
} from './shared';

import type { Level2BuilderContext } from './level2GroupsA';

export function populateLevel2GroupsB({
  groupId,
  input,
  nodes,
  edges,
  addBridgeLinks,
}: Level2BuilderContext): boolean {
  const {
    unifiedLogs,
    customers,
    gatewayRoutes,
    swarmWorkers,
    queueJobs,
    schemaTables,
    providers,
    vault,
    incidents,
    backupsData,
    alertsData,
  } = input;
  const { connSupabase, connInfisical } = resolveConnectionProbes(input);
  if (groupId === 'grp-agents-queue') {
    const activeW = swarmWorkers.filter((w) => w.status === 'active').length;
    const errW = swarmWorkers.filter((w) => w.status === 'error').length;
    const failedQ = queueJobs.filter((j) => j.status === 'failed' || j.status === 'dlq').length;
    const wSt: GraphNodeStatus =
      errW > 0
        ? 'error'
        : swarmWorkers.some((w) => w.status === 'paused')
          ? 'warning'
          : swarmWorkers.length > 0
            ? 'healthy'
            : 'unknown';
    const qSt: GraphNodeStatus =
      failedQ > 0 ? 'error' : queueJobs.length > 0 ? 'healthy' : 'unknown';

    nodes.push(
      {
        id: 'l2-task-queue',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'TQ',
        title: 'Task Queue & DLQ',
        subtitle: 'Active · Queued · Failed / DLQ',
        summaryLine: failedQ > 0 ? `${failedQ} failed/DLQ jobs` : `${queueJobs.length} total jobs`,
        status: qSt,
        statusText: normalizeStatusText(qSt),
        incidentCount: failedQ,
        childCount: queueJobs.length,
        canDrillDown: true,
        legacyTabId: 'task-queue',
        entityType: 'queue-job',
        metrics: [
          { label: 'Total Jobs', value: String(queueJobs.length) },
          {
            label: 'Failed / DLQ',
            value: String(failedQ),
            tone: failedQ > 0 ? 'error' : 'healthy',
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['queue', 'dlq', 'job', 'cron']),
      },
      {
        id: 'l2-swarm-workers',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'SW',
        title: 'Agent Swarm Workers',
        subtitle: 'Concurrency · Success Rate · Logs',
        summaryLine: `${activeW}/${swarmWorkers.length} active workers`,
        status: wSt,
        statusText: normalizeStatusText(wSt),
        incidentCount: errW,
        childCount: swarmWorkers.length,
        canDrillDown: true,
        legacyTabId: 'agent-swarm',
        entityType: 'worker',
        metrics: [
          { label: 'Active', value: `${activeW}/${swarmWorkers.length}` },
          { label: 'Error Workers', value: String(errW), tone: errW > 0 ? 'error' : 'healthy' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['worker', 'swarm', 'agent']),
      },
      {
        id: 'l2-external-bridge',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'EB',
        title: 'External Agent Bridge',
        subtitle: 'IDE MCP Bridge · Federated Work Orders',
        summaryLine: 'External MCP agent claim & lease bridge',
        status: 'unknown',
        statusText: 'MCP-linked',
        incidentCount: 0,
        childCount: 1,
        canDrillDown: false,
        legacyTabId: 'external-agents',
        entityType: 'service',
        metrics: [
          { label: 'Protocol', value: 'MCP / IDE Bridge' },
          { label: 'Scope', value: 'Federated Agents' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['bridge', 'external', 'agent']),
      },
      {
        id: 'l2-compute-fleet',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'CF',
        title: 'Compute & Browser Fleet',
        subtitle: 'Kaggle GPU · CDP Headless Pool',
        summaryLine: 'On-demand GPU kernels & browser audits',
        status: 'unknown',
        statusText: 'Conditional',
        incidentCount: 0,
        childCount: 2,
        canDrillDown: false,
        legacyTabId: 'compute-fleet',
        entityType: 'service',
        metrics: [
          { label: 'GPU Offload', value: 'Kaggle T4x2 / P100' },
          { label: 'Browser', value: 'Headless CDP Pool' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['kaggle', 'compute', 'cdp', 'browser']),
      }
    );
    edges.push(
      {
        id: 'l2-queue-swarm',
        source: 'l2-task-queue',
        target: 'l2-swarm-workers',
        kind: 'runtime',
        label: 'Job Execution',
        metricText: failedQ > 0 ? `${failedQ} DLQ err` : `${activeW} workers`,
        health: failedQ > 0 || errW > 0 ? 'error' : wSt === 'warning' ? 'warning' : 'healthy',
        problemReason: failedQ > 0 ? `${failedQ} jobs failed in queue/DLQ` : undefined,
        problemCount: failedQ + errW,
        logs: [],
        fixAction: failedQ > 0 ? { kind: 'retry-dlq', label: 'Retry All DLQ Jobs' } : undefined,
      },
      {
        id: 'l2-queue-bridge',
        source: 'l2-task-queue',
        target: 'l2-external-bridge',
        kind: 'control',
        label: 'Bridge Work Orders',
        metricText: 'MCP Bridge',
        health: 'unknown',
        problemCount: 0,
        logs: [],
      },
      {
        id: 'l2-compute-swarm',
        source: 'l2-compute-fleet',
        target: 'l2-swarm-workers',
        kind: 'runtime',
        label: 'Heavy Offload',
        metricText: 'GPU / CDP',
        health: 'unknown',
        problemCount: 0,
        logs: [],
      }
    );
    addBridgeLinks('l2-task-queue', 'l2-swarm-workers');
  } else if (groupId === 'grp-ai-vault') {
    const provList = providers ?? [];
    const badProv = provList.filter((p) => p.status === 'unhealthy').length;
    const provSt: GraphNodeStatus =
      badProv > 0
        ? 'error'
        : provList.some((p) => p.status === 'degraded')
          ? 'warning'
          : provList.length > 0
            ? 'healthy'
            : 'unknown';
    const highErrRoutes = gatewayRoutes.filter((r) => r.errorRatePercent > 5).length;
    const routeSt: GraphNodeStatus =
      highErrRoutes > 0
        ? 'error'
        : gatewayRoutes.some((r) => r.errorRatePercent > 1)
          ? 'warning'
          : gatewayRoutes.length > 0
            ? 'healthy'
            : 'unknown';
    const vaultSt: GraphNodeStatus =
      connInfisical?.status === 'error'
        ? 'error'
        : vault?.connected
          ? 'healthy'
          : connInfisical?.status === 'missing'
            ? 'warning'
            : 'unknown';

    nodes.push(
      {
        id: 'l2-llm-routing',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'LR',
        title: 'LLM Routing & Pricing',
        subtitle: 'Failover · RPM · Margins',
        summaryLine: `${gatewayRoutes.length} routes · ${gatewayRoutes.reduce((a, r) => a + r.requestsPerMin, 0)} RPM`,
        status: routeSt,
        statusText: normalizeStatusText(routeSt),
        latencyMs: avgLatency(gatewayRoutes.map((r) => r.currentLatencyMs)),
        incidentCount: highErrRoutes,
        childCount: gatewayRoutes.length,
        canDrillDown: true,
        legacyTabId: 'llm-gateway',
        entityType: 'llm-route',
        metrics: [
          { label: 'Active Routes', value: String(gatewayRoutes.length) },
          {
            label: 'Error > 5%',
            value: String(highErrRoutes),
            tone: highErrRoutes > 0 ? 'error' : 'healthy',
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['route', 'gateway', 'failover', 'llm']),
      },
      {
        id: 'l2-provider-keys',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'PK',
        title: 'Provider Keys Pool',
        subtitle: 'Gemini · OpenAI · Claude · Groq · DeepSeek',
        summaryLine: providers
          ? `${provList.filter((p) => p.status === 'healthy').length}/${provList.length} healthy keys`
          : 'Awaiting key probes',
        status: provSt,
        statusText: normalizeStatusText(provSt),
        latencyMs: avgLatency(provList.map((p) => p.latencyMs)),
        incidentCount: badProv,
        childCount: provList.length,
        canDrillDown: true,
        legacyTabId: 'provider-keys',
        entityType: 'provider-key',
        metrics: [
          { label: 'Total Keys', value: String(provList.length) },
          { label: 'Failing', value: String(badProv), tone: badProv > 0 ? 'error' : 'healthy' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, [
          'provider',
          'openai',
          'gemini',
          'claude',
          'groq',
          'deepseek',
          'key',
        ]),
      },
      {
        id: 'l2-infisical-vault',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'IV',
        title: 'Infisical Secret Vault',
        subtitle: 'Zero-Trust E2EE Secret Sync',
        summaryLine: vault?.connected
          ? `${vault.totalSecrets ?? 0} secrets (${vault.providerSecrets ?? 0} AI)`
          : connInfisical?.detail || 'Vault status unverified',
        status: vaultSt,
        statusText: normalizeStatusText(vaultSt),
        incidentCount: vaultSt === 'error' ? 1 : 0,
        childCount: 1,
        canDrillDown: false, // Leaf directly!
        legacyTabId: 'provider-keys',
        legacySubViewId: 'infisical',
        topologyNodeId: 'prov-infisical',
        entityType: 'provider-key',
        metrics: [
          { label: 'Connected', value: vault?.connected ? 'Yes' : 'No', tone: vaultSt },
          { label: 'Total Secrets', value: String(vault?.totalSecrets ?? 0) },
          { label: 'AI Provider Keys', value: String(vault?.providerSecrets ?? 0) },
          { label: 'Missing Env', value: vault?.missingEnv?.join(', ') || 'None' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['infisical', 'vault', 'secret']),
      },
      {
        id: 'l2-usage-limits',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'UL',
        title: 'Usage Limits & FinOps',
        subtitle: 'Token Quotas · RPM Guard · Cost',
        summaryLine: `${customers.filter((c) => c.tokenLimit > 0 && c.tokensUsed / c.tokenLimit >= 0.85).length} near quota · ${customers.length} accounts`,
        status: customers.some((c) => c.tokenLimit > 0 && c.tokensUsed >= c.tokenLimit)
          ? 'warning'
          : customers.length > 0
            ? 'healthy'
            : 'unknown',
        statusText: customers.some((c) => c.tokenLimit > 0 && c.tokensUsed >= c.tokenLimit)
          ? 'Quota Cap'
          : customers.length > 0
            ? 'Guarded'
            : 'Unverified',
        incidentCount: customers.filter((c) => c.tokenLimit > 0 && c.tokensUsed >= c.tokenLimit)
          .length,
        childCount: customers.length,
        canDrillDown: true,
        legacyTabId: 'usage-limits',
        entityType: 'customer',
        metrics: [
          {
            label: 'Total Tokens Used',
            value: customers.reduce((sum, c) => sum + (c.tokensUsed || 0), 0).toLocaleString(),
          },
          {
            label: 'Near / Over Quota',
            value: String(
              customers.filter((c) => c.tokenLimit > 0 && c.tokensUsed / c.tokenLimit >= 0.85)
                .length
            ),
            tone: customers.some((c) => c.tokenLimit > 0 && c.tokensUsed >= c.tokenLimit)
              ? 'warning'
              : 'healthy',
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['quota', 'token', 'limit', 'cost', 'finops']),
      }
    );

    edges.push(
      {
        id: 'l2-route-keys',
        source: 'l2-llm-routing',
        target: 'l2-provider-keys',
        kind: 'secret',
        label: 'Key Pool Arbiter',
        metricText: badProv > 0 ? `${badProv} key fail` : `${provList.length} keys`,
        health:
          badProv > 0 || highErrRoutes > 0 ? 'error' : provSt === 'warning' ? 'warning' : 'healthy',
        problemReason: badProv > 0 ? `${badProv} provider key(s) failing` : undefined,
        problemCount: badProv + highErrRoutes,
        logs: [],
      },
      {
        id: 'l2-vault-keys',
        source: 'l2-infisical-vault',
        target: 'l2-provider-keys',
        kind: 'secret',
        label: 'E2EE Secret Hydration',
        metricText: vault?.connected ? `${vault.providerSecrets ?? 0} hydrated` : vaultSt,
        health: vaultSt,
        problemReason: vaultSt !== 'healthy' ? connInfisical?.detail || vault?.error : undefined,
        problemCount: vaultSt === 'error' ? 1 : 0,
        logs: [],
      },
      {
        id: 'l2-usage-route',
        source: 'l2-usage-limits',
        target: 'l2-llm-routing',
        kind: 'control',
        label: 'Cost & RPM Guard',
        metricText: `${gatewayRoutes.reduce((a, r) => a + r.requestsPerMin, 0)} RPM`,
        health: customers.some((c) => c.tokenLimit > 0 && c.tokensUsed >= c.tokenLimit)
          ? 'warning'
          : 'healthy',
        problemCount: 0,
        logs: [],
      }
    );
    addBridgeLinks('l2-llm-routing', 'l2-provider-keys');
  } else if (groupId === 'grp-data-ops') {
    const driftTables = schemaTables.filter((t) => t.driftDetected);
    const rlsOff = schemaTables.filter((t) => !t.rlsEnabled);
    const dbSt: GraphNodeStatus =
      connSupabase?.status === 'error'
        ? 'error'
        : driftTables.length > 0 || rlsOff.length > 0 || connSupabase?.status === 'missing'
          ? 'warning'
          : connSupabase?.status === 'connected' || schemaTables.length > 0
            ? 'healthy'
            : 'unknown';
    const bkSt: GraphNodeStatus =
      backupsData?.health === 'failing'
        ? 'error'
        : backupsData?.health === 'ok'
          ? 'healthy'
          : backupsData
            ? 'warning'
            : 'unknown';
    const openInc = incidents.filter((i) => i.status !== 'resolved');
    const critInc = openInc.filter((i) => i.severity === 'critical');
    const openAlt = (alertsData?.events ?? []).filter((e) => !e.acknowledgedAt);
    const opsSt: GraphNodeStatus =
      critInc.length > 0 || openAlt.some((a) => a.severity === 'critical')
        ? 'error'
        : openInc.length > 0 || openAlt.length > 0
          ? 'warning'
          : 'healthy';

    nodes.push(
      {
        id: 'l2-supabase-db',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'SP',
        title: 'Supabase Postgres & Schema',
        subtitle: 'Primary DB · RLS · Schema Parity',
        summaryLine: `${schemaTables.length} tables · ${driftTables.length} drift · ${rlsOff.length} RLS off`,
        status: dbSt,
        statusText: normalizeStatusText(dbSt),
        incidentCount: (connSupabase?.status === 'error' ? 1 : 0) + driftTables.length,
        childCount: schemaTables.length,
        canDrillDown: true,
        legacyTabId: 'schema-parity',
        topologyNodeId: 'prov-supabase',
        entityType: 'schema-table',
        metrics: [
          {
            label: 'Supabase Conn',
            value: connSupabase?.status || 'Unverified',
            tone: connStatusToNode(connSupabase),
          },
          {
            label: 'Drift Tables',
            value: String(driftTables.length),
            tone: driftTables.length > 0 ? 'warning' : 'healthy',
          },
          {
            label: 'RLS Disabled',
            value: String(rlsOff.length),
            tone: rlsOff.length > 0 ? 'warning' : 'healthy',
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['supabase', 'postgres', 'schema', 'rls']),
      },
      {
        id: 'l2-backups',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'BK',
        title: 'Nightly Database Backups',
        subtitle: 'Encrypted pg_dump Snapshots',
        summaryLine: backupsData
          ? `${backupsData.backups.length} snapshots · ${backupsData.encryption}`
          : 'Syncing backups',
        status: bkSt,
        statusText: backupsData?.health || 'Unverified',
        incidentCount: bkSt === 'error' ? 1 : 0,
        childCount: backupsData?.backups.length ?? 0,
        canDrillDown: true,
        legacyTabId: 'backups',
        hydrateDomains: ['backups'],
        entityType: 'backup',
        metrics: [
          { label: 'Health', value: backupsData?.health || 'Unknown', tone: bkSt },
          { label: 'Snapshots', value: String(backupsData?.backups.length ?? 0) },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['backup', 'pg_dump', 'snapshot']),
      },
      {
        id: 'l2-redis-qdrant',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'RQ',
        title: 'Upstash Redis & Qdrant',
        subtitle: 'Distributed Cache · Vector Recall',
        summaryLine: 'Rate-limit cache & semantic memory',
        status: 'unknown',
        statusText: 'Edge Cache',
        incidentCount: 0,
        childCount: 2,
        canDrillDown: true,
        legacyTabId: 'memory-graph',
        topologyNodeId: 'prov-redis',
        entityType: 'service',
        metrics: [
          { label: 'Cache Tier', value: 'Upstash Redis REST' },
          { label: 'Vector DB', value: 'Qdrant Embeddings' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['redis', 'upstash', 'qdrant', 'vector', 'cache']),
      },
      {
        id: 'l2-incidents-alerts',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'IA',
        title: 'Incidents, Alerts & Logs',
        subtitle: 'Lifecycle · Telegram Ops · Stream',
        summaryLine: `${openInc.length} open incidents · ${openAlt.length} open alerts`,
        status: opsSt,
        statusText: normalizeStatusText(opsSt),
        incidentCount: openInc.length + openAlt.length,
        childCount: openInc.length + openAlt.length + Math.min(10, unifiedLogs.length),
        canDrillDown: true,
        legacyTabId: 'incidents',
        hydrateDomains: ['alerts'],
        entityType: 'alert',
        metrics: [
          {
            label: 'Open Incidents',
            value: String(openInc.length),
            tone: critInc.length > 0 ? 'error' : openInc.length > 0 ? 'warning' : 'healthy',
          },
          {
            label: 'Open Alerts',
            value: String(openAlt.length),
            tone: openAlt.length > 0 ? 'warning' : 'healthy',
          },
          { label: 'Unified Logs', value: String(unifiedLogs.length) },
        ],
        logs: unifiedLogs.slice(0, 20).map(mapAdminLog),
      },
      {
        id: 'l2-unified-logs',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'UL',
        title: 'Unified Live Logs',
        subtitle: 'Cross-Service Real-Time Stream',
        summaryLine: `${unifiedLogs.filter((l) => l.level === 'error').length} errors · ${unifiedLogs.length} entries`,
        status: unifiedLogs.some((l) => l.level === 'error')
          ? 'error'
          : unifiedLogs.some((l) => l.level === 'warn')
            ? 'warning'
            : unifiedLogs.length > 0
              ? 'healthy'
              : 'unknown',
        statusText: unifiedLogs.some((l) => l.level === 'error')
          ? 'Errors'
          : unifiedLogs.length > 0
            ? 'Streaming'
            : 'Quiet',
        incidentCount: unifiedLogs.filter((l) => l.level === 'error').length,
        childCount: unifiedLogs.length,
        canDrillDown: true,
        legacyTabId: 'admin-logs',
        entityType: 'log',
        metrics: [
          { label: 'Total Entries', value: String(unifiedLogs.length) },
          {
            label: 'Error Events',
            value: String(unifiedLogs.filter((l) => l.level === 'error').length),
            tone: unifiedLogs.some((l) => l.level === 'error') ? 'error' : 'healthy',
          },
        ],
        logs: unifiedLogs.slice(0, 25).map(mapAdminLog),
      }
    );

    edges.push(
      {
        id: 'l2-db-backups',
        source: 'l2-supabase-db',
        target: 'l2-backups',
        kind: 'data',
        label: 'Nightly pg_dump',
        metricText: backupsData ? backupsData.health : 'Snapshots',
        health:
          bkSt === 'error' || dbSt === 'error' ? 'error' : bkSt === 'warning' ? 'warning' : bkSt,
        problemReason: bkSt === 'error' ? 'Database backup pipeline failing' : undefined,
        problemCount: bkSt === 'error' ? 1 : 0,
        logs: [],
      },
      {
        id: 'l2-db-alerts',
        source: 'l2-supabase-db',
        target: 'l2-incidents-alerts',
        kind: 'control',
        label: 'Anomaly Escalation',
        metricText: `${openInc.length} inc · ${openAlt.length} alt`,
        health: opsSt,
        problemReason:
          critInc.length > 0 ? `${critInc.length} critical open incident(s)` : undefined,
        problemCount: critInc.length,
        logs: [],
      },
      {
        id: 'l2-alerts-logs',
        source: 'l2-incidents-alerts',
        target: 'l2-unified-logs',
        kind: 'data',
        label: 'Log Stream',
        metricText: `${unifiedLogs.length} events`,
        health: unifiedLogs.some((l) => l.level === 'error') ? 'error' : 'healthy',
        problemCount: unifiedLogs.filter((l) => l.level === 'error').length,
        logs: [],
      }
    );
    addBridgeLinks('l2-supabase-db', 'l2-incidents-alerts');
  } else {
    return false;
  }
  return true;
}
