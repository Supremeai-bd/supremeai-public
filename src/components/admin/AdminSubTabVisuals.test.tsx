// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { AdminSectionTabs } from './AdminSectionTabs';
import { AdminCustomersView } from './AdminCustomersView';
import { AdminLogsView } from './AdminLogsView';
import { AdminSecurityView } from './AdminSecurityView';
import { AdminAgentSwarmView } from './AdminAgentSwarmView';
import { AdminLlmGatewayView } from './AdminLlmGatewayView';
import { AdminSchemaParityView } from './AdminSchemaParityView';
import { consumeAdminSubView, requestAdminSubView } from '../../config/adminSections';
import type {
  CustomerRecord,
  LlmGatewayRoute,
  ModelDetail,
  SchemaParityTable,
  SecurityEventLog,
  SwarmWorker,
} from '../../types';

// বাংলা মন্তব্য: AdminSectionTabs-এর All Tabs Map এবং ৬টি মূল সাব-ট্যাবের ইন্টারেক্টিভ Recharts ভিজুয়ালাইজেশন যাচাই।

vi.mock('../../hooks/useAdminHealthSummary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useAdminHealthSummary')>();
  return {
    ...actual,
    useAdminAutoRefresh: () => {},
  };
});

vi.mock('../../services/adminService', () => ({
  adminService: {
    fetchInfisicalVaultKeys: vi.fn().mockResolvedValue({ totalKeys: 4, healthyCount: 4 }),
    syncSchemaParity: vi.fn().mockResolvedValue({ tables: [] }),
  },
}));

vi.mock('../../services/apiKeyService', () => ({
  apiKeyService: {
    fetchGatewayProviderLatencies: vi.fn().mockResolvedValue({ list: [] }),
  },
}));

vi.mock('./ModelRouterOverrideCard', () => ({
  ModelRouterOverrideCard: () => <div data-testid="mock-router-override" />,
}));

vi.mock('../ModelMatrix', () => ({
  ModelMatrix: () => <div data-testid="mock-model-matrix">Model Matrix Loaded</div>,
}));

const MOCK_MODEL: ModelDetail = {
  id: 'gemini-2.5-flash',
  name: 'Gemini 2.5 Flash',
  provider: 'Google',
  tier: 'Standard',
  contextWindow: '1M',
  description: 'Fast model',
  latency: 'Low',
  badge: 'Live',
};

