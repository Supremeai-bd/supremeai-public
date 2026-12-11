import type { Hono } from 'hono';
import type { AgentLeaseItem, ClientSlotItem } from '../../../types/adminDbGovernance';
import { createGovernanceRouter, safeIdOr400, type AdminDbGovernanceDeps } from './shared';

// বাংলা মন্তব্য: slot state এক router instance-এ স্থায়ী; অন্য instance-এর সঙ্গে ভাগ হয় না।
export function createSlotRoutes(
  getDeps: AdminDbGovernanceDeps | (() => AdminDbGovernanceDeps)
): Hono {
  let memAgentLeases: AgentLeaseItem[] = [];
  const memClientSlots: ClientSlotItem[] = [];
  return createGovernanceRouter({
    deps: getDeps,
    routes: [
      ['GET', '/api/admin/governance/slots'],
      ['POST', '/api/admin/governance/agent-leases/:slotId/release'],
      ['PATCH', '/api/admin/governance/client-slots/:slotId'],
    ],
    run: async (c, d, { resolveActor, audit, path, method, body, actorOf }) => {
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
}
