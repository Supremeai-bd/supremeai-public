// বাংলা মন্তব্য: ৪-লেভেল অ্যাডমিন গ্রাফ ডেটা ও ইন্টারকানেকশন ইঞ্জিন (pure, zero mock data)।
// Level 1: ৪টি সুইমলেনে ৮টি মাস্টার গ্রুপ + ৬-কালার রিয়েল ইন্টারকানেকশন (সমস্যা হলে লাল)।
// Level 2: ক্লিক করা গ্রুপের সাব-গ্রুপ নোড + ইন্টারনাল ও এক্সটার্নাল ব্রিজ এজ।
// Level 3: প্রতিটি সাব-গ্রুপের বাস্তব এনটিটি (সার্ভিস/কী/ইউজার/জব/টেবিল/ইভেন্ট) + লিফ ডিটেইলস ও লগস।

import {
  LEVEL1_SWIMLANES,
  areaStatusToNodeStatus,
  type AdminGraphDataInput,
  type GraphEdgeHealth,
  type GraphEdgeItem,
  type GraphEdgeKind,
  type GraphLevelView,
  type GraphNodeItem,
  type GraphNodeLogEntry,
  type GraphNodeStatus,
  type SwimlaneDef,
} from './adminGraphTypes';

import {
  FAILED_DEPLOY,
  OK_DEPLOY,
  worstNodeStatus,
  normalizeStatusText,
  mapAdminLog,
  filterLogsByKeywords,
  avgLatency,
  connStatusToNode,
  resolveConnectionProbes,
  computeStats,
} from './graphModel/shared';

/**
 * বাংলা মন্তব্য: Level-1 মাস্টার গ্রুপ (৮টি) ও তাদের মধ্যকার রিয়েল-ডেটা মাল্টি-কালার এজ।
 * যেকোনো কানেকশনে বাস্তব এরর/ড্রিফট/ফেইলিওর থাকলেই সেই এজটি অটোমেটিক 'error' (লাল) হয়।
 */
