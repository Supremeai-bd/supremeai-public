import type {
  AdminGraphDataInput,
  GraphEdgeHealth,
  GraphEdgeItem,
  GraphEdgeKind,
} from '../adminGraphTypes';
import { FAILED_DEPLOY, filterLogsByKeywords } from './shared';
import type { Level1Aggregates } from './level1Aggregates';

export function buildLevel1Edges(
  input: AdminGraphDataInput,
  agg: Level1Aggregates
): GraphEdgeItem[] {
  const {
    unifiedLogs,
    customers,
    gatewayRoutes,
    swarmWorkers,
    queueJobs,
    blockedIps,
    schemaTables,
    providers,
    vault,
    releaseGate,
    teamData,
    sessionsData,
    pendingHitlCount,
    platformConfig,
  } = input;
  const {
    activeWorkers,
    backupFailing,
    backupWarning,
    cfDeploy,
    connCloudflare,
    connGithub,
    connInfisical,
    connMcpTower,
    connRenderApi,
    connSupabase,
    criticalIncidents,
    criticalSecEvents,
    degradedMcp,
    degradedProv,
    deployList,
    downSnapshotSvcs,
    driftDeploys,
    driftTables,
    errorWorkers,
    failedDeploys,
    failedJobs,
    ghCoreDeploy,
    healthyProv,
    highErrorRoutes,
    highSecEvents,
    openAlerts,
    pastDueCustomers,
    pausedWorkers,
    provLatency,
    provList,
    releaseGateBlocked,
    rlsOffTables,
    runtimeLatency,
    totalMrr,
    totalRpm,
    totalRuntimeServices,
    unhealthyMcp,
    unhealthyProv,
    warnErrorRoutes,
  } = agg;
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

  return edges;
}
