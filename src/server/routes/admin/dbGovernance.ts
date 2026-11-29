import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { supabaseRestRequest } from '../../supabaseRest';
import type {
  AgentLeaseItem,
  AiDecisionCandidateItem,
  AiVerifiedMemoryItem,
  ClientSlotItem,
  CommunityContributedKeyItem,
  CrawlPolicyItem,
  DbFeatureFlagItem,
  DbGuardrailItem,
  ImprovementProposalItem,
  McpTenantItem,
  PgCronJobItem,
  StorageAndCronOverview,
  SystemAutoIncidentItem,
  TenantLimitItem,
  UserBonusQuotaItem,
  UserPasskeyAdminItem,
} from '../../../types/adminDbGovernance';

export interface AdminDbGovernanceContext {
  resolveAuditActor: (req?: Request, explicitActor?: unknown) => string;
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: Request
  ) => unknown;
}

const SAFE_ID_RE = /^[A-Za-z0-9._:@-]{1,128}$/;

function isSafeId(val: unknown): val is string {
  return typeof val === 'string' && SAFE_ID_RE.test(val.trim());
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeStringArray(val: unknown, maxItems = 50, maxLen = 120): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => String(item || '').trim())
    .filter((s) => s.length > 0 && s.length <= maxLen)
    .slice(0, maxItems);
}

/**
 * বাংলা মন্তব্য: লাইভ Supabase গভর্ন্যান্স কন্ট্রোল রুটসমূহ —
 * ১. AI Decision Candidates ও Verified Memories (Rule 13/14 Promote/Reject/Revoke)
 * ২. Self-Evolution Proposals, Storage Bloat ও pg_cron Retention Control
 * ৩. Agent Slot Leases ও External Client Slots (Lease Gate Release / Suspend / Rotate)
 * ৪. Persistent Feature Flags (Rollout %), Runtime Guardrails, Crawl Policies,
 *    MCP Tenants/Quotas, Community Contributed Keys ও WebAuthn Passkey Revocation।
 */
