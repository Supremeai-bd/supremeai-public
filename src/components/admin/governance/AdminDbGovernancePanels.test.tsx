import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiDecisionsAndEvolutionPanel } from './AiDecisionsAndEvolutionPanel';
import { AgentLeasesAndSlotsPanel } from './AgentLeasesAndSlotsPanel';
import { McpTenantsQuotasPanel } from './McpTenantsQuotasPanel';
import { DbFeatureFlagsRolloutCard } from './DbFeatureFlagsRolloutCard';
import { RuntimeGuardrailsPanel } from './RuntimeGuardrailsPanel';
import { CrawlDomainPolicyCard } from './CrawlDomainPolicyCard';
import { adminDbGovernanceService } from '../../../services/adminDbGovernanceService';

vi.mock('../../../utils/adminGuard', () => ({
  guardAdminAction: (opts: { run: () => Promise<void> }) => {
    void opts.run();
  },
  adminWriteErrorMessage: (_err: unknown, fallback: string) => fallback,
}));

describe('Admin Live Supabase Governance Sub-Panels', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders AI decision candidates and promotes a candidate via adminDbGovernanceService', async () => {
    vi.spyOn(adminDbGovernanceService, 'fetchDecisions').mockResolvedValue({
      success: true,
      storage: 'supabase',
      candidates: [
        {
          id: 101,
          agent: 'arena-agent',
          repo: 'Supremeai-bd/supremeai-public',
          source_kind: 'public_repo',
          source_number: 245,
          commit_sha: '0dae167',
          task_type: 'security',
          task_ref: null,
          decision: 'Enforce HMAC step-up verification',
          reason: 'Prevents forged client approval tokens',
          record_json: null,
          status: 'pending_verification',
          created_at: new Date().toISOString(),
          record_sha256: 'sha256_101',
          ai_verdict: null,
          ai_reviewed_by: null,
        },
      ],
      verifiedMemories: [],
    });
    const promoteSpy = vi
      .spyOn(adminDbGovernanceService, 'promoteDecisionCandidate')
      .mockResolvedValue({
        success: true,
        storage: 'supabase',
        result: { candidate_id: 101, memory_id: 34, status: 'promoted' },
      });

    render(<AiDecisionsAndEvolutionPanel mode="decisions" />);

    expect(await screen.findByText('Enforce HMAC step-up verification')).toBeTruthy();
    fireEvent.click(screen.getByTestId('promote-candidate-101'));

    await waitFor(() => {
      expect(promoteSpy).toHaveBeenCalledWith(101, 'security');
    });
  });

  it('renders Evolution & Storage overview and triggers storage prune', async () => {
    vi.spyOn(adminDbGovernanceService, 'fetchEvolutionAndStorage').mockResolvedValue({
      success: true,
      storage: 'supabase',
      overview: {
        total_db_bytes: 47_000_000,
        total_db_pretty: '45 MB',
        evolution_logs_count: 48057,
        pending_proposals_count: 158,
        pending_decisions_count: 10,
        verified_memories_count: 33,
        tables: [{ table_name: 'evolution_logs', bytes: 19_000_000, pretty_size: '19 MB' }],
        cron_jobs: [
          {
            jobid: 1,
            jobname: 'evolution_logs_retention_7d',
            schedule: '17 3 * * *',
            command: 'SELECT public.prune_evolution_logs(7);',
            active: true,
          },
        ],
      },
      proposals: [
        {
          id: 7,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          proposal_type: 'PROMPT_TUNING',
          target: 'router',
          reason: 'Reduce token overhead',
          expected_benefit: 'Lower p95 latency',
          risk: 'Low',
          status: 'PROPOSED',
          proposal: null,
          rollback_target: null,
          created_by: 'learning_loop',
          reviewed_by: null,
        },
      ],
    });
    const pruneSpy = vi.spyOn(adminDbGovernanceService, 'pruneStorage').mockResolvedValue({
      success: true,
      storage: 'supabase',
      target: 'evolution_logs',
      retentionDays: 7,
      deletedCount: 500,
    });

    render(<AiDecisionsAndEvolutionPanel mode="evolution" />);

    expect(await screen.findByText('45 MB')).toBeTruthy();
    expect(screen.getByText('evolution_logs_retention_7d')).toBeTruthy();
    fireEvent.click(screen.getByTestId('prune-evolution-logs-btn'));

    await waitFor(() => {
      expect(pruneSpy).toHaveBeenCalledWith('evolution_logs', 7);
    });
  });

  it('renders stuck agent leases, MCP tenants, feature flags, guardrails, and crawl policies', async () => {
    vi.spyOn(adminDbGovernanceService, 'fetchSlots').mockResolvedValue({
      success: true,
      storage: 'supabase',
      agentLeases: [
        {
          slot_id: 'slot-alpha',
          agent_name: 'claude-worker',
          role: 'builder',
          lane: 'backend',
          issue_number: 412,
          branch_name: 'fix/412',
          heartbeat_at: null,
          expires_at: null,
          state: 'leased',
          source: 'ci',
          updated_at: null,
        },
      ],
      clientSlots: [],
    });
    const releaseSpy = vi
      .spyOn(adminDbGovernanceService, 'forceReleaseAgentLease')
      .mockResolvedValue({ success: true, storage: 'supabase', releasedCount: 1 });

    vi.spyOn(adminDbGovernanceService, 'fetchTenants').mockResolvedValue({
      success: true,
      storage: 'supabase',
      tenants: [
        {
          id: 'tenant_default',
          name: 'Default Workspace',
          owner_email: null,
          type: 'organization',
          status: 'active',
          plan: 'enterprise',
          max_clients: 25,
          max_tools_per_min: 120,
          max_token_days: 30,
          allowed_categories: ['core', 'github'],
          updated_at: null,
        },
      ],
      limits: [],
    });

    vi.spyOn(adminDbGovernanceService, 'fetchFeatureFlags').mockResolvedValue({
      success: true,
      storage: 'supabase',
      flags: [
        {
          feature_name: 'admin_live_mesh',
          enabled: true,
          rollout_percentage: 50,
          allowed_users: [],
          description: 'Canary mesh',
        },
      ],
    });

    vi.spyOn(adminDbGovernanceService, 'fetchGuardrails').mockResolvedValue({
      success: true,
      storage: 'supabase',
      guardrails: [],
    });

    vi.spyOn(adminDbGovernanceService, 'fetchCrawlPolicies').mockResolvedValue({
      success: true,
      storage: 'supabase',
      policies: [
        {
          id: 'default',
          tenant_id: 'tenant_default',
          name: 'Default Policy',
          is_active: true,
          allowed_domains: ['supabase.com'],
          blocked_domains: ['127.0.0.1'],
          max_depth: 2,
          max_results: 10,
          request_timeout_seconds: 12,
          default_rate_limit_per_min: 30,
          cache_ttl_hours: 24,
          updated_at: null,
        },
      ],
    });

    render(
      <div>
        <AgentLeasesAndSlotsPanel />
        <McpTenantsQuotasPanel />
        <DbFeatureFlagsRolloutCard />
        <RuntimeGuardrailsPanel />
        <CrawlDomainPolicyCard />
      </div>
    );

    expect(await screen.findByText('slot-alpha')).toBeTruthy();
    expect(await screen.findByText('Default Workspace')).toBeTruthy();
    expect(await screen.findByText('admin_live_mesh')).toBeTruthy();

    fireEvent.click(screen.getByTestId('force-release-lease-slot-alpha'));
    await waitFor(() => {
      expect(releaseSpy).toHaveBeenCalledWith('slot-alpha');
    });
  });
});
