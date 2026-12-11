import { buildLevel3View } from './graphModel/leaves';
// বাংলা মন্তব্য: ৪-লেভেল অ্যাডমিন গ্রাফ ডেটা ও লাল ইন্টারকানেকশন ইঞ্জিনের ইউনিট টেস্ট।

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { buildAdminGraphView } from './adminGraphModel';
import {
  avgLatency,
  computeStats,
  connStatusToNode,
  filterLogsByKeywords,
  mapAdminLog,
  normalizeStatusText,
  resolveConnectionProbes,
  worstNodeStatus,
} from './graphModel/shared';
import type { AdminGraphDataInput } from './adminGraphTypes';

function makeBaseInput(overrides: Partial<AdminGraphDataInput> = {}): AdminGraphDataInput {
  return {
    summary: {
      overall: 'ok',
      areas: [
        {
          id: 'services',
          label: 'Services',
          status: 'ok',
          headline: 'All healthy',
          targetTab: 'mcp-tower',
        },
        {
          id: 'ai',
          label: 'AI Providers',
          status: 'ok',
          headline: 'Healthy',
          targetTab: 'provider-keys',
        },
        {
          id: 'agents',
          label: 'Agents',
          status: 'ok',
          headline: 'Active',
          targetTab: 'agent-swarm',
        },
        { id: 'users', label: 'Users', status: 'ok', headline: 'Active', targetTab: 'customers' },
        {
          id: 'security',
          label: 'Security',
          status: 'ok',
          headline: 'Clean',
          targetTab: 'security',
        },
        {
          id: 'deploy',
          label: 'Deploy',
          status: 'ok',
          headline: 'Live',
          targetTab: 'github-pipeline',
        },
      ],
      issues: [],
      issuesBySection: {},
      lastRefreshedAt: Date.now(),
    },
    unifiedLogs: [
      {
        id: 'log-1',
        ts: Date.parse('2026-11-29T12:00:00Z'),
        source: 'provider',
        provider: 'OpenAI',
        level: 'error',
        message: 'OpenAI API key returned 401 unauthorized',
        targetTab: 'provider-keys',
      },
      {
        id: 'log-2',
        ts: Date.parse('2026-11-29T12:01:00Z'),
        source: 'service',
        provider: 'Supabase',
        level: 'error',
        message: 'Supabase connection timeout on auth.users',
        targetTab: 'schema-parity',
      },
    ],
    mcpServices: [
      {
        id: 'mcp-core',
        name: 'mcp-core',
        displayName: 'MCP Core',
        endpoint: 'https://mcp.example.com',
        port: 8000,
        status: 'healthy',
        latencyMs: 120,
        cpuPercent: 18,
        memoryMb: 256,
        errorCount: 0,
        uptime: '99.9%',
      },
    ],
    customers: [
      {
        id: 'c1',
        name: 'Acme Studio',
        email: 'ops@acme.dev',
        tier: 'Pro',
        status: 'active',
        mrr: 49,
        tokensUsed: 12000,
        tokenLimit: 100000,
        joinedDate: '2026-01-01',
        region: 'us-east',
      },
    ],
    gatewayRoutes: [
      {
        id: 'r1',
        modelAlias: 'gpt-4o',
        displayName: 'GPT-4o Route',
        primaryProvider: 'openai',
        fallbackProvider: 'gemini',
        requestsPerMin: 42,
        currentLatencyMs: 310,
        errorRatePercent: 0.2,
        costPer1MIn: 2.5,
        customerPricePer1M: 5,
        autoFailoverActive: true,
      },
    ],
    swarmWorkers: [
      {
        id: 'w1',
        name: 'worker-alpha',
        type: 'coder',
        status: 'active',
        currentTask: 'idle',
        cpuPercent: 12,
        memoryMb: 180,
        processedCount: 20,
        successRate: 99,
        uptime: '4h',
        logs: ['Worker booted successfully'],
      },
    ],
    queueJobs: [
      {
        id: 'j1',
        taskType: 'code-audit',
        queueName: 'default',
        status: 'completed',
        attempts: 1,
        maxAttempts: 3,
        createdAt: '2026-11-29T11:00:00Z',
      },
    ],
    securityEvents: [],
    blockedIps: [],
    auditRecords: [],
    schemaTables: [
      {
        tableName: 'users',
        localColumns: 12,
        prodColumns: 12,
        rlsEnabled: true,
        driftDetected: false,
      },
    ],
    providers: [
      {
        id: 'gemini',
        provider: 'gemini',
        displayName: 'Gemini',
        maskedKey: 'AIza***',
        status: 'healthy',
        latencyMs: 140,
        priority: 1,
        lastChecked: '2026-11-29T12:00:00Z',
        rateLimitTpm: '1M',
      },
    ],
    vault: { connected: true, totalSecrets: 18, providerSecrets: 6 },
    deployments: [
      {
        id: 'github-core',
        provider: 'GitHub',
        service: 'supremeai-core',
        deployedAt: '2026-11-29T11:30:00Z',
        status: 'success',
        commit: 'aaaaaaa111',
      },
      {
        id: 'render-api',
        provider: 'Render',
        service: 'supremeai-api',
        deployedAt: '2026-11-29T11:31:00Z',
        status: 'live',
        commit: 'aaaaaaa111',
      },
      {
        id: 'cloudflare-studio',
        provider: 'Cloudflare',
        service: 'supremeai-studio',
        deployedAt: '2026-11-29T11:32:00Z',
        status: 'live',
        commit: 'aaaaaaa111',
      },
    ],
    connections: [
      { id: 'supabase', label: 'Supabase', status: 'connected', detail: 'OK' },
      { id: 'infisical', label: 'Infisical', status: 'connected', detail: 'OK' },
      { id: 'github', label: 'GitHub', status: 'connected', detail: 'OK' },
      { id: 'cloudflare', label: 'Cloudflare', status: 'connected', detail: 'OK' },
      { id: 'render-api', label: 'Render API', status: 'connected', detail: 'OK' },
      { id: 'mcp-tower', label: 'MCP Tower', status: 'connected', detail: 'OK' },
    ],
    healthSnapshot: null,
    pendingHitlCount: 0,
    releaseGate: 'GO',
    incidents: [],
    teamData: null,
    sessionsData: null,
    packagesData: null,
    backupsData: {
      health: 'ok',
      schedule: '0 3 * * *',
      retentionDays: 30,
      encryption: 'AES-256',
      lastRun: null,
      lastSuccessAt: '2026-11-29T03:00:00Z',
      backups: [],
      workflowUrl: '',
    },
    alertsData: { channels: [], events: [] },
    platformConfig: {
      maintenanceMode: false,
      allowNewSignups: true,
      featureFlags: { graph: true },
    },
    lastRefreshedAt: Date.now(),
    dataSourceKind: 'live',
    ...overrides,
  };
}

