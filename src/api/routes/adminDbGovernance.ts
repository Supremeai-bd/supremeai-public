import type { Hono } from 'hono';
import type {
  AgentLeaseItem,
  AiDecisionCandidateItem,
  AiVerifiedMemoryItem,
  ClientSlotItem,
  ImprovementProposalItem,
  PgCronJobItem,
  StorageAndCronOverview,
} from '../../types/adminDbGovernance';
import {
  createGovernanceRouter,
  isSafeId,
  clampInt,
  numericIdOr400,
  safeIdOr400,
  type AdminDbGovernanceDeps,
} from './adminDbGovernance/shared';
import { createPolicyRoutes } from './adminDbGovernance/policies';
export type { AdminDbGovernanceDeps } from './adminDbGovernance/shared';

export function createAdminDbGovernanceRoutes(
  getDeps: AdminDbGovernanceDeps | (() => AdminDbGovernanceDeps)
): Hono {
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

  const app = createGovernanceRouter({
    deps: getDeps,
    routes: [
      ['GET', '/api/admin/governance/decisions'],
      ['POST', '/api/admin/governance/decisions/:id/promote'],
      ['POST', '/api/admin/governance/decisions/:id/reject'],
      ['DELETE', '/api/admin/governance/verified-memories/:id'],
      ['GET', '/api/admin/governance/evolution'],
      ['PATCH', '/api/admin/governance/proposals/:id'],
      ['POST', '/api/admin/governance/proposals/bulk-status'],
      ['POST', '/api/admin/governance/storage/prune'],
      ['PATCH', '/api/admin/governance/cron/:jobId'],
      ['GET', '/api/admin/governance/slots'],
      ['POST', '/api/admin/governance/agent-leases/:slotId/release'],
      ['PATCH', '/api/admin/governance/client-slots/:slotId'],
    ],
    run: async (c, d, { resolveActor, audit, path, method, body, actorOf }) => {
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

      return null;
    },
  });
  return app.route('/', createPolicyRoutes(getDeps));
}
