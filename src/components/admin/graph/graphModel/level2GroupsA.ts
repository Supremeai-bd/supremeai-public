import type {
  AdminGraphDataInput,
  GraphEdgeItem,
  GraphNodeItem,
  GraphNodeStatus,
} from '../adminGraphTypes';
import {
  avgLatency,
  connStatusToNode,
  FAILED_DEPLOY,
  filterLogsByKeywords,
  normalizeStatusText,
  resolveConnectionProbes,
} from './shared';

export interface Level2BuilderContext {
  groupId: string;
  input: AdminGraphDataInput;
  nodes: GraphNodeItem[];
  edges: GraphEdgeItem[];
  addBridgeLinks: (entryId: string, exitId: string) => void;
}

export function populateLevel2GroupsA({
  groupId,
  input,
  nodes,
  edges,
  addBridgeLinks,
}: Level2BuilderContext): boolean {
  const {
    unifiedLogs,
    mcpServices,
    customers,
    gatewayRoutes,
    securityEvents,
    blockedIps,
    auditRecords,
    deployments,
    healthSnapshot,
    pendingHitlCount,
    releaseGate,
    teamData,
    sessionsData,
    packagesData,
    platformConfig,
  } = input;
  const { connSupabase, connGithub, connCloudflare, connRenderApi, connMcpTower } =
    resolveConnectionProbes(input);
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
  } else {
    return false;
  }
  return true;
}