export function registerAdminDbGovernanceRoutes(
  app: Express,
  ctx: AdminDbGovernanceContext
): void {
  // --- Local fallback stores (used only when SUPABASE_SERVICE_ROLE_KEY is unconfigured in dev/tests) ---
  const memCandidates: AiDecisionCandidateItem[] = [
    {
      id: 1,
      repo: 'Supremeai-bd/supremeai-public',
      source_kind: 'public_repo',
      source_number: 245,
      commit_sha: '0dae167',
      agent: 'supremeai-kilo',
      task_type: 'decision',
      task_ref: 'public:knowledge-share/verify-before-completion.json',
      decision: 'Verify tests, lint, and typecheck before claiming completion',
      reason: 'Prevents false-positive completion claims without test evidence.',
      record_json: {
        reasoning_pattern: {
          task_family: 'decision',
          steps: ['Run lint and typecheck', 'Execute targeted and full unit tests'],
        },
      },
      status: 'pending_verification',
      created_at: new Date().toISOString(),
      record_sha256: 'sha256_fallback_seed_001',
      ai_verdict: null,
      ai_reviewed_by: null,
    },
  ];
  let memVerified: AiVerifiedMemoryItem[] = [];
  let memProposals: ImprovementProposalItem[] = [
    {
      id: 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      proposal_type: 'error_pattern',
      target: 'error_hash:fallback_01',
      reason: 'Repeated upstream timeout observed within 1h window',
      expected_benefit: 'Investigate retry backoff & fallback route',
      risk: 'Requires admin review before applying behavior change',
      status: 'PROPOSED',
      proposal: null,
      rollback_target: null,
      created_by: 'learning_loop_agent',
      reviewed_by: null,
    },
  ];
  const memCronJobs: PgCronJobItem[] = [
    {
      jobid: 1,
      jobname: 'evolution_logs_retention_7d',
      schedule: '17 3 * * *',
      active: true,
      command: "delete from public.evolution_logs where created_at < now() - interval '7 days'",
    },
    {
      jobid: 2,
      jobname: 'auth_sessions_prune_daily',
      schedule: '41 3 * * *',
      active: true,
      command: 'SELECT public.prune_stale_auth_sessions()',
    },
    {
      jobid: 3,
      jobname: 'alert_events_retention_90d',
      schedule: '23 4 * * *',
      active: true,
      command: "DELETE FROM public.alert_events WHERE created_at < now() - interval '90 days'",
    },
  ];
  let memAgentLeases: AgentLeaseItem[] = [];
  const memClientSlots: ClientSlotItem[] = [];
  const memTenants: McpTenantItem[] = [
    {
      id: 'tenant_default',
      name: 'Default Tenant',
      owner_email: null,
      type: 'organization',
      status: 'active',
      plan: 'free',
      max_clients: 10,
      max_tools_per_min: 120,
      max_token_days: 30,
      allowed_categories: ['core', 'github', 'memory', 'diagnostics'],
      updated_at: new Date().toISOString(),
    },
  ];
  const memTenantLimits: TenantLimitItem[] = [
    {
      tenant_id: 'tenant_default',
      org_name: 'Default Tenant',
      requests_per_minute: 120,
      max_tokens_per_day: 500_000,
      max_concurrent_sessions: 10,
      billing_tier: 'free',
      updated_at: new Date().toISOString(),
    },
  ];
  const memFeatureFlags = new Map<string, DbFeatureFlagItem>([
    [
      'live_voice_avatar',
      {
        feature_name: 'live_voice_avatar',
        enabled: true,
        rollout_percentage: 100,
        allowed_users: [],
        description: '3D Live Voice Avatar & lip-sync pipeline',
      },
    ],
    [
      'deep_research_swarm',
      {
        feature_name: 'deep_research_swarm',
        enabled: true,
        rollout_percentage: 100,
        allowed_users: [],
        description: 'Multi-step verified web & citation research engine',
      },
    ],
  ]);
  let memGuardrails: DbGuardrailItem[] = [
    {
      id: 'gr_default_ssrf',
      layer_name: 'ssrf_egress_shield',
      rule_definition: { blockPrivateIp: true, blockCloudMetadata: true },
      priority: 10,
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  ];
  const memCommunityKeys: CommunityContributedKeyItem[] = [];
  const memBonusQuotas: UserBonusQuotaItem[] = [];
  let memCrawlPolicies: CrawlPolicyItem[] = [
    {
      id: 'default',
      tenant_id: 'tenant_default',
      name: 'Default Safe Research Crawler Policy',
      is_active: true,
      max_depth: 2,
      max_results: 10,
      default_rate_limit_per_min: 30,
      request_timeout_seconds: 12,
      cache_ttl_hours: 24,
      allowed_domains: [],
      blocked_domains: ['localhost', '169.254.169.254', 'metadata.google.internal'],
      updated_at: new Date().toISOString(),
    },
  ];
  const memPasskeys: UserPasskeyAdminItem[] = [];
  const memSystemIncidents: SystemAutoIncidentItem[] = [];

  const getLocalCandidateOr404 = (id: number, res: Response): AiDecisionCandidateItem | null => {
    const found = memCandidates.find((c) => c.id === id);
    if (!found) {
      res.status(404).json({ success: false, error: 'Decision candidate not found.' });
      return null;
    }
    return found;
  };

  // =========================================================================
  // 1. AI Decision Candidates & Verified Memories (Rule 13 & Rule 14)
  // =========================================================================
  app.get('/api/admin/governance/decisions', async (req: Request, res: Response) => {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    try {
      const candQuery =
        statusFilter && isSafeId(statusFilter)
          ? `ai_decision_candidates?status=eq.${encodeURIComponent(statusFilter)}&select=*&order=created_at.desc&limit=100`
          : 'ai_decision_candidates?select=*&order=created_at.desc&limit=100';
      const [candidates, verified] = await Promise.all([
        supabaseRestRequest(candQuery, 'GET'),
        supabaseRestRequest(
          'ai_verified_memories?select=*&order=created_at.desc&limit=100',
          'GET'
        ),
      ]);
      if (Array.isArray(candidates) && Array.isArray(verified)) {
        res.json({
          success: true,
          storage: 'supabase',
          candidates: candidates as AiDecisionCandidateItem[],
          verifiedMemories: verified as AiVerifiedMemoryItem[],
        });
        return;
      }
    } catch {
      // Fall back cleanly to local store when Supabase is unconfigured/offline
    }

    const filtered = statusFilter
      ? memCandidates.filter((c) => c.status === statusFilter)
      : memCandidates;
    res.json({
      success: true,
      storage: 'memory',
      candidates: filtered,
      verifiedMemories: memVerified,
    });
  });

  app.post('/api/admin/governance/decisions/:id/promote', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ success: false, error: 'Valid numeric candidate ID is required.' });
      return;
    }
    const actor = ctx.resolveAuditActor(req, req.body?.actor);
    const taskFamily =
      typeof req.body?.taskFamily === 'string' ? req.body.taskFamily.trim().slice(0, 60) : null;

    try {
      const rpcRes = await supabaseRestRequest(
        'rpc/admin_promote_decision_candidate',
        'POST',
        {
          p_candidate_id: id,
          p_actor: actor,
          p_task_family: taskFamily,
        },
        'return=representation'
      );
      if (rpcRes) {
        ctx.recordAudit(
          actor,
          'DECISION_CANDIDATE_PROMOTED',
          `ai_decision_candidates:${id}`,
          `Promoted candidate #${id} to ai_verified_memories [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase', result: rpcRes });
        return;
      }
    } catch {
      // Fall back to memory store when Supabase is not configured
    }

    const cand = getLocalCandidateOr404(id, res);
    if (!cand) return;
    cand.status = 'promoted';
    cand.ai_reviewed_by = actor;
    const memItem: AiVerifiedMemoryItem = {
      id: memVerified.length + 1,
      candidate_id: cand.id,
      task_family: taskFamily || cand.task_type || 'decision',
      decision: cand.decision,
      reasoning_pattern:
        (cand.record_json?.reasoning_pattern as Record<string, unknown> | undefined) ?? null,
      promoted_by: actor,
      created_at: new Date().toISOString(),
      record_sha256: cand.record_sha256,
    };
    memVerified = [memItem, ...memVerified.filter((m) => m.record_sha256 !== cand.record_sha256)];
    ctx.recordAudit(
      actor,
      'DECISION_CANDIDATE_PROMOTED',
      `ai_decision_candidates:${id}`,
      `Promoted candidate #${id} to verified memory`,
      req
    );
    res.json({
      success: true,
      storage: 'memory',
      result: { candidate_id: id, memory_id: memItem.id, status: 'promoted' },
    });
  });

  app.post('/api/admin/governance/decisions/:id/reject', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ success: false, error: 'Valid numeric candidate ID is required.' });
      return;
    }
    const actor = ctx.resolveAuditActor(req, req.body?.actor);
    const reason =
      typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';

    try {
      const updated = await supabaseRestRequest(
        `ai_decision_candidates?id=eq.${id}`,
        'PATCH',
        {
          status: 'rejected',
          ai_verdict: 'trash',
          ai_reviewed_by: actor,
        },
        'return=representation'
      );
      if (Array.isArray(updated)) {
        if (updated.length === 0) {
          res.status(404).json({ success: false, error: 'Decision candidate not found.' });
          return;
        }
        ctx.recordAudit(
          actor,
          'DECISION_CANDIDATE_REJECTED',
          `ai_decision_candidates:${id}`,
          reason ? `Rejected #${id}: ${reason}` : `Rejected #${id} [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase', candidate: updated[0] });
        return;
      }
    } catch {
      // Fall back to memory store
    }

    const cand = getLocalCandidateOr404(id, res);
    if (!cand) return;
    cand.status = 'rejected';
    cand.ai_verdict = 'trash';
    cand.ai_reviewed_by = actor;
    ctx.recordAudit(
      actor,
      'DECISION_CANDIDATE_REJECTED',
      `ai_decision_candidates:${id}`,
      reason ? `Rejected #${id}: ${reason}` : `Rejected #${id}`,
      req
    );
    res.json({ success: true, storage: 'memory', candidate: cand });
  });

  app.delete('/api/admin/governance/verified-memories/:id', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ success: false, error: 'Valid numeric memory ID is required.' });
      return;
    }
    const actor = ctx.resolveAuditActor(req);

    try {
      const deleted = await supabaseRestRequest(
        `ai_verified_memories?id=eq.${id}`,
        'DELETE',
        undefined,
        'return=representation'
      );
      if (Array.isArray(deleted)) {
        if (deleted.length === 0) {
          res.status(404).json({ success: false, error: 'Verified memory not found.' });
          return;
        }
        const candId = Number((deleted[0] as { candidate_id?: unknown }).candidate_id);
        if (Number.isInteger(candId) && candId > 0) {
          await supabaseRestRequest(
            `ai_decision_candidates?id=eq.${candId}`,
            'PATCH',
            { status: 'rejected', ai_reviewed_by: actor },
            'return=minimal'
          ).catch(() => null);
        }
        ctx.recordAudit(
          actor,
          'VERIFIED_MEMORY_REVOKED',
          `ai_verified_memories:${id}`,
          `Revoked verified memory #${id} [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase' });
        return;
      }
    } catch {
      // Fall back to memory store
    }

    const prevLen = memVerified.length;
    memVerified = memVerified.filter((m) => m.id !== id);
    if (memVerified.length === prevLen) {
      res.status(404).json({ success: false, error: 'Verified memory not found.' });
      return;
    }
    ctx.recordAudit(
      actor,
      'VERIFIED_MEMORY_REVOKED',
      `ai_verified_memories:${id}`,
      `Revoked verified memory #${id}`,
      req
    );
    res.json({ success: true, storage: 'memory' });
  });

  // =========================================================================
  // 2. Self-Evolution Proposals, Storage Bloat & pg_cron Retention Control
  // =========================================================================
  app.get('/api/admin/governance/evolution', async (req: Request, res: Response) => {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    try {
      const propQuery =
        statusFilter && isSafeId(statusFilter)
          ? `improvement_proposals?status=eq.${encodeURIComponent(statusFilter)}&select=*&order=created_at.desc&limit=100`
          : 'improvement_proposals?select=*&order=created_at.desc&limit=100';
      const [overview, proposals] = await Promise.all([
        supabaseRestRequest(
          'rpc/admin_storage_and_cron_overview',
          'POST',
          {},
          'return=representation'
        ),
        supabaseRestRequest(propQuery, 'GET'),
      ]);
      if (overview && Array.isArray(proposals)) {
        res.json({
          success: true,
          storage: 'supabase',
          overview: overview as StorageAndCronOverview,
          proposals: proposals as ImprovementProposalItem[],
        });
        return;
      }
    } catch {
      // Fall back to local overview
    }

    const filtered = statusFilter
      ? memProposals.filter((p) => p.status === statusFilter)
      : memProposals;
    const fallbackOverview: StorageAndCronOverview = {
      total_db_bytes: 0,
      total_db_pretty: 'Local Dev',
      evolution_logs_count: 0,
      pending_proposals_count: memProposals.filter((p) => p.status === 'PROPOSED').length,
      pending_decisions_count: memCandidates.filter((c) => c.status === 'pending_verification')
        .length,
      verified_memories_count: memVerified.length,
      tables: [],
      cron_jobs: memCronJobs,
    };
    res.json({
      success: true,
      storage: 'memory',
      overview: fallbackOverview,
      proposals: filtered,
    });
  });

  app.patch('/api/admin/governance/proposals/:id', async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ success: false, error: 'Valid numeric proposal ID is required.' });
      return;
    }
    const allowedStatuses = new Set([
      'PROPOSED',
      'APPROVED',
      'REJECTED',
      'ARCHIVED',
      'ROLLED_BACK',
    ]);
    const nextStatus = String(req.body?.status || '').trim().toUpperCase();
    if (!allowedStatuses.has(nextStatus)) {
      res.status(400).json({
        success: false,
        error: 'Status must be PROPOSED, APPROVED, REJECTED, ARCHIVED, or ROLLED_BACK.',
      });
      return;
    }
    const actor = ctx.resolveAuditActor(req, req.body?.actor);
    const nowIso = new Date().toISOString();

    try {
      const updated = await supabaseRestRequest(
        `improvement_proposals?id=eq.${id}`,
        'PATCH',
        { status: nextStatus, reviewed_by: actor, updated_at: nowIso },
        'return=representation'
      );
      if (Array.isArray(updated)) {
        if (updated.length === 0) {
          res.status(404).json({ success: false, error: 'Proposal not found.' });
          return;
        }
        ctx.recordAudit(
          actor,
          'EVOLUTION_PROPOSAL_REVIEWED',
          `improvement_proposals:${id}`,
          `Marked proposal #${id} -> ${nextStatus} [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase', proposal: updated[0] });
        return;
      }
    } catch {
      // Fall back to memory
    }

    const item = memProposals.find((p) => p.id === id);
    if (!item) {
      res.status(404).json({ success: false, error: 'Proposal not found.' });
      return;
    }
    item.status = nextStatus;
    item.reviewed_by = actor;
    item.updated_at = nowIso;
    ctx.recordAudit(
      actor,
      'EVOLUTION_PROPOSAL_REVIEWED',
      `improvement_proposals:${id}`,
      `Marked proposal #${id} -> ${nextStatus}`,
      req
    );
    res.json({ success: true, storage: 'memory', proposal: item });
  });

  app.post('/api/admin/governance/proposals/bulk-status', async (req: Request, res: Response) => {
    const allowedStatuses = new Set(['ARCHIVED', 'REJECTED']);
    const nextStatus = String(req.body?.status || 'ARCHIVED').trim().toUpperCase();
    if (!allowedStatuses.has(nextStatus)) {
      res.status(400).json({
        success: false,
        error: 'Bulk transition only supports ARCHIVED or REJECTED.',
      });
      return;
    }
    const actor = ctx.resolveAuditActor(req, req.body?.actor);
    const nowIso = new Date().toISOString();

    try {
      const updated = await supabaseRestRequest(
        'improvement_proposals?status=eq.PROPOSED',
        'PATCH',
        { status: nextStatus, reviewed_by: actor, updated_at: nowIso },
        'return=representation'
      );
      if (Array.isArray(updated)) {
        ctx.recordAudit(
          actor,
          'EVOLUTION_PROPOSALS_BULK_UPDATED',
          'improvement_proposals',
          `Bulk marked ${updated.length} PROPOSED item(s) -> ${nextStatus} [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase', updatedCount: updated.length });
        return;
      }
    } catch {
      // Fall back to memory
    }

    let count = 0;
    memProposals = memProposals.map((p) => {
      if (p.status === 'PROPOSED') {
        count += 1;
        return { ...p, status: nextStatus, reviewed_by: actor, updated_at: nowIso };
      }
      return p;
    });
    ctx.recordAudit(
      actor,
      'EVOLUTION_PROPOSALS_BULK_UPDATED',
      'improvement_proposals',
      `Bulk marked ${count} PROPOSED item(s) -> ${nextStatus}`,
      req
    );
    res.json({ success: true, storage: 'memory', updatedCount: count });
  });

  app.post('/api/admin/governance/storage/prune', async (req: Request, res: Response) => {
    const target = String(req.body?.target || 'evolution_logs').trim();
    const retentionDays = clampInt(req.body?.retentionDays, 1, 365, 7);
    const actor = ctx.resolveAuditActor(req, req.body?.actor);

    const rpcMap: Record<string, { rpc: string; payload: Record<string, number> }> = {
      evolution_logs: {
        rpc: 'rpc/prune_evolution_logs',
        payload: { retention_days: retentionDays },
      },
      learning_data: {
        rpc: 'rpc/prune_learning_data',
        payload: { retention_days: retentionDays },
      },
      ai_memory: {
        rpc: 'rpc/fn_ai_memory_retention_cleanup',
        payload: { p_days: retentionDays },
      },
    };

    const chosen = rpcMap[target];
    if (!chosen) {
      res.status(400).json({
        success: false,
        error: 'Target must be evolution_logs, learning_data, or ai_memory.',
      });
      return;
    }

    try {
      const deletedCount = await supabaseRestRequest(
        chosen.rpc,
        'POST',
        chosen.payload,
        'return=representation'
      );
      if (deletedCount !== null && deletedCount !== undefined) {
        const countNum = typeof deletedCount === 'number' ? deletedCount : Number(deletedCount) || 0;
        ctx.recordAudit(
          actor,
          'DB_RETENTION_PRUNE',
          target,
          `Pruned ${countNum} row(s) older than ${retentionDays}d [supabase]`,
          req
        );
        res.json({
          success: true,
          storage: 'supabase',
          target,
          retentionDays,
          deletedCount: countNum,
        });
        return;
      }
    } catch {
      // Fall back cleanly in local dev
    }

    ctx.recordAudit(
      actor,
      'DB_RETENTION_PRUNE',
      target,
      `Simulated prune (> ${retentionDays}d) in local memory mode`,
      req
    );
    res.json({
      success: true,
      storage: 'memory',
      target,
      retentionDays,
      deletedCount: 0,
    });
  });

  app.patch('/api/admin/governance/cron/:jobId', async (req: Request, res: Response) => {
    const jobId = Number(req.params.jobId);
    if (!Number.isInteger(jobId) || jobId <= 0) {
      res.status(400).json({ success: false, error: 'Valid numeric cron jobId is required.' });
      return;
    }
    const active = typeof req.body?.active === 'boolean' ? req.body.active : null;
    const schedule =
      typeof req.body?.schedule === 'string' && req.body.schedule.trim()
        ? req.body.schedule.trim().slice(0, 80)
        : null;
    if (active === null && schedule === null) {
      res.status(400).json({
        success: false,
        error: 'Provide active (boolean) and/or schedule (cron string).',
      });
      return;
    }
    const actor = ctx.resolveAuditActor(req, req.body?.actor);

    try {
      const job = await supabaseRestRequest(
        'rpc/admin_update_cron_job',
        'POST',
        { p_jobid: jobId, p_active: active, p_schedule: schedule },
        'return=representation'
      );
      if (job) {
        ctx.recordAudit(
          actor,
          'PG_CRON_UPDATED',
          `cron.job:${jobId}`,
          `Updated cron job #${jobId} (active=${active}, schedule=${schedule ?? 'unchanged'}) [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase', job });
        return;
      }
    } catch {
      // Fall back to memory
    }

    const idx = memCronJobs.findIndex((j) => j.jobid === jobId);
    if (idx === -1) {
      res.status(404).json({ success: false, error: 'Cron job not found.' });
      return;
    }
    memCronJobs[idx] = {
      ...memCronJobs[idx],
      active: active ?? memCronJobs[idx].active,
      schedule: schedule ?? memCronJobs[idx].schedule,
    };
    ctx.recordAudit(
      actor,
      'PG_CRON_UPDATED',
      `cron.job:${jobId}`,
      `Updated cron job #${jobId}`,
      req
    );
    res.json({ success: true, storage: 'memory', job: memCronJobs[idx] });
  });

  // =========================================================================
  // 3. Live Agent Slot Leases & Client Slots (Lease Gate Control)
  // =========================================================================
  app.get('/api/admin/governance/slots', async (_req: Request, res: Response) => {
    try {
      const [leases, clientSlots] = await Promise.all([
        supabaseRestRequest('agent_leases?select=*&order=updated_at.desc&limit=100', 'GET'),
        supabaseRestRequest(
          'client_slots?select=slot_id,slot_name,tenant_id,role,status,credential_id,provisioned_at,rotated_at,last_verified_at,suspended_reason,updated_at&order=updated_at.desc&limit=100',
          'GET'
        ),
      ]);
      if (Array.isArray(leases) && Array.isArray(clientSlots)) {
        res.json({
          success: true,
          storage: 'supabase',
          agentLeases: leases as AgentLeaseItem[],
          clientSlots: clientSlots as ClientSlotItem[],
        });
        return;
      }
    } catch {
      // Fall back cleanly
    }

    res.json({
      success: true,
      storage: 'memory',
      agentLeases: memAgentLeases,
      clientSlots: memClientSlots,
    });
  });

  app.post(
    '/api/admin/governance/agent-leases/:slotId/release',
    async (req: Request, res: Response) => {
      const slotId = String(req.params.slotId || '').trim();
      if (!isSafeId(slotId)) {
        res.status(400).json({ success: false, error: 'Valid slotId is required.' });
        return;
      }
      const actor = ctx.resolveAuditActor(req, req.body?.actor);

      try {
        const released = await supabaseRestRequest(
          `agent_leases?slot_id=eq.${encodeURIComponent(slotId)}`,
          'DELETE',
          undefined,
          'return=representation'
        );
        if (Array.isArray(released)) {
          ctx.recordAudit(
            actor,
            'AGENT_LEASE_FORCE_RELEASED',
            `agent_leases:${slotId}`,
            `Force-released agent lease ${slotId} [supabase]`,
            req
          );
          res.json({ success: true, storage: 'supabase', releasedCount: released.length });
          return;
        }
      } catch {
        // Fall back to memory
      }

      const before = memAgentLeases.length;
      memAgentLeases = memAgentLeases.filter((l) => l.slot_id !== slotId);
      ctx.recordAudit(
        actor,
        'AGENT_LEASE_FORCE_RELEASED',
        `agent_leases:${slotId}`,
        `Force-released agent lease ${slotId}`,
        req
      );
      res.json({
        success: true,
        storage: 'memory',
        releasedCount: before - memAgentLeases.length,
      });
    }
  );

  app.patch('/api/admin/governance/client-slots/:slotId', async (req: Request, res: Response) => {
    const slotId = String(req.params.slotId || '').trim();
    if (!isSafeId(slotId)) {
      res.status(400).json({ success: false, error: 'Valid slotId is required.' });
      return;
    }
    const action = String(req.body?.action || '').trim();
    const reason =
      typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 240) : null;
    const actor = ctx.resolveAuditActor(req, req.body?.actor);
    const nowIso = new Date().toISOString();

    const patchPayload: Record<string, unknown> = { updated_at: nowIso };
    if (action === 'suspend') {
      patchPayload.status = 'suspended';
      patchPayload.suspended_reason = reason || 'Suspended by administrator';
    } else if (action === 'activate') {
      patchPayload.status = 'active';
      patchPayload.suspended_reason = null;
    } else if (action === 'rotate') {
      patchPayload.rotated_at = nowIso;
      patchPayload.credential_id = `cred_${crypto.randomUUID().slice(0, 12)}`;
    } else {
      res.status(400).json({
        success: false,
        error: 'Action must be suspend, activate, or rotate.',
      });
      return;
    }

    try {
      const updated = await supabaseRestRequest(
        `client_slots?slot_id=eq.${encodeURIComponent(slotId)}`,
        'PATCH',
        patchPayload,
        'return=representation'
      );
      if (Array.isArray(updated)) {
        if (updated.length === 0) {
          res.status(404).json({ success: false, error: 'Client slot not found.' });
          return;
        }
        ctx.recordAudit(
          actor,
          `CLIENT_SLOT_${action.toUpperCase()}`,
          `client_slots:${slotId}`,
          `Client slot ${slotId} -> ${action} [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase', slot: updated[0] });
        return;
      }
    } catch {
      // Fall back to memory
    }

    const idx = memClientSlots.findIndex((s) => s.slot_id === slotId);
    if (idx === -1) {
      res.status(404).json({ success: false, error: 'Client slot not found.' });
      return;
    }
    memClientSlots[idx] = { ...memClientSlots[idx], ...patchPayload } as ClientSlotItem;
    ctx.recordAudit(
      actor,
      `CLIENT_SLOT_${action.toUpperCase()}`,
      `client_slots:${slotId}`,
      `Client slot ${slotId} -> ${action}`,
      req
    );
    res.json({ success: true, storage: 'memory', slot: memClientSlots[idx] });
  });

  // =========================================================================
  // 4. MCP Tenants & Tenant Quotas (mcp_tenants + tenant_limits)
  // =========================================================================
  app.get('/api/admin/governance/tenants', async (_req: Request, res: Response) => {
    try {
      // বাংলা মন্তব্য: admin_token_hash কখনই সিলেক্ট বা রেসপন্সে পাঠানো হয় না।
      const [tenants, limits] = await Promise.all([
        supabaseRestRequest(
          'mcp_tenants?select=id,name,owner_email,type,status,plan,max_clients,max_tools_per_min,max_token_days,allowed_categories,updated_at&order=id.asc',
          'GET'
        ),
        supabaseRestRequest(
          'tenant_limits?select=tenant_id,org_name,requests_per_minute,max_tokens_per_day,max_concurrent_sessions,billing_tier,updated_at&order=tenant_id.asc',
          'GET'
        ),
      ]);
      if (Array.isArray(tenants) && Array.isArray(limits)) {
        res.json({
          success: true,
          storage: 'supabase',
          tenants: tenants as McpTenantItem[],
          limits: limits as TenantLimitItem[],
        });
        return;
      }
    } catch {
      // Fall back cleanly
    }

    res.json({
      success: true,
      storage: 'memory',
      tenants: memTenants,
      limits: memTenantLimits,
    });
  });

  app.patch('/api/admin/governance/tenants/:tenantId', async (req: Request, res: Response) => {
    const tenantId = String(req.params.tenantId || '').trim();
    if (!isSafeId(tenantId)) {
      res.status(400).json({ success: false, error: 'Valid tenantId is required.' });
      return;
    }
    const actor = ctx.resolveAuditActor(req, req.body?.actor);
    const nowIso = new Date().toISOString();

    const tenantPatch: Record<string, unknown> = { updated_at: nowIso };
    if (req.body?.status === 'active' || req.body?.status === 'suspended') {
      tenantPatch.status = req.body.status;
    }
    if (typeof req.body?.plan === 'string' && req.body.plan.trim()) {
      tenantPatch.plan = req.body.plan.trim().slice(0, 32);
    }
    if (req.body?.max_clients !== undefined) {
      tenantPatch.max_clients = clampInt(req.body.max_clients, 1, 1000, 10);
    }
    if (req.body?.max_tools_per_min !== undefined) {
      tenantPatch.max_tools_per_min = clampInt(req.body.max_tools_per_min, 1, 50_000, 120);
    }
    if (req.body?.allowed_categories !== undefined) {
      tenantPatch.allowed_categories = sanitizeStringArray(req.body.allowed_categories, 30, 60);
    }

    const limitPatch: Record<string, unknown> = { updated_at: nowIso };
    let hasLimitPatch = false;
    if (req.body?.requests_per_minute !== undefined) {
      limitPatch.requests_per_minute = clampInt(req.body.requests_per_minute, 1, 100_000, 120);
      hasLimitPatch = true;
    }
    if (req.body?.max_tokens_per_day !== undefined) {
      limitPatch.max_tokens_per_day = clampInt(
        req.body.max_tokens_per_day,
        1000,
        1_000_000_000,
        500_000
      );
      hasLimitPatch = true;
    }
    if (req.body?.max_concurrent_sessions !== undefined) {
      limitPatch.max_concurrent_sessions = clampInt(
        req.body.max_concurrent_sessions,
        1,
        5000,
        10
      );
      hasLimitPatch = true;
    }

    try {
      const updatedTenant = await supabaseRestRequest(
        `mcp_tenants?id=eq.${encodeURIComponent(tenantId)}&select=id,name,owner_email,type,status,plan,max_clients,max_tools_per_min,max_token_days,allowed_categories,updated_at`,
        'PATCH',
        tenantPatch,
        'return=representation'
      );
      if (hasLimitPatch) {
        await supabaseRestRequest(
          `tenant_limits?tenant_id=eq.${encodeURIComponent(tenantId)}`,
          'PATCH',
          limitPatch,
          'return=minimal'
        ).catch(() => null);
      }
      if (Array.isArray(updatedTenant)) {
        if (updatedTenant.length === 0) {
          res.status(404).json({ success: false, error: 'Tenant not found.' });
          return;
        }
        ctx.recordAudit(
          actor,
          'MCP_TENANT_UPDATED',
          `mcp_tenants:${tenantId}`,
          `Updated tenant quotas/status for ${tenantId} [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase', tenant: updatedTenant[0] });
        return;
      }
    } catch {
      // Fall back to memory
    }

    const tIdx = memTenants.findIndex((t) => t.id === tenantId);
    if (tIdx === -1) {
      res.status(404).json({ success: false, error: 'Tenant not found.' });
      return;
    }
    memTenants[tIdx] = { ...memTenants[tIdx], ...tenantPatch } as McpTenantItem;
    if (hasLimitPatch) {
      const lIdx = memTenantLimits.findIndex((l) => l.tenant_id === tenantId);
      if (lIdx !== -1) {
        memTenantLimits[lIdx] = { ...memTenantLimits[lIdx], ...limitPatch } as TenantLimitItem;
      }
    }
    ctx.recordAudit(
      actor,
      'MCP_TENANT_UPDATED',
      `mcp_tenants:${tenantId}`,
      `Updated tenant quotas/status for ${tenantId}`,
      req
    );
    res.json({ success: true, storage: 'memory', tenant: memTenants[tIdx] });
  });

  // =========================================================================
  // 5. Persistent Feature Flags (rollout_percentage & allowed_users)
  // =========================================================================
  app.get('/api/admin/governance/feature-flags', async (_req: Request, res: Response) => {
    try {
      const rows = await supabaseRestRequest(
        'feature_flags?select=feature_name,enabled,rollout_percentage,allowed_users,description&order=feature_name.asc',
        'GET'
      );
      if (Array.isArray(rows)) {
        res.json({
          success: true,
          storage: 'supabase',
          flags: rows.map((r: Record<string, unknown>) => ({
            feature_name: String(r.feature_name || ''),
            enabled: Boolean(r.enabled),
            rollout_percentage: clampInt(r.rollout_percentage, 0, 100, 100),
            allowed_users: sanitizeStringArray(r.allowed_users, 100, 120),
            description: String(r.description || ''),
          })),
        });
        return;
      }
    } catch {
      // Fall back cleanly
    }

    res.json({
      success: true,
      storage: 'memory',
      flags: Array.from(memFeatureFlags.values()),
    });
  });

  app.put(
    '/api/admin/governance/feature-flags/:featureName',
    async (req: Request, res: Response) => {
      const featureName = String(req.params.featureName || '').trim();
      if (!isSafeId(featureName)) {
        res.status(400).json({ success: false, error: 'Valid featureName is required.' });
        return;
      }
      const actor = ctx.resolveAuditActor(req, req.body?.actor);
      const item: DbFeatureFlagItem = {
        feature_name: featureName,
        enabled: Boolean(req.body?.enabled),
        rollout_percentage: clampInt(req.body?.rollout_percentage, 0, 100, 100),
        allowed_users: sanitizeStringArray(req.body?.allowed_users, 100, 120),
        description: String(req.body?.description || '').trim().slice(0, 300),
      };

      try {
        const saved = await supabaseRestRequest(
          'feature_flags?on_conflict=feature_name',
          'POST',
          item,
          'resolution=merge-duplicates,return=representation'
        );
        if (Array.isArray(saved)) {
          ctx.recordAudit(
            actor,
            'DB_FEATURE_FLAG_UPSERTED',
            `feature_flags:${featureName}`,
            `enabled=${item.enabled}, rollout=${item.rollout_percentage}% [supabase]`,
            req
          );
          res.json({ success: true, storage: 'supabase', flag: saved[0] || item });
          return;
        }
      } catch {
        // Fall back to memory
      }

      memFeatureFlags.set(featureName, item);
      ctx.recordAudit(
        actor,
        'DB_FEATURE_FLAG_UPSERTED',
        `feature_flags:${featureName}`,
        `enabled=${item.enabled}, rollout=${item.rollout_percentage}%`,
        req
      );
      res.json({ success: true, storage: 'memory', flag: item });
    }
  );

  // =========================================================================
  // 6. Runtime AI Guardrails (public.guardrails)
  // =========================================================================
  app.get('/api/admin/governance/guardrails', async (_req: Request, res: Response) => {
    try {
      const rows = await supabaseRestRequest(
        'guardrails?select=*&order=priority.asc,created_at.desc&limit=100',
        'GET'
      );
      if (Array.isArray(rows)) {
        res.json({
          success: true,
          storage: 'supabase',
          guardrails: rows as DbGuardrailItem[],
        });
        return;
      }
    } catch {
      // Fall back cleanly
    }

    res.json({ success: true, storage: 'memory', guardrails: memGuardrails });
  });

  app.post('/api/admin/governance/guardrails', async (req: Request, res: Response) => {
    const layerName = String(req.body?.layer_name || '').trim().slice(0, 80);
    if (!layerName) {
      res.status(400).json({ success: false, error: 'layer_name is required.' });
      return;
    }
    const priority = clampInt(req.body?.priority, 1, 1000, 100);
    const isActive = req.body?.is_active !== false;
    const ruleDefinition =
      req.body?.rule_definition && typeof req.body.rule_definition === 'object'
        ? (req.body.rule_definition as Record<string, unknown>)
        : {};
    const actor = ctx.resolveAuditActor(req, req.body?.actor);

    try {
      const created = await supabaseRestRequest(
        'guardrails',
        'POST',
        {
          layer_name: layerName,
          rule_definition: ruleDefinition,
          priority,
          is_active: isActive,
        },
        'return=representation'
      );
      if (Array.isArray(created) && created[0]) {
        ctx.recordAudit(
          actor,
          'GUARDRAIL_CREATED',
          `guardrails:${layerName}`,
          `Created guardrail ${layerName} (priority=${priority}) [supabase]`,
          req
        );
        res.status(201).json({ success: true, storage: 'supabase', guardrail: created[0] });
        return;
      }
    } catch {
      // Fall back to memory
    }

    const nowIso = new Date().toISOString();
    const item: DbGuardrailItem = {
      id: crypto.randomUUID(),
      layer_name: layerName,
      rule_definition: ruleDefinition,
      priority,
      is_active: isActive,
      created_at: nowIso,
      updated_at: nowIso,
    };
    memGuardrails = [...memGuardrails, item].sort((a, b) => a.priority - b.priority);
    ctx.recordAudit(
      actor,
      'GUARDRAIL_CREATED',
      `guardrails:${layerName}`,
      `Created guardrail ${layerName} (priority=${priority})`,
      req
    );
    res.status(201).json({ success: true, storage: 'memory', guardrail: item });
  });

  app.patch('/api/admin/governance/guardrails/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!isSafeId(id)) {
      res.status(400).json({ success: false, error: 'Valid guardrail ID is required.' });
      return;
    }
    const actor = ctx.resolveAuditActor(req, req.body?.actor);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof req.body?.is_active === 'boolean') patch.is_active = req.body.is_active;
    if (req.body?.priority !== undefined) {
      patch.priority = clampInt(req.body.priority, 1, 1000, 100);
    }
    if (req.body?.rule_definition && typeof req.body.rule_definition === 'object') {
      patch.rule_definition = req.body.rule_definition;
    }

    try {
      const updated = await supabaseRestRequest(
        `guardrails?id=eq.${encodeURIComponent(id)}`,
        'PATCH',
        patch,
        'return=representation'
      );
      if (Array.isArray(updated)) {
        if (updated.length === 0) {
          res.status(404).json({ success: false, error: 'Guardrail not found.' });
          return;
        }
        ctx.recordAudit(
          actor,
          'GUARDRAIL_UPDATED',
          `guardrails:${id}`,
          `Updated guardrail ${id} [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase', guardrail: updated[0] });
        return;
      }
    } catch {
      // Fall back to memory
    }

    const idx = memGuardrails.findIndex((g) => g.id === id);
    if (idx === -1) {
      res.status(404).json({ success: false, error: 'Guardrail not found.' });
      return;
    }
    memGuardrails[idx] = { ...memGuardrails[idx], ...patch } as DbGuardrailItem;
    ctx.recordAudit(actor, 'GUARDRAIL_UPDATED', `guardrails:${id}`, `Updated guardrail ${id}`, req);
    res.json({ success: true, storage: 'memory', guardrail: memGuardrails[idx] });
  });

  // =========================================================================
  // 7. Community BYOK Keys & Bonus Quotas (user_contributed_api_keys + user_bonus_quotas)
  // =========================================================================
  app.get('/api/admin/governance/community-keys', async (_req: Request, res: Response) => {
    try {
      // বাংলা মন্তব্য: সিকিউরিটি নীতিমালা অনুযায়ী encrypted_key কখনোই সিলেক্ট করা হয় না।
      const [keys, quotas] = await Promise.all([
        supabaseRestRequest(
          'user_contributed_api_keys?select=id,user_id,provider,key_fingerprint,key_hint,status,bonus_weight,last_verified_at,created_at,updated_at&order=created_at.desc&limit=100',
          'GET'
        ),
        supabaseRestRequest(
          'user_bonus_quotas?select=user_id,valid_keys_count,daily_bonus_tokens,updated_at&order=updated_at.desc&limit=100',
          'GET'
        ),
      ]);
      if (Array.isArray(keys) && Array.isArray(quotas)) {
        res.json({
          success: true,
          storage: 'supabase',
          keys: keys as CommunityContributedKeyItem[],
          quotas: quotas as UserBonusQuotaItem[],
        });
        return;
      }
    } catch {
      // Fall back cleanly
    }

    res.json({
      success: true,
      storage: 'memory',
      keys: memCommunityKeys,
      quotas: memBonusQuotas,
    });
  });

  app.patch('/api/admin/governance/community-keys/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!isSafeId(id)) {
      res.status(400).json({ success: false, error: 'Valid key ID is required.' });
      return;
    }
    const actor = ctx.resolveAuditActor(req, req.body?.actor);
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    const allowedStatuses = new Set(['active', 'revoked', 'invalid', 'rate_limited']);
    if (typeof req.body?.status === 'string' && allowedStatuses.has(req.body.status)) {
      patch.status = req.body.status;
    }
    if (req.body?.bonus_weight !== undefined) {
      patch.bonus_weight = clampInt(req.body.bonus_weight, 0, 100, 1);
    }

    try {
      const updated = await supabaseRestRequest(
        `user_contributed_api_keys?id=eq.${encodeURIComponent(id)}&select=id,user_id,provider,key_fingerprint,key_hint,status,bonus_weight,last_verified_at,created_at,updated_at`,
        'PATCH',
        patch,
        'return=representation'
      );
      if (Array.isArray(updated)) {
        if (updated.length === 0) {
          res.status(404).json({ success: false, error: 'Contributed key not found.' });
          return;
        }
        ctx.recordAudit(
          actor,
          'COMMUNITY_KEY_MODERATED',
          `user_contributed_api_keys:${id}`,
          `Moderated community key ${id} [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase', key: updated[0] });
        return;
      }
    } catch {
      // Fall back to memory
    }

    const idx = memCommunityKeys.findIndex((k) => k.id === id);
    if (idx === -1) {
      res.status(404).json({ success: false, error: 'Contributed key not found.' });
      return;
    }
    memCommunityKeys[idx] = {
      ...memCommunityKeys[idx],
      ...patch,
    } as CommunityContributedKeyItem;
    ctx.recordAudit(
      actor,
      'COMMUNITY_KEY_MODERATED',
      `user_contributed_api_keys:${id}`,
      `Moderated community key ${id}`,
      req
    );
    res.json({ success: true, storage: 'memory', key: memCommunityKeys[idx] });
  });

  // =========================================================================
  // 8. Crawler & Source Domain Policies (crawl_policies — Rule 12)
  // =========================================================================
  app.get('/api/admin/governance/crawl-policies', async (_req: Request, res: Response) => {
    try {
      const rows = await supabaseRestRequest(
        'crawl_policies?select=id,tenant_id,name,is_active,max_depth,max_results,default_rate_limit_per_min,request_timeout_seconds,cache_ttl_hours,allowed_domains,blocked_domains,updated_at&order=id.asc',
        'GET'
      );
      if (Array.isArray(rows)) {
        res.json({
          success: true,
          storage: 'supabase',
          policies: rows as CrawlPolicyItem[],
        });
        return;
      }
    } catch {
      // Fall back cleanly
    }

    res.json({ success: true, storage: 'memory', policies: memCrawlPolicies });
  });

  app.put('/api/admin/governance/crawl-policies/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!isSafeId(id)) {
      res.status(400).json({ success: false, error: 'Valid policy id is required.' });
      return;
    }
    const actor = ctx.resolveAuditActor(req, req.body?.actor);
    const nowIso = new Date().toISOString();
    const policy: CrawlPolicyItem = {
      id,
      tenant_id:
        typeof req.body?.tenant_id === 'string' && isSafeId(req.body.tenant_id)
          ? req.body.tenant_id
          : 'tenant_default',
      name: String(req.body?.name || 'Crawler Policy').trim().slice(0, 120),
      is_active: req.body?.is_active !== false,
      max_depth: clampInt(req.body?.max_depth, 1, 10, 2),
      max_results: clampInt(req.body?.max_results, 1, 100, 10),
      default_rate_limit_per_min: clampInt(req.body?.default_rate_limit_per_min, 1, 600, 30),
      request_timeout_seconds: clampInt(req.body?.request_timeout_seconds, 2, 60, 12),
      cache_ttl_hours: clampInt(req.body?.cache_ttl_hours, 0, 720, 24),
      allowed_domains: sanitizeStringArray(req.body?.allowed_domains, 100, 120),
      blocked_domains: sanitizeStringArray(req.body?.blocked_domains, 100, 120),
      updated_at: nowIso,
    };

    try {
      const saved = await supabaseRestRequest(
        'crawl_policies?on_conflict=id',
        'POST',
        policy,
        'resolution=merge-duplicates,return=representation'
      );
      if (Array.isArray(saved)) {
        ctx.recordAudit(
          actor,
          'CRAWL_POLICY_UPSERTED',
          `crawl_policies:${id}`,
          `Updated crawl policy ${id} (blocked=${policy.blocked_domains.length}) [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase', policy: saved[0] || policy });
        return;
      }
    } catch {
      // Fall back to memory
    }

    const idx = memCrawlPolicies.findIndex((p) => p.id === id);
    if (idx === -1) memCrawlPolicies = [...memCrawlPolicies, policy];
    else memCrawlPolicies[idx] = policy;
    ctx.recordAudit(
      actor,
      'CRAWL_POLICY_UPSERTED',
      `crawl_policies:${id}`,
      `Updated crawl policy ${id}`,
      req
    );
    res.json({ success: true, storage: 'memory', policy });
  });

  // =========================================================================
  // 9. WebAuthn Passkey Revocation & System Auto-Incidents Sync
  // =========================================================================
  app.get('/api/admin/governance/passkeys', async (_req: Request, res: Response) => {
    try {
      // বাংলা মন্তব্য: public_key_spki বাদ দিয়ে কেবল ডিভাইস মেটাডেটা ও revoked স্ট্যাটাস রিটার্ন করা হয়।
      const rows = await supabaseRestRequest(
        'user_passkeys?select=credential_id,user_id,role,device_name,counter,created_at,last_used_at,revoked&order=created_at.desc&limit=100',
        'GET'
      );
      if (Array.isArray(rows)) {
        res.json({
          success: true,
          storage: 'supabase',
          passkeys: rows as UserPasskeyAdminItem[],
        });
        return;
      }
    } catch {
      // Fall back cleanly
    }

    res.json({ success: true, storage: 'memory', passkeys: memPasskeys });
  });

  app.patch('/api/admin/governance/passkeys/:credentialId', async (req: Request, res: Response) => {
    const credentialId = String(req.params.credentialId || '').trim();
    if (!isSafeId(credentialId)) {
      res.status(400).json({ success: false, error: 'Valid credentialId is required.' });
      return;
    }
    const revoked = Boolean(req.body?.revoked);
    const actor = ctx.resolveAuditActor(req, req.body?.actor);

    try {
      const updated = await supabaseRestRequest(
        `user_passkeys?credential_id=eq.${encodeURIComponent(credentialId)}&select=credential_id,user_id,role,device_name,counter,created_at,last_used_at,revoked`,
        'PATCH',
        { revoked },
        'return=representation'
      );
      if (Array.isArray(updated)) {
        if (updated.length === 0) {
          res.status(404).json({ success: false, error: 'Passkey not found.' });
          return;
        }
        ctx.recordAudit(
          actor,
          revoked ? 'PASSKEY_REVOKED' : 'PASSKEY_RESTORED',
          `user_passkeys:${credentialId}`,
          `Passkey ${credentialId} revoked=${revoked} [supabase]`,
          req
        );
        res.json({ success: true, storage: 'supabase', passkey: updated[0] });
        return;
      }
    } catch {
      // Fall back to memory
    }

    const idx = memPasskeys.findIndex((p) => p.credential_id === credentialId);
    if (idx === -1) {
      res.status(404).json({ success: false, error: 'Passkey not found.' });
      return;
    }
    memPasskeys[idx] = { ...memPasskeys[idx], revoked };
    ctx.recordAudit(
      actor,
      revoked ? 'PASSKEY_REVOKED' : 'PASSKEY_RESTORED',
      `user_passkeys:${credentialId}`,
      `Passkey ${credentialId} revoked=${revoked}`,
      req
    );
    res.json({ success: true, storage: 'memory', passkey: memPasskeys[idx] });
  });

  app.get('/api/admin/governance/system-incidents', async (_req: Request, res: Response) => {
    try {
      const rows = await supabaseRestRequest(
        'system_incidents?select=id,incident_type,severity,is_auto_resolved,remediation_log,resolved_at&limit=50',
        'GET'
      );
      if (Array.isArray(rows)) {
        res.json({
          success: true,
          storage: 'supabase',
          systemIncidents: rows as SystemAutoIncidentItem[],
        });
        return;
      }
    } catch {
      // Fall back cleanly
    }

    res.json({ success: true, storage: 'memory', systemIncidents: memSystemIncidents });
  });
}