describe('Admin 3-level hierarchy & interactive sub-tab charts', () => {
  afterEach(() => {
    cleanup();
    consumeAdminSubView('llm-gateway');
    consumeAdminSubView('system-audit');
    consumeAdminSubView('mcp-tower');
    consumeAdminSubView('provider-keys');
  });

  it('opens the 5-group All Tabs Map and jumps directly into Level-2 routes and Level-3 sub-views (including MCP Model Registry)', () => {
    const onSelectTab = vi.fn();
    render(<AdminSectionTabs activeTab="admin-overview" onSelectTab={onSelectTab} />);

    fireEvent.click(screen.getByTestId('admin-all-tabs-map-btn'));
    const map = screen.getByTestId('admin-all-tabs-map');
    expect(map.textContent).toContain('Infrastructure & Runtime');
    expect(map.textContent).toContain('People & Business');
    expect(map.textContent).toContain('AI & Agent Operations');
    expect(map.textContent).toContain('Security & Governance');
    expect(map.textContent).toContain('Platform & Delivery');
    expect(screen.getByTestId('map-subview-llm-gateway-matrix')).toBeTruthy();
    expect(screen.getByTestId('map-subview-system-audit-tower-audit')).toBeTruthy();
    expect(screen.getByTestId('map-subview-mcp-tower-tools')).toBeTruthy();
    expect(screen.getByTestId('map-subview-mcp-tower-models')).toBeTruthy();
    expect(screen.getByTestId('map-subview-provider-keys-infisical')).toBeTruthy();

    fireEvent.click(screen.getByTestId('map-subview-llm-gateway-matrix'));
    expect(onSelectTab).toHaveBeenCalledWith('llm-gateway');
    expect(consumeAdminSubView('llm-gateway')).toBe('matrix');

    fireEvent.click(screen.getByTestId('admin-all-tabs-map-btn'));
    fireEvent.click(screen.getByTestId('map-subview-mcp-tower-models'));
    expect(onSelectTab).toHaveBeenCalledWith('mcp-tower');
    expect(consumeAdminSubView('mcp-tower')).toBe('models');
  });

  it('filters AdminCustomersView rows when clicking tier chart controls', () => {
    const customers: CustomerRecord[] = [
      {
        id: 'c1',
        name: 'Ayesha Rahman',
        email: 'ayesha@example.com',
        tier: 'Pro',
        status: 'active',
        mrr: 49,
        tokensUsed: 120000,
        tokenLimit: 1000000,
        connectedRepos: 2,
        joinedDate: '2026-01-01',
        lastActive: '1m ago',
        region: 'Asia/Dhaka',
      },
      {
        id: 'c2',
        name: 'Tanvir Hasan',
        email: 'tanvir@example.com',
        tier: 'Enterprise',
        status: 'past_due',
        mrr: 299,
        tokensUsed: 500000,
        tokenLimit: 5000000,
        connectedRepos: 8,
        joinedDate: '2026-01-05',
        lastActive: '5m ago',
        region: 'US/East',
      },
    ];

    render(
      <AdminCustomersView
        customers={customers}
        onAddCustomer={vi.fn()}
        onUpdateCustomer={vi.fn()}
        onDeleteCustomer={vi.fn()}
      />
    );

    expect(screen.getByTestId('customers-visual-charts')).toBeTruthy();
    expect(screen.getByText('Ayesha Rahman')).toBeTruthy();
    expect(screen.getByText('Tanvir Hasan')).toBeTruthy();

    fireEvent.click(screen.getByTestId('customers-chart-tier-Enterprise'));
    expect(screen.queryByText('Ayesha Rahman')).toBeNull();
    expect(screen.getByText('Tanvir Hasan')).toBeTruthy();

    // Clicking again resets tier filter
    fireEvent.click(screen.getByTestId('customers-chart-tier-Enterprise'));
    expect(screen.getByText('Ayesha Rahman')).toBeTruthy();
  });

  it('filters AdminSecurityView incidents when clicking a severity tier', () => {
    const events: SecurityEventLog[] = [
      {
        id: 'sec-1',
        timestamp: '10:00:00',
        severity: 'critical',
        category: 'prompt_injection',
        sourceIp: '203.0.113.10',
        customerEmail: 'a@example.com',
        description: 'Blocked jailbreak payload',
        blocked: true,
      },
      {
        id: 'sec-2',
        timestamp: '10:05:00',
        severity: 'low',
        category: 'rate_limit',
        sourceIp: '198.51.100.4',
        customerEmail: 'b@example.com',
        description: 'Minor burst rate warning',
        blocked: false,
      },
    ];

    render(
      <AdminSecurityView
        securityEvents={events}
        blockedIps={[]}
        onAddBlockedIp={vi.fn()}
        onRemoveBlockedIp={vi.fn()}
      />
    );

    expect(screen.getByTestId('security-visual-chart')).toBeTruthy();
    expect(screen.getByText('Blocked jailbreak payload')).toBeTruthy();
    expect(screen.getByText('Minor burst rate warning')).toBeTruthy();

    fireEvent.click(screen.getByTestId('security-chart-sev-critical'));
    expect(screen.getByText('Blocked jailbreak payload')).toBeTruthy();
    expect(screen.queryByText('Minor burst rate warning')).toBeNull();
  });

  it('switches telemetry metric and selects worker from AdminAgentSwarmView chart', () => {
    const workers: SwarmWorker[] = [
      {
        id: 'w1',
        name: 'Solver Alpha',
        type: 'solver',
        status: 'active',
        concurrency: 2,
        currentTask: 'Fixing CI tests',
        processedCount: 42,
        successRate: 98,
        cpuPercent: 34,
        memoryMb: 512,
        uptime: '4h',
        logs: ['[w1] alpha log line'],
      },
      {
        id: 'w2',
        name: 'Verifier Beta',
        type: 'verifier',
        status: 'paused',
        concurrency: 1,
        currentTask: 'Idle',
        processedCount: 15,
        successRate: 92,
        cpuPercent: 12,
        memoryMb: 256,
        uptime: '2h',
        logs: ['[w2] beta log line'],
      },
    ];

    render(
      <AdminAgentSwarmView
        workers={workers}
        onToggleWorkerStatus={vi.fn()}
        onScaleConcurrency={vi.fn()}
      />
    );

    expect(screen.getByTestId('swarm-visual-chart')).toBeTruthy();
    fireEvent.click(screen.getByTestId('swarm-metric-cpu'));
    expect(screen.getByTestId('swarm-metric-cpu').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByTestId('swarm-chart-worker-w2'));
    expect(screen.getByText('[w2] beta log line')).toBeTruthy();
  });

  it('honors pending Level-3 subview and filters routes in AdminLlmGatewayView', () => {
    const routes: LlmGatewayRoute[] = [
      {
        id: 'r1',
        modelId: 'gemini-2.5-flash',
        displayName: 'Gemini Flash',
        primaryProvider: 'Google',
        fallbackProvider: 'OpenRouter',
        autoFailoverActive: true,
        requestsPerMin: 120,
        currentLatencyMs: 240,
        errorRatePercent: 0.2,
        costPer1MIn: 0.1,
        costPer1MOut: 0.4,
        customerPricePer1M: 1.0,
      },
      {
        id: 'r2',
        modelId: 'claude-3-7',
        displayName: 'Claude Sonnet',
        primaryProvider: 'Anthropic',
        fallbackProvider: 'OpenRouter',
        autoFailoverActive: false,
        requestsPerMin: 60,
        currentLatencyMs: 520,
        errorRatePercent: 0.5,
        costPer1MIn: 3.0,
        costPer1MOut: 15.0,
        customerPricePer1M: 20.0,
      },
    ];

    // 1) Route filtering on default 'routes' subview
    const { unmount } = render(
      <AdminLlmGatewayView
        routes={routes}
        onToggleFailover={vi.fn()}
        onUpdatePrice={vi.fn()}
        activeModel={MOCK_MODEL}
        onSelectModel={vi.fn()}
        onNavigateToChat={vi.fn()}
      />
    );
    expect(screen.getByTestId('gateway-visual-charts')).toBeTruthy();
    fireEvent.click(screen.getByTestId('gateway-chart-route-r1'));
    expect(screen.getByText('ID: gemini-2.5-flash')).toBeTruthy();
    expect(screen.queryByText('ID: claude-3-7')).toBeNull();
    unmount();

    // 2) Direct jump into 'matrix' sub-sub-tab
    requestAdminSubView('llm-gateway', 'matrix');
    render(
      <AdminLlmGatewayView
        routes={routes}
        onToggleFailover={vi.fn()}
        onUpdatePrice={vi.fn()}
        activeModel={MOCK_MODEL}
        onSelectModel={vi.fn()}
        onNavigateToChat={vi.fn()}
      />
    );
    expect(screen.getByTestId('mock-model-matrix')).toBeTruthy();
  });

  it('renders column parity chart and selects table in AdminSchemaParityView', () => {
    const tables: SchemaParityTable[] = [
      {
        tableName: 'users',
        localColumns: 12,
        stagingColumns: 12,
        prodColumns: 12,
        rlsEnabled: true,
        driftDetected: false,
        lastMigrated: '2026-11-20',
      },
      {
        tableName: 'audit_logs',
        localColumns: 9,
        stagingColumns: 9,
        prodColumns: 8,
        rlsEnabled: true,
        driftDetected: true,
        lastMigrated: '2026-11-27',
        driftSummary: 'Missing metadata column in prod',
      },
    ];

    render(<AdminSchemaParityView tables={tables} />);
    expect(screen.getByTestId('schema-visual-chart')).toBeTruthy();

    fireEvent.click(screen.getByTestId('schema-chart-table-audit_logs'));
    expect(screen.getByTestId('schema-chart-table-audit_logs').getAttribute('aria-pressed')).toBe(
      'true'
    );
  });

  it('renders severity and source charts in AdminLogsView and toggles filters on click', () => {
    render(<AdminLogsView onNavigateTab={vi.fn()} />);
    expect(screen.getByTestId('logs-visual-charts')).toBeTruthy();

    const errBtn = screen.getByTestId('logs-chart-level-error');
    expect(errBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(errBtn);
    expect(errBtn.getAttribute('aria-pressed')).toBe('true');

    const srcBtn = screen.getByTestId('logs-chart-source-security');
    fireEvent.click(srcBtn);
    expect(srcBtn.getAttribute('aria-pressed')).toBe('true');
  });
});
