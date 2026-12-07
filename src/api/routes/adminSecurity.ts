import { Hono } from 'hono';
import { createGuardedHandler } from './honoRouteKit';

/**
 * Admin Security — WAF IP blacklist + live security events + audit log
 * (Hono port, W6 #582)।
 *
 * বাংলা মন্তব্য: হার্ডকোডেড ভুয়া sec_ev_01..03 থ্রেট লগ সম্পূর্ণ বাদ দিয়ে
 * লাইভ Supabase `audit_logs` ও `mcp_audit_events` এবং রানটাইম অডিট রেকর্ড থেকে
 * প্রকৃত সিকিউরিটি ইভেন্ট দেখানো হয়।
 *
 * Node/Edge contract: Node-only (Edge `/api/admin/*` relay-first)। Supabase,
 * audit ও area-guard সব injected — holder `server/adminSecurityNodeDeps.ts`;
 * `tool-access` গ্রুপ আলাদা ফাইল (`adminToolAccess.ts`), দুটোতেই Express
 * L358-এর ৬০০/মিনিট area limit in-route (Hono mount L358-এর আগে)। পুরোনো
 * Express `routes/admin/security.ts` মুছে ফেলা।
 */
import type { AdminToolAccessDeps } from './adminToolAccess';

export interface BlockedIp {
  ip: string;
  reason: string;
  date: string;
}

interface SecurityEvent {
  id: string;
  timestamp: string;
  severity: 'critical' | 'medium' | 'high';
  category: 'prompt_injection' | 'rate_limit_exceeded' | 'suspicious_ip';
  sourceIp: string;
  customerEmail: string;
  description: string;
  blocked: boolean;
}

interface RuntimeAuditLike {
  id?: string;
  timestamp?: string;
  actor?: string;
  action?: string;
  resource?: string;
  details?: string;
  ipAddress?: string;
}

export interface AdminSecurityDeps extends AdminToolAccessDeps {
  blockedIps?: BlockedIp[];
  auditRecords?: unknown[];
  persistPlatformState?: () => void;
}

const AREA_RATE = { windowMs: 60_000, max: 600 } as const;

const SECURITY_ACTION_RE =
  /waf|block|fail|denied|reject|rate_limit|throttle|inject|dlp|quarantine|step_up_failed|suspicious/i;

function classifySecurityAction(
  action: string,
  details: string
): {
  category: SecurityEvent['category'];
  severity: SecurityEvent['severity'];
} {
  const hay = `${action} ${details}`.toLowerCase();
  if (hay.includes('inject') || hay.includes('dlp') || hay.includes('jailbreak')) {
    return { category: 'prompt_injection', severity: 'critical' };
  }
  if (hay.includes('rate_limit') || hay.includes('throttle') || hay.includes('429')) {
    return { category: 'rate_limit_exceeded', severity: 'medium' };
  }
  return {
    category: 'suspicious_ip',
    severity: hay.includes('waf') || hay.includes('block') ? 'high' : 'medium',
  };
}

