import { describe, expect, it } from 'vitest';
import { ADMIN_SECTIONS } from '../config/adminSections';
import { buildAdminHealthSummary } from './adminHealthSummary';
import { buildAdminVisualMap } from './adminVisualMetrics';

describe('buildAdminVisualMap', () => {
  it('produces visual payloads for all 8 non-overview sections and every sub-tab', () => {
    const summary = buildAdminHealthSummary({
      customers: [
        {
          id: 'c1',
          name: 'Ada',
          email: 'ada@example.com',
          tier: 'Pro',
          status: 'active',
          mrr: 49,
          tokensUsed: 5000,
          tokenLimit: 10000,
          connectedRepos: 1,
          region: 'US',
          joinedDate: new Date().toISOString(),
          lastActive: new Date().toISOString(),
        },
      ],
      mcpServices: [],
      healthSnapshot: null,
      deployments: [
        {
          id: 'd1',
          provider: 'Render',
          service: 'api',
          deployedAt: null,
          status: 'live',
          commit: 'abc1234',
        },
      ],
      providers: [
        {
          id: 'p1',
          provider: 'openai',
          displayName: 'OpenAI',
          maskedKey: 'sk-***',
          status: 'healthy',
          latencyMs: 140,
          priority: 1,
          lastChecked: new Date().toISOString(),
          rateLimitTpm: '60k',
        },
      ],
      jobs: [],
      workers: [],
      securityEvents: [],
      pendingHitlCount: 0,
      releaseGate: 'GO',
      schemaTables: [],
      maintenanceMode: false,
      allowNewSignups: true,
    });

    const map = buildAdminVisualMap({
      summary,
      customers: [
        {
          id: 'c1',
          name: 'Ada',
          email: 'ada@example.com',
          tier: 'Pro',
          status: 'active',
          mrr: 49,
          tokensUsed: 5000,
          tokenLimit: 10000,
          connectedRepos: 1,
          region: 'US',
          joinedDate: new Date().toISOString(),
          lastActive: new Date().toISOString(),
        },
      ],
      mcpServices: [],
      gatewayRoutes: [],
      swarmWorkers: [],
      queueJobs: [],
      securityEvents: [],
      blockedIpsCount: 0,
      auditRecords: [],
      schemaTables: [],
      healthSnapshot: null,
      pendingHitlCount: 0,
      releaseGate: 'GO',
      providers: [
        {
          id: 'p1',
          provider: 'openai',
          displayName: 'OpenAI',
          maskedKey: 'sk-***',
          status: 'healthy',
          latencyMs: 140,
          priority: 1,
          lastChecked: new Date().toISOString(),
          rateLimitTpm: '60k',
        },
      ],
      deployments: [
        {
          id: 'd1',
          provider: 'Render',
          service: 'api',
          deployedAt: null,
          status: 'live',
          commit: 'abc1234',
        },
      ],
      connections: null,
      logs: [],
      maintenanceMode: false,
      allowNewSignups: true,
      enabledFeatureCount: 5,
      totalFeatureCount: 6,
    });

    const nonOverview = ADMIN_SECTIONS.filter((s) => s.id !== 'overview');
    expect(Object.keys(map).sort()).toEqual(nonOverview.map((s) => s.id).sort());

    for (const section of nonOverview) {
      if (section.id === 'overview') continue;
      const payload = map[section.id];
      expect(payload.subTabs.map((t) => t.tabId)).toEqual(section.tabs.map((t) => t.id));
    }

    expect(map.users.secondaryMetric?.value).toBe('$49');
    expect(map.ai.primaryMetric.value).toBe('1/1');
    expect(map.deploy.primaryMetric.value).toBe('GO');
  });
});