describe('buildAdminGraphView (4-Level Swimlane Graph Engine)', () => {
  it('builds Level 1 with 8 master groups across 4 swimlanes and 12 healthy multi-color edges when healthy', () => {
    const view = buildAdminGraphView([], makeBaseInput());

    expect(view.level).toBe(1);
    expect(view.lanes).toHaveLength(4);
    expect(view.nodes).toHaveLength(8);
    expect(view.edges).toHaveLength(12);
    expect(view.stats.brokenEdges).toBe(0);

    // Multiple semantic edge kinds present
    const kinds = new Set(view.edges.map((e) => e.kind));
    expect(kinds.has('control')).toBe(true);
    expect(kinds.has('runtime')).toBe(true);
    expect(kinds.has('data')).toBe(true);
    expect(kinds.has('deploy')).toBe(true);
    expect(kinds.has('auth')).toBe(true);
    expect(kinds.has('secret')).toBe(true);
  });

  it('automatically turns affected connections RED (health=error) on real provider, DLQ, Supabase, SHA drift, and WAF failures', () => {
    const view = buildAdminGraphView(
      [],
      makeBaseInput({
        providers: [
          {
            id: 'openai',
            provider: 'openai',
            displayName: 'OpenAI',
            maskedKey: 'sk-***',
            status: 'unhealthy',
            latencyMs: 0,
            priority: 1,
            lastChecked: '2026-11-29T12:00:00Z',
            rateLimitTpm: '',
          },
        ],
        queueJobs: [
          {
            id: 'j-fail',
            taskType: 'sync-embeddings',
            queueName: 'dlq',
            status: 'dlq',
            attempts: 3,
            maxAttempts: 3,
            createdAt: '2026-11-29T12:00:00Z',
            errorDetails: 'Redis timeout',
          },
        ],
        connections: [
          { id: 'supabase', label: 'Supabase', status: 'error', detail: 'HTTP 503' },
          { id: 'infisical', label: 'Infisical', status: 'connected', detail: 'OK' },
          { id: 'github', label: 'GitHub', status: 'connected', detail: 'OK' },
          { id: 'cloudflare', label: 'Cloudflare', status: 'connected', detail: 'OK' },
          { id: 'render-api', label: 'Render API', status: 'connected', detail: 'OK' },
          { id: 'mcp-tower', label: 'MCP Tower', status: 'connected', detail: 'OK' },
        ],
        deployments: [
          {
            id: 'github-core',
            provider: 'GitHub',
            service: 'supremeai-core',
            deployedAt: '2026-11-29T11:30:00Z',
            status: 'success',
            commit: 'bbbbbbb222',
          },
          {
            id: 'render-api',
            provider: 'Render',
            service: 'supremeai-api',
            deployedAt: '2026-11-29T11:31:00Z',
            status: 'live',
            commit: 'aaaaaaa111',
          },
        ],
        securityEvents: [
          {
            id: 'sec-1',
            timestamp: '2026-11-29T12:00:00Z',
            severity: 'critical',
            category: 'SQLi Probe',
            sourceIp: '198.51.100.7',
            customerEmail: 'anon',
            description: 'Unblocked SQLi payload',
            blocked: false,
          },
        ],
      })
    );

    const edgeById = (id: string) => view.edges.find((e) => e.id === id);

    expect(edgeById('l1-control-ai')?.health).toBe('error');
    expect(edgeById('l1-control-ai')?.problemReason).toContain('OpenAI');

    expect(edgeById('l1-control-agents')?.health).toBe('error');
    expect(edgeById('l1-agents-data')?.health).toBe('error');

    expect(edgeById('l1-users-data')?.health).toBe('error');
    expect(edgeById('l1-control-data')?.health).toBe('error');

    expect(edgeById('l1-edge-deploy')?.health).toBe('error');
    expect(edgeById('l1-edge-deploy')?.metricText).toContain('SHA drift');

    expect(edgeById('l1-clients-security')?.health).toBe('error');
    expect(view.stats.brokenEdges).toBeGreaterThanOrEqual(7);
  });

  it('drills smoothly from Level 1 → Level 2 sub-groups → Level 3 concrete leaf entities', () => {
    const input = makeBaseInput({
      providers: [
        {
          id: 'openai',
          provider: 'openai',
          displayName: 'OpenAI',
          maskedKey: 'sk-***',
          status: 'unhealthy',
          latencyMs: 0,
          priority: 1,
          lastChecked: '2026-11-29T12:00:00Z',
          rateLimitTpm: '',
        },
      ],
    });

    // Level 2: AI Providers & Vault
    const l2 = buildAdminGraphView(['grp-ai-vault'], input);
    expect(l2.level).toBe(2);
    expect(l2.breadcrumbs.map((b) => b.label)).toEqual(['System Atlas', 'AI Providers & Vault']);
    expect(l2.nodes.some((n) => n.id === 'l2-provider-keys')).toBe(true);
    expect(l2.nodes.some((n) => n.id === 'l2-llm-routing')).toBe(true);
    expect(l2.nodes.some((n) => n.id === 'l2-infisical-vault')).toBe(true);
    expect(l2.nodes.some((n) => n.isExternalBridge)).toBe(true);
    expect(l2.edges.find((e) => e.id === 'l2-route-keys')?.health).toBe('error');

    // Level 3: Concrete Provider Key entities
    const l3 = buildAdminGraphView(['grp-ai-vault', 'l2-provider-keys'], input);
    expect(l3.level).toBe(3);
    expect(l3.breadcrumbs).toHaveLength(3);
    const leaf = l3.nodes.find((n) => n.id === 'leaf-prov-openai');
    expect(leaf).toBeTruthy();
    expect(leaf?.canDrillDown).toBe(false);
    expect(leaf?.status).toBe('error');
    expect(leaf?.logs.length).toBeGreaterThan(0);
    expect(l3.edges.find((e) => e.target === 'leaf-prov-openai')?.health).toBe('error');
  });

  it('renders an honest empty-state leaf node when a Level-3 collection has 0 live records', () => {
    const l3 = buildAdminGraphView(['grp-users', 'l2-customers'], makeBaseInput({ customers: [] }));
    expect(l3.level).toBe(3);
    const emptyNode = l3.nodes.find((n) => n.id === 'leaf-empty-l2-customers');
    expect(emptyNode).toBeTruthy();
    expect(emptyNode?.title).toContain('No live records');
  });

  it('includes expanded Level-2 modules (usage limits, unified logs, compute fleet, planetary topology) and drills into Level-3 quota/log leaves', () => {
    const input = makeBaseInput();

    // Control & Runtime has Planetary Topology & Tools
    const l2Control = buildAdminGraphView(['grp-control-runtime'], input);
    expect(l2Control.nodes.some((n) => n.id === 'l2-topology-map')).toBe(true);

    // Agents & Queue includes Compute & Browser Fleet
    const l2Agents = buildAdminGraphView(['grp-agents-queue'], input);
    expect(l2Agents.nodes.some((n) => n.id === 'l2-compute-fleet')).toBe(true);

    // AI Providers & Vault includes Usage Limits & FinOps and drills into customer quota leaves
    const l2Ai = buildAdminGraphView(['grp-ai-vault'], input);
    expect(l2Ai.nodes.some((n) => n.id === 'l2-usage-limits')).toBe(true);
    const l3Quota = buildAdminGraphView(['grp-ai-vault', 'l2-usage-limits'], input);
    expect(l3Quota.level).toBe(3);
    const quotaLeaf = l3Quota.nodes.find((n) => n.id === 'leaf-cust-c1');
    expect(quotaLeaf).toBeTruthy();
    expect(quotaLeaf?.legacyTabId).toBe('usage-limits');
    expect(quotaLeaf?.statusText).toContain('Quota');

    // Data, Schema & Ops includes Unified Live Logs and drills into live error log leaves
    const l2Data = buildAdminGraphView(['grp-data-ops'], input);
    expect(l2Data.nodes.some((n) => n.id === 'l2-unified-logs')).toBe(true);
    const l3Logs = buildAdminGraphView(['grp-data-ops', 'l2-unified-logs'], input);
    expect(l3Logs.level).toBe(3);
    expect(l3Logs.nodes.some((n) => n.id === 'leaf-log-log-1')).toBe(true);
    expect(l3Logs.nodes.find((n) => n.id === 'leaf-log-log-1')?.status).toBe('error');
  });
});