async function loadLiveSecurityEvents(
  d: AdminSecurityDeps,
  blockedIps: BlockedIp[],
  auditRecords: unknown[]
): Promise<{ events: SecurityEvent[]; fromSupabase: boolean }> {
  const events: SecurityEvent[] = [];
  const seenIds = new Set<string>();
  let fromSupabase = false;

  if (d.supabase?.isConfigured()) {
    const [auditRows, mcpRows] = await Promise.all([
      d.supabase
        .rest(
          'audit_logs?select=id,actor,action,resource,details,error_message,ip_address,status,created_at&order=created_at.desc&limit=80',
          'GET'
        )
        .catch(() => null),
      d.supabase
        .rest(
          'mcp_audit_events?select=id,ts,tenant_id,agent_id,tool,result_status,error&order=ts.desc&limit=40',
          'GET'
        )
        .catch(() => null),
    ]);

    if (Array.isArray(auditRows)) {
      fromSupabase = true;
      for (const row of auditRows as Array<Record<string, unknown>>) {
        const action = String(row.action || '');
        const details = String(row.details || row.error_message || row.resource || '');
        const status = String(row.status || '').toLowerCase();
        if (
          !SECURITY_ACTION_RE.test(`${action} ${details}`) &&
          status !== 'blocked' &&
          status !== 'denied'
        ) {
          continue;
        }
        const id = String(row.id || `sb_sec_${events.length}`);
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        const cls = classifySecurityAction(action, details);
        events.push({
          id,
          timestamp: row.created_at ? new Date(String(row.created_at)).toLocaleString() : 'Live',
          severity: cls.severity,
          category: cls.category,
          sourceIp: String(row.ip_address || '0.0.0.0'),
          customerEmail: String(row.actor || 'unauthenticated'),
          description: details || action,
          blocked: true,
        });
      }
    }

    if (Array.isArray(mcpRows)) {
      fromSupabase = true;
      for (const row of mcpRows as Array<Record<string, unknown>>) {
        const resultStatus = String(row.result_status || '').toLowerCase();
        const errText = String(row.error || '');
        if (
          !errText &&
          resultStatus !== 'error' &&
          resultStatus !== 'blocked' &&
          resultStatus !== 'denied'
        ) {
          continue;
        }
        const id = `mcp_${String(row.id || events.length)}`;
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        const cls = classifySecurityAction(String(row.tool || ''), errText);
        events.push({
          id,
          timestamp: row.ts ? new Date(String(row.ts)).toLocaleString() : 'Live',
          severity: cls.severity,
          category: cls.category,
          sourceIp: 'mcp-gateway',
          customerEmail: String(row.agent_id || row.tenant_id || 'mcp-client'),
          description: errText || `MCP tool ${String(row.tool || 'call')} reported ${resultStatus}`,
          blocked: resultStatus === 'blocked' || resultStatus === 'denied',
        });
      }
    }
  }

  for (const raw of auditRecords as RuntimeAuditLike[]) {
    const action = String(raw?.action || '');
    const details = String(raw?.details || '');
    if (!SECURITY_ACTION_RE.test(`${action} ${details}`)) continue;
    const id = String(raw?.id || `rt_sec_${events.length}`);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const cls = classifySecurityAction(action, details);
    events.push({
      id,
      timestamp: String(raw?.timestamp || 'Recent'),
      severity: cls.severity,
      category: cls.category,
      sourceIp: String(raw?.ipAddress || '127.0.0.1'),
      customerEmail: String(raw?.actor || 'system-operator'),
      description: `${action}: ${details || String(raw?.resource || '')}`,
      blocked: true,
    });
  }

  for (const b of blockedIps) {
    const id = `waf_${b.ip}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    events.push({
      id,
      timestamp: b.date,
      severity: 'high',
      category: 'suspicious_ip',
      sourceIp: b.ip,
      customerEmail: 'waf-blocklist',
      description: b.reason,
      blocked: true,
    });
  }

  return { events: events.slice(0, 100), fromSupabase };
}

export function createAdminSecurityRoutes(
  deps: AdminSecurityDeps | (() => AdminSecurityDeps)
): Hono {
  const app = new Hono();

  const handle = createGuardedHandler<AdminSecurityDeps>({
    deps,
    defaultRateLimit: AREA_RATE,
    run: async (c, d) => {
      const blockedIps = d.blockedIps ?? [];
      const auditRecords = d.auditRecords ?? [];
      const resolveActor = (request?: Request, explicitActor?: unknown): string =>
        d.resolveAuditActor
          ? d.resolveAuditActor(request, explicitActor)
          : typeof explicitActor === 'string' && explicitActor.trim()
            ? explicitActor.trim()
            : 'admin';
      const audit = (
        actor: string,
        action: string,
        resource: string,
        details: string,
        request?: Request
      ): void => {
        d.recordAudit?.(actor, action, resource, details, request);
      };
      const eventsFor = async (): Promise<SecurityEvent[]> =>
        (await loadLiveSecurityEvents(d, blockedIps, auditRecords)).events;

      const pathname = c.req.path;

      // ── WAF blocklist + live security events. ──
      if (pathname === '/api/admin/security' && c.req.method === 'GET') {
        const { events: securityEvents, fromSupabase } = await loadLiveSecurityEvents(
          d,
          blockedIps,
          auditRecords
        );
        return c.json({
          blockedIps,
          securityEvents,
          provenance: fromSupabase ? 'live-supabase' : 'runtime-memory',
        });
      }

      // ── Block an IP (dedup) → persist + audit. ──
      if (pathname === '/api/admin/security/block-ip' && c.req.method === 'POST') {
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const { ip, reason } = body || {};
        if (!ip || !String(ip).trim()) {
          return c.json({ error: 'IP address is required.' }, 400);
        }
        const cleanIp = String(ip).trim();
        if (!blockedIps.some((b) => b.ip === cleanIp)) {
          blockedIps.unshift({
            ip: cleanIp,
            reason: String(reason || 'Manual administrative block').trim(),
            date: new Date().toISOString(),
          });
        }
        d.persistPlatformState?.();
        audit(
          resolveActor(c.req.raw, body?.actor),
          'WAF_BLOCK_IP',
          `IP: ${cleanIp}`,
          (reason as string) || 'Manual administrative block',
          c.req.raw
        );
        const securityEvents = await eventsFor();
        return c.json({ success: true, blockedIps, securityEvents });
      }

      // ── Unblock an IP (malformed % encoding → 400, URIError 500 নয়)। ──
      if (pathname.startsWith('/api/admin/security/block-ip/') && c.req.method === 'DELETE') {
        let targetIp: string;
        try {
          targetIp = decodeURIComponent(String(c.req.param('ip') ?? ''));
        } catch {
          return c.json({ error: 'Invalid IP encoding.' }, 400);
        }
        const filtered = blockedIps.filter((b) => b.ip !== targetIp);
        blockedIps.length = 0;
        blockedIps.push(...filtered);
        d.persistPlatformState?.();
        audit(
          resolveActor(c.req.raw),
          'WAF_UNBLOCK_IP',
          `IP: ${targetIp}`,
          'Removed IP from WAF blacklist',
          c.req.raw
        );
        const securityEvents = await eventsFor();
        return c.json({ success: true, blockedIps, securityEvents });
      }

      // ── Audit log (live Supabase `audit_logs`, fallback runtime memory)। ──
      if (pathname === '/api/admin/audit' && c.req.method === 'GET') {
        if (d.supabase?.isConfigured()) {
          const rows = await d.supabase
            .rest(
              'audit_logs?select=id,actor,action,resource,details,ip_address,created_at&order=created_at.desc&limit=200',
              'GET'
            )
            .catch(() => null);
          if (Array.isArray(rows)) {
            const mapped = rows.map((l: Record<string, unknown>) => ({
              id: String(l.id || ''),
              timestamp: l.created_at ? new Date(String(l.created_at)).toISOString() : '',
              actor: String(l.actor || 'system'),
              action: String(l.action || ''),
              resource: String(l.resource || ''),
              details: String(l.details || ''),
              ipAddress: String(l.ip_address || ''),
            }));
            return c.json({ auditRecords: mapped, provenance: 'live-supabase' });
          }
        }
        return c.json({ auditRecords, provenance: 'runtime-memory' });
      }

      return c.json({ success: false, error: 'Not found.' }, 404);
    },
  });

  app.on('GET', '/api/admin/security', handle);
  app.on('POST', '/api/admin/security/block-ip', handle);
  app.on('DELETE', '/api/admin/security/block-ip/:ip', handle);
  app.on('GET', '/api/admin/audit', handle);
  return app;
}
