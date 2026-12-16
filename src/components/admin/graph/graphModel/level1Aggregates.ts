import {
  areaStatusToNodeStatus,
  type AdminGraphDataInput,
  type GraphNodeStatus,
} from '../adminGraphTypes';
import {
  avgLatency,
  connStatusToNode,
  FAILED_DEPLOY,
  OK_DEPLOY,
  resolveConnectionProbes,
  worstNodeStatus,
} from './shared';

export function computeLevel1Aggregates(input: AdminGraphDataInput) {
  const {
    summary,
    mcpServices,
    customers,
    gatewayRoutes,
    swarmWorkers,
    queueJobs,
    securityEvents,
    schemaTables,
    providers,
    vault,
    deployments,
    healthSnapshot,
    pendingHitlCount,
    releaseGate,
    incidents,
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

  return {
    openIncidents,
    criticalIncidents,
    connSupabase,
    connInfisical,
    connGithub,
    connCloudflare,
    connRenderApi,
    connMcpTower,
    healthyMcp,
    unhealthyMcp,
    degradedMcp,
    snapshotSvcs,
    downSnapshotSvcs,
    totalRuntimeServices,
    healthyRuntimeServices,
    runtimeLatency,
    totalRpm,
    highErrorRoutes,
    warnErrorRoutes,
    routeLatency,
    provList,
    healthyProv,
    unhealthyProv,
    degradedProv,
    provLatency,
    activeWorkers,
    errorWorkers,
    pausedWorkers,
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
    highSecEvents,
    driftTables,
    rlsOffTables,
    backupFailing,
    backupWarning,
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
  };
}

export type Level1Aggregates = ReturnType<typeof computeLevel1Aggregates>;