// বাংলা মন্তব্য: extraction-এর আগে সব reachable drill-path-এর output একসঙ্গে ধরা; পরে update নয়।
describe('pre-extraction graph contracts', () => {
  it.each(['live', 'empty', 'degraded', 'missing-probes'] as const)(
    '%s preserves every reachable view and does not mutate its input',
    (scenario) => {
      const input = makeBaseInput();
      input.lastRefreshedAt = 1_797_000_000_000;
      input.summary.lastRefreshedAt = input.lastRefreshedAt;
      if (scenario === 'empty') {
        Object.assign(input, {
          unifiedLogs: [],
          mcpServices: [],
          customers: [],
          gatewayRoutes: [],
          swarmWorkers: [],
          queueJobs: [],
          securityEvents: [],
          blockedIps: [],
          auditRecords: [],
          schemaTables: [],
          providers: [],
          deployments: [],
          incidents: [],
          connections: [],
        });
      }
      if (scenario === 'degraded') {
        input.providers = input.providers.map((provider) => ({ ...provider, status: 'unhealthy' }));
        input.connections = input.connections?.map((connection) => ({
          ...connection,
          status: 'error',
        }));
        input.deployments = input.deployments.map((deployment) => ({
          ...deployment,
          status: 'failure',
        }));
      }
      if (scenario === 'missing-probes') input.connections = undefined;
      const before = JSON.stringify(input);
      const root = buildAdminGraphView([], input);
      const views = [root];
      for (const group of root.nodes) {
        const level2 = buildAdminGraphView([group.id], input);
        views.push(level2);
        for (const node of level2.nodes.filter(
          (item) => !item.isExternalBridge && item.canDrillDown
        )) {
          views.push(buildAdminGraphView([group.id, node.id], input));
        }
      }
      views.push(buildAdminGraphView(['missing-group'], input));
      views.push(buildAdminGraphView([root.nodes[0].id, 'missing-subgroup'], input));
      expect(JSON.stringify(input)).toBe(before);
      expect({
        views: views.length,
        digest: createHash('sha256').update(JSON.stringify(views)).digest('hex'),
      }).toMatchSnapshot();
    }
  );
});

