import { useMemo } from 'react';
import { useAdminHealthSummary } from './useAdminHealthSummary';
import { useAdminStore } from '../stores/useAdminStore';
import { useAdminHealthStore } from '../stores/useAdminHealthStore';
import { useControlCenterStore } from '../stores/useControlCenterStore';
import { usePlatformStore } from '../stores/usePlatformStore';
import { buildUnifiedAdminLogs } from '../utils/adminLogs';
import { buildAdminVisualMap } from '../utils/adminVisualMetrics';

/**
 * বাংলা মন্তব্য: পুরো অ্যাডমিন কনসোলের লাইভ ডেটা-ভিজুয়ালাইজেশন হুক (SSOT)।
 * AdminMissionControlView, AdminGroupHubView ও AdminSectionTabs একই লাইভ স্টোর থেকে
 * চার্টের ডেটা নেয় — কোনো ডুপ্লিকেট গণনা বা নকল সংখ্যা নেই।
 */
export function useAdminVisualMap() {
  const summary = useAdminHealthSummary();
  const customers = useAdminStore((s) => s.customers);
  const mcpServices = useAdminStore((s) => s.mcpServices);
  const gatewayRoutes = useAdminStore((s) => s.gatewayRoutes);
  const swarmWorkers = useAdminStore((s) => s.swarmWorkers);
  const queueJobs = useAdminStore((s) => s.queueJobs);
  const securityEvents = useAdminStore((s) => s.securityEvents);
  const blockedIps = useAdminStore((s) => s.blockedIps);
  const auditRecords = useAdminStore((s) => s.auditRecords);
  const schemaTables = useAdminStore((s) => s.schemaTables);

  const healthSnapshot = useControlCenterStore((s) => s.healthSnapshot);
  const pendingHitlCount = useControlCenterStore((s) => s.pendingHitlCount);
  const latestDiagnose = useControlCenterStore((s) => s.latestDiagnose);

  const providers = useAdminHealthStore((s) => s.providers);
  const deployments = useAdminHealthStore((s) => s.deployments);
  const connections = useAdminHealthStore((s) => s.connections);

  const config = usePlatformStore((s) => s.config);

  const unifiedLogs = useMemo(
    () =>
      buildUnifiedAdminLogs({
        mcpServices,
        alerts: healthSnapshot?.alerts ?? [],
        deployments,
        providers,
        securityEvents,
        auditRecords,
        workers: swarmWorkers,
      }),
    [mcpServices, healthSnapshot, deployments, providers, securityEvents, auditRecords, swarmWorkers]
  );

  const visualMap = useMemo(() => {
    const flagValues = Object.values(config.featureFlags ?? {});
    const enabledFeatureCount = flagValues.filter(Boolean).length;
    return buildAdminVisualMap({
      summary,
      customers,
      mcpServices,
      gatewayRoutes,
      swarmWorkers,
      queueJobs,
      securityEvents,
      blockedIpsCount: blockedIps.length,
      auditRecords,
      schemaTables,
      healthSnapshot,
      pendingHitlCount: pendingHitlCount ?? 0,
      releaseGate: latestDiagnose?.releaseGate ?? null,
      providers,
      deployments,
      connections,
      logs: unifiedLogs,
      maintenanceMode: Boolean(config.maintenanceMode),
      allowNewSignups: config.allowNewSignups !== false,
      enabledFeatureCount,
      totalFeatureCount: flagValues.length,
    });
  }, [
    summary,
    customers,
    mcpServices,
    gatewayRoutes,
    swarmWorkers,
    queueJobs,
    securityEvents,
    blockedIps.length,
    auditRecords,
    schemaTables,
    healthSnapshot,
    pendingHitlCount,
    latestDiagnose,
    providers,
    deployments,
    connections,
    unifiedLogs,
    config,
  ]);

  return { summary, visualMap, unifiedLogs };
}
