import { useAdminHealthStore } from '../stores/useAdminHealthStore';
import { useAdminCollectionSource } from './useAdminCollectionSource';
import { useControlCenterDomainSource } from './useControlCenterDomainSource';
import { combineDataSources, useDataSource, type DataSourceState } from './useDataSource';

/**
 * বাংলা মন্তব্য (#582): admin console-এর data-bearing ভিউগুলোর অভিন্ন উৎস-ম্যাপিং —
 * Service logs, Health alerts, Deploys, AI provider keys, Security, Audit trail ও
 * Agent workers। প্রতিটি উৎসের নিজস্ব সত্য (admin কালেকশন সিঙ্ক, control-plane
 * serviceHealth, health store) আলাদা করে মেপে "সবচেয়ে খারাপটা জেতে" নিয়মে একটা
 * সামষ্টিক উৎস ফেরত দেয় — আংশিক লাইভকে পুরো LIVE বলা হয় না।
 *
 * `extras` দিয়ে কোনো ভিউ নিজের অতিরিক্ত উৎস (যেমন Command Center-এর Customers)
 * তালিকার সবার আগে বসাতে পারে।
 */
export interface AdminDataSourceEntry {
  label: string;
  state: DataSourceState;
}

export function useAdminDataProvenance(
  extras: readonly AdminDataSourceEntry[] = []
): DataSourceState {
  const { lastRefreshedAt, providers, deployments } = useAdminHealthStore();
  const mcpSource = useAdminCollectionSource('mcpServices');
  const securitySource = useAdminCollectionSource('security');
  const auditSource = useAdminCollectionSource('audit');
  const swarmSource = useAdminCollectionSource('swarm');
  const alertSource = useControlCenterDomainSource('serviceHealth');
  const healthRefreshed = lastRefreshedAt !== null;
  // health store ব্যর্থতায় null রাখে (ফলব্যাক নয়) — রিফ্রেশের পরও null মানে ওই উৎস আসেনি
  const providerSource = useDataSource({
    loaded: healthRefreshed && providers !== null,
    lastUpdatedMs: lastRefreshedAt ?? undefined,
    error: healthRefreshed && providers === null ? 'AI provider key status unavailable' : null,
  });
  const deploySource = useDataSource({
    loaded: healthRefreshed && deployments !== null,
    lastUpdatedMs: lastRefreshedAt ?? undefined,
    error: healthRefreshed && deployments === null ? 'deployment status unavailable' : null,
  });

  return combineDataSources([
    ...extras,
    { label: 'Service logs', state: mcpSource },
    { label: 'Health alerts', state: alertSource },
    { label: 'Deploys', state: deploySource },
    { label: 'AI provider keys', state: providerSource },
    { label: 'Security', state: securitySource },
    { label: 'Audit trail', state: auditSource },
    { label: 'Agent workers', state: swarmSource },
  ]);
}

export default useAdminDataProvenance;