// বাংলা মন্তব্য: নতুন shared boundary-র edge cases; একই implementation সব level ব্যবহার করে।
describe('shared graph helpers', () => {
  it('keeps severity precedence, labels and unverified connection semantics', () => {
    expect(worstNodeStatus(['unknown', 'healthy', 'warning', 'error'])).toBe('error');
    expect(worstNodeStatus(['healthy', 'warning'])).toBe('warning');
    expect(worstNodeStatus(['unknown', 'healthy'])).toBe('healthy');
    expect(worstNodeStatus([])).toBe('unknown');
    expect(
      ['error', 'warning', 'healthy', 'unknown'].map((status) =>
        normalizeStatusText(status as Parameters<typeof normalizeStatusText>[0])
      )
    ).toEqual(['Critical', 'Degraded', 'Healthy', 'Unverified']);
    expect(connStatusToNode(undefined)).toBe('unknown');
    expect(connStatusToNode({ status: 'missing' })).toBe('warning');
    expect(connStatusToNode({ status: 'connected' })).toBe('healthy');
    expect(connStatusToNode({ status: 'error' })).toBe('error');
  });
  it('averages only finite positive latency samples with the original rounding', () => {
    expect(avgLatency([null, undefined, NaN, Infinity, -10, 0])).toBeNull();
    expect(avgLatency([100, 101, 102, null, 0])).toBe(101);
    expect(avgLatency([100, 101])).toBe(101);
  });
  it('maps and filters logs case-insensitively without leaking unrelated fallback logs', () => {
    const input = makeBaseInput();
    const before = JSON.stringify(input.unifiedLogs);
    expect(filterLogsByKeywords(input.unifiedLogs, ['SUPABASE'], 1).map((log) => log.id)).toEqual([
      'log-2',
    ]);
    expect(filterLogsByKeywords(input.unifiedLogs, ['missing'])).toEqual([]);
    expect(filterLogsByKeywords(input.unifiedLogs, ['supabase'], 0)).toEqual([]);
    expect(
      mapAdminLog({ ...input.unifiedLogs[0], ts: 0, level: 'warn', provider: '' })
    ).toMatchObject({
      timestamp: 'live',
      level: 'warning',
      source: input.unifiedLogs[0].source,
    });
    expect(JSON.stringify(input.unifiedLogs)).toBe(before);
  });
  it('resolves case-insensitive probes and leaves absent probes unknown', () => {
    const input = makeBaseInput();
    input.connections = input.connections?.map((connection) => ({
      ...connection,
      id: connection.id.toUpperCase(),
    }));
    expect(resolveConnectionProbes(input).connSupabase?.id).toBe('SUPABASE');
    input.connections = undefined;
    expect(
      Object.values(resolveConnectionProbes(input)).every((connection) => connection === undefined)
    ).toBe(true);
  });
  it('excludes external bridge nodes from totals but retains edge health counts', () => {
    const view = buildAdminGraphView([], makeBaseInput());
    const extra = {
      ...view.nodes[0],
      id: 'external',
      isExternalBridge: true,
      status: 'error' as const,
    };
    const stats = computeStats(
      [...view.nodes, extra],
      [
        { ...view.edges[0], health: 'error' },
        { ...view.edges[1], health: 'warning' },
      ]
    );
    expect(stats.totalNodes).toBe(view.nodes.length);
    expect(stats.errorNodes).toBe(view.stats.errorNodes);
    expect(stats.brokenEdges).toBe(1);
    expect(stats.warningEdges).toBe(1);
  });
  it('keeps overview cardinality and bounded work for a large live collection', () => {
    const input = makeBaseInput();
    input.mcpServices = Array.from({ length: 5000 }, (_, index) => ({
      ...input.mcpServices[0],
      id: `mcp-${index}`,
    }));
    input.customers = Array.from({ length: 5000 }, (_, index) => ({
      ...input.customers[0],
      id: `customer-${index}`,
    }));
    const started = performance.now();
    for (let index = 0; index < 5; index++) {
      const view = buildAdminGraphView([], input);
      expect(view.nodes).toHaveLength(8);
      expect(view.edges).toHaveLength(12);
    }
    // বাংলা মন্তব্য: এটি generous runaway-work smoke, microbenchmark বা production SLO নয়।
    expect(performance.now() - started).toBeLessThan(5000);
    expect(input.mcpServices).toHaveLength(5000);
  });
});

