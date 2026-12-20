import {
  LEVEL1_SWIMLANES,
  type AdminGraphDataInput,
  type GraphLevelView,
  type GraphNodeItem,
} from '../adminGraphTypes';
import {
  computeStats,
  connStatusToNode,
  FAILED_DEPLOY,
  filterLogsByKeywords,
  normalizeStatusText,
} from './shared';
import { computeLevel1Aggregates } from './level1Aggregates';
import { buildLevel1Edges } from './level1Edges';

export function buildLevel1View(input: AdminGraphDataInput): GraphLevelView {
  const agg = computeLevel1Aggregates(input);
  const {
    unifiedLogs,
    customers,
    gatewayRoutes,
    swarmWorkers,
    queueJobs,
    securityEvents,
    blockedIps,
    auditRecords,
    schemaTables,
    providers,
    vault,
    pendingHitlCount,
    releaseGate,
    teamData,
    sessionsData,
    backupsData,
    platformConfig,
  } = input;
  const {
    openIncidents,
    criticalIncidents,
    connSupabase,
    connInfisical,
    unhealthyMcp,
    downSnapshotSvcs,
    totalRuntimeServices,
    healthyRuntimeServices,
    runtimeLatency,
    totalRpm,
    highErrorRoutes,
    routeLatency,
    provList,
    healthyProv,
    unhealthyProv,
    provLatency,
    activeWorkers,
    errorWorkers,
    failedJobs,
    activeJobs,
    totalMrr,
    pastDueCustomers,
    deployList,
    failedDeploys,
    cfDeploy,
    ghCoreDeploy,
    driftDeploys,
    releaseGateBlocked,
    criticalSecEvents,
    driftTables,
    backupFailing,
    openAlerts,
    criticalAlerts,
    clientsStatus,
    usersStatus,
    edgeCiStatus,
    securityStatus,
    controlRuntimeStatus,
    agentsQueueStatus,
    aiVaultStatus,
    dataOpsStatus,
  } = agg;
  const nodes: GraphNodeItem[] = [
    // Lane 1: Clients & People
    {
      id: 'grp-clients',
      level: 1,
      parentId: null,
      lane: 'clients-people',
      monogram: 'CS',
      title: 'Clients & Surfaces',
      subtitle: 'Studio Web · Admin · Tauri Desktop',
      summaryLine: platformConfig.maintenanceMode
        ? 'Maintenance lock active'
        : cfDeploy?.commit
          ? `Studio live · ${cfDeploy.commit.slice(0, 7)}`
          : '3 surfaces mapped',
      status: clientsStatus,
      statusText: normalizeStatusText(clientsStatus),
      latencyMs: null,
      metricBadge: '3 surfaces',
      incidentCount: cfDeploy && FAILED_DEPLOY.has(cfDeploy.status.toLowerCase()) ? 1 : 0,
      childCount: 3,
      canDrillDown: true,
      legacyTabId: 'platform-settings',
      entityType: 'setting',
      metrics: [
        { label: 'Web Studio', value: cfDeploy?.status || 'Active', tone: clientsStatus },
        {
          label: 'Maintenance Lock',
          value: platformConfig.maintenanceMode ? 'ON' : 'OFF',
          tone: platformConfig.maintenanceMode ? 'warning' : 'healthy',
        },
        { label: 'Signups', value: platformConfig.allowNewSignups === false ? 'Closed' : 'Open' },
        {
          label: 'Feature Flags',
          value: `${Object.values(platformConfig.featureFlags ?? {}).filter(Boolean).length} enabled`,
        },
      ],
      logs: filterLogsByKeywords(unifiedLogs, [
        'studio',
        'cloudflare',
        'pages',
        'maintenance',
        'client',
      ]),
    },
    {
      id: 'grp-users',
      level: 1,
      parentId: null,
      lane: 'clients-people',
      monogram: 'UB',
      title: 'Users, Team & Billing',
      subtitle: 'Customers · RBAC · Sessions · Plans',
      summaryLine: `${customers.length} users · $${totalMrr.toLocaleString()}/mo MRR`,
      status: usersStatus,
      statusText: normalizeStatusText(usersStatus),
      latencyMs: null,
      metricBadge: `$${totalMrr.toLocaleString()}/mo`,
      incidentCount: pastDueCustomers + (connSupabase?.status === 'error' ? 1 : 0),
      childCount: 4,
      canDrillDown: true,
      legacyTabId: 'customers',
      hydrateGroup: 'users',
      hydrateDomains: ['team', 'sessions', 'packages'],
      entityType: 'customer',
      metrics: [
        { label: 'Customers', value: String(customers.length) },
        { label: 'MRR', value: `$${totalMrr.toLocaleString()}/mo`, tone: 'healthy' },
        {
          label: 'RBAC Team',
          value: teamData
            ? `${teamData.summary.total} (${teamData.summary.admins} admins)`
            : 'Click to load',
        },
        {
          label: 'Live Sessions',
          value: sessionsData ? String(sessionsData.summary.liveSessions) : 'Click to load',
        },
      ],
      logs: filterLogsByKeywords(unifiedLogs, [
        'user',
        'customer',
        'session',
        'auth',
        'billing',
        'rbac',
      ]),
    },

    // Lane 2: Edge & Security
    {
      id: 'grp-edge-ci',
      level: 1,
      parentId: null,
      lane: 'edge-security',
      monogram: 'ED',
      title: 'Edge & CI/CD Delivery',
      subtitle: 'Cloudflare · GitHub CI · Release Gate',
      summaryLine:
        failedDeploys.length > 0
          ? `${failedDeploys.length} deploy failure${failedDeploys.length > 1 ? 's' : ''}`
          : driftDeploys.length > 0
            ? `${driftDeploys.length} SHA drift detected`
            : `${deployList.length} pipelines · Gate ${releaseGate || 'ready'}`,
      status: edgeCiStatus,
      statusText: normalizeStatusText(edgeCiStatus),
      latencyMs: null,
      metricBadge: ghCoreDeploy?.commit
        ? ghCoreDeploy.commit.slice(0, 7)
        : `${deployList.length} pipes`,
      incidentCount: failedDeploys.length + driftDeploys.length + (releaseGateBlocked ? 1 : 0),
      childCount: 3,
      canDrillDown: true,
      legacyTabId: 'github-pipeline',
      hydrateGroup: 'delivery',
      entityType: 'deployment',
      metrics: [
        { label: 'Tracked Deploys', value: String(deployList.length) },
        {
          label: 'Failed Runs',
          value: String(failedDeploys.length),
          tone: failedDeploys.length > 0 ? 'error' : 'healthy',
        },
        {
          label: 'SHA Drift',
          value: String(driftDeploys.length),
          tone: driftDeploys.length > 0 ? 'error' : 'healthy',
        },
        {
          label: 'Release Gate',
          value: releaseGate || 'Unchecked',
          tone: releaseGateBlocked ? 'error' : 'healthy',
        },
      ],
      logs: filterLogsByKeywords(unifiedLogs, [
        'deploy',
        'github',
        'cloudflare',
        'release',
        'ci',
        'sha',
      ]),
    },
    {
      id: 'grp-security',
      level: 1,
      parentId: null,
      lane: 'edge-security',
      monogram: 'SG',
      title: 'Security & Governance',
      subtitle: 'WAF Firewall · HITL · Audit · Config',
      summaryLine:
        criticalSecEvents.length > 0
          ? `${criticalSecEvents.length} critical threat${criticalSecEvents.length > 1 ? 's' : ''} · ${blockedIps.length} IPs`
          : `${blockedIps.length} blocked IPs · ${pendingHitlCount} HITL pending`,
      status: securityStatus,
      statusText: normalizeStatusText(securityStatus),
      latencyMs: null,
      metricBadge: `${blockedIps.length} WAF`,
      incidentCount: criticalSecEvents.length + pendingHitlCount,
      childCount: 4,
      canDrillDown: true,
      legacyTabId: 'security',
      hydrateGroup: 'govern',
      entityType: 'security-event',
      metrics: [
        { label: 'Security Events', value: String(securityEvents.length) },
        { label: 'Blocked IPs', value: String(blockedIps.length) },
        {
          label: 'Pending HITL',
          value: String(pendingHitlCount),
          tone: pendingHitlCount > 0 ? 'warning' : 'healthy',
        },
        { label: 'Audit Records', value: String(auditRecords.length) },
      ],
      logs: filterLogsByKeywords(unifiedLogs, [
        'security',
        'firewall',
        'blocked',
        'audit',
        'hitl',
        'threat',
        'ip',
      ]),
    },

    // Lane 3: Control & Runtime
    {
      id: 'grp-control-runtime',
      level: 1,
      parentId: null,
      lane: 'control-runtime',
      monogram: 'CR',
      title: 'Control Tower & Services',
      subtitle: 'MCP Tower · API Gateway · Render Fleet',
      summaryLine:
        totalRuntimeServices > 0
          ? `${healthyRuntimeServices}/${totalRuntimeServices} services healthy · ${totalRpm} RPM`
          : 'Awaiting live service probe',
      status: controlRuntimeStatus,
      statusText: normalizeStatusText(controlRuntimeStatus),
      latencyMs: runtimeLatency,
      metricBadge:
        totalRuntimeServices > 0 ? `${healthyRuntimeServices}/${totalRuntimeServices}` : '—',
      incidentCount: unhealthyMcp + downSnapshotSvcs + criticalIncidents.length,
      childCount: 3,
      canDrillDown: true,
      legacyTabId: 'mcp-tower',
      hydrateGroup: 'monitor',
      entityType: 'mcp-node',
      topologyNodeId: 'tower-mcp',
      metrics: [
        {
          label: 'Healthy Services',
          value: `${healthyRuntimeServices}/${totalRuntimeServices}`,
          tone: controlRuntimeStatus,
        },
        { label: 'Avg Latency', value: runtimeLatency ? `${runtimeLatency}ms` : '—' },
        { label: 'Gateway Load', value: `${totalRpm} RPM` },
        {
          label: 'Open Incidents',
          value: String(openIncidents.length),
          tone: openIncidents.length > 0 ? 'error' : 'healthy',
        },
      ],
      logs: filterLogsByKeywords(unifiedLogs, [
        'mcp',
        'tower',
        'render',
        'gateway',
        'api',
        'core',
        'service',
        'probe',
      ]),
    },
    {
      id: 'grp-agents-queue',
      level: 1,
      parentId: null,
      lane: 'control-runtime',
      monogram: 'AQ',
      title: 'Agents & Task Queue',
      subtitle: 'Swarm Workers · DLQ & Cron · Compute',
      summaryLine:
        failedJobs > 0
          ? `${failedJobs} failed/DLQ jobs · ${activeWorkers}/${swarmWorkers.length} workers`
          : `${activeWorkers}/${swarmWorkers.length} workers · ${activeJobs} queued/active`,
      status: agentsQueueStatus,
      statusText: normalizeStatusText(agentsQueueStatus),
      latencyMs: null,
      metricBadge: failedJobs > 0 ? `${failedJobs} DLQ` : `${activeWorkers}/${swarmWorkers.length}`,
      incidentCount: errorWorkers + failedJobs,
      childCount: 3,
      canDrillDown: true,
      legacyTabId: 'agent-swarm',
      hydrateGroup: 'ai',
      entityType: 'worker',
      metrics: [
        { label: 'Active Workers', value: `${activeWorkers}/${swarmWorkers.length}` },
        {
          label: 'Failed / DLQ Jobs',
          value: String(failedJobs),
          tone: failedJobs > 0 ? 'error' : 'healthy',
        },
        { label: 'Total Queue Jobs', value: String(queueJobs.length) },
        {
          label: 'Error Workers',
          value: String(errorWorkers),
          tone: errorWorkers > 0 ? 'error' : 'healthy',
        },
      ],
      logs: filterLogsByKeywords(unifiedLogs, [
        'worker',
        'swarm',
        'queue',
        'dlq',
        'job',
        'agent',
        'cron',
      ]),
    },

    // Lane 4: State, AI & Ops
    {
      id: 'grp-ai-vault',
      level: 1,
      parentId: null,
      lane: 'state-ai-ops',
      monogram: 'AI',
      title: 'AI Providers & Vault',
      subtitle: 'LLM Keys · Routing · FinOps · Infisical',
      summaryLine:
        provList.length > 0
          ? `${healthyProv}/${provList.length} AI keys · ${gatewayRoutes.length} routes`
          : vault?.connected
            ? `Vault ok · ${vault.providerSecrets ?? 0} keys`
            : 'Provider pool syncing',
      status: aiVaultStatus,
      statusText: normalizeStatusText(aiVaultStatus),
      latencyMs: provLatency ?? routeLatency,
      metricBadge: provList.length > 0 ? `${healthyProv}/${provList.length} keys` : '—',
      incidentCount:
        unhealthyProv + highErrorRoutes.length + (connInfisical?.status === 'error' ? 1 : 0),
      childCount: 3,
      canDrillDown: true,
      legacyTabId: 'provider-keys',
      hydrateGroup: 'ai',
      entityType: 'provider-key',
      topologyNodeId: 'prov-infisical',
      metrics: [
        {
          label: 'Healthy AI Keys',
          value: providers ? `${healthyProv}/${provList.length}` : '—',
          tone: unhealthyProv > 0 ? 'error' : 'healthy',
        },
        { label: 'LLM Routes', value: `${gatewayRoutes.length} (${totalRpm} RPM)` },
        {
          label: 'High-Error Routes',
          value: String(highErrorRoutes.length),
          tone: highErrorRoutes.length > 0 ? 'error' : 'healthy',
        },
        {
          label: 'Infisical Vault',
          value: vault?.connected
            ? `${vault.totalSecrets ?? 0} secrets`
            : connInfisical?.status || 'Unverified',
          tone:
            connInfisical?.status === 'error' ? 'error' : vault?.connected ? 'healthy' : 'warning',
        },
      ],
      logs: filterLogsByKeywords(unifiedLogs, [
        'provider',
        'openai',
        'gemini',
        'claude',
        'groq',
        'deepseek',
        'infisical',
        'vault',
        'llm',
        'route',
      ]),
    },
    {
      id: 'grp-data-ops',
      level: 1,
      parentId: null,
      lane: 'state-ai-ops',
      monogram: 'DO',
      title: 'Data, Memory & Ops',
      subtitle: 'Supabase · Redis · Qdrant · Backups · Alerts',
      summaryLine:
        openIncidents.length > 0 || openAlerts.length > 0
          ? `${openIncidents.length} incidents · ${openAlerts.length} alerts · ${driftTables.length} drift`
          : `${schemaTables.length} tables · ${backupsData ? `Backup ${backupsData.health}` : 'DB & Ops'}`,
      status: dataOpsStatus,
      statusText: normalizeStatusText(dataOpsStatus),
      latencyMs: null,
      metricBadge: `${schemaTables.length} tbl`,
      incidentCount:
        criticalIncidents.length +
        criticalAlerts.length +
        (connSupabase?.status === 'error' ? 1 : 0) +
        (backupFailing ? 1 : 0),
      childCount: 4,
      canDrillDown: true,
      legacyTabId: 'schema-parity',
      hydrateGroup: 'monitor',
      hydrateDomains: ['alerts', 'backups'],
      entityType: 'schema-table',
      topologyNodeId: 'prov-supabase',
      metrics: [
        {
          label: 'Supabase',
          value: connSupabase?.status || 'Unverified',
          tone: connStatusToNode(connSupabase),
        },
        {
          label: 'Schema Drift',
          value: `${driftTables.length}/${schemaTables.length}`,
          tone: driftTables.length > 0 ? 'warning' : 'healthy',
        },
        {
          label: 'Backups',
          value: backupsData
            ? `${backupsData.backups.length} (${backupsData.health})`
            : 'Click to load',
          tone: backupFailing ? 'error' : backupsData?.health === 'ok' ? 'healthy' : 'unknown',
        },
        {
          label: 'Incidents / Alerts',
          value: `${openIncidents.length} inc · ${openAlerts.length} alt`,
          tone:
            criticalIncidents.length > 0 || criticalAlerts.length > 0
              ? 'error'
              : openAlerts.length > 0
                ? 'warning'
                : 'healthy',
        },
      ],
      logs: filterLogsByKeywords(unifiedLogs, [
        'supabase',
        'postgres',
        'redis',
        'qdrant',
        'backup',
        'schema',
        'incident',
        'alert',
        'telegram',
      ]),
    },
  ];

  const edges = buildLevel1Edges(input, agg);
  return {
    level: 1,
    path: [],
    breadcrumbs: [{ id: 'root', label: 'System Atlas', level: 0, path: [] }],
    title: 'Whole-System Architecture & Live Interconnections',
    subtitle:
      'Click any group to drill into Level-2 sub-groups · click any red connection to diagnose and fix',
    lanes: [...LEVEL1_SWIMLANES],
    nodes,
    edges,
    stats: computeStats(nodes, edges),
  };
}
