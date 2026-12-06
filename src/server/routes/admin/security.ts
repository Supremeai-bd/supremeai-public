import type { Express, Request, Response } from 'express';
import { isSupabaseAdminConfigured, supabaseRestRequest } from '../../supabaseRest';
import type { AdminAuditContext } from './customers';
import { registerAdminToolAccessRoutes, type AdminToolAccessContext } from './toolAccess';

/**
 * Admin Security — WAF IP blacklist + live security events + audit log
 *
 * বাংলা মন্তব্য: হার্ডকোডেড ভুয়া sec_ev_01..03 থ্রেট লগ সম্পূর্ণ বাদ দিয়ে
 * লাইভ Supabase `audit_logs` ও `mcp_audit_events` এবং রানটাইম অডিট রেকর্ড থেকে প্রকৃত সিকিউরিটি ইভেন্ট দেখানো হয়।
 */

interface BlockedIp {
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

export interface AdminSecurityContext extends AdminAuditContext, AdminToolAccessContext {
  blockedIps: BlockedIp[];
  auditRecords: unknown[];
  persistPlatformState: () => void;
}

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
  blockedIps: BlockedIp[],
  auditRecords: unknown[]
): Promise<{ events: SecurityEvent[]; fromSupabase: boolean }> {
  const events: SecurityEvent[] = [];
  const seenIds = new Set<string>();
  let fromSupabase = false;

  if (isSupabaseAdminConfigured()) {
    const [auditRows, mcpRows] = await Promise.all([
      supabaseRestRequest(
        'audit_logs?select=id,actor,action,resource,details,error_message,ip_address,status,created_at&order=created_at.desc&limit=80',
        'GET'
      ).catch(() => null),
      supabaseRestRequest(
        'mcp_audit_events?select=id,ts,tenant_id,agent_id,tool,result_status,error&order=ts.desc&limit=40',
        'GET'
      ).catch(() => null),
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

export function registerAdminSecurityRoutes(app: Express, ctx: AdminSecurityContext): void {
  registerAdminToolAccessRoutes(app, ctx);
  app.get('/api/admin/security', async (_req: Request, res: Response) => {
    const { events: securityEvents, fromSupabase } = await loadLiveSecurityEvents(
      ctx.blockedIps,
      ctx.auditRecords
    );
    res.json({
      blockedIps: ctx.blockedIps,
      securityEvents,
      provenance: fromSupabase ? 'live-supabase' : 'runtime-memory',
    });
  });

  app.post('/api/admin/security/block-ip', async (req: Request, res: Response) => {
    const { ip, reason } = (req.body as Record<string, unknown>) || {};
    if (!ip || !String(ip).trim()) {
      res.status(400).json({ error: 'IP address is required.' });
      return;
    }
    const cleanIp = String(ip).trim();
    if (!ctx.blockedIps.some((b) => b.ip === cleanIp)) {
      ctx.blockedIps.unshift({
        ip: cleanIp,
        reason: String(reason || 'Manual administrative block').trim(),
        date: new Date().toISOString(),
      });
    }
    ctx.persistPlatformState();
    ctx.recordAudit(
      ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
      'WAF_BLOCK_IP',
      `IP: ${cleanIp}`,
      (reason as string) || 'Manual administrative block',
      req
    );
    const { events: securityEvents } = await loadLiveSecurityEvents(
      ctx.blockedIps,
      ctx.auditRecords
    );
    res.json({ success: true, blockedIps: ctx.blockedIps, securityEvents });
  });

  app.delete('/api/admin/security/block-ip/:ip', async (req: Request, res: Response) => {
    let targetIp: string;
    try {
      targetIp = decodeURIComponent(req.params.ip);
    } catch {
      res.status(400).json({ error: 'Invalid IP encoding.' });
      return;
    }
    const filtered = ctx.blockedIps.filter((b) => b.ip !== targetIp);
    ctx.blockedIps.length = 0;
    ctx.blockedIps.push(...filtered);
    ctx.persistPlatformState();
    ctx.recordAudit(
      ctx.resolveAuditActor(req),
      'WAF_UNBLOCK_IP',
      `IP: ${targetIp}`,
      'Removed IP from WAF blacklist',
      req
    );
    const { events: securityEvents } = await loadLiveSecurityEvents(
      ctx.blockedIps,
      ctx.auditRecords
    );
    res.json({ success: true, blockedIps: ctx.blockedIps, securityEvents });
  });

  app.get('/api/admin/audit', async (_req: Request, res: Response) => {
    if (isSupabaseAdminConfigured()) {
      const rows = await supabaseRestRequest(
        'audit_logs?select=id,actor,action,resource,details,ip_address,created_at&order=created_at.desc&limit=200',
        'GET'
      ).catch(() => null);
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
        res.json({ auditRecords: mapped, provenance: 'live-supabase' });
        return;
      }
    }
    res.json({ auditRecords: ctx.auditRecords, provenance: 'runtime-memory' });
  });
}