function buildLevel1View(input: AdminGraphDataInput): GraphLevelView {
  const {
    summary,
    unifiedLogs,
    mcpServices,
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
    deployments,
    healthSnapshot,
    pendingHitlCount,
    releaseGate,
    incidents,
    teamData,
    sessionsData,
    backupsData,
    alertsData,
    platformConfig,
  } = input;

  const openIncidents = incidents.filter((i) => i.status !== 'resolved');
  const criticalIncidents = openIncidents.filter((i) => i.severity === 'critical');

  // Connection probes from /api/admin/connections
  const { connSupabase, connInfisical, connGithub, connCloudflare, connRenderApi, connMcpTower } =
    resolveConnectionProbes(input);

  // Shared live aggregates
  const healthyMcp = mcpServices.filter((s) => s.status === 'healthy').length;
  const unhealthyMcp = mcpServices.filter((s) => s.status === 'unhealthy').length;
  const degradedMcp = mcpServices.filter(
    (s) => s.status === 'degraded' || s.status === 'rebooting'
  ).length;
  const snapshotSvcs = healthSnapshot?.services ?? [];
  const downSnapshotSvcs = snapshotSvcs.filter(
    (s) => s.status === 'critical' || s.status === 'unreachable'
  ).length;
  const totalRuntimeServices = Math.max(mcpServices.length, snapshotSvcs.length);
  const healthyRuntimeServices =
    snapshotSvcs.length > 0
      ? snapshotSvcs.filter((s) => s.status === 'healthy').length
      : healthyMcp;
  const runtimeLatency = avgLatency([
    ...mcpServices.map((s) => s.latencyMs),
    ...snapshotSvcs.map((s) => s.latencyMs),
  ]);

  const totalRpm = gatewayRoutes.reduce((acc, r) => acc + (r.requestsPerMin || 0), 0);
  const highErrorRoutes = gatewayRoutes.filter((r) => r.errorRatePercent > 5);
  const warnErrorRoutes = gatewayRoutes.filter(
    (r) => r.errorRatePercent > 1 && r.errorRatePercent <= 5
  );
  const routeLatency = avgLatency(gatewayRoutes.map((r) => r.currentLatencyMs));

  const provList = providers ?? [];
  const healthyProv = provList.filter((p) => p.status === 'healthy').length;
  const unhealthyProv = provList.filter((p) => p.status === 'unhealthy').length;
  const degradedProv = provList.filter((p) => p.status === 'degraded').length;
  const provLatency = avgLatency(provList.map((p) => p.latencyMs));

  const activeWorkers = swarmWorkers.filter((w) => w.status === 'active').length;
  const errorWorkers = swarmWorkers.filter((w) => w.status === 'error').length;
  const pausedWorkers = swarmWorkers.filter((w) => w.status === 'paused').length;
  const failedJobs = queueJobs.filter((j) => j.status === 'failed' || j.status === 'dlq').length;
  const activeJobs = queueJobs.filter(
    (j) => j.status === 'active' || j.status === 'waiting'
  ).length;

  const totalMrr = customers.reduce((acc, c) => acc + (c.mrr || 0), 0);
  const pastDueCustomers = customers.filter((c) => c.status === 'past_due').length;

  const deployList = deployments ?? [];
  const failedDeploys = deployList.filter((d) => FAILED_DEPLOY.has((d.status || '').toLowerCase()));
  const cfDeploy = deployList.find(
    (d) => d.id === 'cloudflare-studio' || d.provider.toLowerCase().includes('cloudflare')
  );
  const ghCoreDeploy = deployList.find((d) => d.id === 'github-core');
  const driftDeploys = deployList.filter(
    (d) =>
      ghCoreDeploy?.commit &&
      d.commit &&
      d.id.startsWith('render-') &&
      d.commit !== ghCoreDeploy.commit
  );
  const releaseGateBlocked = Boolean(releaseGate && /no[-_ ]?go|block|fail/i.test(releaseGate));

  const criticalSecEvents = securityEvents.filter((e) => e.severity === 'critical' && !e.blocked);
  const highSecEvents = securityEvents.filter((e) => e.severity === 'high' && !e.blocked);

  const driftTables = schemaTables.filter((t) => t.driftDetected);
  const rlsOffTables = schemaTables.filter((t) => !t.rlsEnabled);
  const backupFailing = backupsData?.health === 'failing';
  const backupWarning =
    backupsData?.health === 'stale' ||
    backupsData?.health === 'never' ||
    backupsData?.health === 'not-deployed';
  const openAlerts = (alertsData?.events ?? []).filter((e) => !e.acknowledgedAt);
  const criticalAlerts = openAlerts.filter((e) => e.severity === 'critical');

  // --- 8 Master Level-1 Group Nodes ---
  const clientsStatus: GraphNodeStatus =
    cfDeploy && FAILED_DEPLOY.has(cfDeploy.status.toLowerCase())
      ? 'error'
      : platformConfig.maintenanceMode
        ? 'warning'
        : cfDeploy && OK_DEPLOY.has(cfDeploy.status.toLowerCase())
          ? 'healthy'
          : 'healthy';

  const usersStatus: GraphNodeStatus = worstNodeStatus([
    connSupabase?.status === 'error'
      ? 'error'
      : connSupabase?.status === 'missing'
        ? 'warning'
        : 'unknown',
    pastDueCustomers > 0 ? 'warning' : customers.length > 0 ? 'healthy' : 'unknown',
    areaStatusToNodeStatus(summary.areas.find((a) => a.id === 'users')?.status),
  ]);

  const edgeCiStatus: GraphNodeStatus = worstNodeStatus([
    failedDeploys.length > 0 || releaseGateBlocked ? 'error' : 'unknown',
    driftDeploys.length > 0 ? 'error' : 'unknown',
    connStatusToNode(connGithub),
    connStatusToNode(connCloudflare),
    areaStatusToNodeStatus(summary.areas.find((a) => a.id === 'deploy')?.status),
  ]);

  const securityStatus: GraphNodeStatus = worstNodeStatus([
    criticalSecEvents.length > 0 ? 'error' : 'unknown',
    highSecEvents.length > 0 || pendingHitlCount > 0 || platformConfig.maintenanceMode
      ? 'warning'
      : 'unknown',
    areaStatusToNodeStatus(summary.areas.find((a) => a.id === 'security')?.status),
  ]);

  const controlRuntimeStatus: GraphNodeStatus = worstNodeStatus([
    unhealthyMcp > 0 || downSnapshotSvcs > 0 || criticalIncidents.length > 0 ? 'error' : 'unknown',
    connRenderApi?.status === 'error' || connMcpTower?.status === 'error' ? 'error' : 'unknown',
    degradedMcp > 0 || openIncidents.length > 0 ? 'warning' : 'unknown',
    healthyRuntimeServices > 0 ? 'healthy' : 'unknown',
    areaStatusToNodeStatus(summary.areas.find((a) => a.id === 'services')?.status),
  ]);

  const agentsQueueStatus: GraphNodeStatus = worstNodeStatus([
    errorWorkers > 0 || failedJobs > 0 ? 'error' : 'unknown',
    pausedWorkers > 0 ? 'warning' : 'unknown',
    swarmWorkers.length > 0 || queueJobs.length > 0 ? 'healthy' : 'unknown',
    areaStatusToNodeStatus(summary.areas.find((a) => a.id === 'agents')?.status),
  ]);

  const aiVaultStatus: GraphNodeStatus = worstNodeStatus([
    unhealthyProv > 0 || highErrorRoutes.length > 0 || connInfisical?.status === 'error'
      ? 'error'
      : 'unknown',
    degradedProv > 0 || warnErrorRoutes.length > 0 || connInfisical?.status === 'missing'
      ? 'warning'
      : 'unknown',
    healthyProv > 0 || vault?.connected || gatewayRoutes.length > 0 ? 'healthy' : 'unknown',
    areaStatusToNodeStatus(summary.areas.find((a) => a.id === 'ai')?.status),
  ]);

  const dataOpsStatus: GraphNodeStatus = worstNodeStatus([
    connSupabase?.status === 'error' ||
    backupFailing ||
    criticalIncidents.length > 0 ||
    criticalAlerts.length > 0
      ? 'error'
      : 'unknown',
    connSupabase?.status === 'missing' ||
    driftTables.length > 0 ||
    rlsOffTables.length > 0 ||
    backupWarning ||
    openAlerts.length > 0
      ? 'warning'
      : 'unknown',
    connSupabase?.status === 'connected' || schemaTables.length > 0 || backupsData?.health === 'ok'
      ? 'healthy'
      : 'unknown',
  ]);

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
      hydrateGroup: 'govern',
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

  // --- Multi-Color Real-Data Inter-Group Edges (Auto-RED on real failure) ---
  const edges: GraphEdgeItem[] = [
    // 1. Clients -> Edge & CI/CD (runtime)
    (() => {
      const cfBroken =
        connCloudflare?.status === 'error' ||
        (cfDeploy && FAILED_DEPLOY.has(cfDeploy.status.toLowerCase()));
      const cfWarn =
        connCloudflare?.status === 'missing' || Boolean(platformConfig.maintenanceMode);
      const health: GraphEdgeHealth = cfBroken ? 'error' : cfWarn ? 'warning' : 'healthy';
      return {
        id: 'l1-clients-edge',
        source: 'grp-clients',
        target: 'grp-edge-ci',
        kind: 'runtime' as GraphEdgeKind,
        label: 'Edge Traffic',
        metricText: cfBroken
          ? 'Edge deploy error'
          : platformConfig.maintenanceMode
            ? 'Maintenance lock'
            : `${totalRpm} RPM · Edge`,
        health,
        problemReason: cfBroken
          ? connCloudflare?.detail || `Cloudflare Studio deploy ${cfDeploy?.status}`
          : cfWarn
            ? platformConfig.maintenanceMode
              ? 'Platform maintenance lock is blocking public users'
              : connCloudflare?.detail || 'Cloudflare API env missing'
            : undefined,
        problemCount: cfBroken ? 1 : 0,
        logs: filterLogsByKeywords(unifiedLogs, ['cloudflare', 'studio', 'pages']),
        fixAction: { kind: 'drill-node', label: 'Inspect Edge Delivery', targetId: 'grp-edge-ci' },
      };
    })(),

    // 2. Clients -> Security (auth)
    (() => {
      const hasCrit = criticalSecEvents.length > 0;
      const hasWarn = highSecEvents.length > 0 || Boolean(platformConfig.maintenanceMode);
      const health: GraphEdgeHealth = hasCrit ? 'error' : hasWarn ? 'warning' : 'healthy';
      return {
        id: 'l1-clients-security',
        source: 'grp-clients',
        target: 'grp-security',
        kind: 'auth' as GraphEdgeKind,
        label: 'WAF & Auth Shield',
        metricText: hasCrit
          ? `${criticalSecEvents.length} crit threat`
          : `${blockedIps.length} IPs blocked`,
        health,
        problemReason: hasCrit
          ? `${criticalSecEvents.length} unblocked critical security event(s) detected`
          : hasWarn
            ? `${highSecEvents.length} high-severity security event(s)`
            : undefined,
        problemCount: criticalSecEvents.length,
        logs: filterLogsByKeywords(unifiedLogs, ['security', 'firewall', 'blocked', 'threat']),
        fixAction: { kind: 'drill-node', label: 'Inspect Threats & WAF', targetId: 'grp-security' },
      };
    })(),

    // 3. Users & Billing -> Security (auth)
    (() => {
      const hasCrit = criticalSecEvents.length > 0;
      const hasWarn = (teamData?.summary.suspended ?? 0) > 0;
      const health: GraphEdgeHealth = hasCrit ? 'error' : hasWarn ? 'warning' : 'healthy';
      return {
        id: 'l1-users-security',
        source: 'grp-users',
        target: 'grp-security',
        kind: 'auth' as GraphEdgeKind,
        label: 'RBAC & Sessions',
        metricText: sessionsData
          ? `${sessionsData.summary.liveSessions} live sessions`
          : `${customers.length} accounts`,
        health,
        problemReason: hasCrit ? 'Active critical auth/security threat' : undefined,
        problemCount: criticalSecEvents.length,
        logs: filterLogsByKeywords(unifiedLogs, ['auth', 'session', 'rbac', 'security']),
        fixAction: { kind: 'drill-node', label: 'Inspect Users & RBAC', targetId: 'grp-users' },
      };
    })(),

    // 4. Users & Billing -> Data & Ops (data - Supabase auth.users)
    (() => {
      const supaErr = connSupabase?.status === 'error';
      const supaWarn = connSupabase?.status === 'missing' || pastDueCustomers > 0;
      const health: GraphEdgeHealth = supaErr
        ? 'error'
        : supaWarn
          ? 'warning'
          : connSupabase?.status === 'connected' || customers.length > 0
            ? 'healthy'
            : 'unknown';
      return {
        id: 'l1-users-data',
        source: 'grp-users',
        target: 'grp-data-ops',
        kind: 'data' as GraphEdgeKind,
        label: 'Supabase Auth Sync',
        metricText: supaErr ? 'Supabase error' : `${customers.length} users · $${totalMrr}`,
        health,
        problemReason: supaErr
          ? connSupabase?.detail || 'Supabase auth.users unreachable'
          : supaWarn
            ? connSupabase?.detail || `${pastDueCustomers} past-due billing account(s)`
            : undefined,
        problemCount: supaErr ? 1 : 0,
        logs: filterLogsByKeywords(unifiedLogs, ['supabase', 'user', 'customer', 'auth']),
        fixAction: {
          kind: 'drill-node',
          label: 'Inspect Supabase & Users',
          targetId: 'grp-data-ops',
        },
      };
    })(),

    // 5. Edge & CI/CD -> Control Tower & Services (runtime)
    (() => {
      const errCount =
        unhealthyMcp +
        downSnapshotSvcs +
        (connRenderApi?.status === 'error' ? 1 : 0) +
        (connMcpTower?.status === 'error' ? 1 : 0);
      const isErr = errCount > 0;
      const isWarn = degradedMcp > 0 || (runtimeLatency !== null && runtimeLatency > 1200);
      const health: GraphEdgeHealth = isErr
        ? 'error'
        : isWarn
          ? 'warning'
          : totalRuntimeServices > 0 || connRenderApi?.status === 'connected'
            ? 'healthy'
            : 'unknown';
      return {
        id: 'l1-edge-runtime',
        source: 'grp-edge-ci',
        target: 'grp-control-runtime',
        kind: 'runtime' as GraphEdgeKind,
        label: 'Gateway Upstream',
        metricText: isErr
          ? `${errCount} svc down`
          : `${totalRpm} RPM${runtimeLatency ? ` · ${runtimeLatency}ms` : ''}`,
        health,
        problemReason: isErr
          ? connRenderApi?.status === 'error'
            ? connRenderApi.detail
            : `${errCount} core backend service(s) unhealthy/offline`
          : isWarn
            ? runtimeLatency && runtimeLatency > 1200
              ? `Elevated gateway latency (${runtimeLatency}ms)`
              : `${degradedMcp} service(s) degraded`
            : undefined,
        problemCount: errCount,
        logs: filterLogsByKeywords(unifiedLogs, ['gateway', 'api', 'render', 'mcp', 'latency']),
        fixAction: { kind: 'probe-cluster', label: 'Re-Probe Cluster Now' },
      };
    })(),

    // 6. Edge & CI/CD -> Control Tower & Services (deploy)
    (() => {
      const deployErrs =
        failedDeploys.length +
        driftDeploys.length +
        (releaseGateBlocked ? 1 : 0) +
        (connGithub?.status === 'error' ? 1 : 0);
      const isErr = deployErrs > 0;
      const isWarn = connGithub?.status === 'missing';
      const health: GraphEdgeHealth = isErr
        ? 'error'
        : isWarn
          ? 'warning'
          : deployList.length > 0
            ? 'healthy'
            : 'unknown';
      return {
        id: 'l1-edge-deploy',
        source: 'grp-edge-ci',
        target: 'grp-control-runtime',
        kind: 'deploy' as GraphEdgeKind,
        label: 'CI/CD & SHA Parity',
        metricText:
          driftDeploys.length > 0
            ? `${driftDeploys.length} SHA drift`
            : failedDeploys.length > 0
              ? `${failedDeploys.length} build fail`
              : ghCoreDeploy?.commit
                ? `SHA ${ghCoreDeploy.commit.slice(0, 7)}`
                : 'Deploy pipeline',
        health,
        problemReason: isErr
          ? driftDeploys.length > 0
            ? `${driftDeploys.length} service(s) out of sync with main SHA ${ghCoreDeploy?.commit?.slice(0, 7)}`
            : failedDeploys.length > 0
              ? `Failed deployment on ${failedDeploys.map((d) => d.service).join(', ')}`
              : releaseGateBlocked
                ? `Release gate is ${releaseGate}`
                : connGithub?.detail
          : isWarn
            ? connGithub?.detail || 'GITHUB_TOKEN missing for CI checks'
            : undefined,
        problemCount: deployErrs,
        logs: filterLogsByKeywords(unifiedLogs, ['deploy', 'github', 'sha', 'release', 'ci']),
        fixAction: { kind: 'drill-node', label: 'Inspect CI/CD & Drift', targetId: 'grp-edge-ci' },
      };
    })(),

    // 7. Security & Governance -> Control Tower & Services (control)
    (() => {
      const isWarn = pendingHitlCount > 0 || Boolean(platformConfig.maintenanceMode);
      const isErr = criticalSecEvents.length > 0;
      const health: GraphEdgeHealth = isErr ? 'error' : isWarn ? 'warning' : 'healthy';
      return {
        id: 'l1-security-control',
        source: 'grp-security',
        target: 'grp-control-runtime',
        kind: 'control' as GraphEdgeKind,
        label: 'HITL & Policies',
        metricText: pendingHitlCount > 0 ? `${pendingHitlCount} HITL wait` : 'Policy active',
        health,
        problemReason: isErr
          ? 'Unblocked critical security event impacting control plane'
          : isWarn
            ? `${pendingHitlCount} pending HITL approval(s) waiting for admin`
            : undefined,
        problemCount: criticalSecEvents.length,
        logs: filterLogsByKeywords(unifiedLogs, ['hitl', 'policy', 'audit', 'maintenance']),
        fixAction: { kind: 'drill-node', label: 'Review HITL Policies', targetId: 'grp-security' },
      };
    })(),

    // 8. Control Tower & Services -> Agents & Task Queue (control)
    (() => {
      const errCount = errorWorkers + failedJobs;
      const isErr = errCount > 0;
      const isWarn = pausedWorkers > 0;
      const health: GraphEdgeHealth = isErr
        ? 'error'
        : isWarn
          ? 'warning'
          : swarmWorkers.length > 0 || queueJobs.length > 0
            ? 'healthy'
            : 'unknown';
      return {
        id: 'l1-control-agents',
        source: 'grp-control-runtime',
        target: 'grp-agents-queue',
        kind: 'control' as GraphEdgeKind,
        label: 'MCP Dispatch & Queue',
        metricText: isErr
          ? `${failedJobs} DLQ · ${errorWorkers} err`
          : `${activeWorkers}/${swarmWorkers.length} workers`,
        health,
        problemReason: isErr
          ? `${failedJobs} failed/DLQ job(s) and ${errorWorkers} crashed worker(s)`
          : isWarn
            ? `${pausedWorkers} swarm worker(s) currently paused`
            : undefined,
        problemCount: errCount,
        logs: filterLogsByKeywords(unifiedLogs, ['worker', 'swarm', 'queue', 'dlq', 'job']),
        fixAction:
          failedJobs > 0
            ? { kind: 'retry-dlq', label: 'Retry All Failed DLQ Jobs' }
            : { kind: 'drill-node', label: 'Inspect Agents & Queue', targetId: 'grp-agents-queue' },
      };
    })(),

    // 9. Control Tower & Services -> AI Providers & Vault (secret)
    (() => {
      const errCount =
        unhealthyProv + highErrorRoutes.length + (connInfisical?.status === 'error' ? 1 : 0);
      const isErr = errCount > 0;
      const isWarn =
        degradedProv > 0 || warnErrorRoutes.length > 0 || connInfisical?.status === 'missing';
      const health: GraphEdgeHealth = isErr
        ? 'error'
        : isWarn
          ? 'warning'
          : healthyProv > 0 || vault?.connected
            ? 'healthy'
            : 'unknown';
      return {
        id: 'l1-control-ai',
        source: 'grp-control-runtime',
        target: 'grp-ai-vault',
        kind: 'secret' as GraphEdgeKind,
        label: 'LLM Keys & Vault',
        metricText: isErr
          ? `${errCount} key/route err`
          : providers
            ? `${healthyProv}/${provList.length} keys${provLatency ? ` · ${provLatency}ms` : ''}`
            : 'AI Key Pool',
        health,
        problemReason: isErr
          ? unhealthyProv > 0
            ? `${unhealthyProv} AI provider key(s) failing (${provList
                .filter((p) => p.status === 'unhealthy')
                .map((p) => p.displayName)
                .join(', ')})`
            : highErrorRoutes.length > 0
              ? `LLM route error rate > 5% on ${highErrorRoutes.map((r) => r.displayName).join(', ')}`
              : connInfisical?.detail || 'Infisical vault read error'
          : isWarn
            ? connInfisical?.detail || `${degradedProv} degraded provider(s)`
            : undefined,
        problemCount: errCount,
        logs: filterLogsByKeywords(unifiedLogs, [
          'provider',
          'openai',
          'gemini',
          'claude',
          'groq',
          'infisical',
          'vault',
          'route',
        ]),
        fixAction: {
          kind: 'drill-node',
          label: 'Inspect AI Keys & Vault',
          targetId: 'grp-ai-vault',
        },
      };
    })(),

    // 10. Control Tower & Services -> Data, Memory & Ops (data)
    (() => {
      const errCount =
        (connSupabase?.status === 'error' ? 1 : 0) +
        (backupFailing ? 1 : 0) +
        criticalIncidents.length;
      const isErr = errCount > 0;
      const isWarn =
        driftTables.length > 0 || rlsOffTables.length > 0 || openAlerts.length > 0 || backupWarning;
      const health: GraphEdgeHealth = isErr
        ? 'error'
        : isWarn
          ? 'warning'
          : connSupabase?.status === 'connected' || schemaTables.length > 0
            ? 'healthy'
            : 'unknown';
      return {
        id: 'l1-control-data',
        source: 'grp-control-runtime',
        target: 'grp-data-ops',
        kind: 'data' as GraphEdgeKind,
        label: 'DB, Schema & Ops',
        metricText: isErr
          ? `${errCount} data/inc err`
          : driftTables.length > 0
            ? `${driftTables.length} schema drift`
            : `${schemaTables.length} tables`,
        health,
        problemReason: isErr
          ? connSupabase?.status === 'error'
            ? connSupabase.detail
            : backupFailing
              ? 'Nightly pg_dump backup is failing'
              : `${criticalIncidents.length} critical open incident(s)`
          : isWarn
            ? driftTables.length > 0
              ? `${driftTables.length} database table(s) have schema drift`
              : `${openAlerts.length} unacknowledged alert(s)`
            : undefined,
        problemCount: errCount,
        logs: filterLogsByKeywords(unifiedLogs, [
          'supabase',
          'schema',
          'backup',
          'incident',
          'alert',
        ]),
        fixAction:
          driftTables.length > 0
            ? { kind: 'sync-schema', label: 'Run Schema Parity Sync' }
            : { kind: 'drill-node', label: 'Inspect Data & Ops', targetId: 'grp-data-ops' },
      };
    })(),

    // 11. Agents & Task Queue -> AI Providers & Vault (runtime)
    (() => {
      const isErr = unhealthyProv > 0 || errorWorkers > 0;
      const isWarn = degradedProv > 0 || warnErrorRoutes.length > 0;
      const health: GraphEdgeHealth = isErr
        ? 'error'
        : isWarn
          ? 'warning'
          : activeWorkers > 0 && healthyProv > 0
            ? 'healthy'
            : 'unknown';
      return {
        id: 'l1-agents-ai',
        source: 'grp-agents-queue',
        target: 'grp-ai-vault',
        kind: 'runtime' as GraphEdgeKind,
        label: 'Agent Inference',
        metricText: isErr
          ? 'Inference fault'
          : `${gatewayRoutes.length} routes · ${activeWorkers} wk`,
        health,
        problemReason: isErr
          ? 'Agent inference degraded by failing AI provider key or worker error'
          : undefined,
        problemCount: unhealthyProv + errorWorkers,
        logs: filterLogsByKeywords(unifiedLogs, ['worker', 'llm', 'provider', 'inference']),
        fixAction: { kind: 'drill-node', label: 'Inspect AI Providers', targetId: 'grp-ai-vault' },
      };
    })(),

    // 12. Agents & Task Queue -> Data, Memory & Ops (data - Redis/Qdrant)
    (() => {
      const isErr = failedJobs > 0 || connSupabase?.status === 'error';
      const isWarn = openAlerts.length > 0;
      const health: GraphEdgeHealth = isErr
        ? 'error'
        : isWarn
          ? 'warning'
          : queueJobs.length > 0 || swarmWorkers.length > 0
            ? 'healthy'
            : 'unknown';
      return {
        id: 'l1-agents-data',
        source: 'grp-agents-queue',
        target: 'grp-data-ops',
        kind: 'data' as GraphEdgeKind,
        label: 'Redis & Vector Store',
        metricText: failedJobs > 0 ? `${failedJobs} DLQ err` : `${queueJobs.length} queue items`,
        health,
        problemReason:
          failedJobs > 0 ? `${failedJobs} job(s) failed in Redis/DLQ queue` : undefined,
        problemCount: failedJobs,
        logs: filterLogsByKeywords(unifiedLogs, ['redis', 'qdrant', 'queue', 'dlq', 'memory']),
        fixAction:
          failedJobs > 0
            ? { kind: 'retry-dlq', label: 'Retry DLQ Queue' }
            : { kind: 'drill-node', label: 'Inspect Data & Memory', targetId: 'grp-data-ops' },
      };
    })(),
  ];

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

/**
 * বাংলা মন্তব্য: Level 2 — নির্দিষ্ট মাস্টার গ্রুপে ক্লিক করলে তার ভেতরের সাব-গ্রুপ নোড ও ইন্টারনাল/এক্সটার্নাল এজ।
 */
function buildLevel2View(groupId: string, input: AdminGraphDataInput): GraphLevelView {
  const l1 = buildLevel1View(input);
  const groupNode = l1.nodes.find((n) => n.id === groupId);
  if (!groupNode) return l1;

  const {
    unifiedLogs,
    mcpServices,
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
    deployments,
    healthSnapshot,
    pendingHitlCount,
    releaseGate,
    incidents,
    teamData,
    sessionsData,
    packagesData,
    backupsData,
    alertsData,
    platformConfig,
  } = input;

  const { connSupabase, connInfisical, connGithub, connCloudflare, connRenderApi, connMcpTower } =
    resolveConnectionProbes(input);

  const lanes: SwimlaneDef[] = [
    { id: 'external-in', label: 'Upstream Groups', accent: '#64748b' },
    { id: 'edge-security', label: `${groupNode.title} · Core`, accent: '#38bdf8' },
    { id: 'control-runtime', label: `${groupNode.title} · Operations`, accent: '#a78bfa' },
    { id: 'external-out', label: 'Downstream Groups', accent: '#64748b' },
  ];

  const nodes: GraphNodeItem[] = [];
  const edges: GraphEdgeItem[] = [];

  // External upstream & downstream bridge ports from Level 1 edges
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

  // --- Group-specific Level-2 Sub-Groups ---
  if (groupId === 'grp-clients') {
    const cfDeploy = (deployments ?? []).find(
      (d) => d.id === 'cloudflare-studio' || d.provider.toLowerCase().includes('cloudflare')
    );
    const studioSt: GraphNodeStatus =
      cfDeploy && FAILED_DEPLOY.has(cfDeploy.status.toLowerCase()) ? 'error' : 'healthy';
    const enabledFlags = Object.values(platformConfig.featureFlags ?? {}).filter(Boolean).length;
    nodes.push(
      {
        id: 'l2-studio-web',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'SW',
        title: 'SupremeAI Studio Web',
        subtitle: 'supremeai-studio.pages.dev',
        summaryLine: cfDeploy?.commit
          ? `Live · ${cfDeploy.commit.slice(0, 7)}`
          : 'Cloudflare Pages SPA',
        status: studioSt,
        statusText: normalizeStatusText(studioSt),
        incidentCount: studioSt === 'error' ? 1 : 0,
        childCount: 2,
        canDrillDown: true,
        legacyTabId: 'platform-settings',
        entityType: 'deployment',
        metrics: [
          { label: 'Deploy Status', value: cfDeploy?.status || 'Active', tone: studioSt },
          { label: 'Commit', value: cfDeploy?.commit?.slice(0, 8) || 'Latest' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['studio', 'cloudflare', 'pages']),
      },
      {
        id: 'l2-admin-console',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'AC',
        title: 'Admin Console & Flags',
        subtitle: 'Governance · Feature Flags',
        summaryLine: platformConfig.maintenanceMode
          ? 'Maintenance ON'
          : `${enabledFlags} feature flags on`,
        status: platformConfig.maintenanceMode ? 'warning' : 'healthy',
        statusText: platformConfig.maintenanceMode ? 'Maintenance' : 'Healthy',
        incidentCount: 0,
        childCount: Math.max(2, Object.keys(platformConfig.featureFlags ?? {}).length),
        canDrillDown: true,
        legacyTabId: 'platform-settings',
        entityType: 'setting',
        metrics: [
          { label: 'Maintenance', value: platformConfig.maintenanceMode ? 'Enabled' : 'Disabled' },
          {
            label: 'New Signups',
            value: platformConfig.allowNewSignups === false ? 'Closed' : 'Open',
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['maintenance', 'config', 'flag', 'admin']),
      },
      {
        id: 'l2-desktop-mobile',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'SD',
        title: 'Desktop & Android Clients',
        subtitle: 'Tauri v2 · Native Apps',
        summaryLine: 'Client-side only · No server probe',
        status: 'unknown',
        statusText: 'No Telemetry',
        incidentCount: 0,
        childCount: 2,
        canDrillDown: true,
        legacyTabId: 'architecture-map',
        entityType: 'service',
        metrics: [
          { label: 'Runtime', value: 'Tauri v2 (Win/Android)' },
          { label: 'Telemetry', value: 'Honest: Unverified' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['desktop', 'tauri', 'android']),
      }
    );
    edges.push({
      id: 'l2-studio-admin',
      source: 'l2-studio-web',
      target: 'l2-admin-console',
      kind: 'control',
      label: 'Runtime Flags',
      metricText: `${enabledFlags} flags`,
      health: platformConfig.maintenanceMode ? 'warning' : 'healthy',
      problemReason: platformConfig.maintenanceMode ? 'Maintenance lock active' : undefined,
      problemCount: 0,
      logs: [],
    });
    addBridgeLinks('l2-studio-web', 'l2-admin-console');
  } else if (groupId === 'grp-users') {
    const totalMrr = customers.reduce((s, c) => s + (c.mrr || 0), 0);
    const pastDue = customers.filter((c) => c.status === 'past_due').length;
    const custSt: GraphNodeStatus =
      pastDue > 0 ? 'warning' : customers.length > 0 ? 'healthy' : 'unknown';
    const teamSt: GraphNodeStatus = teamData
      ? teamData.summary.suspended > 0
        ? 'warning'
        : 'healthy'
      : 'unknown';
    const sessSt: GraphNodeStatus = sessionsData ? 'healthy' : 'unknown';
    const activePkgs = (packagesData ?? []).filter((p) => p.active).length;
    const pkgSt: GraphNodeStatus = packagesData
      ? activePkgs > 0
        ? 'healthy'
        : 'warning'
      : 'unknown';

    nodes.push(
      {
        id: 'l2-customers',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'CM',
        title: 'Customers & MRR',
        subtitle: 'Accounts · Plans · Token Quotas',
        summaryLine: `${customers.length} accounts · $${totalMrr.toLocaleString()}/mo`,
        status: custSt,
        statusText: normalizeStatusText(custSt),
        incidentCount: pastDue,
        childCount: customers.length,
        canDrillDown: true,
        legacyTabId: 'customers',
        entityType: 'customer',
        metrics: [
          { label: 'Accounts', value: String(customers.length) },
          { label: 'MRR', value: `$${totalMrr.toLocaleString()}/mo` },
          { label: 'Past Due', value: String(pastDue), tone: pastDue > 0 ? 'warning' : 'healthy' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['customer', 'billing', 'mrr', 'user']),
      },
      {
        id: 'l2-team-rbac',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'TR',
        title: 'Team & RBAC',
        subtitle: 'Admins · Invites · Roles',
        summaryLine: teamData
          ? `${teamData.summary.total} members · ${teamData.summary.admins} admins`
          : 'Syncing live RBAC',
        status: teamSt,
        statusText: normalizeStatusText(teamSt),
        incidentCount: teamData?.summary.suspended ?? 0,
        childCount: teamData?.members.length ?? 0,
        canDrillDown: true,
        legacyTabId: 'team-access',
        hydrateDomains: ['team'],
        entityType: 'team-member',
        metrics: [
          { label: 'Total Members', value: teamData ? String(teamData.summary.total) : '—' },
          { label: 'Admins', value: teamData ? String(teamData.summary.admins) : '—' },
          { label: 'Suspended', value: teamData ? String(teamData.summary.suspended) : '—' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['team', 'rbac', 'role', 'admin']),
      },
      {
        id: 'l2-sessions',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'AS',
        title: 'Active Sessions',
        subtitle: 'Devices · MFA · Revocation',
        summaryLine: sessionsData
          ? `${sessionsData.summary.liveSessions} live · ${sessionsData.summary.usersOnline} online`
          : 'Syncing live sessions',
        status: sessSt,
        statusText: normalizeStatusText(sessSt),
        incidentCount: 0,
        childCount: sessionsData?.summary.liveSessions ?? 0,
        canDrillDown: true,
        legacyTabId: 'sessions',
        hydrateDomains: ['sessions'],
        entityType: 'session',
        metrics: [
          {
            label: 'Live Sessions',
            value: sessionsData ? String(sessionsData.summary.liveSessions) : '—',
          },
          {
            label: 'Users Online',
            value: sessionsData ? String(sessionsData.summary.usersOnline) : '—',
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['session', 'login', 'mfa', 'revoke']),
      },
      {
        id: 'l2-packages',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'PP',
        title: 'Plans & Credit Packages',
        subtitle: 'Tiers · Top-ups · Pricing',
        summaryLine: packagesData
          ? `${activePkgs}/${packagesData.length} active plans`
          : 'Syncing packages',
        status: pkgSt,
        statusText: normalizeStatusText(pkgSt),
        incidentCount: 0,
        childCount: packagesData?.length ?? 0,
        canDrillDown: true,
        legacyTabId: 'packages',
        hydrateDomains: ['packages'],
        entityType: 'package',
        metrics: [
          {
            label: 'Active Packages',
            value: packagesData ? `${activePkgs}/${packagesData.length}` : '—',
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['package', 'credit', 'plan', 'stripe']),
      }
    );

    edges.push(
      {
        id: 'l2-cust-sess',
        source: 'l2-customers',
        target: 'l2-sessions',
        kind: 'auth',
        label: 'Auth Sessions',
        metricText: sessionsData ? `${sessionsData.summary.liveSessions} active` : 'Live auth',
        health: connSupabase?.status === 'error' ? 'error' : 'healthy',
        problemReason: connSupabase?.status === 'error' ? connSupabase.detail : undefined,
        problemCount: connSupabase?.status === 'error' ? 1 : 0,
        logs: [],
      },
      {
        id: 'l2-pkg-cust',
        source: 'l2-packages',
        target: 'l2-customers',
        kind: 'data',
        label: 'Plan Entitlements',
        metricText: `$${totalMrr}/mo`,
        health: pastDue > 0 ? 'warning' : 'healthy',
        problemReason: pastDue > 0 ? `${pastDue} past-due accounts` : undefined,
        problemCount: 0,
        logs: [],
      },
      {
        id: 'l2-team-sess',
        source: 'l2-team-rbac',
        target: 'l2-sessions',
        kind: 'control',
        label: 'RBAC Enforcement',
        metricText: teamData ? `${teamData.summary.admins} admins` : 'RBAC',
        health: 'healthy',
        problemCount: 0,
        logs: [],
      }
    );
    addBridgeLinks('l2-customers', 'l2-sessions');
  } else if (groupId === 'grp-edge-ci') {
    const depList = deployments ?? [];
    const failedDeps = depList.filter((d) => FAILED_DEPLOY.has((d.status || '').toLowerCase()));
    const cfSt = connStatusToNode(connCloudflare);
    const ghSt: GraphNodeStatus =
      failedDeps.length > 0 || connGithub?.status === 'error'
        ? 'error'
        : connGithub?.status === 'missing'
          ? 'warning'
          : depList.length > 0
            ? 'healthy'
            : 'unknown';
    const gateBlocked = Boolean(releaseGate && /no[-_ ]?go|block|fail/i.test(releaseGate));
    const gateSt: GraphNodeStatus = gateBlocked ? 'error' : releaseGate ? 'healthy' : 'unknown';

    nodes.push(
      {
        id: 'l2-cloudflare-edge',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'CE',
        title: 'Cloudflare Edge Mesh',
        subtitle: 'Pages · Workers · Federation',
        summaryLine: connCloudflare?.detail || 'Global edge delivery',
        status: cfSt,
        statusText: normalizeStatusText(cfSt),
        incidentCount: cfSt === 'error' ? 1 : 0,
        childCount: Math.max(
          1,
          depList.filter((d) => d.provider.toLowerCase().includes('cloudflare')).length
        ),
        canDrillDown: true,
        legacyTabId: 'release-gate',
        entityType: 'deployment',
        metrics: [
          { label: 'Connection', value: connCloudflare?.status || 'Unverified', tone: cfSt },
          { label: 'Detail', value: connCloudflare?.detail || '—' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['cloudflare', 'pages', 'worker']),
      },
      {
        id: 'l2-github-cicd',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'GH',
        title: 'GitHub CI/CD Pipelines',
        subtitle: 'Workflows · PRs · Commits',
        summaryLine:
          failedDeps.length > 0
            ? `${failedDeps.length} failed pipeline(s)`
            : `${depList.length} deployments tracked`,
        status: ghSt,
        statusText: normalizeStatusText(ghSt),
        incidentCount: failedDeps.length,
        childCount: depList.length,
        canDrillDown: true,
        legacyTabId: 'github-pipeline',
        entityType: 'deployment',
        metrics: [
          {
            label: 'GitHub Token',
            value: connGithub?.status || 'Unverified',
            tone: connStatusToNode(connGithub),
          },
          { label: 'Tracked Deploys', value: String(depList.length) },
          {
            label: 'Failures',
            value: String(failedDeps.length),
            tone: failedDeps.length > 0 ? 'error' : 'healthy',
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['github', 'workflow', 'deploy', 'commit', 'pr']),
      },
      {
        id: 'l2-release-gate',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'RG',
        title: 'Release Gate',
        subtitle: 'Go / No-Go Readiness Checks',
        summaryLine: releaseGate ? `Gate verdict: ${releaseGate}` : 'Run diagnostics to check gate',
        status: gateSt,
        statusText: releaseGate || 'Unverified',
        incidentCount: gateBlocked ? 1 : 0,
        childCount: 2,
        canDrillDown: true,
        legacyTabId: 'release-gate',
        entityType: 'deployment',
        metrics: [{ label: 'Verdict', value: releaseGate || 'Unchecked', tone: gateSt }],
        logs: filterLogsByKeywords(unifiedLogs, ['release', 'gate', 'parity']),
      }
    );
    edges.push(
      {
        id: 'l2-gh-gate',
        source: 'l2-github-cicd',
        target: 'l2-release-gate',
        kind: 'deploy',
        label: 'CI Gate Check',
        metricText: releaseGate || `${depList.length} runs`,
        health:
          ghSt === 'error' || gateBlocked ? 'error' : ghSt === 'warning' ? 'warning' : 'healthy',
        problemReason:
          failedDeps.length > 0
            ? `${failedDeps.length} failed deploy run(s)`
            : gateBlocked
              ? `Release gate blocked (${releaseGate})`
              : undefined,
        problemCount: failedDeps.length + (gateBlocked ? 1 : 0),
        logs: [],
      },
      {
        id: 'l2-cf-gate',
        source: 'l2-cloudflare-edge',
        target: 'l2-release-gate',
        kind: 'runtime',
        label: 'Edge Verification',
        metricText: connCloudflare?.status || 'Edge',
        health: cfSt,
        problemReason: cfSt !== 'healthy' ? connCloudflare?.detail : undefined,
        problemCount: cfSt === 'error' ? 1 : 0,
        logs: [],
      }
    );
    addBridgeLinks('l2-cloudflare-edge', 'l2-release-gate');
  } else if (groupId === 'grp-security') {
    const critSec = securityEvents.filter((e) => e.severity === 'critical' && !e.blocked);
    const secSt: GraphNodeStatus =
      critSec.length > 0 ? 'error' : securityEvents.length > 0 ? 'warning' : 'healthy';
    const hitlSt: GraphNodeStatus = pendingHitlCount > 0 ? 'warning' : 'healthy';
    const maintSt: GraphNodeStatus = platformConfig.maintenanceMode ? 'warning' : 'healthy';

    nodes.push(
      {
        id: 'l2-threats-waf',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'TF',
        title: 'Threats & WAF Firewall',
        subtitle: 'Security Events · Blocked IPs',
        summaryLine: `${securityEvents.length} events · ${blockedIps.length} IPs blocked`,
        status: secSt,
        statusText: normalizeStatusText(secSt),
        incidentCount: critSec.length,
        childCount: securityEvents.length + blockedIps.length,
        canDrillDown: true,
        legacyTabId: 'security',
        entityType: 'security-event',
        metrics: [
          {
            label: 'Unblocked Critical',
            value: String(critSec.length),
            tone: critSec.length > 0 ? 'error' : 'healthy',
          },
          { label: 'Blocked IPs', value: String(blockedIps.length) },
        ],
        logs: filterLogsByKeywords(unifiedLogs, [
          'security',
          'blocked',
          'firewall',
          'threat',
          'ip',
        ]),
      },
      {
        id: 'l2-hitl-policies',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'HP',
        title: 'HITL Approvals & Guardrails',
        subtitle: 'Human-in-the-Loop Safety Gates',
        summaryLine: `${pendingHitlCount} pending approval(s)`,
        status: hitlSt,
        statusText: pendingHitlCount > 0 ? `${pendingHitlCount} Waiting` : 'Clear',
        incidentCount: pendingHitlCount,
        childCount: Math.max(1, pendingHitlCount),
        canDrillDown: true,
        legacyTabId: 'hitl-policies',
        entityType: 'hitl',
        metrics: [{ label: 'Pending Approvals', value: String(pendingHitlCount), tone: hitlSt }],
        logs: filterLogsByKeywords(unifiedLogs, ['hitl', 'approval', 'policy', 'guard']),
      },
      {
        id: 'l2-audit-trail',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'AT',
        title: 'System Audit Trail',
        subtitle: 'Admin Actions · Tower Radar',
        summaryLine: `${auditRecords.length} audited events`,
        status: auditRecords.length > 0 ? 'healthy' : 'unknown',
        statusText: `${auditRecords.length} Logs`,
        incidentCount: 0,
        childCount: auditRecords.length,
        canDrillDown: true,
        legacyTabId: 'system-audit',
        entityType: 'log',
        metrics: [{ label: 'Audit Entries', value: String(auditRecords.length) }],
        logs: filterLogsByKeywords(unifiedLogs, ['audit', 'admin', 'action']),
      },
      {
        id: 'l2-platform-settings',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'PS',
        title: 'Platform Settings & Lock',
        subtitle: 'Maintenance · Signups · Flags',
        summaryLine: platformConfig.maintenanceMode ? 'Maintenance Lock ON' : 'Normal operation',
        status: maintSt,
        statusText: platformConfig.maintenanceMode ? 'Locked' : 'Normal',
        incidentCount: 0,
        childCount: 3,
        canDrillDown: true,
        legacyTabId: 'platform-settings',
        entityType: 'setting',
        metrics: [
          {
            label: 'Maintenance',
            value: platformConfig.maintenanceMode ? 'ON' : 'OFF',
            tone: maintSt,
          },
          { label: 'Signups', value: platformConfig.allowNewSignups === false ? 'Closed' : 'Open' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['maintenance', 'setting', 'signup', 'flag']),
      }
    );
    edges.push(
      {
        id: 'l2-waf-audit',
        source: 'l2-threats-waf',
        target: 'l2-audit-trail',
        kind: 'auth',
        label: 'Threat Audit',
        metricText: `${securityEvents.length} events`,
        health: critSec.length > 0 ? 'error' : 'healthy',
        problemReason:
          critSec.length > 0 ? `${critSec.length} critical unblocked threats` : undefined,
        problemCount: critSec.length,
        logs: [],
      },
      {
        id: 'l2-settings-hitl',
        source: 'l2-platform-settings',
        target: 'l2-hitl-policies',
        kind: 'control',
        label: 'Safety Enforcement',
        metricText: `${pendingHitlCount} HITL`,
        health: pendingHitlCount > 0 ? 'warning' : 'healthy',
        problemCount: 0,
        logs: [],
      }
    );
    addBridgeLinks('l2-threats-waf', 'l2-hitl-policies');
  } else if (groupId === 'grp-control-runtime') {
    const snapSvcs = healthSnapshot?.services ?? [];
    const unhealthyMcp = mcpServices.filter((s) => s.status === 'unhealthy').length;
    const downSnap = snapSvcs.filter(
      (s) => s.status === 'critical' || s.status === 'unreachable'
    ).length;
    const mcpSt: GraphNodeStatus =
      unhealthyMcp > 0 || connMcpTower?.status === 'error'
        ? 'error'
        : mcpServices.some((s) => s.status === 'degraded')
          ? 'warning'
          : mcpServices.length > 0 || connMcpTower?.status === 'connected'
            ? 'healthy'
            : 'unknown';
    const renderSt: GraphNodeStatus =
      downSnap > 0 || connRenderApi?.status === 'error'
        ? 'error'
        : snapSvcs.some((s) => s.status === 'degraded')
          ? 'warning'
          : snapSvcs.length > 0 || connRenderApi?.status === 'connected'
            ? 'healthy'
            : 'unknown';
    const totalRpm = gatewayRoutes.reduce((s, r) => s + (r.requestsPerMin || 0), 0);
    const gwSt: GraphNodeStatus =
      connRenderApi?.status === 'error'
        ? 'error'
        : gatewayRoutes.some((r) => r.errorRatePercent > 5)
          ? 'error'
          : connRenderApi?.status === 'connected' || gatewayRoutes.length > 0
            ? 'healthy'
            : 'unknown';

    nodes.push(
      {
        id: 'l2-api-gateway-shield',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'GS',
        title: 'API Gateway Shield',
        subtitle: 'supremeai-api · Auth & Routing',
        summaryLine: `${totalRpm} RPM · ${connRenderApi?.detail || 'Gateway runtime'}`,
        status: gwSt,
        statusText: normalizeStatusText(gwSt),
        latencyMs: avgLatency(gatewayRoutes.map((r) => r.currentLatencyMs)),
        incidentCount: gwSt === 'error' ? 1 : 0,
        childCount: Math.max(1, gatewayRoutes.length),
        canDrillDown: true,
        legacyTabId: 'health-monitor',
        topologyNodeId: 'svc-api',
        entityType: 'service',
        metrics: [
          { label: 'Gateway RPM', value: String(totalRpm) },
          {
            label: 'Render API',
            value: connRenderApi?.status || 'Unverified',
            tone: connStatusToNode(connRenderApi),
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['gateway', 'api', 'shield', 'render']),
      },
      {
        id: 'l2-mcp-tower',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'MC',
        title: 'MCP Control Tower',
        subtitle: 'Service Mesh · MCP Tools · Models',
        summaryLine: `${mcpServices.filter((s) => s.status === 'healthy').length}/${mcpServices.length} mesh services healthy`,
        status: mcpSt,
        statusText: normalizeStatusText(mcpSt),
        latencyMs: avgLatency(mcpServices.map((s) => s.latencyMs)),
        incidentCount: unhealthyMcp,
        childCount: mcpServices.length,
        canDrillDown: true,
        legacyTabId: 'mcp-tower',
        topologyNodeId: 'tower-mcp',
        entityType: 'mcp-node',
        metrics: [
          { label: 'Mesh Services', value: String(mcpServices.length) },
          {
            label: 'Unhealthy',
            value: String(unhealthyMcp),
            tone: unhealthyMcp > 0 ? 'error' : 'healthy',
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['mcp', 'tower', 'mesh']),
      },
      {
        id: 'l2-render-fleet',
        level: 2,
        parentId: groupId,
        lane: 'control-runtime',
        monogram: 'RF',
        title: 'Render Microservices Fleet',
        subtitle: 'Core · Worker · Brain · Browser · Runner',
        summaryLine:
          snapSvcs.length > 0
            ? `${snapSvcs.filter((s) => s.status === 'healthy').length}/${snapSvcs.length} live probes ok`
            : `${mcpServices.length} tracked nodes`,
        status: renderSt,
        statusText: normalizeStatusText(renderSt),
        latencyMs: avgLatency(snapSvcs.map((s) => s.latencyMs)),
        incidentCount: downSnap,
        childCount: Math.max(snapSvcs.length, mcpServices.length),
        canDrillDown: true,
        legacyTabId: 'health-monitor',
        topologyNodeId: 'svc-primary',
        entityType: 'service',
        metrics: [
          { label: 'Probed Services', value: String(snapSvcs.length || mcpServices.length) },
          {
            label: 'Down Services',
            value: String(downSnap),
            tone: downSnap > 0 ? 'error' : 'healthy',
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, [
          'render',
          'primary',
          'core',
          'brain',
          'browser',
          'runner',
        ]),
      },
      {
        id: 'l2-topology-map',
        level: 2,
        parentId: groupId,
        lane: 'edge-security',
        monogram: 'TM',
        title: 'Planetary Topology & Tools',
        subtitle: 'Mesh Map · Blast Radius · Model Registry',
        summaryLine: `${mcpServices.length} mesh nodes · full ecosystem map`,
        status: mcpSt,
        statusText: normalizeStatusText(mcpSt),
        incidentCount: unhealthyMcp,
        childCount: Math.max(1, mcpServices.length),
        canDrillDown: false,
        legacyTabId: 'architecture-map',
        topologyNodeId: 'tower-mcp',
        entityType: 'mcp-node',
        metrics: [
          { label: 'Tracked Nodes', value: String(mcpServices.length || snapSvcs.length) },
          { label: 'Mode', value: 'Planetary & Render Mesh' },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['topology', 'mesh', 'mcp', 'model']),
      }
    );

    edges.push(
      {
        id: 'l2-gw-mcp',
        source: 'l2-api-gateway-shield',
        target: 'l2-mcp-tower',
        kind: 'control',
        label: 'Control Plane RPC',
        metricText: mcpSt === 'error' ? `${unhealthyMcp} err` : `${mcpServices.length} nodes`,
        health:
          mcpSt === 'error' || gwSt === 'error'
            ? 'error'
            : mcpSt === 'warning'
              ? 'warning'
              : 'healthy',
        problemReason:
          mcpSt === 'error' ? `${unhealthyMcp} MCP Tower service(s) unhealthy` : undefined,
        problemCount: unhealthyMcp,
        logs: [],
        fixAction: { kind: 'probe-cluster', label: 'Probe MCP Cluster' },
      },
      {
        id: 'l2-gw-render',
        source: 'l2-api-gateway-shield',
        target: 'l2-render-fleet',
        kind: 'runtime',
        label: 'Runtime Dispatch',
        metricText: `${totalRpm} RPM`,
        health:
          renderSt === 'error' || gwSt === 'error'
            ? 'error'
            : renderSt === 'warning'
              ? 'warning'
              : 'healthy',
        problemReason: downSnap > 0 ? `${downSnap} Render service(s) down` : undefined,
        problemCount: downSnap,
        logs: [],
        fixAction: { kind: 'probe-cluster', label: 'Probe Render Fleet' },
      },
      {
        id: 'l2-topo-mcp',
        source: 'l2-topology-map',
        target: 'l2-mcp-tower',
        kind: 'control',
        label: 'Mesh Discovery',
        metricText: `${mcpServices.length} nodes`,
        health: mcpSt,
        problemCount: unhealthyMcp,
        logs: [],
      }
    );
    addBridgeLinks('l2-api-gateway-shield', 'l2-render-fleet');
  } else if (groupId === 'grp-agents-queue') {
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

/**
 * বাংলা মন্তব্য: Level 3 — বাস্তব এনটিটি লেভেল (ক্লিক করলেই ফুল ডিটেইলস + লাইভ লগস + অ্যাডমিন অ্যাকশন)।
 */
function buildLevel3View(
  groupId: string,
  subGroupId: string,
  input: AdminGraphDataInput
): GraphLevelView {
  const l2 = buildLevel2View(groupId, input);
  const subNode = l2.nodes.find((n) => n.id === subGroupId);
  if (!subNode) return l2;

  const {
    unifiedLogs,
    mcpServices,
    customers,
    gatewayRoutes,
    swarmWorkers,
    queueJobs,
    securityEvents,
    blockedIps,
    auditRecords,
    schemaTables,
    providers,
    deployments,
    healthSnapshot,
    incidents,
    teamData,
    sessionsData,
    packagesData,
    backupsData,
    alertsData,
    platformConfig,
  } = input;

  const lanes: SwimlaneDef[] = [
    { id: 'clients-people', label: 'Sub-Group Hub', accent: '#38bdf8' },
    {
      id: 'control-runtime',
      label: 'Live Entities (Click for Full Details, Logs & Actions)',
      accent: '#a78bfa',
    },
    { id: 'state-ai-ops', label: 'Attention / Secondary', accent: '#f59e0b' },
  ];

  // Hub anchor node on left lane
  const hubNode: GraphNodeItem = {
    ...subNode,
    id: `hub-${subGroupId}`,
    level: 3,
    parentId: groupId,
    lane: 'clients-people',
    canDrillDown: false,
  };

  const leaves: GraphNodeItem[] = [];
  const edges: GraphEdgeItem[] = [];

  const attachLeaf = (
    leaf: GraphNodeItem,
    edgeKind: GraphEdgeKind,
    edgeLabel: string,
    metricText: string
  ) => {
    leaves.push(leaf);
    const isErr = leaf.status === 'error';
    const isWarn = leaf.status === 'warning';
    edges.push({
      id: `l3-edge-${leaf.id}`,
      source: hubNode.id,
      target: leaf.id,
      kind: edgeKind,
      label: edgeLabel,
      metricText,
      health: isErr
        ? 'error'
        : isWarn
          ? 'warning'
          : leaf.status === 'unknown'
            ? 'unknown'
            : 'healthy',
      problemReason: isErr ? leaf.summaryLine : isWarn ? leaf.summaryLine : undefined,
      problemCount: isErr ? Math.max(1, leaf.incidentCount) : 0,
      logs: leaf.logs,
    });
  };

  // --- Populate concrete real entities per Level-2 sub-group ---
  if (subGroupId === 'l2-mcp-tower' || subGroupId === 'l2-render-fleet') {
    const useSnapshot =
      subGroupId === 'l2-render-fleet' && (healthSnapshot?.services?.length ?? 0) > 0;
    if (useSnapshot) {
      for (const svc of (healthSnapshot?.services ?? []).slice(0, 14)) {
        const st: GraphNodeStatus =
          svc.status === 'healthy' ? 'healthy' : svc.status === 'degraded' ? 'warning' : 'error';
        attachLeaf(
          {
            id: `leaf-svc-${svc.id}`,
            level: 3,
            parentId: subGroupId,
            lane: st === 'error' || st === 'warning' ? 'state-ai-ops' : 'control-runtime',
            monogram: (svc.displayName || svc.name).slice(0, 2).toUpperCase(),
            title: svc.displayName || svc.name,
            subtitle: `${svc.provider || svc.category} · ${svc.rawStatus || svc.status}`,
            summaryLine: `${svc.status} · ${typeof svc.latencyMs === 'number' ? `${svc.latencyMs}ms` : 'unmeasured'}`,
            status: st,
            statusText: svc.status,
            latencyMs: svc.latencyMs,
            incidentCount: st === 'error' ? 1 : 0,
            childCount: 0,
            canDrillDown: false,
            legacyTabId: 'health-monitor',
            topologyNodeId: svc.id,
            entityType: 'service',
            metrics: [
              { label: 'Status', value: svc.status, tone: st },
              {
                label: 'Latency',
                value: typeof svc.latencyMs === 'number' ? `${svc.latencyMs}ms` : '—',
              },
              { label: 'Provider', value: svc.provider || 'Render' },
              { label: 'Category', value: svc.category },
            ],
            logs: filterLogsByKeywords(unifiedLogs, [svc.id, svc.name, svc.displayName]),
            payload: { serviceId: svc.id },
          },
          'runtime',
          'Live Probe',
          typeof svc.latencyMs === 'number' ? `${svc.latencyMs}ms` : svc.status
        );
      }
    } else {
      for (const svc of mcpServices.slice(0, 14)) {
        const st: GraphNodeStatus =
          svc.status === 'healthy'
            ? 'healthy'
            : svc.status === 'degraded' || svc.status === 'rebooting'
              ? 'warning'
              : 'error';
        attachLeaf(
          {
            id: `leaf-mcp-${svc.id}`,
            level: 3,
            parentId: subGroupId,
            lane: st === 'error' || st === 'warning' ? 'state-ai-ops' : 'control-runtime',
            monogram: (svc.displayName || svc.name).slice(0, 2).toUpperCase(),
            title: svc.displayName || svc.name,
            subtitle: `${svc.endpoint} · :${svc.port}`,
            summaryLine: `${svc.status} · ${svc.errorCount} errors · ${svc.latencyMs}ms`,
            status: st,
            statusText: svc.status,
            latencyMs: svc.latencyMs,
            incidentCount: svc.errorCount > 0 ? svc.errorCount : st === 'error' ? 1 : 0,
            childCount: 0,
            canDrillDown: false,
            legacyTabId: 'mcp-tower',
            topologyNodeId: svc.id,
            entityType: 'mcp-node',
            metrics: [
              { label: 'Status', value: svc.status, tone: st },
              { label: 'Latency', value: `${svc.latencyMs}ms` },
              {
                label: 'CPU / RAM',
                value: `${svc.cpuPercent ?? '—'}% · ${svc.memoryMb ?? '—'} MB`,
              },
              {
                label: 'Errors',
                value: String(svc.errorCount),
                tone: svc.errorCount > 0 ? 'error' : 'healthy',
              },
            ],
            logs: filterLogsByKeywords(unifiedLogs, [svc.id, svc.name, svc.displayName]),
            payload: { serviceId: svc.id },
          },
          'control',
          'MCP Mesh',
          `${svc.latencyMs}ms`
        );
      }
    }
  } else if (subGroupId === 'l2-provider-keys') {
    for (const p of (providers ?? []).slice(0, 14)) {
      const st: GraphNodeStatus =
        p.status === 'healthy' ? 'healthy' : p.status === 'degraded' ? 'warning' : 'error';
      attachLeaf(
        {
          id: `leaf-prov-${p.id}`,
          level: 3,
          parentId: subGroupId,
          lane: st === 'error' || st === 'warning' ? 'state-ai-ops' : 'control-runtime',
          monogram: p.displayName.slice(0, 2).toUpperCase(),
          title: p.displayName,
          subtitle: `${p.maskedKey || 'Configured'} · Priority #${p.priority}`,
          summaryLine: `${p.status} · ${p.latencyMs}ms${p.rateLimitTpm ? ` · ${p.rateLimitTpm}` : ''}`,
          status: st,
          statusText: p.status,
          latencyMs: p.latencyMs,
          incidentCount: st === 'error' ? 1 : 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'provider-keys',
          entityType: 'provider-key',
          metrics: [
            { label: 'Status', value: p.status, tone: st },
            { label: 'Latency', value: `${p.latencyMs}ms` },
            { label: 'Priority', value: `#${p.priority}` },
            { label: 'Masked Key', value: p.maskedKey || '—' },
          ],
          logs: filterLogsByKeywords(unifiedLogs, [p.provider, p.displayName, 'provider']),
          payload: { providerId: p.id, provider: p.provider },
        },
        'secret',
        'AI Provider',
        st === 'error' ? 'Key failing' : `${p.latencyMs}ms`
      );
    }
  } else if (subGroupId === 'l2-llm-routing' || subGroupId === 'l2-api-gateway-shield') {
    for (const r of gatewayRoutes.slice(0, 14)) {
      const st: GraphNodeStatus =
        r.errorRatePercent > 5 ? 'error' : r.errorRatePercent > 1 ? 'warning' : 'healthy';
      attachLeaf(
        {
          id: `leaf-route-${r.id}`,
          level: 3,
          parentId: subGroupId,
          lane: st !== 'healthy' ? 'state-ai-ops' : 'control-runtime',
          monogram: r.displayName.slice(0, 2).toUpperCase(),
          title: r.displayName,
          subtitle: `${r.primaryProvider} → ${r.fallbackProvider}`,
          summaryLine: `${r.requestsPerMin} RPM · ${r.errorRatePercent}% err · ${r.currentLatencyMs}ms`,
          status: st,
          statusText: r.autoFailoverActive ? 'Failover ON' : 'Manual',
          latencyMs: r.currentLatencyMs,
          incidentCount: st === 'error' ? 1 : 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'llm-gateway',
          entityType: 'llm-route',
          metrics: [
            { label: 'Traffic', value: `${r.requestsPerMin} RPM` },
            { label: 'Error Rate', value: `${r.errorRatePercent}%`, tone: st },
            { label: 'Latency', value: `${r.currentLatencyMs}ms` },
            { label: 'Price / Cost', value: `$${r.customerPricePer1M} / $${r.costPer1MIn}` },
          ],
          logs: filterLogsByKeywords(unifiedLogs, [r.displayName, r.primaryProvider, 'route']),
          payload: { routeId: r.id, autoFailoverActive: r.autoFailoverActive },
        },
        'runtime',
        'LLM Route',
        `${r.requestsPerMin} RPM`
      );
    }
  } else if (subGroupId === 'l2-swarm-workers') {
    for (const w of swarmWorkers.slice(0, 14)) {
      const st: GraphNodeStatus =
        w.status === 'active' ? 'healthy' : w.status === 'paused' ? 'warning' : 'error';
      const workerLogs: GraphNodeLogEntry[] = (w.logs ?? []).map((line, i) => ({
        id: `${w.id}-log-${i}`,
        timestamp: w.uptime || 'live',
        source: w.name,
        level: /err|fail/i.test(line) ? 'error' : 'info',
        message: line,
      }));
      attachLeaf(
        {
          id: `leaf-worker-${w.id}`,
          level: 3,
          parentId: subGroupId,
          lane: st !== 'healthy' ? 'state-ai-ops' : 'control-runtime',
          monogram: w.name.slice(0, 2).toUpperCase(),
          title: w.name,
          subtitle: `${w.type} · ${w.currentTask || w.uptime}`,
          summaryLine: `${w.status} · ${w.successRate}% ok · ${w.processedCount} processed`,
          status: st,
          statusText: w.status,
          incidentCount: st === 'error' ? 1 : 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'agent-swarm',
          entityType: 'worker',
          metrics: [
            { label: 'Status', value: w.status, tone: st },
            { label: 'Success Rate', value: `${w.successRate}%` },
            { label: 'CPU / Memory', value: `${w.cpuPercent}% · ${w.memoryMb} MB` },
            { label: 'Processed', value: String(w.processedCount) },
          ],
          logs:
            workerLogs.length > 0
              ? workerLogs
              : filterLogsByKeywords(unifiedLogs, [w.name, 'worker']),
          payload: { workerId: w.id, status: w.status },
        },
        'control',
        'Worker Slot',
        `${w.successRate}% ok`
      );
    }
  } else if (subGroupId === 'l2-task-queue') {
    for (const j of queueJobs.slice(0, 14)) {
      const st: GraphNodeStatus =
        j.status === 'failed' || j.status === 'dlq'
          ? 'error'
          : j.status === 'waiting'
            ? 'warning'
            : 'healthy';
      attachLeaf(
        {
          id: `leaf-job-${j.id}`,
          level: 3,
          parentId: subGroupId,
          lane: st === 'error' ? 'state-ai-ops' : 'control-runtime',
          monogram: j.taskType.slice(0, 2).toUpperCase(),
          title: j.taskType,
          subtitle: `${j.queueName} · attempts ${j.attempts}/${j.maxAttempts}`,
          summaryLine: j.errorDetails || `${j.status} · ${j.createdAt}`,
          status: st,
          statusText: j.status,
          incidentCount: st === 'error' ? 1 : 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'task-queue',
          entityType: 'queue-job',
          metrics: [
            { label: 'Status', value: j.status, tone: st },
            { label: 'Queue', value: j.queueName },
            { label: 'Attempts', value: `${j.attempts}/${j.maxAttempts}` },
            { label: 'Created', value: j.createdAt },
          ],
          logs: j.errorDetails
            ? [
                {
                  id: `${j.id}-err`,
                  timestamp: j.createdAt,
                  source: j.queueName,
                  level: 'error',
                  message: j.errorDetails,
                },
              ]
            : filterLogsByKeywords(unifiedLogs, [j.taskType, j.queueName, 'queue']),
          payload: { jobId: j.id },
        },
        'runtime',
        'Queue Job',
        j.status
      );
    }
  } else if (subGroupId === 'l2-customers' || subGroupId === 'l2-usage-limits') {
    const sortedCusts =
      subGroupId === 'l2-usage-limits'
        ? [...customers].sort((a, b) => (b.tokensUsed || 0) - (a.tokensUsed || 0))
        : customers;
    for (const c of sortedCusts.slice(0, 14)) {
      const pct = c.tokenLimit > 0 ? Math.round((c.tokensUsed / c.tokenLimit) * 100) : 0;
      const st: GraphNodeStatus =
        c.status === 'suspended'
          ? 'error'
          : c.status === 'past_due' || pct >= 85
            ? 'warning'
            : 'healthy';
      attachLeaf(
        {
          id: `leaf-cust-${c.id}`,
          level: 3,
          parentId: subGroupId,
          lane: st !== 'healthy' ? 'state-ai-ops' : 'control-runtime',
          monogram: c.name.slice(0, 2).toUpperCase(),
          title: c.name,
          subtitle: `${c.email} · ${c.tier}`,
          summaryLine:
            subGroupId === 'l2-usage-limits'
              ? `${pct}% quota · ${c.tokensUsed.toLocaleString()} / ${c.tokenLimit.toLocaleString()} tokens`
              : `$${c.mrr}/mo · ${c.tokensUsed.toLocaleString()} tokens`,
          status: st,
          statusText: subGroupId === 'l2-usage-limits' ? `${pct}% Quota` : c.status,
          incidentCount: st !== 'healthy' ? 1 : 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: subGroupId === 'l2-usage-limits' ? 'usage-limits' : 'customers',
          entityType: 'customer',
          metrics: [
            { label: 'Tier', value: c.tier },
            { label: 'MRR', value: `$${c.mrr}/mo` },
            { label: 'Quota Used', value: `${pct}%`, tone: pct >= 85 ? 'warning' : 'healthy' },
            {
              label: 'Tokens',
              value: `${c.tokensUsed.toLocaleString()} / ${c.tokenLimit.toLocaleString()}`,
            },
          ],
          logs: filterLogsByKeywords(unifiedLogs, [c.email, c.name, 'customer']),
          payload: { customer: c },
        },
        subGroupId === 'l2-usage-limits' ? 'control' : 'data',
        subGroupId === 'l2-usage-limits' ? 'Quota' : 'Account',
        subGroupId === 'l2-usage-limits' ? `${pct}%` : `$${c.mrr}/mo`
      );
    }
  } else if (subGroupId === 'l2-team-rbac') {
    for (const m of (teamData?.members ?? []).slice(0, 14)) {
      const st: GraphNodeStatus =
        m.status === 'active' ? 'healthy' : m.status === 'invited' ? 'warning' : 'error';
      attachLeaf(
        {
          id: `leaf-team-${m.id}`,
          level: 3,
          parentId: subGroupId,
          lane: st !== 'healthy' ? 'state-ai-ops' : 'control-runtime',
          monogram: (m.name || m.email).slice(0, 2).toUpperCase(),
          title: m.name || m.email,
          subtitle: `${m.email} · ${m.role.toUpperCase()}`,
          summaryLine: `${m.status} · ${m.provider}`,
          status: st,
          statusText: m.status,
          incidentCount: st === 'error' ? 1 : 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'team-access',
          entityType: 'team-member',
          metrics: [
            { label: 'Role', value: m.role },
            { label: 'Status', value: m.status, tone: st },
            { label: 'Provider', value: m.provider },
          ],
          logs: filterLogsByKeywords(unifiedLogs, [m.email, 'rbac', 'team']),
          payload: {
            memberId: m.id,
            role: m.role,
            status: m.status,
            isOwner: m.isOwner,
            isSelf: m.isSelf,
          },
        },
        'auth',
        'RBAC Member',
        m.role
      );
    }
  } else if (subGroupId === 'l2-sessions') {
    const flatSessions = (sessionsData?.users ?? []).flatMap((u) =>
      u.sessions.map((session) => ({ user: u, session }))
    );
    for (const { user, session } of flatSessions.slice(0, 14)) {
      attachLeaf(
        {
          id: `leaf-sess-${session.id}`,
          level: 3,
          parentId: subGroupId,
          lane: 'control-runtime',
          monogram: (user.email || 'US').slice(0, 2).toUpperCase(),
          title: user.email || user.userId,
          subtitle: `${session.device || session.client || 'Browser'} · ${session.ip || 'Edge'}`,
          summaryLine: `${session.mfa ? 'MFA Verified' : 'Standard'} · ${session.lastActiveAt || 'Active'}`,
          status: 'healthy',
          statusText: session.current ? 'Current' : 'Active',
          incidentCount: 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'sessions',
          entityType: 'session',
          metrics: [
            { label: 'MFA', value: session.mfa ? 'Verified' : 'No' },
            { label: 'Client', value: session.client },
            { label: 'IP', value: session.ip || '—' },
            { label: 'Device', value: session.device || '—' },
          ],
          logs: filterLogsByKeywords(unifiedLogs, [user.email || user.userId, 'session']),
          payload: {
            userId: user.userId,
            sessionId: session.id,
            isSelf: user.isSelf || session.current,
          },
        },
        'auth',
        'Live Session',
        session.mfa ? 'MFA' : 'Active'
      );
    }
  } else if (subGroupId === 'l2-packages') {
    for (const pkg of (packagesData ?? []).slice(0, 12)) {
      const st: GraphNodeStatus = pkg.active ? 'healthy' : 'warning';
      const priceLabel = Number.isInteger(pkg.priceUsd)
        ? `$${pkg.priceUsd}`
        : `$${pkg.priceUsd.toFixed(2)}`;
      attachLeaf(
        {
          id: `leaf-pkg-${pkg.id}`,
          level: 3,
          parentId: subGroupId,
          lane: pkg.active ? 'control-runtime' : 'state-ai-ops',
          monogram: pkg.name.slice(0, 2).toUpperCase(),
          title: pkg.name,
          subtitle: `${priceLabel} · ${pkg.credits.toLocaleString()} credits · ${pkg.billingPeriod}`,
          summaryLine: pkg.active ? 'Active in checkout' : 'Hidden from checkout',
          status: st,
          statusText: pkg.active ? 'Active' : 'Hidden',
          incidentCount: 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'packages',
          entityType: 'package',
          metrics: [
            { label: 'Price', value: priceLabel },
            { label: 'Credits', value: pkg.credits.toLocaleString() },
            { label: 'Billing', value: pkg.billingPeriod },
            { label: 'Visibility', value: pkg.active ? 'Active' : 'Hidden', tone: st },
          ],
          logs: [],
          payload: { packageId: pkg.id, active: pkg.active },
        },
        'data',
        'Plan',
        priceLabel
      );
    }
  } else if (subGroupId === 'l2-threats-waf') {
    for (const ev of securityEvents.slice(0, 10)) {
      const st: GraphNodeStatus =
        ev.severity === 'critical' || ev.severity === 'high' ? 'error' : 'warning';
      attachLeaf(
        {
          id: `leaf-sec-${ev.id}`,
          level: 3,
          parentId: subGroupId,
          lane: ev.blocked ? 'control-runtime' : 'state-ai-ops',
          monogram: 'WF',
          title: `${ev.category} · ${ev.sourceIp}`,
          subtitle: `${ev.customerEmail} · ${ev.timestamp}`,
          summaryLine: ev.description,
          status: ev.blocked ? 'healthy' : st,
          statusText: ev.blocked ? 'Blocked' : ev.severity,
          incidentCount: ev.blocked ? 0 : 1,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'security',
          entityType: 'security-event',
          metrics: [
            { label: 'Severity', value: ev.severity.toUpperCase(), tone: st },
            { label: 'Source IP', value: ev.sourceIp },
            { label: 'WAF State', value: ev.blocked ? 'Blocked' : 'Active Threat' },
          ],
          logs: [
            {
              id: ev.id,
              timestamp: ev.timestamp,
              source: 'WAF Firewall',
              level: st === 'error' ? 'error' : 'warning',
              message: ev.description,
              detail: `${ev.sourceIp} · ${ev.customerEmail}`,
            },
          ],
          payload: { sourceIp: ev.sourceIp },
        },
        'auth',
        'WAF Event',
        ev.blocked ? 'Blocked' : ev.severity
      );
    }
    for (const bip of blockedIps.slice(0, 6)) {
      attachLeaf(
        {
          id: `leaf-bip-${bip.ip}`,
          level: 3,
          parentId: subGroupId,
          lane: 'control-runtime',
          monogram: 'IP',
          title: `Blocked IP: ${bip.ip}`,
          subtitle: bip.date,
          summaryLine: bip.reason,
          status: 'healthy',
          statusText: 'Blocked',
          incidentCount: 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'security',
          entityType: 'security-event',
          metrics: [
            { label: 'IP', value: bip.ip },
            { label: 'Reason', value: bip.reason },
          ],
          logs: [],
          payload: { sourceIp: bip.ip },
        },
        'auth',
        'Blacklist',
        'Blocked'
      );
    }
  } else if (subGroupId === 'l2-supabase-db') {
    for (const tbl of schemaTables.slice(0, 14)) {
      const st: GraphNodeStatus = tbl.driftDetected || !tbl.rlsEnabled ? 'warning' : 'healthy';
      attachLeaf(
        {
          id: `leaf-tbl-${tbl.tableName}`,
          level: 3,
          parentId: subGroupId,
          lane: st !== 'healthy' ? 'state-ai-ops' : 'control-runtime',
          monogram: 'DB',
          title: tbl.tableName,
          subtitle: `Local ${tbl.localColumns} cols · Prod ${tbl.prodColumns} cols`,
          summaryLine: tbl.driftDetected
            ? tbl.driftSummary || 'Schema drift detected'
            : `RLS ${tbl.rlsEnabled ? 'Enabled' : 'Disabled'}`,
          status: st,
          statusText: tbl.driftDetected ? 'Drift' : tbl.rlsEnabled ? 'Synced' : 'No RLS',
          incidentCount: tbl.driftDetected ? 1 : 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'schema-parity',
          entityType: 'schema-table',
          metrics: [
            { label: 'Local Cols', value: String(tbl.localColumns) },
            { label: 'Prod Cols', value: String(tbl.prodColumns) },
            {
              label: 'RLS',
              value: tbl.rlsEnabled ? 'ON' : 'OFF',
              tone: tbl.rlsEnabled ? 'healthy' : 'warning',
            },
            {
              label: 'Drift',
              value: tbl.driftDetected ? 'Yes' : 'None',
              tone: tbl.driftDetected ? 'warning' : 'healthy',
            },
          ],
          logs: filterLogsByKeywords(unifiedLogs, [tbl.tableName, 'schema', 'rls']),
          payload: { tableName: tbl.tableName },
        },
        'data',
        'Table',
        tbl.driftDetected ? 'Drift' : 'OK'
      );
    }
  } else if (subGroupId === 'l2-backups') {
    for (const b of (backupsData?.backups ?? []).slice(0, 10)) {
      const st: GraphNodeStatus = backupsData?.health === 'failing' ? 'error' : 'healthy';
      attachLeaf(
        {
          id: `leaf-bk-${b.id}`,
          level: 3,
          parentId: subGroupId,
          lane: st === 'error' ? 'state-ai-ops' : 'control-runtime',
          monogram: 'PG',
          title: `Snapshot #${b.id}`,
          subtitle: `${b.createdAt} · ${backupsData?.encryption || 'AES-256'}`,
          summaryLine: `${Math.round(b.sizeBytes / 1024)} KB · ${b.commit ? b.commit.slice(0, 8) : 'nightly'}`,
          status: st,
          statusText: backupsData?.health || 'Snapshot',
          incidentCount: st === 'error' ? 1 : 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'backups',
          entityType: 'backup',
          metrics: [
            { label: 'Size', value: `${Math.round(b.sizeBytes / 1024)} KB` },
            { label: 'Encryption', value: backupsData?.encryption || 'AES-256' },
            { label: 'Commit', value: b.commit ? b.commit.slice(0, 8) : '—' },
          ],
          logs: filterLogsByKeywords(unifiedLogs, ['backup', 'pg_dump']),
        },
        'data',
        'Snapshot',
        `${Math.round(b.sizeBytes / 1024)} KB`
      );
    }
  } else if (subGroupId === 'l2-incidents-alerts') {
    for (const inc of incidents.filter((i) => i.status !== 'resolved').slice(0, 8)) {
      const st: GraphNodeStatus = inc.severity === 'critical' ? 'error' : 'warning';
      attachLeaf(
        {
          id: `leaf-inc-${inc.id}`,
          level: 3,
          parentId: subGroupId,
          lane: 'state-ai-ops',
          monogram: 'IN',
          title: inc.title,
          subtitle: `${inc.service} · ${inc.status}`,
          summaryLine: inc.description || inc.title,
          status: st,
          statusText: inc.status,
          incidentCount: 1,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'incidents',
          entityType: 'issue',
          metrics: [
            { label: 'Severity', value: inc.severity.toUpperCase(), tone: st },
            { label: 'Stage', value: inc.status },
            { label: 'Service', value: inc.service },
          ],
          logs: filterLogsByKeywords(unifiedLogs, [inc.service, inc.title]),
          payload: { incident: inc },
        },
        'control',
        'Incident',
        inc.severity
      );
    }
    for (const ev of (alertsData?.events ?? []).slice(0, 8)) {
      const st: GraphNodeStatus = ev.acknowledgedAt
        ? 'healthy'
        : ev.severity === 'critical'
          ? 'error'
          : 'warning';
      attachLeaf(
        {
          id: `leaf-alt-${ev.id}`,
          level: 3,
          parentId: subGroupId,
          lane: ev.acknowledgedAt ? 'control-runtime' : 'state-ai-ops',
          monogram: 'AL',
          title: ev.title,
          subtitle: `${ev.source} · ${ev.createdAt}`,
          summaryLine: ev.body || `${ev.delivered} delivered · ${ev.failed} failed`,
          status: st,
          statusText: ev.acknowledgedAt ? 'Acked' : ev.severity,
          incidentCount: ev.acknowledgedAt ? 0 : 1,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'alerts',
          entityType: 'alert',
          metrics: [
            { label: 'Severity', value: ev.severity, tone: st },
            { label: 'Delivered', value: String(ev.delivered) },
            {
              label: 'Failed',
              value: String(ev.failed),
              tone: ev.failed > 0 ? 'error' : 'healthy',
            },
          ],
          logs: [
            {
              id: ev.id,
              timestamp: ev.createdAt,
              source: ev.source,
              level: ev.severity === 'critical' ? 'error' : 'warning',
              message: ev.title,
              detail: ev.body || undefined,
            },
          ],
          payload: { alertId: ev.id, acknowledgedAt: ev.acknowledgedAt },
        },
        'control',
        'Alert',
        ev.acknowledgedAt ? 'Acked' : ev.severity
      );
    }
  } else if (
    subGroupId === 'l2-github-cicd' ||
    subGroupId === 'l2-cloudflare-edge' ||
    subGroupId === 'l2-studio-web'
  ) {
    for (const d of (deployments ?? []).slice(0, 12)) {
      const low = (d.status || '').toLowerCase();
      const st: GraphNodeStatus = FAILED_DEPLOY.has(low)
        ? 'error'
        : OK_DEPLOY.has(low)
          ? 'healthy'
          : 'warning';
      attachLeaf(
        {
          id: `leaf-dep-${d.id}`,
          level: 3,
          parentId: subGroupId,
          lane: st !== 'healthy' ? 'state-ai-ops' : 'control-runtime',
          monogram: d.provider.slice(0, 2).toUpperCase(),
          title: d.service,
          subtitle: `${d.provider} · ${d.commit ? d.commit.slice(0, 8) : 'latest'}`,
          summaryLine: `${d.status}${d.deployedAt ? ` · ${d.deployedAt}` : ''}`,
          status: st,
          statusText: d.status,
          incidentCount: st === 'error' ? 1 : 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'github-pipeline',
          entityType: 'deployment',
          metrics: [
            { label: 'Provider', value: d.provider },
            { label: 'Status', value: d.status, tone: st },
            { label: 'Commit SHA', value: d.commit ? d.commit.slice(0, 10) : '—' },
          ],
          logs: filterLogsByKeywords(unifiedLogs, [d.service, d.provider, 'deploy']),
        },
        'deploy',
        'Deployment',
        d.status
      );
    }
  } else if (subGroupId === 'l2-unified-logs') {
    for (const entry of unifiedLogs.slice(0, 14)) {
      const st: GraphNodeStatus =
        entry.level === 'error' ? 'error' : entry.level === 'warn' ? 'warning' : 'healthy';
      attachLeaf(
        {
          id: `leaf-log-${entry.id}`,
          level: 3,
          parentId: subGroupId,
          lane: st !== 'healthy' ? 'state-ai-ops' : 'control-runtime',
          monogram: (entry.provider || entry.source).slice(0, 2).toUpperCase(),
          title: entry.provider || entry.source,
          subtitle: `${entry.source} · ${entry.ts ? new Date(entry.ts).toISOString() : 'live'}`,
          summaryLine: entry.message,
          status: st,
          statusText: entry.level.toUpperCase(),
          incidentCount: st === 'error' ? 1 : 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: entry.targetTab || 'admin-logs',
          entityType: 'log',
          metrics: [
            { label: 'Level', value: entry.level.toUpperCase(), tone: st },
            { label: 'Source', value: entry.source },
            { label: 'Target View', value: entry.targetTab },
          ],
          logs: [mapAdminLog(entry)],
        },
        'data',
        'Log Event',
        entry.level
      );
    }
  } else if (subGroupId === 'l2-audit-trail') {
    for (const rec of auditRecords.slice(0, 12)) {
      attachLeaf(
        {
          id: `leaf-aud-${rec.id}`,
          level: 3,
          parentId: subGroupId,
          lane: 'control-runtime',
          monogram: 'AU',
          title: rec.action,
          subtitle: `${rec.actor} · ${rec.timestamp}`,
          summaryLine: `${rec.resource} — ${rec.details}`,
          status: 'healthy',
          statusText: 'Recorded',
          incidentCount: 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'system-audit',
          entityType: 'log',
          metrics: [
            { label: 'Actor', value: rec.actor },
            { label: 'Resource', value: rec.resource },
            { label: 'Time', value: rec.timestamp },
          ],
          logs: [
            {
              id: rec.id,
              timestamp: rec.timestamp,
              source: rec.actor,
              level: 'info',
              message: `${rec.action} (${rec.resource})`,
              detail: rec.details,
            },
          ],
        },
        'control',
        'Audit',
        rec.actor
      );
    }
  } else if (subGroupId === 'l2-platform-settings' || subGroupId === 'l2-admin-console') {
    attachLeaf(
      {
        id: 'maintenanceMode',
        level: 3,
        parentId: subGroupId,
        lane: platformConfig.maintenanceMode ? 'state-ai-ops' : 'control-runtime',
        monogram: 'ML',
        title: 'Maintenance Mode Lock',
        subtitle: 'Non-admin access control',
        summaryLine: platformConfig.maintenanceMode
          ? 'LOCKED — Admins only'
          : 'Unlocked — Public active',
        status: platformConfig.maintenanceMode ? 'warning' : 'healthy',
        statusText: platformConfig.maintenanceMode ? 'Locked' : 'Open',
        incidentCount: 0,
        childCount: 0,
        canDrillDown: false,
        legacyTabId: 'platform-settings',
        entityType: 'setting',
        metrics: [
          {
            label: 'State',
            value: platformConfig.maintenanceMode ? 'ON' : 'OFF',
            tone: platformConfig.maintenanceMode ? 'warning' : 'healthy',
          },
        ],
        logs: filterLogsByKeywords(unifiedLogs, ['maintenance', 'config']),
      },
      'control',
      'Governance',
      platformConfig.maintenanceMode ? 'ON' : 'OFF'
    );
    for (const [flagName, enabled] of Object.entries(platformConfig.featureFlags ?? {}).slice(
      0,
      10
    )) {
      attachLeaf(
        {
          id: `leaf-flag-${flagName}`,
          level: 3,
          parentId: subGroupId,
          lane: 'control-runtime',
          monogram: 'FF',
          title: flagName,
          subtitle: 'Runtime Feature Flag',
          summaryLine: enabled ? 'Enabled across Studio' : 'Disabled',
          status: enabled ? 'healthy' : 'unknown',
          statusText: enabled ? 'Enabled' : 'Disabled',
          incidentCount: 0,
          childCount: 0,
          canDrillDown: false,
          legacyTabId: 'platform-settings',
          entityType: 'setting',
          metrics: [{ label: 'Value', value: enabled ? 'ON' : 'OFF' }],
          logs: [],
        },
        'control',
        'Feature Flag',
        enabled ? 'ON' : 'OFF'
      );
    }
  }

  // Fallback leaf when live collection is currently empty (honest empty state node, never fake data)
  if (leaves.length === 0) {
    attachLeaf(
      {
        id: `leaf-empty-${subGroupId}`,
        level: 3,
        parentId: subGroupId,
        lane: 'control-runtime',
        monogram: '00',
        title: `No live records in ${subNode.title}`,
        subtitle: 'Honest telemetry · 0 items reported',
        summaryLine: 'Click to inspect sub-group details, refresh telemetry, or open full editor',
        status: subNode.status,
        statusText: subNode.statusText,
        incidentCount: subNode.incidentCount,
        childCount: 0,
        canDrillDown: false,
        legacyTabId: subNode.legacyTabId,
        entityType: subNode.entityType,
        metrics: subNode.metrics,
        logs: subNode.logs,
      },
      'control',
      'Empty State',
      '0 items'
    );
  }

  const allNodes = [hubNode, ...leaves];

  return {
    level: 3,
    path: [groupId, subGroupId],
    breadcrumbs: [
      { id: 'root', label: 'System Atlas', level: 0, path: [] },
      { id: groupId, label: l2.title, level: 1, path: [groupId] },
      { id: subGroupId, label: subNode.title, level: 2, path: [groupId, subGroupId] },
    ],
    title: `${subNode.title} · Live Entities`,
    subtitle:
      'Click any entity node to open full details, filtered live logs & admin action controls',
    lanes: lanes.filter((l) => allNodes.some((n) => n.lane === l.id)),
    nodes: allNodes,
    edges,
    stats: computeStats(allNodes, edges),
  };
}

/**
 * বাংলা মন্তব্য: বর্তমান ড্রিল-ডাউন পাথ (`[]` = L1, `[groupId]` = L2, `[groupId, subGroupId]` = L3)
 * অনুযায়ী গ্রাফ লেভেল ভিউ রিটার্ন করে।
 */
export function buildAdminGraphView(path: string[], input: AdminGraphDataInput): GraphLevelView {
  if (path.length === 0) return buildLevel1View(input);
  if (path.length === 1) return buildLevel2View(path[0], input);
  return buildLevel3View(path[0], path[1], input);
}

/** helper used by breadcrumbs & search across all levels */
export function findGraphNodeById(
  view: GraphLevelView,
  nodeId: string | null
): GraphNodeItem | null {
  if (!nodeId) return null;
  return view.nodes.find((n) => n.id === nodeId) ?? null;
}
