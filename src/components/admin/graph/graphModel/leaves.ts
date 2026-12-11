import {
  type AdminGraphDataInput,
  type GraphEdgeItem,
  type GraphEdgeKind,
  type GraphLevelView,
  type GraphNodeItem,
  type GraphNodeLogEntry,
  type GraphNodeStatus,
  type SwimlaneDef,
} from '../adminGraphTypes';
import {
  FAILED_DEPLOY,
  OK_DEPLOY,
  mapAdminLog,
  filterLogsByKeywords,
  computeStats,
} from './shared';

/**
 * বাংলা মন্তব্য: Level 3 — বাস্তব এনটিটি লেভেল (ক্লিক করলেই ফুল ডিটেইলস + লাইভ লগস + অ্যাডমিন অ্যাকশন)।
 */
// বাংলা মন্তব্য: parent resolver injection-এ reverse import/cycle ছাড়াই আগের fallback থাকে।
export function buildLevel3View(
  groupId: string,
  subGroupId: string,
  input: AdminGraphDataInput,
  buildLevel2View: (groupId: string, input: AdminGraphDataInput) => GraphLevelView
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
