/**
 * Admin DB Governance — লাইভ Supabase গভর্ন্যান্স কন্ট্রোল রুটসমূহ
 * (Hono port, W10 #582)।
 *
 * পুরনো Express `routes/admin/dbGovernance.ts`-এর হুবহু twin (২৬ endpoint):
 * Rule 13/14 decisions+verified-memories, self-evolution proposals+storage
 * prune+pg_cron, agent/client slot leases, MCP tenants+quotas, feature
 * flags, runtime guardrails, community BYOK keys, crawl policies, WebAuthn
 * passkeys ও system auto-incidents — প্রতিটি supabaseRest-এ try করে
 * না-হলে in-memory fallback (`storage: 'memory'`)। Node/Edge contract:
 * Node-only (Edge `/api/admin/*` relay-first)। `supabaseRestRequest` ও
 * audit injected — holder `server/adminDbGovernanceNodeDeps.ts`;
 * `node:crypto.randomUUID` → global WebCrypto (runtime-neutral)।
 */
import { Hono } from 'hono';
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
} from '../../types/adminDbGovernance';
import { createAdminDispatchHandler, type DispatchDeps } from './honoRouteKit';

const AREA_RATE = { windowMs: 60_000, max: 600 } as const;

export interface AdminDbGovernanceDeps extends DispatchDeps {
  /** injected — পুরনো route সরাসরি supabaseRest import করত। */
  supabaseRestRequest: (
    pathAndQuery: string,
    method: string,
    body?: unknown,
    prefer?: string
  ) => Promise<unknown>;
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

function numericIdOr400(raw: string | undefined, label: string): number | globalThis.Response {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    return globalThis.Response.json(
      { success: false, error: `Valid numeric ${label} is required.` },
      { status: 400 }
    );
  }
  return id;
}

function safeIdOr400(raw: string | undefined, label: string): string | globalThis.Response {
  const val = String(raw || '').trim();
  if (!isSafeId(val)) {
    return globalThis.Response.json(
      { success: false, error: `Valid ${label} is required.` },
      { status: 400 }
    );
  }
  return val;
}

