import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronRight, RefreshCw, SlidersHorizontal } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ADMIN_PRIMARY_GROUPS,
  ADMIN_SECTIONS,
  getAdminUseCaseGroups,
  requestAdminSubView,
  type AdminPrimaryGroupId,
} from '../../config/adminSections';
import { useAdminVisualMap } from '../../hooks/useAdminVisualMap';
import { useAdminStore } from '../../stores/useAdminStore';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useAdminOnDemandStore, type OnDemandDomain } from '../../stores/useAdminOnDemandStore';
import {
  useAdminInspectorStore,
  type AdminInspectorEntity,
} from '../../stores/useAdminInspectorStore';
import { DataSourceBadge, type DataSourceKind } from '../common/DataSourceBadge';
import { AdminChartTooltip } from './AdminChartTooltip';
import { serviceResourceMetrics } from './adminServiceMetrics';
import { StackedProportionBar } from './AdminDataVizPrimitives';
import {
  GroupRadialConstellationMap,
  type GroupRadialSubNode,
} from './graph/GroupRadialConstellationMap';
import type { AdminAreaStatus } from '../../utils/adminHealthSummary';

/**
 * বাংলা মন্তব্য: লেভেল ১ — ৫টি ডেডিকেটেড প্রাইমারি গ্রুপ (domain) ভিজ্যুয়ালাইজেশন হাব।
 * প্রতিটি গ্রুপ রুটে ওই ডোমেইনের গভীর Recharts চার্ট, আসল অন-ডিমান্ড লাইভ ডেটা
 * (Team, Sessions, Packages, Backups, Alerts — কোনো প্রক্সি ডেটা নয়), ক্লিকেবল
 * সাব-গ্রুপ টাইলস এবং যেকোনো এনটিটিতে ক্লিক করে স্লাইড-আউট ইনস্পেক্টর ড্রয়ার খোলার সুবিধা আছে।
 */

interface AdminGroupHubViewProps {
  groupId: AdminPrimaryGroupId;
  onNavigateTab: (tab: string) => void;
}

const GROUP_ON_DEMAND_DOMAINS: Record<AdminPrimaryGroupId, readonly OnDemandDomain[]> = {
  monitor: ['alerts'],
  users: ['team', 'sessions', 'packages'],
  ai: [],
  govern: [],
  delivery: ['backups'],
};

const STATUS_DOT: Record<AdminAreaStatus, string> = {
  ok: 'bg-emerald-500',
  warning: 'bg-amber-500',
  critical: 'bg-red-500',
  unknown: 'bg-slate-400',
};

const STATUS_LABEL: Record<AdminAreaStatus, string> = {
  ok: 'Healthy',
  warning: 'Warning',
  critical: 'Critical',
  unknown: 'Syncing',
};

interface ChartRow {
  id: string;
  label: string;
  value: number;
  fill: string;
  inspectEntity: AdminInspectorEntity;
}

