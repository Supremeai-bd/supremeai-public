import { createEvolutionRoutes } from './evolution';
import type { Hono } from 'hono';
import type {
  AiDecisionCandidateItem,
  AiVerifiedMemoryItem,
} from '../../../types/adminDbGovernance';
import {
  createGovernanceRouter,
  isSafeId,
  numericIdOr400,
  type AdminDbGovernanceDeps,
} from './shared';

export function createLearningRoutes(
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

      return null;
    },
  });
  return app.route(
    '/',
    createEvolutionRoutes(
      getDeps,
      () => memVerified.length,
      () => memCandidates.filter((cc) => cc.status === 'pending_verification').length
    )
  );
}