// বাংলা মন্তব্য: parent resolver injection-এর contract; root module-এ reverse import দরকার নেই।
describe('extracted leaf view', () => {
  it('resolves the parent once with the original input and preserves fallback identity', () => {
    const input = makeBaseInput();
    const parent = buildAdminGraphView(['grp-users'], input);
    const resolveParent = vi.fn(() => parent);
    expect(buildLevel3View('grp-users', 'missing', input, resolveParent)).toBe(parent);
    expect(resolveParent).toHaveBeenCalledExactlyOnceWith('grp-users', input);
  });
  it('matches public dispatch and keeps parent/input immutable for concrete entities', () => {
    const input = makeBaseInput();
    const parent = buildAdminGraphView(['grp-users'], input);
    const before = JSON.stringify({ parent, input });
    const resolveParent = vi.fn(() => parent);
    const view = buildLevel3View('grp-users', 'l2-customers', input, resolveParent);
    expect(view).toEqual(buildAdminGraphView(['grp-users', 'l2-customers'], input));
    expect(resolveParent).toHaveBeenCalledExactlyOnceWith('grp-users', input);
    expect(JSON.stringify({ parent, input })).toBe(before);
  });
  it('retains bounded leaf output for a large collection and keeps the module under 1000 lines', () => {
    const input = makeBaseInput();
    input.customers = Array.from({ length: 5000 }, (_, index) => ({
      ...input.customers[0],
      id: `large-${index}`,
    }));
    const view = buildAdminGraphView(['grp-users', 'l2-customers'], input);
    expect(view.level).toBe(3);
    expect(view.nodes.length).toBeLessThanOrEqual(25);
    expect(input.customers).toHaveLength(5000);
    const source = readFileSync('src/components/admin/graph/graphModel/leaves.ts', 'utf8');
    expect(source.trim().split('\n').length).toBeLessThanOrEqual(1000);
  });
});