export const AdminGroupHubView: React.FC<AdminGroupHubViewProps> = ({ groupId, onNavigateTab }) => {
  const group = useMemo(() => ADMIN_PRIMARY_GROUPS.find((g) => g.id === groupId)!, [groupId]);

  const [navigationQuery, setNavigationQuery] = useState('');
  useEffect(() => setNavigationQuery(''), [groupId]);
  const normalizedQuery = navigationQuery.trim().toLocaleLowerCase();
  const useCaseGroups = getAdminUseCaseGroups(group)
    .map((category) => ({
      ...category,
      children: category.children.filter((child) =>
        `${category.label} ${child.label} ${child.subtitle}`
          .toLocaleLowerCase()
          .includes(normalizedQuery)
      ),
    }))
    .filter((category) => category.children.length > 0);

  const { visualMap } = useAdminVisualMap();
  const mcpServices = useAdminStore((s) => s.mcpServices);
  const customers = useAdminStore((s) => s.customers);
  const gatewayRoutes = useAdminStore((s) => s.gatewayRoutes);
  const queueJobs = useAdminStore((s) => s.queueJobs);
  const swarmWorkers = useAdminStore((s) => s.swarmWorkers);
  const securityEvents = useAdminStore((s) => s.securityEvents);
  const schemaTables = useAdminStore((s) => s.schemaTables);
  const probeCluster = useAdminStore((s) => s.probeCluster);
  const isProbingCluster = useAdminStore((s) => s.isProbingCluster);
  const retryAllDlq = useAdminStore((s) => s.retryAllDlq);
  const runParitySync = useAdminStore((s) => s.runParitySync);
  const fetchGroupCollections = useAdminStore((s) => s.fetchGroupCollections);

  const providers = useAdminHealthStore((s) => s.providers);
  const deployments = useAdminHealthStore((s) => s.deployments);
  const lastRefreshedAt = useAdminHealthStore((s) => s.lastRefreshedAt);

  const teamData = useAdminOnDemandStore((s) => s.team);
  const sessionsData = useAdminOnDemandStore((s) => s.sessions);
  const packagesData = useAdminOnDemandStore((s) => s.packages);
  const backupsData = useAdminOnDemandStore((s) => s.backups);
  const alertsData = useAdminOnDemandStore((s) => s.alerts);
  const onDemandMeta = useAdminOnDemandStore((s) => s.meta);
  const ensureGroupDomains = useAdminOnDemandStore((s) => s.ensureGroupDomains);

  const openInspector = useAdminInspectorStore((s) => s.openInspector);

  // বাংলা মন্তব্য: $0 ফ্রি-টিয়ার বাজেট রক্ষা করতে লেভেল ১ গ্রুপ হাবে ঢুকলে কেবল ওই গ্রুপের লাইভ ডেটা অন-ডিমান্ড রিফ্রেশ হয়।
  useEffect(() => {
    void fetchGroupCollections(groupId);
    const domains = GROUP_ON_DEMAND_DOMAINS[groupId];
    if (domains.length > 0) {
      void ensureGroupDomains(domains);
    }
  }, [groupId, ensureGroupDomains, fetchGroupCollections]);

  const handleOpenSubView = (tabId: string, subViewId?: string) => {
    if (subViewId) requestAdminSubView(tabId, subViewId);
    onNavigateTab(tabId);
  };

  // Build group-specific interactive Recharts visualization + clickable drawer entities
  const { chartTitle, chartSubtitle, chartUnit, chartRows, quickEntities } = useMemo(() => {
    if (groupId === 'monitor') {
      const rows: ChartRow[] = mcpServices.slice(0, 8).map((svc) => {
        const status =
          svc.status === 'healthy' ? 'ok' : svc.status === 'degraded' ? 'warning' : 'critical';
        const entity: AdminInspectorEntity = {
          entityType: 'mcp-node',
          id: svc.id,
          title: svc.displayName || svc.name,
          subtitle: `${svc.endpoint} · :${svc.port}`,
          status,
          statusLabel: svc.status,
          latencyLabel: `${svc.latencyMs}ms`,
          sourceTab: 'mcp-tower',
          sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
          metrics: [
            { label: 'Category', value: svc.category },
            {
              label: 'Errors',
              value: String(svc.errorCount),
              tone: svc.errorCount > 0 ? 'critical' : 'ok',
            },
            ...serviceResourceMetrics(svc),
          ],
          payload: { serviceId: svc.id },
        };
        return {
          id: svc.id,
          label: (svc.displayName || svc.name).slice(0, 16),
          value: Math.max(1, svc.latencyMs || 0),
          fill: status === 'ok' ? '#10b981' : status === 'warning' ? '#f59e0b' : '#ef4444',
          inspectEntity: entity,
        };
      });

      const alertEntities: AdminInspectorEntity[] = (alertsData?.events ?? [])
        .slice(0, 5)
        .map((ev) => ({
          entityType: 'alert',
          id: ev.id,
          title: ev.title,
          subtitle: `${ev.source} · ${ev.createdAt}`,
          status:
            ev.severity === 'critical' ? 'critical' : ev.severity === 'warning' ? 'warning' : 'ok',
          statusLabel: ev.acknowledgedAt ? 'Acknowledged' : ev.severity,
          summary: ev.body || undefined,
          sourceTab: 'alerts',
          sourceKind: (onDemandMeta.alerts.fetchedAt ? 'live' : 'unknown') as DataSourceKind,
          metrics: [
            { label: 'Delivered', value: String(ev.delivered) },
            { label: 'Failed', value: String(ev.failed), tone: ev.failed > 0 ? 'critical' : 'ok' },
          ],
          payload: { alertId: ev.id, acknowledgedAt: ev.acknowledgedAt },
        }));

      return {
        chartTitle: 'Live Service Latency & Health Distribution',
        chartSubtitle: 'Click any service bar to open its diagnostic & reboot drawer',
        chartUnit: ' ms',
        chartRows: rows,
        quickEntities: [...alertEntities, ...rows.map((r) => r.inspectEntity)].slice(0, 6),
      };
    }

    if (groupId === 'users') {
      const tiers = ['Free', 'Pro', 'Team', 'Enterprise'] as const;
      const rows: ChartRow[] = tiers.map((tier) => {
        const list = customers.filter((c) => c.tier === tier);
        const tierMrr = list.reduce((s, c) => s + (c.mrr || 0), 0);
        const topCust = list[0];
        return {
          id: tier,
          label: tier,
          value: tierMrr > 0 ? tierMrr : list.length,
          fill:
            tier === 'Enterprise'
              ? '#a78bfa'
              : tier === 'Team'
                ? '#38bdf8'
                : tier === 'Pro'
                  ? '#10b981'
                  : '#64748b',
          inspectEntity: topCust
            ? {
                entityType: 'customer',
                id: topCust.id,
                title: topCust.name,
                subtitle: `${topCust.email} · ${topCust.tier}`,
                status:
                  topCust.status === 'active'
                    ? 'ok'
                    : topCust.status === 'past_due'
                      ? 'warning'
                      : 'critical',
                statusLabel: topCust.status,
                sourceTab: 'customers',
                sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
                metrics: [
                  { label: `${tier} Accounts`, value: String(list.length) },
                  { label: `${tier} MRR`, value: `$${tierMrr.toLocaleString()}/mo` },
                  { label: 'Top Account MRR', value: `$${topCust.mrr}/mo` },
                  { label: 'Region', value: topCust.region || 'Global' },
                ],
                payload: { customer: topCust },
              }
            : {
                entityType: 'customer',
                id: `tier-${tier}`,
                title: `${tier} Plan Cohort`,
                subtitle: `${list.length} accounts`,
                status: 'unknown',
                statusLabel: 'No Accounts',
                sourceTab: 'customers',
                metrics: [
                  { label: 'Accounts', value: String(list.length) },
                  { label: 'MRR', value: '$0/mo' },
                ],
              },
        };
      });

      const teamEntities: AdminInspectorEntity[] = (teamData?.members ?? [])
        .slice(0, 3)
        .map((m) => ({
          entityType: 'team-member',
          id: m.id,
          title: m.name || m.email,
          subtitle: `${m.email} · ${m.role.toUpperCase()}`,
          status: m.status === 'active' ? 'ok' : m.status === 'invited' ? 'warning' : 'critical',
          statusLabel: m.status,
          sourceTab: 'team-access',
          sourceKind: (onDemandMeta.team.fetchedAt ? 'live' : 'unknown') as DataSourceKind,
          metrics: [
            { label: 'RBAC Role', value: m.role },
            { label: 'Provider', value: m.provider },
          ],
          payload: {
            memberId: m.id,
            role: m.role,
            status: m.status,
            isOwner: m.isOwner,
            isSelf: m.isSelf,
          },
        }));

      const custEntities: AdminInspectorEntity[] = customers.slice(0, 4).map((c) => ({
        entityType: 'customer',
        id: c.id,
        title: c.name,
        subtitle: `${c.email} · ${c.tier}`,
        status: c.status === 'active' ? 'ok' : c.status === 'past_due' ? 'warning' : 'critical',
        statusLabel: c.status,
        sourceTab: 'customers',
        sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
        metrics: [
          { label: 'MRR', value: `$${c.mrr}/mo` },
          {
            label: 'Tokens',
            value: `${c.tokensUsed.toLocaleString()} / ${c.tokenLimit.toLocaleString()}`,
          },
        ],
        payload: { customer: c },
      }));

      return {
        chartTitle: 'Customer Tier Revenue & Cohort Breakdown',
        chartSubtitle: 'Click any tier bar or live member row to inspect & run actions',
        chartUnit: '',
        chartRows: rows,
        quickEntities: [...teamEntities, ...custEntities].slice(0, 6),
      };
    }

    if (groupId === 'ai') {
      const routeRows: ChartRow[] = gatewayRoutes.slice(0, 8).map((r) => {
        const status =
          r.errorRatePercent > 5 ? 'critical' : r.errorRatePercent > 1 ? 'warning' : 'ok';
        return {
          id: r.id,
          label: r.displayName.slice(0, 16),
          value: Math.max(1, r.currentLatencyMs || r.requestsPerMin || 1),
          fill: status === 'ok' ? '#38bdf8' : status === 'warning' ? '#f59e0b' : '#ef4444',
          inspectEntity: {
            entityType: 'llm-route',
            id: r.id,
            title: r.displayName,
            subtitle: `${r.primaryProvider} → ${r.fallbackProvider}`,
            status,
            statusLabel: r.autoFailoverActive ? 'Auto-Failover ON' : 'Manual Route',
            latencyLabel: `${r.currentLatencyMs}ms`,
            sourceTab: 'llm-gateway',
            sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
            metrics: [
              { label: 'Traffic', value: `${r.requestsPerMin} RPM` },
              { label: 'Error Rate', value: `${r.errorRatePercent}%`, tone: status },
              // বাংলা মন্তব্য: এই দামগুলো seed/illustrative — বিলের সাথে মেলানো নয়
              // (src/evals/budget/BUDGET.md)। তাই লেবেলেই সেটা লেখা থাকল, যাতে operator
              // এটাকে verified rate ভুল না পড়ে।
              { label: 'Input Cost (unverified)', value: `$${r.costPer1MIn}/1M` },
              { label: 'Customer Price (unverified)', value: `$${r.customerPricePer1M}/1M` },
            ],
            payload: { routeId: r.id, autoFailoverActive: r.autoFailoverActive },
          },
        };
      });

      const workerEntities: AdminInspectorEntity[] = swarmWorkers.slice(0, 3).map((w) => ({
        entityType: 'worker',
        id: w.id,
        title: w.name,
        subtitle: `${w.type} · ${w.currentTask || w.uptime}`,
        status: w.status === 'active' ? 'ok' : w.status === 'paused' ? 'warning' : 'critical',
        statusLabel: w.status,
        sourceTab: 'agent-swarm',
        sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
        metrics: [
          { label: 'Success Rate', value: `${w.successRate}%` },
          { label: 'Processed', value: String(w.processedCount) },
          { label: 'CPU', value: `${w.cpuPercent}%` },
          { label: 'Memory', value: `${w.memoryMb} MB` },
        ],
        logs: w.logs,
        payload: { workerId: w.id, status: w.status },
      }));

      const failedJobEntities: AdminInspectorEntity[] = queueJobs
        .filter((j) => j.status === 'failed' || j.status === 'active')
        .slice(0, 3)
        .map((j) => ({
          entityType: 'queue-job',
          id: j.id,
          title: j.taskType,
          subtitle: `${j.queueName} · attempts ${j.attempts}/${j.maxAttempts}`,
          status: j.status === 'failed' ? 'critical' : 'ok',
          statusLabel: j.status,
          sourceTab: 'task-queue',
          sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
          logs: j.errorDetails ? [j.errorDetails] : undefined,
          payload: { jobId: j.id },
        }));

      return {
        chartTitle: 'LLM Gateway Route Latency & Failover Profile',
        chartSubtitle: 'Click any route bar, worker, or queue job to run live actions',
        chartUnit: ' ms',
        chartRows: routeRows,
        quickEntities: [
          ...failedJobEntities,
          ...workerEntities,
          ...routeRows.map((r) => r.inspectEntity),
        ].slice(0, 6),
      };
    }

    if (groupId === 'delivery') {
      const bucketDefs = [
        { id: 'healthy', label: 'Healthy', fill: '#10b981' },
        { id: 'failed', label: 'Failed', fill: '#ef4444' },
        { id: 'inflight', label: 'In-flight', fill: '#f59e0b' },
      ] as const;
      type DeliveryBucket = (typeof bucketDefs)[number]['id'];
      const bucketOf = (status: string): DeliveryBucket => {
        const s = status.toLowerCase();
        if (['success', 'live', 'active', 'deployed', 'completed'].includes(s)) return 'healthy';
        if (
          [
            'failure',
            'failed',
            'error',
            'crashed',
            'timed_out',
            'canceled',
            'unreachable',
          ].includes(s)
        )
          return 'failed';
        return 'inflight';
      };
      const toneFor = (bucket: DeliveryBucket): AdminInspectorEntity['status'] =>
        bucket === 'healthy' ? 'ok' : bucket === 'failed' ? 'critical' : 'warning';

      const deployList = deployments ?? [];
      const rows: ChartRow[] = bucketDefs.map((b) => {
        const list = deployList.filter((d) => bucketOf(d.status) === b.id);
        const top = list[0];
        return {
          id: b.id,
          label: b.label,
          value: list.length,
          fill: b.fill,
          inspectEntity: top
            ? {
                entityType: 'deployment',
                id: top.id,
                title: top.service,
                subtitle: `${top.provider} · ${top.status}`,
                status: toneFor(b.id),
                statusLabel: top.status,
                sourceTab: 'github-pipeline',
                sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
                metrics: [
                  { label: 'Provider', value: top.provider },
                  { label: 'Commit', value: top.commit?.slice(0, 7) || '—' },
                  { label: 'Deployed', value: top.deployedAt || '—' },
                ],
                payload: { deploymentId: top.id },
              }
            : {
                entityType: 'deployment',
                id: `deploy-bucket-${b.id}`,
                title: `${b.label} pipelines`,
                subtitle: 'No matching deployments',
                status: 'unknown',
                statusLabel: 'No Data',
                sourceTab: 'github-pipeline',
              },
        };
      });

      const deployEntities: AdminInspectorEntity[] = deployList.slice(0, 4).map((d) => ({
        entityType: 'deployment' as const,
        id: d.id,
        title: d.service,
        subtitle: `${d.provider} · ${d.status}`,
        status: toneFor(bucketOf(d.status)),
        statusLabel: d.status,
        sourceTab: 'github-pipeline',
        sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
        metrics: [
          { label: 'Provider', value: d.provider },
          { label: 'Commit', value: d.commit?.slice(0, 7) || '—' },
        ],
        payload: { deploymentId: d.id },
      }));
      const driftEntities: AdminInspectorEntity[] = schemaTables
        .filter((t) => t.driftDetected)
        .slice(0, 3)
        .map((t) => ({
          entityType: 'schema-table' as const,
          id: t.id,
          title: t.tableName,
          subtitle: t.driftSummary || 'Column drift detected',
          status: 'critical' as const,
          statusLabel: 'Drift',
          sourceTab: 'schema-parity',
          sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
          metrics: [
            { label: 'Local Columns', value: String(t.localColumns) },
            { label: 'Staging Columns', value: String(t.stagingColumns) },
            { label: 'Prod Columns', value: String(t.prodColumns) },
          ],
          payload: { tableId: t.id },
        }));

      return {
        chartTitle: 'Delivery Pipeline Status & Schema Drift',
        chartSubtitle: 'Click a status bar or drifted table to inspect & jump to the pipeline',
        chartUnit: ' pipes',
        chartRows: rows,
        quickEntities: [...deployEntities, ...driftEntities].slice(0, 6),
      };
    }

    // groupId === 'govern'
    const severities = ['critical', 'high', 'medium', 'low'] as const;
    const secRows: ChartRow[] = severities.map((sev) => {
      const list = securityEvents.filter((e) => e.severity === sev);
      const top = list[0];
      return {
        id: sev,
        label: sev.toUpperCase(),
        value: list.length,
        fill:
          sev === 'critical'
            ? '#ef4444'
            : sev === 'high'
              ? '#f97316'
              : sev === 'medium'
                ? '#f59e0b'
                : '#38bdf8',
        inspectEntity: top
          ? {
              entityType: 'security-event',
              id: top.id,
              title: `${top.category} · ${top.sourceIp}`,
              subtitle: `${top.customerEmail} · ${top.timestamp}`,
              status: sev === 'critical' || sev === 'high' ? 'critical' : 'warning',
              statusLabel: top.blocked ? 'Blocked' : sev,
              summary: top.description,
              sourceTab: 'security',
              sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
              metrics: [
                { label: `${sev.toUpperCase()} Events`, value: String(list.length) },
                { label: 'Source IP', value: top.sourceIp },
              ],
              payload: { sourceIp: top.sourceIp },
            }
          : {
              entityType: 'security-event',
              id: `sev-${sev}`,
              title: `${sev.toUpperCase()} Security Events`,
              subtitle: '0 active incidents',
              status: 'ok',
              statusLabel: 'Clear',
              sourceTab: 'security',
              metrics: [{ label: 'Events', value: '0' }],
            },
      };
    });

    const governEntities: AdminInspectorEntity[] = [
      ...(backupsData?.backups ?? []).slice(0, 2).map((b) => ({
        entityType: 'backup' as const,
        id: String(b.id),
        title: `pg_dump Snapshot #${b.id}`,
        subtitle: `${b.createdAt} · ${backupsData?.encryption || 'AES-256'}`,
        status: backupsData?.health === 'ok' ? ('ok' as const) : ('warning' as const),
        statusLabel: backupsData?.health || 'snapshot',
        sourceTab: 'backups',
        sourceKind: (onDemandMeta.backups.fetchedAt ? 'live' : 'unknown') as DataSourceKind,
        metrics: [
          { label: 'Size', value: `${Math.round(b.sizeBytes / 1024)} KB` },
          { label: 'Commit', value: b.commit ? b.commit.slice(0, 8) : '—' },
        ],
      })),
      ...schemaTables
        .filter((t) => t.driftDetected)
        .slice(0, 2)
        .map((t) => ({
          entityType: 'schema-table' as const,
          id: t.tableName,
          title: `Table: ${t.tableName}`,
          subtitle: `Drift detected · RLS ${t.rlsEnabled ? 'ON' : 'OFF'}`,
          status: 'warning' as const,
          statusLabel: 'Drift Detected',
          summary: t.driftSummary,
          sourceTab: 'schema-parity',
          sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
          metrics: [
            { label: 'Local Cols', value: String(t.localColumns) },
            { label: 'Prod Cols', value: String(t.prodColumns) },
          ],
        })),
      ...(deployments ?? []).slice(0, 2).map((d) => ({
        entityType: 'deployment' as const,
        id: d.id,
        title: d.service,
        subtitle: `${d.provider} · ${d.commit ? d.commit.slice(0, 8) : 'latest'}`,
        status: d.status === 'live' ? ('ok' as const) : ('warning' as const),
        statusLabel: d.status,
        sourceTab: 'github-pipeline',
        sourceKind: (lastRefreshedAt ? 'live' : 'degraded') as DataSourceKind,
      })),
    ];

    return {
      chartTitle: 'Security Threat Severity & Governance Telemetry',
      chartSubtitle: 'Click any severity bar, backup snapshot, or schema drift item to inspect',
      chartUnit: '',
      chartRows: secRows,
      quickEntities: governEntities.slice(0, 6),
    };
  }, [
    groupId,
    mcpServices,
    alertsData,
    customers,
    teamData,
    gatewayRoutes,
    swarmWorkers,
    queueJobs,
    securityEvents,
    backupsData,
    schemaTables,
    deployments,
    lastRefreshedAt,
    onDemandMeta,
  ]);

  // Live per-tile metric helper using REAL on-demand data (zero proxy data!)
  const getLiveTileSummary = (
    tabId: string,
    sectionId: Exclude<(typeof group.sectionIds)[number], never>
  ): { value: string; caption: string; status: AdminAreaStatus } => {
    if (tabId === 'team-access') {
      if (onDemandMeta.team.loading && !teamData) {
        return { value: '…', caption: 'Loading live RBAC', status: 'unknown' };
      }
      if (teamData) {
        return {
          value: String(teamData.summary.total),
          caption: `${teamData.summary.admins} admins · ${teamData.summary.invited} invited`,
          status: teamData.summary.suspended > 0 ? 'warning' : 'ok',
        };
      }
      return {
        value: '—',
        caption: onDemandMeta.team.error ? 'Unlinked on Edge' : 'Live RBAC members',
        status: 'unknown',
      };
    }

    if (tabId === 'sessions') {
      if (onDemandMeta.sessions.loading && !sessionsData) {
        return { value: '…', caption: 'Loading sessions', status: 'unknown' };
      }
      if (sessionsData) {
        return {
          value: String(sessionsData.summary.liveSessions),
          caption: `${sessionsData.summary.usersOnline} online`,
          status: 'ok',
        };
      }
      return { value: '—', caption: 'Live device sessions', status: 'unknown' };
    }

    if (tabId === 'packages') {
      if (onDemandMeta.packages.loading && !packagesData) {
        return { value: '…', caption: 'Loading packages', status: 'unknown' };
      }
      if (packagesData) {
        const activeCount = packagesData.filter((p) => p.active).length;
        return {
          value: `${activeCount}/${packagesData.length}`,
          caption: 'Active credit plans',
          status: activeCount > 0 ? 'ok' : 'warning',
        };
      }
      return { value: '—', caption: 'Credit & billing plans', status: 'unknown' };
    }

    if (tabId === 'backups') {
      if (onDemandMeta.backups.loading && !backupsData) {
        return { value: '…', caption: 'Loading backups', status: 'unknown' };
      }
      if (backupsData) {
        return {
          value: String(backupsData.backups.length),
          caption: `Health: ${backupsData.health} · ${backupsData.encryption}`,
          status:
            backupsData.health === 'ok'
              ? 'ok'
              : backupsData.health === 'failing'
                ? 'critical'
                : 'warning',
        };
      }
      return { value: '—', caption: 'Nightly pg_dump snapshots', status: 'unknown' };
    }

    if (tabId === 'alerts') {
      if (alertsData) {
        const openEvents = alertsData.events.filter((e) => !e.acknowledgedAt).length;
        return {
          value: String(openEvents),
          caption: `${alertsData.channels.length} channels · Telegram Ops`,
          status: openEvents > 0 ? 'warning' : 'ok',
        };
      }
    }

    if (tabId === 'memory-graph') {
      return { value: 'MCP', caption: 'Qdrant & AST graph', status: 'unknown' };
    }

    if (tabId === 'compute-fleet') {
      return { value: 'Edge', caption: 'Conditional GPU/CDP pool', status: 'unknown' };
    }

    const secVis = visualMap[sectionId];
    const subVis = secVis?.subTabs.find((st) => st.tabId === tabId);
    return {
      value: subVis?.primaryValue ?? '—',
      caption: subVis?.secondaryLabel ?? '',
      status: subVis?.status ?? 'unknown',
    };
  };

  // বাংলা মন্তব্য: রাউন্ড-অর্ব কনস্টেলেশন ম্যাপের জন্য প্রতিটি সাব-ট্যাবের লাইভ ডেটা তৈরি করা হচ্ছে।
  const radialSubNodes: GroupRadialSubNode[] = group.childTabs.map((child) => {
    const live = getLiveTileSummary(child.tabId, child.sectionId);
    return {
      tabId: child.tabId,
      label: child.label,
      value: live.value,
      caption: live.caption || child.subtitle,
      status: live.status,
    };
  });

  return (
    <div
      data-testid={`admin-group-hub-${group.id}`}
      className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4"
    >
      <div className="max-w-[1440px] mx-auto space-y-4">
        {/* Level-1 Group Hub Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                {group.label}
              </h1>
              <DataSourceBadge
                source={lastRefreshedAt ? 'live' : 'degraded'}
                reason="Live group telemetry & on-demand SWR sync"
                ageMs={lastRefreshedAt ? Date.now() - lastRefreshedAt : undefined}
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{group.summary}</p>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {groupId === 'monitor' && (
              <>
                <button
                  type="button"
                  disabled={isProbingCluster}
                  onClick={() => void probeCluster()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold theme-btn-primary whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isProbingCluster ? 'animate-spin' : ''}`} />
                  <span>Probe Services</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('architecture-map')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  <span>Topology Map</span>
                </button>
              </>
            )}

            {groupId === 'users' && (
              <button
                type="button"
                onClick={() => {
                  void fetchGroupCollections('users', { force: true });
                  void ensureGroupDomains(['team', 'sessions', 'packages'], { force: true });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold theme-btn-primary whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sync Live RBAC & Sessions</span>
              </button>
            )}

            {groupId === 'ai' && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigateTab('provider-keys')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold theme-btn-primary whitespace-nowrap cursor-pointer"
                >
                  <span>Manage Provider Keys ({providers?.length ?? 0})</span>
                </button>
                <button
                  type="button"
                  onClick={() => retryAllDlq()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  <span>Retry DLQ Jobs</span>
                </button>
              </>
            )}

            {groupId === 'delivery' && (
              <>
                <button
                  type="button"
                  onClick={() => runParitySync()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold theme-btn-primary whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Run Schema Parity Sync</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void fetchGroupCollections('delivery', { force: true });
                    void ensureGroupDomains(['backups'], { force: true });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  <span>Refresh Backups</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Lower Section: Clickable Level-2 Sub-Group Visual Tiles */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
              Find a tool ({group.childTabs.length})
            </h2>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Browse by task or search within this group
            </span>
          </div>

          <label className="block max-w-md">
            <span className="sr-only">Search this admin group</span>
            <input
              type="search"
              value={navigationQuery}
              onChange={(event) => setNavigationQuery(event.target.value)}
              placeholder="Search tools in this group"
              className="w-full min-h-11 px-3 rounded-xl border theme-admin-subtle text-sm text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-[var(--theme-accent)]"
            />
          </label>
          {useCaseGroups.length === 0 && (
            <p role="status" className="text-sm text-slate-500 dark:text-slate-400">
              No tools match your search.
            </p>
          )}
          {useCaseGroups.map((category) => (
            <section
              key={category.id}
              data-testid={`admin-use-case-${category.id}`}
              className="space-y-2 pt-2"
            >
              <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                {category.label}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                {category.children.map((child) => {
                  const live = getLiveTileSummary(child.tabId, child.sectionId);
                  const secDef = ADMIN_SECTIONS.find((s) => s.id === child.sectionId);
                  const tabDef = secDef?.tabs.find((t) => t.id === child.tabId);
                  const secVis = visualMap[child.sectionId];
                  const subVis = secVis?.subTabs.find((st) => st.tabId === child.tabId);

                  return (
                    <div
                      key={child.tabId}
                      data-testid={`group-subtile-${child.tabId}`}
                      className="rounded-xl border theme-admin-card hover:border-sky-500/60 p-3.5 flex flex-col justify-between gap-3 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenSubView(child.tabId)}
                        className="text-left space-y-2 cursor-pointer group"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-[var(--theme-accent)] truncate transition-colors">
                              {child.label}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                              {child.subtitle}
                            </p>
                          </div>
                          <span className="inline-flex items-center gap-1 shrink-0 text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${STATUS_DOT[live.status]}`}
                            />
                            <span>{child.badgeNote || STATUS_LABEL[live.status]}</span>
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between gap-2 pt-0.5">
                          <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-none">
                            {live.value}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {live.caption}
                          </span>
                        </div>

                        {subVis?.segments ? (
                          <StackedProportionBar segments={subVis.segments} height={4} />
                        ) : (
                          <StackedProportionBar
                            height={4}
                            segments={[
                              {
                                id: 'main',
                                label: live.caption || child.label,
                                value: 1,
                                tone:
                                  live.status === 'critical'
                                    ? 'bad'
                                    : live.status === 'warning'
                                      ? 'warn'
                                      : live.status === 'ok'
                                        ? 'good'
                                        : 'muted',
                              },
                            ]}
                          />
                        )}
                      </button>

                      {/* Optional Direct Level-3 Sub-View Slices (e.g., MCP: Mesh | Tools | Model Registry) */}
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--theme-admin-border)]">
                        {tabDef?.subViews && tabDef.subViews.length > 0 ? (
                          <div className="flex items-center gap-1 flex-wrap">
                            {tabDef.subViews.map((sv) => (
                              <button
                                key={sv.id}
                                type="button"
                                data-testid={`group-subview-${child.tabId}-${sv.id}`}
                                onClick={() => handleOpenSubView(child.tabId, sv.id)}
                                className="px-1.5 py-0.5 rounded text-[10px] font-medium border theme-admin-subtle hover:border-[var(--theme-accent)] hover:text-[var(--theme-accent)] cursor-pointer whitespace-nowrap"
                              >
                                {sv.label}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[10.5px] font-mono text-slate-400">Full view</span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleOpenSubView(child.tabId)}
                          aria-label={`Open ${child.label}`}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold theme-accent-text shrink-0 cursor-pointer"
                        >
                          <span>Open</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </section>

        {/* Round-Orb Radial Constellation & Obsidian/Cyan Interactive Minimap */}
        <GroupRadialConstellationMap
          groupId={group.id}
          groupLabel={group.label}
          groupSummary={group.summary}
          subNodes={radialSubNodes}
          entities={quickEntities}
          onOpenSubTab={(tabId) => handleOpenSubView(tabId)}
          onInspectEntity={openInspector}
        />

        {/* Upper Section: Group Recharts Visualization + Live Quick-Inspect List */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] gap-4">
          <section className="rounded-xl border theme-admin-card p-4 space-y-3 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                  {chartTitle}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">{chartSubtitle}</p>
              </div>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                <SlidersHorizontal className="w-3 h-3" />
                <span>Interactive</span>
              </span>
            </div>

            {chartRows.length > 0 ? (
              <div className="h-[200px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartRows}
                    margin={{ top: 8, right: 12, left: -14, bottom: 0 }}
                    onClick={(state) => {
                      const activePayload = (
                        state as { activePayload?: Array<{ payload?: ChartRow }> }
                      )?.activePayload;
                      const row = activePayload?.[0]?.payload;
                      if (row?.inspectEntity) {
                        openInspector(row.inspectEntity);
                      }
                    }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="var(--theme-admin-border)"
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10.5, fill: 'currentColor' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: 'currentColor' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: 'var(--theme-accent-soft)' }}
                      content={<AdminChartTooltip valueFormatter={(v) => `${v}${chartUnit}`} />}
                    />
                    <Bar dataKey="value" name="Value" radius={[5, 5, 0, 0]} maxBarSize={44}>
                      {chartRows.map((row) => (
                        <Cell key={row.id} fill={row.fill} className="cursor-pointer" />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-[200px] rounded-lg border theme-admin-subtle flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                No live telemetry points synced yet for this group.
              </div>
            )}
          </section>

          {/* Right: Live Entity Quick-Inspect Stream (Click any row → Topology-style Action Drawer) */}
          <section className="rounded-xl border theme-admin-card p-4 flex flex-col justify-between gap-2 min-w-0">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--theme-admin-border)]">
              <div>
                <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                  Live Entities · Quick Inspect & Act
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Click any row to open the slide-out action drawer
                </p>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {quickEntities.length}
              </span>
            </div>

            {quickEntities.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-8 text-xs text-slate-500 dark:text-slate-400">
                No live records in this group yet. Open a sub-group below to configure.
              </div>
            ) : (
              <div className="divide-y divide-[var(--theme-admin-border)] flex-1">
                {quickEntities.map((item) => (
                  <button
                    key={`${item.entityType}-${item.id}`}
                    type="button"
                    data-testid={`group-entity-row-${item.id}`}
                    onClick={() => openInspector(item)}
                    className="w-full py-2 flex items-center justify-between gap-3 text-left hover:bg-[var(--theme-accent-soft)] px-1.5 -mx-1.5 rounded-md transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${STATUS_DOT[item.status]}`}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {item.title}
                        </div>
                        {item.subtitle && (
                          <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            {item.subtitle}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                        {item.latencyLabel || item.statusLabel}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

export default AdminGroupHubView;
