import type { Hono } from 'hono';
import type {
  SystemAutoIncidentItem,
  UserPasskeyAdminItem,
} from '../../../types/adminDbGovernance';
import { createGovernanceRouter, safeIdOr400, type AdminDbGovernanceDeps } from './shared';

export function createAccessRoutes(
  getDeps: AdminDbGovernanceDeps | (() => AdminDbGovernanceDeps)
): Hono {
  const memPasskeys: UserPasskeyAdminItem[] = [];
  const memSystemIncidents: SystemAutoIncidentItem[] = [];

  const app = createGovernanceRouter({
    deps: getDeps,
    routes: [
      ['GET', '/api/admin/governance/passkeys'],
      ['PATCH', '/api/admin/governance/passkeys/:credentialId'],
      ['GET', '/api/admin/governance/system-incidents'],
    ],
    run: async (c, d, { audit, path, method, body, actorOf }) => {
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

      return null;
    },
  });
  return app;
}