export function createAdminDbGovernanceRoutes(
  getDeps: AdminDbGovernanceDeps | (() => AdminDbGovernanceDeps)
): Hono {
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

  const candidateOr404 = (id: number): AiDecisionCandidateItem | globalThis.Response => {
    const found = memCandidates.find((cc) => cc.id === id);
    if (!found) {
      return globalThis.Response.json(
        { success: false, error: 'Decision candidate not found.' },
        { status: 404 }
      );
    }
    return found;
  };

  const handler = createAdminDispatchHandler<AdminDbGovernanceDeps>({
    deps: getDeps,
    defaultRateLimit: AREA_RATE,
    run: async (c, d, { resolveActor, audit, path, method }) => {
      const body =
        method === 'GET'
          ? null
          : ((await c.req.json().catch(() => null)) as Record<string, unknown> | null);
      const actorOf = (): string => resolveActor(c.req.raw, body?.actor);

      // =========================================================================
      // 1. AI Decision Candidates & Verified Memories (Rule 13 & Rule 14)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/decisions') {
        const rawStatus = c.req.query('status');
        const statusFilter = typeof rawStatus === 'string' ? rawStatus.trim() : '';
        try {
          const candQuery =
            statusFilter && isSafeId(statusFilter)
              ? `ai_decision_candidates?status=eq.${encodeURIComponent(statusFilter)}&select=*&order=created_at.desc&limit=100`
              : 'ai_decision_candidates?select=*&order=created_at.desc&limit=100';
          const [candidates, verified] = await Promise.all([
            d.supabaseRestRequest(candQuery, 'GET'),
            d.supabaseRestRequest(
              'ai_verified_memories?select=*&order=created_at.desc&limit=100',
              'GET'
            ),
          ]);
          if (Array.isArray(candidates) && Array.isArray(verified)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              candidates: candidates as AiDecisionCandidateItem[],
              verifiedMemories: verified as AiVerifiedMemoryItem[],
            });
          }
        } catch {
          // Fall back cleanly to local store when Supabase is unconfigured/offline
        }

        const filtered = statusFilter
          ? memCandidates.filter((cc) => cc.status === statusFilter)
          : memCandidates;
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          candidates: filtered,
          verifiedMemories: memVerified,
        });
      }

      if (method === 'POST' && /^\/api\/admin\/governance\/decisions\/[^/]+\/promote$/.test(path)) {
        const id = numericIdOr400(c.req.param('id'), 'candidate ID');
        if (id instanceof globalThis.Response) return id;
        const actor = actorOf();
        const taskFamily =
          typeof body?.taskFamily === 'string' ? body.taskFamily.trim().slice(0, 60) : null;

        try {
          const rpcRes = await d.supabaseRestRequest(
            'rpc/admin_promote_decision_candidate',
            'POST',
            { p_candidate_id: id, p_actor: actor, p_task_family: taskFamily },
            'return=representation'
          );
          if (rpcRes) {
            audit(
              actor,
              'DECISION_CANDIDATE_PROMOTED',
              `ai_decision_candidates:${id}`,
              `Promoted candidate #${id} to ai_verified_memories [supabase]`
            );
            return globalThis.Response.json({ success: true, storage: 'supabase', result: rpcRes });
          }
        } catch {
          // Fall back to memory store when Supabase is not configured
        }

        const cand = candidateOr404(id);
        if (cand instanceof globalThis.Response) return cand;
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
        memVerified = [
          memItem,
          ...memVerified.filter((m) => m.record_sha256 !== cand.record_sha256),
        ];
        audit(
          actor,
          'DECISION_CANDIDATE_PROMOTED',
          `ai_decision_candidates:${id}`,
          `Promoted candidate #${id} to verified memory`
        );
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          result: { candidate_id: id, memory_id: memItem.id, status: 'promoted' },
        });
      }

      if (method === 'POST' && /^\/api\/admin\/governance\/decisions\/[^/]+\/reject$/.test(path)) {
        const id = numericIdOr400(c.req.param('id'), 'candidate ID');
        if (id instanceof globalThis.Response) return id;
        const actor = actorOf();
        const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 300) : '';

        try {
          const updated = await d.supabaseRestRequest(
            `ai_decision_candidates?id=eq.${id}`,
            'PATCH',
            { status: 'rejected', ai_verdict: 'trash', ai_reviewed_by: actor },
            'return=representation'
          );
          if (Array.isArray(updated)) {
            if (updated.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Decision candidate not found.' },
                { status: 404 }
              );
            }
            audit(
              actor,
              'DECISION_CANDIDATE_REJECTED',
              `ai_decision_candidates:${id}`,
              reason ? `Rejected #${id}: ${reason}` : `Rejected #${id} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              candidate: updated[0],
            });
          }
        } catch {
          // Fall back to memory store
        }

        const cand = candidateOr404(id);
        if (cand instanceof globalThis.Response) return cand;
        cand.status = 'rejected';
        cand.ai_verdict = 'trash';
        cand.ai_reviewed_by = actor;
        audit(
          actor,
          'DECISION_CANDIDATE_REJECTED',
          `ai_decision_candidates:${id}`,
          reason ? `Rejected #${id}: ${reason}` : `Rejected #${id}`
        );
        return globalThis.Response.json({ success: true, storage: 'memory', candidate: cand });
      }

      if (
        method === 'DELETE' &&
        /^\/api\/admin\/governance\/verified-memories\/[^/]+$/.test(path)
      ) {
        const id = numericIdOr400(c.req.param('id'), 'memory ID');
        if (id instanceof globalThis.Response) return id;
        const actor = resolveActor(c.req.raw);

        try {
          const deleted = await d.supabaseRestRequest(
            `ai_verified_memories?id=eq.${id}`,
            'DELETE',
            undefined,
            'return=representation'
          );
          if (Array.isArray(deleted)) {
            if (deleted.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Verified memory not found.' },
                { status: 404 }
              );
            }
            const candId = Number((deleted[0] as { candidate_id?: unknown }).candidate_id);
            if (Number.isInteger(candId) && candId > 0) {
              await d
                .supabaseRestRequest(
                  `ai_decision_candidates?id=eq.${candId}`,
                  'PATCH',
                  { status: 'rejected', ai_reviewed_by: actor },
                  'return=minimal'
                )
                .catch(() => null);
            }
            audit(
              actor,
              'VERIFIED_MEMORY_REVOKED',
              `ai_verified_memories:${id}`,
              `Revoked verified memory #${id} [supabase]`
            );
            return globalThis.Response.json({ success: true, storage: 'supabase' });
          }
        } catch {
          // Fall back to memory store
        }

        const prevLen = memVerified.length;
        memVerified = memVerified.filter((m) => m.id !== id);
        if (memVerified.length === prevLen) {
          return globalThis.Response.json(
            { success: false, error: 'Verified memory not found.' },
            { status: 404 }
          );
        }
        audit(
          actor,
          'VERIFIED_MEMORY_REVOKED',
          `ai_verified_memories:${id}`,
          `Revoked verified memory #${id}`
        );
        return globalThis.Response.json({ success: true, storage: 'memory' });
      }

      // =========================================================================
      // 2. Self-Evolution Proposals, Storage Bloat & pg_cron Retention Control
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/evolution') {
        const rawStatus = c.req.query('status');
        const statusFilter = typeof rawStatus === 'string' ? rawStatus.trim() : '';
        try {
          const propQuery =
            statusFilter && isSafeId(statusFilter)
              ? `improvement_proposals?status=eq.${encodeURIComponent(statusFilter)}&select=*&order=created_at.desc&limit=100`
              : 'improvement_proposals?select=*&order=created_at.desc&limit=100';
          const [overview, proposals] = await Promise.all([
            d.supabaseRestRequest(
              'rpc/admin_storage_and_cron_overview',
              'POST',
              {},
              'return=representation'
            ),
            d.supabaseRestRequest(propQuery, 'GET'),
          ]);
          if (overview && Array.isArray(proposals)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              overview: overview as StorageAndCronOverview,
              proposals: proposals as ImprovementProposalItem[],
            });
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
          pending_decisions_count: memCandidates.filter(
            (cc) => cc.status === 'pending_verification'
          ).length,
          verified_memories_count: memVerified.length,
          tables: [],
          cron_jobs: memCronJobs,
        };
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          overview: fallbackOverview,
          proposals: filtered,
        });
      }

      if (method === 'PATCH' && /^\/api\/admin\/governance\/proposals\/[^/]+$/.test(path)) {
        const id = numericIdOr400(c.req.param('id'), 'proposal ID');
        if (id instanceof globalThis.Response) return id;
        const allowedStatuses = new Set([
          'PROPOSED',
          'APPROVED',
          'REJECTED',
          'ARCHIVED',
          'ROLLED_BACK',
        ]);
        const nextStatus = String(body?.status || '')
          .trim()
          .toUpperCase();
        if (!allowedStatuses.has(nextStatus)) {
          return globalThis.Response.json(
            {
              success: false,
              error: 'Status must be PROPOSED, APPROVED, REJECTED, ARCHIVED, or ROLLED_BACK.',
            },
            { status: 400 }
          );
        }
        const actor = actorOf();
        const nowIso = new Date().toISOString();

        try {
          const updated = await d.supabaseRestRequest(
            `improvement_proposals?id=eq.${id}`,
            'PATCH',
            { status: nextStatus, reviewed_by: actor, updated_at: nowIso },
            'return=representation'
          );
          if (Array.isArray(updated)) {
            if (updated.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Proposal not found.' },
                { status: 404 }
              );
            }
            audit(
              actor,
              'EVOLUTION_PROPOSAL_REVIEWED',
              `improvement_proposals:${id}`,
              `Marked proposal #${id} -> ${nextStatus} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              proposal: updated[0],
            });
          }
        } catch {
          // Fall back to memory
        }

        const item = memProposals.find((p) => p.id === id);
        if (!item) {
          return globalThis.Response.json(
            { success: false, error: 'Proposal not found.' },
            { status: 404 }
          );
        }
        item.status = nextStatus;
        item.reviewed_by = actor;
        item.updated_at = nowIso;
        audit(
          actor,
          'EVOLUTION_PROPOSAL_REVIEWED',
          `improvement_proposals:${id}`,
          `Marked proposal #${id} -> ${nextStatus}`
        );
        return globalThis.Response.json({ success: true, storage: 'memory', proposal: item });
      }

      if (method === 'POST' && path === '/api/admin/governance/proposals/bulk-status') {
        const allowedStatuses = new Set(['ARCHIVED', 'REJECTED']);
        const nextStatus = String(body?.status || 'ARCHIVED')
          .trim()
          .toUpperCase();
        if (!allowedStatuses.has(nextStatus)) {
          return globalThis.Response.json(
            { success: false, error: 'Bulk transition only supports ARCHIVED or REJECTED.' },
            { status: 400 }
          );
        }
        const actor = actorOf();
        const nowIso = new Date().toISOString();

        try {
          const updated = await d.supabaseRestRequest(
            'improvement_proposals?status=eq.PROPOSED',
            'PATCH',
            { status: nextStatus, reviewed_by: actor, updated_at: nowIso },
            'return=representation'
          );
          if (Array.isArray(updated)) {
            audit(
              actor,
              'EVOLUTION_PROPOSALS_BULK_UPDATED',
              'improvement_proposals',
              `Bulk marked ${updated.length} PROPOSED item(s) -> ${nextStatus} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              updatedCount: updated.length,
            });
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
        audit(
          actor,
          'EVOLUTION_PROPOSALS_BULK_UPDATED',
          'improvement_proposals',
          `Bulk marked ${count} PROPOSED item(s) -> ${nextStatus}`
        );
        return globalThis.Response.json({ success: true, storage: 'memory', updatedCount: count });
      }

      if (method === 'POST' && path === '/api/admin/governance/storage/prune') {
        const target = String(body?.target || 'evolution_logs').trim();
        const retentionDays = clampInt(body?.retentionDays, 1, 365, 7);
        const actor = actorOf();

        /**
         * বাংলা মন্তব্য: **এই তিনটির মধ্যে শুধু evolution_logs-এর টেবিলটা আসলে আছে।**
         *
         * `supabase/migrations` জুড়ে খুঁজলে দেখা যায় `prune_learning_data()` যে পাঁচটা
         * টেবিল থেকে DELETE করে (learning_events, task_outcomes, feedback_events,
         * fitness_snapshots, improvement_runs) তার একটিও কোনো মাইগ্রেশনে CREATE হয়নি,
         * আর `ai_memory`-ও কোথাও তৈরি হয়নি। রিপোতে এদের একটাতেও লেখা হয় না।
         *
         * মানে: ওই দুটো "target" কোনো টেবিল-ই নেই — তাই ওদের prune সফল হলে সেটা
         * প্রমাণ করে শূন্য সারি মুছেছে, অথবা দুটোই ভুল। `expectsTable` সেটা চেক
         * করতে দেয়, আর `tablePresent: false` হলে কেউ যেন "সব পরিষ্কার" না ভাবে।
         */
        const rpcMap: Record<
          string,
          { rpc: string; payload: Record<string, number>; expectsTable: string | null }
        > = {
          evolution_logs: {
            rpc: 'rpc/prune_evolution_logs',
            payload: { retention_days: retentionDays },
            expectsTable: 'evolution_logs',
          },
          learning_data: {
            rpc: 'rpc/prune_learning_data',
            payload: { retention_days: retentionDays },
            expectsTable: null,
          },
          ai_memory: {
            rpc: 'rpc/fn_ai_memory_retention_cleanup',
            payload: { p_days: retentionDays },
            expectsTable: null,
          },
        };

        const chosen = rpcMap[target];
        if (!chosen) {
          return globalThis.Response.json(
            {
              success: false,
              error: 'Target must be evolution_logs, learning_data, or ai_memory.',
            },
            { status: 400 }
          );
        }

        try {
          const deletedCount = await d.supabaseRestRequest(
            chosen.rpc,
            'POST',
            chosen.payload,
            'return=representation'
          );
          if (deletedCount !== null && deletedCount !== undefined) {
            const countNum =
              typeof deletedCount === 'number' ? deletedCount : Number(deletedCount) || 0;
            audit(
              actor,
              'DB_RETENTION_PRUNE',
              target,
              `Pruned ${countNum} row(s) older than ${retentionDays}d [supabase]`
            );
            // বাংলা মন্তব্য: `deletedCount: 0` আর `tablePresent: false` একই জিনিস নয় —
            // প্রথমটা "ছিল, কিছু পুরনো ছিল না", দ্বিতীয়টা "যা মুছতে বলা হলো সেটাই নেই"।
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              target,
              retentionDays,
              deletedCount: countNum,
              tablePresent: chosen.expectsTable !== null,
              note:
                chosen.expectsTable === null
                  ? 'This target has no table defined in any migration; a zero count here means there was nothing to prune, not that the data is clean.'
                  : undefined,
            });
          }
        } catch {
          /**
           * বাংলা মন্তব্য: **Supabase ব্যর্থ হলে "successful prune" দাবি করা যাবে না।**
           * আগে exception গিলে ফেলা হতো, তারপর `success: true, deletedCount: 0` আর
           * "Simulated prune in local memory mode" audit লেখা হতো — ব্যবহারকারী ভাবত
           * retention purge সত্যিই চলেছে। এটা হুবহু সেই বাগ যা #839-এ memory/wipe-তে
           * ঠিক করা হয়েছে, তাই একই নিয়ম: কিছু না মুছলে 502, আর audit-ও লেখা হয় না।
           */
          return globalThis.Response.json(
            {
              success: false,
              storage: 'none',
              error:
                'The database rejected the retention prune; nothing was deleted. ' +
                'This runtime cannot prune without a reachable Supabase configuration.',
            },
            { status: 502 }
          );
        }

        /**
         * বাংলা মন্তব্য: Supabase কনফিগার না থাকলে `supabaseRestRequest` null দেয়।
         * আগে এখানেও "success" ফেরত যেত — এখন পরিষ্কার 503 (prune করা হয়নি)।
         */
        return globalThis.Response.json(
          {
            success: false,
            storage: 'none',
            error:
              'No database is configured for retention prune on this runtime; nothing was deleted.',
          },
          { status: 503 }
        );
      }

      if (method === 'PATCH' && /^\/api\/admin\/governance\/cron\/[^/]+$/.test(path)) {
        const jobId = numericIdOr400(c.req.param('jobId'), 'cron jobId');
        if (jobId instanceof globalThis.Response) return jobId;
        const active = typeof body?.active === 'boolean' ? body.active : null;
        const schedule =
          typeof body?.schedule === 'string' && body.schedule.trim()
            ? body.schedule.trim().slice(0, 80)
            : null;
        if (active === null && schedule === null) {
          return globalThis.Response.json(
            { success: false, error: 'Provide active (boolean) and/or schedule (cron string).' },
            { status: 400 }
          );
        }
        const actor = actorOf();

        try {
          const job = await d.supabaseRestRequest(
            'rpc/admin_update_cron_job',
            'POST',
            { p_jobid: jobId, p_active: active, p_schedule: schedule },
            'return=representation'
          );
          if (job) {
            audit(
              actor,
              'PG_CRON_UPDATED',
              `cron.job:${jobId}`,
              `Updated cron job #${jobId} (active=${active}, schedule=${schedule ?? 'unchanged'}) [supabase]`
            );
            return globalThis.Response.json({ success: true, storage: 'supabase', job });
          }
        } catch {
          // Fall back to memory
        }

        const idx = memCronJobs.findIndex((j) => j.jobid === jobId);
        if (idx === -1) {
          return globalThis.Response.json(
            { success: false, error: 'Cron job not found.' },
            { status: 404 }
          );
        }
        memCronJobs[idx] = {
          ...memCronJobs[idx],
          active: active ?? memCronJobs[idx].active,
          schedule: schedule ?? memCronJobs[idx].schedule,
        };
        audit(actor, 'PG_CRON_UPDATED', `cron.job:${jobId}`, `Updated cron job #${jobId}`);
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          job: memCronJobs[idx],
        });
      }

      // =========================================================================
      // 3. Live Agent Slot Leases & Client Slots (Lease Gate Control)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/slots') {
        try {
          const [leases, clientSlots] = await Promise.all([
            d.supabaseRestRequest('agent_leases?select=*&order=updated_at.desc&limit=100', 'GET'),
            d.supabaseRestRequest(
              'client_slots?select=slot_id,slot_name,tenant_id,role,status,credential_id,provisioned_at,rotated_at,last_verified_at,suspended_reason,updated_at&order=updated_at.desc&limit=100',
              'GET'
            ),
          ]);
          if (Array.isArray(leases) && Array.isArray(clientSlots)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              agentLeases: leases as AgentLeaseItem[],
              clientSlots: clientSlots as ClientSlotItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          agentLeases: memAgentLeases,
          clientSlots: memClientSlots,
        });
      }

      if (
        method === 'POST' &&
        /^\/api\/admin\/governance\/agent-leases\/[^/]+\/release$/.test(path)
      ) {
        const slotId = safeIdOr400(c.req.param('slotId'), 'slotId');
        if (slotId instanceof globalThis.Response) return slotId;
        const actor = actorOf();

        try {
          const released = await d.supabaseRestRequest(
            `agent_leases?slot_id=eq.${encodeURIComponent(slotId)}`,
            'DELETE',
            undefined,
            'return=representation'
          );
          if (Array.isArray(released)) {
            audit(
              actor,
              'AGENT_LEASE_FORCE_RELEASED',
              `agent_leases:${slotId}`,
              `Force-released agent lease ${slotId} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              releasedCount: released.length,
            });
          }
        } catch {
          // Fall back to memory
        }

        const before = memAgentLeases.length;
        memAgentLeases = memAgentLeases.filter((l) => l.slot_id !== slotId);
        audit(
          actor,
          'AGENT_LEASE_FORCE_RELEASED',
          `agent_leases:${slotId}`,
          `Force-released agent lease ${slotId}`
        );
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          releasedCount: before - memAgentLeases.length,
        });
      }

      if (method === 'PATCH' && /^\/api\/admin\/governance\/client-slots\/[^/]+$/.test(path)) {
        const slotId = safeIdOr400(c.req.param('slotId'), 'slotId');
        if (slotId instanceof globalThis.Response) return slotId;
        const action = String(body?.action || '').trim();
        const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 240) : null;
        const actor = actorOf();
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
          return globalThis.Response.json(
            { success: false, error: 'Action must be suspend, activate, or rotate.' },
            { status: 400 }
          );
        }

        try {
          const updated = await d.supabaseRestRequest(
            `client_slots?slot_id=eq.${encodeURIComponent(slotId)}`,
            'PATCH',
            patchPayload,
            'return=representation'
          );
          if (Array.isArray(updated)) {
            if (updated.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Client slot not found.' },
                { status: 404 }
              );
            }
            audit(
              actor,
              `CLIENT_SLOT_${action.toUpperCase()}`,
              `client_slots:${slotId}`,
              `Client slot ${slotId} -> ${action} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              slot: updated[0],
            });
          }
        } catch {
          // Fall back to memory
        }

        const idx = memClientSlots.findIndex((s) => s.slot_id === slotId);
        if (idx === -1) {
          return globalThis.Response.json(
            { success: false, error: 'Client slot not found.' },
            { status: 404 }
          );
        }
        memClientSlots[idx] = { ...memClientSlots[idx], ...patchPayload } as ClientSlotItem;
        audit(
          actor,
          `CLIENT_SLOT_${action.toUpperCase()}`,
          `client_slots:${slotId}`,
          `Client slot ${slotId} -> ${action}`
        );
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          slot: memClientSlots[idx],
        });
      }

      // =========================================================================
      // 4. MCP Tenants & Tenant Quotas (mcp_tenants + tenant_limits)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/tenants') {
        try {
          // বাংলা মন্তব্য: admin_token_hash কখনই সিলেক্ট বা রেসপন্সে পাঠানো হয় না।
          const [tenants, limits] = await Promise.all([
            d.supabaseRestRequest(
              'mcp_tenants?select=id,name,owner_email,type,status,plan,max_clients,max_tools_per_min,max_token_days,allowed_categories,updated_at&order=id.asc',
              'GET'
            ),
            d.supabaseRestRequest(
              'tenant_limits?select=tenant_id,org_name,requests_per_minute,max_tokens_per_day,max_concurrent_sessions,billing_tier,updated_at&order=tenant_id.asc',
              'GET'
            ),
          ]);
          if (Array.isArray(tenants) && Array.isArray(limits)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              tenants: tenants as McpTenantItem[],
              limits: limits as TenantLimitItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          tenants: memTenants,
          limits: memTenantLimits,
        });
      }

      if (method === 'PATCH' && /^\/api\/admin\/governance\/tenants\/[^/]+$/.test(path)) {
        const tenantId = safeIdOr400(c.req.param('tenantId'), 'tenantId');
        if (tenantId instanceof globalThis.Response) return tenantId;
        const actor = actorOf();
        const nowIso = new Date().toISOString();

        const tenantPatch: Record<string, unknown> = { updated_at: nowIso };
        if (body?.status === 'active' || body?.status === 'suspended') {
          tenantPatch.status = body.status;
        }
        if (typeof body?.plan === 'string' && body.plan.trim()) {
          tenantPatch.plan = body.plan.trim().slice(0, 32);
        }
        if (body?.max_clients !== undefined) {
          tenantPatch.max_clients = clampInt(body.max_clients, 1, 1000, 10);
        }
        if (body?.max_tools_per_min !== undefined) {
          tenantPatch.max_tools_per_min = clampInt(body.max_tools_per_min, 1, 50_000, 120);
        }
        if (body?.allowed_categories !== undefined) {
          tenantPatch.allowed_categories = sanitizeStringArray(body.allowed_categories, 30, 60);
        }

        const limitPatch: Record<string, unknown> = { updated_at: nowIso };
        let hasLimitPatch = false;
        if (body?.requests_per_minute !== undefined) {
          limitPatch.requests_per_minute = clampInt(body.requests_per_minute, 1, 100_000, 120);
          hasLimitPatch = true;
        }
        if (body?.max_tokens_per_day !== undefined) {
          limitPatch.max_tokens_per_day = clampInt(
            body.max_tokens_per_day,
            1000,
            1_000_000_000,
            500_000
          );
          hasLimitPatch = true;
        }
        if (body?.max_concurrent_sessions !== undefined) {
          limitPatch.max_concurrent_sessions = clampInt(body.max_concurrent_sessions, 1, 5000, 10);
          hasLimitPatch = true;
        }

        try {
          const updatedTenant = await d.supabaseRestRequest(
            `mcp_tenants?id=eq.${encodeURIComponent(tenantId)}&select=id,name,owner_email,type,status,plan,max_clients,max_tools_per_min,max_token_days,allowed_categories,updated_at`,
            'PATCH',
            tenantPatch,
            'return=representation'
          );
          if (hasLimitPatch) {
            await d
              .supabaseRestRequest(
                `tenant_limits?tenant_id=eq.${encodeURIComponent(tenantId)}`,
                'PATCH',
                limitPatch,
                'return=minimal'
              )
              .catch(() => null);
          }
          if (Array.isArray(updatedTenant)) {
            if (updatedTenant.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Tenant not found.' },
                { status: 404 }
              );
            }
            audit(
              actor,
              'MCP_TENANT_UPDATED',
              `mcp_tenants:${tenantId}`,
              `Updated tenant quotas/status for ${tenantId} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              tenant: updatedTenant[0],
            });
          }
        } catch {
          // Fall back to memory
        }

        const tIdx = memTenants.findIndex((t) => t.id === tenantId);
        if (tIdx === -1) {
          return globalThis.Response.json(
            { success: false, error: 'Tenant not found.' },
            { status: 404 }
          );
        }
        memTenants[tIdx] = { ...memTenants[tIdx], ...tenantPatch } as McpTenantItem;
        if (hasLimitPatch) {
          const lIdx = memTenantLimits.findIndex((l) => l.tenant_id === tenantId);
          if (lIdx !== -1) {
            memTenantLimits[lIdx] = { ...memTenantLimits[lIdx], ...limitPatch } as TenantLimitItem;
          }
        }
        audit(
          actor,
          'MCP_TENANT_UPDATED',
          `mcp_tenants:${tenantId}`,
          `Updated tenant quotas/status for ${tenantId}`
        );
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          tenant: memTenants[tIdx],
        });
      }

      // =========================================================================
      // 5. Persistent Feature Flags (rollout_percentage & allowed_users)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/feature-flags') {
        try {
          const rows = await d.supabaseRestRequest(
            'feature_flags?select=feature_name,enabled,rollout_percentage,allowed_users,description&order=feature_name.asc',
            'GET'
          );
          if (Array.isArray(rows)) {
            return globalThis.Response.json({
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
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          flags: Array.from(memFeatureFlags.values()),
        });
      }

      if (method === 'PUT' && /^\/api\/admin\/governance\/feature-flags\/[^/]+$/.test(path)) {
        const featureName = safeIdOr400(c.req.param('featureName'), 'featureName');
        if (featureName instanceof globalThis.Response) return featureName;
        const actor = actorOf();
        const item: DbFeatureFlagItem = {
          feature_name: featureName,
          enabled: Boolean(body?.enabled),
          rollout_percentage: clampInt(body?.rollout_percentage, 0, 100, 100),
          allowed_users: sanitizeStringArray(body?.allowed_users, 100, 120),
          description: String(body?.description || '')
            .trim()
            .slice(0, 300),
        };

        try {
          const saved = await d.supabaseRestRequest(
            'feature_flags?on_conflict=feature_name',
            'POST',
            item,
            'resolution=merge-duplicates,return=representation'
          );
          if (Array.isArray(saved)) {
            audit(
              actor,
              'DB_FEATURE_FLAG_UPSERTED',
              `feature_flags:${featureName}`,
              `enabled=${item.enabled}, rollout=${item.rollout_percentage}% [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              flag: saved[0] || item,
            });
          }
        } catch {
          // Fall back to memory
        }

        memFeatureFlags.set(featureName, item);
        audit(
          actor,
          'DB_FEATURE_FLAG_UPSERTED',
          `feature_flags:${featureName}`,
          `enabled=${item.enabled}, rollout=${item.rollout_percentage}%`
        );
        return globalThis.Response.json({ success: true, storage: 'memory', flag: item });
      }

      // =========================================================================
      // 6. Runtime AI Guardrails (public.guardrails)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/guardrails') {
        try {
          const rows = await d.supabaseRestRequest(
            'guardrails?select=*&order=priority.asc,created_at.desc&limit=100',
            'GET'
          );
          if (Array.isArray(rows)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              guardrails: rows as DbGuardrailItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          guardrails: memGuardrails,
        });
      }

      if (method === 'POST' && path === '/api/admin/governance/guardrails') {
        const layerName = String(body?.layer_name || '')
          .trim()
          .slice(0, 80);
        if (!layerName) {
          return globalThis.Response.json(
            { success: false, error: 'layer_name is required.' },
            { status: 400 }
          );
        }
        const priority = clampInt(body?.priority, 1, 1000, 100);
        const isActive = body?.is_active !== false;
        const ruleDefinition =
          body?.rule_definition && typeof body.rule_definition === 'object'
            ? (body.rule_definition as Record<string, unknown>)
            : {};
        const actor = actorOf();

        try {
          const created = await d.supabaseRestRequest(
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
            audit(
              actor,
              'GUARDRAIL_CREATED',
              `guardrails:${layerName}`,
              `Created guardrail ${layerName} (priority=${priority}) [supabase]`
            );
            return globalThis.Response.json(
              { success: true, storage: 'supabase', guardrail: created[0] },
              { status: 201 }
            );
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
        audit(
          actor,
          'GUARDRAIL_CREATED',
          `guardrails:${layerName}`,
          `Created guardrail ${layerName} (priority=${priority})`
        );
        return globalThis.Response.json(
          { success: true, storage: 'memory', guardrail: item },
          { status: 201 }
        );
      }

      if (method === 'PATCH' && /^\/api\/admin\/governance\/guardrails\/[^/]+$/.test(path)) {
        const id = safeIdOr400(c.req.param('id'), 'guardrail ID');
        if (id instanceof globalThis.Response) return id;
        const actor = actorOf();
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (typeof body?.is_active === 'boolean') patch.is_active = body.is_active;
        if (body?.priority !== undefined) {
          patch.priority = clampInt(body.priority, 1, 1000, 100);
        }
        if (body?.rule_definition && typeof body.rule_definition === 'object') {
          patch.rule_definition = body.rule_definition;
        }

        try {
          const updated = await d.supabaseRestRequest(
            `guardrails?id=eq.${encodeURIComponent(id)}`,
            'PATCH',
            patch,
            'return=representation'
          );
          if (Array.isArray(updated)) {
            if (updated.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Guardrail not found.' },
                { status: 404 }
              );
            }
            audit(
              actor,
              'GUARDRAIL_UPDATED',
              `guardrails:${id}`,
              `Updated guardrail ${id} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              guardrail: updated[0],
            });
          }
        } catch {
          // Fall back to memory
        }

        const idx = memGuardrails.findIndex((g) => g.id === id);
        if (idx === -1) {
          return globalThis.Response.json(
            { success: false, error: 'Guardrail not found.' },
            { status: 404 }
          );
        }
        memGuardrails[idx] = { ...memGuardrails[idx], ...patch } as DbGuardrailItem;
        audit(actor, 'GUARDRAIL_UPDATED', `guardrails:${id}`, `Updated guardrail ${id}`);
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          guardrail: memGuardrails[idx],
        });
      }

      // =========================================================================
      // 7. Community BYOK Keys & Bonus Quotas (user_contributed_api_keys + user_bonus_quotas)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/community-keys') {
        try {
          // বাংলা মন্তব্য: সিকিউরিটি নীতিমালা অনুযায়ী encrypted_key কখনোই সিলেক্ট করা হয় না।
          const [keys, quotas] = await Promise.all([
            d.supabaseRestRequest(
              'user_contributed_api_keys?select=id,user_id,provider,key_fingerprint,key_hint,status,bonus_weight,last_verified_at,created_at,updated_at&order=created_at.desc&limit=100',
              'GET'
            ),
            d.supabaseRestRequest(
              'user_bonus_quotas?select=user_id,valid_keys_count,daily_bonus_tokens,updated_at&order=updated_at.desc&limit=100',
              'GET'
            ),
          ]);
          if (Array.isArray(keys) && Array.isArray(quotas)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              keys: keys as CommunityContributedKeyItem[],
              quotas: quotas as UserBonusQuotaItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          keys: memCommunityKeys,
          quotas: memBonusQuotas,
        });
      }

      if (method === 'PATCH' && /^\/api\/admin\/governance\/community-keys\/[^/]+$/.test(path)) {
        const id = safeIdOr400(c.req.param('id'), 'key ID');
        if (id instanceof globalThis.Response) return id;
        const actor = actorOf();
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        const allowedStatuses = new Set(['active', 'revoked', 'invalid', 'rate_limited']);
        if (typeof body?.status === 'string' && allowedStatuses.has(body.status)) {
          patch.status = body.status;
        }
        if (body?.bonus_weight !== undefined) {
          patch.bonus_weight = clampInt(body.bonus_weight, 0, 100, 1);
        }

        try {
          const updated = await d.supabaseRestRequest(
            `user_contributed_api_keys?id=eq.${encodeURIComponent(id)}&select=id,user_id,provider,key_fingerprint,key_hint,status,bonus_weight,last_verified_at,created_at,updated_at`,
            'PATCH',
            patch,
            'return=representation'
          );
          if (Array.isArray(updated)) {
            if (updated.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Contributed key not found.' },
                { status: 404 }
              );
            }
            audit(
              actor,
              'COMMUNITY_KEY_MODERATED',
              `user_contributed_api_keys:${id}`,
              `Moderated community key ${id} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              key: updated[0],
            });
          }
        } catch {
          // Fall back to memory
        }

        const idx = memCommunityKeys.findIndex((k) => k.id === id);
        if (idx === -1) {
          return globalThis.Response.json(
            { success: false, error: 'Contributed key not found.' },
            { status: 404 }
          );
        }
        memCommunityKeys[idx] = {
          ...memCommunityKeys[idx],
          ...patch,
        } as CommunityContributedKeyItem;
        audit(
          actor,
          'COMMUNITY_KEY_MODERATED',
          `user_contributed_api_keys:${id}`,
          `Moderated community key ${id}`
        );
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          key: memCommunityKeys[idx],
        });
      }

      // =========================================================================
      // 8. Crawler & Source Domain Policies (crawl_policies — Rule 12)
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/crawl-policies') {
        try {
          const rows = await d.supabaseRestRequest(
            'crawl_policies?select=id,tenant_id,name,is_active,max_depth,max_results,default_rate_limit_per_min,request_timeout_seconds,cache_ttl_hours,allowed_domains,blocked_domains,updated_at&order=id.asc',
            'GET'
          );
          if (Array.isArray(rows)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              policies: rows as CrawlPolicyItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          policies: memCrawlPolicies,
        });
      }

      if (method === 'PUT' && /^\/api\/admin\/governance\/crawl-policies\/[^/]+$/.test(path)) {
        const id = safeIdOr400(c.req.param('id'), 'policy id');
        if (id instanceof globalThis.Response) return id;
        const actor = actorOf();
        const nowIso = new Date().toISOString();
        const policy: CrawlPolicyItem = {
          id,
          tenant_id:
            typeof body?.tenant_id === 'string' && isSafeId(body.tenant_id)
              ? body.tenant_id
              : 'tenant_default',
          name: String(body?.name || 'Crawler Policy')
            .trim()
            .slice(0, 120),
          is_active: body?.is_active !== false,
          max_depth: clampInt(body?.max_depth, 1, 10, 2),
          max_results: clampInt(body?.max_results, 1, 100, 10),
          default_rate_limit_per_min: clampInt(body?.default_rate_limit_per_min, 1, 600, 30),
          request_timeout_seconds: clampInt(body?.request_timeout_seconds, 2, 60, 12),
          cache_ttl_hours: clampInt(body?.cache_ttl_hours, 0, 720, 24),
          allowed_domains: sanitizeStringArray(body?.allowed_domains, 100, 120),
          blocked_domains: sanitizeStringArray(body?.blocked_domains, 100, 120),
          updated_at: nowIso,
        };

        try {
          const saved = await d.supabaseRestRequest(
            'crawl_policies?on_conflict=id',
            'POST',
            policy,
            'resolution=merge-duplicates,return=representation'
          );
          if (Array.isArray(saved)) {
            audit(
              actor,
              'CRAWL_POLICY_UPSERTED',
              `crawl_policies:${id}`,
              `Updated crawl policy ${id} (blocked=${policy.blocked_domains.length}) [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              policy: saved[0] || policy,
            });
          }
        } catch {
          // Fall back to memory
        }

        const idx = memCrawlPolicies.findIndex((p) => p.id === id);
        if (idx === -1) memCrawlPolicies = [...memCrawlPolicies, policy];
        else memCrawlPolicies[idx] = policy;
        audit(actor, 'CRAWL_POLICY_UPSERTED', `crawl_policies:${id}`, `Updated crawl policy ${id}`);
        return globalThis.Response.json({ success: true, storage: 'memory', policy });
      }

      // =========================================================================
      // 9. WebAuthn Passkey Revocation & System Auto-Incidents Sync
      // =========================================================================
      if (method === 'GET' && path === '/api/admin/governance/passkeys') {
        try {
          // বাংলা মন্তব্য: public_key_spki বাদ দিয়ে কেবল ডিভাইস মেটাডেটা ও revoked স্ট্যাটাস রিটার্ন করা হয়।
          const rows = await d.supabaseRestRequest(
            'user_passkeys?select=credential_id,user_id,role,device_name,counter,created_at,last_used_at,revoked&order=created_at.desc&limit=100',
            'GET'
          );
          if (Array.isArray(rows)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              passkeys: rows as UserPasskeyAdminItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          passkeys: memPasskeys,
        });
      }

      if (method === 'PATCH' && /^\/api\/admin\/governance\/passkeys\/[^/]+$/.test(path)) {
        const credentialId = safeIdOr400(c.req.param('credentialId'), 'credentialId');
        if (credentialId instanceof globalThis.Response) return credentialId;
        const revoked = Boolean(body?.revoked);
        const actor = actorOf();

        try {
          const updated = await d.supabaseRestRequest(
            `user_passkeys?credential_id=eq.${encodeURIComponent(credentialId)}&select=credential_id,user_id,role,device_name,counter,created_at,last_used_at,revoked`,
            'PATCH',
            { revoked },
            'return=representation'
          );
          if (Array.isArray(updated)) {
            if (updated.length === 0) {
              return globalThis.Response.json(
                { success: false, error: 'Passkey not found.' },
                { status: 404 }
              );
            }
            audit(
              actor,
              revoked ? 'PASSKEY_REVOKED' : 'PASSKEY_RESTORED',
              `user_passkeys:${credentialId}`,
              `Passkey ${credentialId} revoked=${revoked} [supabase]`
            );
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              passkey: updated[0],
            });
          }
        } catch {
          // Fall back to memory
        }

        const idx = memPasskeys.findIndex((p) => p.credential_id === credentialId);
        if (idx === -1) {
          return globalThis.Response.json(
            { success: false, error: 'Passkey not found.' },
            { status: 404 }
          );
        }
        memPasskeys[idx] = { ...memPasskeys[idx], revoked };
        audit(
          actor,
          revoked ? 'PASSKEY_REVOKED' : 'PASSKEY_RESTORED',
          `user_passkeys:${credentialId}`,
          `Passkey ${credentialId} revoked=${revoked}`
        );
        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          passkey: memPasskeys[idx],
        });
      }

      if (method === 'GET' && path === '/api/admin/governance/system-incidents') {
        try {
          const rows = await d.supabaseRestRequest(
            'system_incidents?select=id,incident_type,severity,is_auto_resolved,remediation_log,resolved_at&limit=50',
            'GET'
          );
          if (Array.isArray(rows)) {
            return globalThis.Response.json({
              success: true,
              storage: 'supabase',
              systemIncidents: rows as SystemAutoIncidentItem[],
            });
          }
        } catch {
          // Fall back cleanly
        }

        return globalThis.Response.json({
          success: true,
          storage: 'memory',
          systemIncidents: memSystemIncidents,
        });
      }

      return globalThis.Response.json({ success: false, error: 'Not found.' }, { status: 404 });
    },
  });

  const app = new Hono();
  app.on('GET', '/api/admin/governance/decisions', handler);
  app.on('POST', '/api/admin/governance/decisions/:id/promote', handler);
  app.on('POST', '/api/admin/governance/decisions/:id/reject', handler);
  app.on('DELETE', '/api/admin/governance/verified-memories/:id', handler);
  app.on('GET', '/api/admin/governance/evolution', handler);
  app.on('PATCH', '/api/admin/governance/proposals/:id', handler);
  app.on('POST', '/api/admin/governance/proposals/bulk-status', handler);
  app.on('POST', '/api/admin/governance/storage/prune', handler);
  app.on('PATCH', '/api/admin/governance/cron/:jobId', handler);
  app.on('GET', '/api/admin/governance/slots', handler);
  app.on('POST', '/api/admin/governance/agent-leases/:slotId/release', handler);
  app.on('PATCH', '/api/admin/governance/client-slots/:slotId', handler);
  app.on('GET', '/api/admin/governance/tenants', handler);
  app.on('PATCH', '/api/admin/governance/tenants/:tenantId', handler);
  app.on('GET', '/api/admin/governance/feature-flags', handler);
  app.on('PUT', '/api/admin/governance/feature-flags/:featureName', handler);
  app.on('GET', '/api/admin/governance/guardrails', handler);
  app.on('POST', '/api/admin/governance/guardrails', handler);
  app.on('PATCH', '/api/admin/governance/guardrails/:id', handler);
  app.on('GET', '/api/admin/governance/community-keys', handler);
  app.on('PATCH', '/api/admin/governance/community-keys/:id', handler);
  app.on('GET', '/api/admin/governance/crawl-policies', handler);
  app.on('PUT', '/api/admin/governance/crawl-policies/:id', handler);
  app.on('GET', '/api/admin/governance/passkeys', handler);
  app.on('PATCH', '/api/admin/governance/passkeys/:credentialId', handler);
  app.on('GET', '/api/admin/governance/system-incidents', handler);
  return app;
}
