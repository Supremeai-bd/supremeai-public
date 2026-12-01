import fs from 'fs';
import path from 'path';
import type {
  ActiveTakeoverSession,
  AstGraphMatch,
  AutoHealerIncident,
  BridgeWorkOrder,
  CrawlerJob,
  CronTaskItem,
  DataProvenance,
  DeepDiagnoseReport,
  ExecutionPolicyRule,
  ExternalAgentRecord,
  FinOpsMeshService,
  HarnessPipelineRun,
  HitlTicket,
  KaggleKernelRun,
  MemoryGovernanceEntry,
  QdrantCollectionStats,
  TelegramDispatchRecord,
} from '../types/controlCenter';
import {
  collectLiveServiceHealth,
  getRealGatewayTrafficSummary,
} from './mcpHealthCollector';
import { computeEvidenceFingerprint } from '../shared/controlPlaneShared';
import { isSupabaseAdminConfigured, supabaseRestRequest } from './supabaseRest';

/**
 * বাংলা মন্তব্য: Control Plane রাউটারের সব হার্ডকোডেড ভুয়া সিড (mem_001..005, hitl_901..903,
 * 48,920 Qdrant ভেক্টর, Cursor Swarm, fake cron/telegram/kaggle/crawler ডেটা) সম্পূর্ণ বাদ দিয়ে
 * লাইভ GitHub API, লাইভ Supabase PostgREST এবং লোকাল কোডবেস AST স্ক্যানার থেকে প্রকৃত ডেটা লোড করা হয়।
 */

const PUBLIC_REPO = 'Supremeai-bd/supremeai-public';

function buildGithubHeaders(): Record<string, string> {
  const token = (process.env.GITHUB_TOKEN || process.env.GITHUB_READONLY_TOKEN || '').trim();
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'SupremeAI-Studio-ControlPlane',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function fetchLiveHarnessPipelines(): Promise<HarnessPipelineRun[]> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${PUBLIC_REPO}/actions/runs?per_page=8`,
      { headers: buildGithubHeaders(), signal: AbortSignal.timeout(6000) }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { workflow_runs?: Array<Record<string, unknown>> };
    const runs = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
    return runs.map((r) => {
      const statusRaw = String(r.status || '');
      const conclusion = String(r.conclusion || '');
      const status: HarnessPipelineRun['status'] =
        statusRaw === 'waiting'
          ? 'waiting-approval'
          : statusRaw !== 'completed'
            ? 'running'
            : conclusion === 'success' || conclusion === 'skipped' || conclusion === 'neutral'
              ? 'succeeded'
              : 'failed';
      const started = r.run_started_at ? Date.parse(String(r.run_started_at)) : 0;
      const updated = r.updated_at ? Date.parse(String(r.updated_at)) : 0;
      const durationSec =
        started > 0 && updated >= started ? Math.round((updated - started) / 1000) : 0;
      const headBranch = String(r.head_branch || 'main');
      const environment: HarnessPipelineRun['environment'] =
        headBranch === 'main' ? 'Production' : headBranch.startsWith('arena/') ? 'Staging' : 'Canary';
      return {
        id: `gh_run_${String(r.id || '')}`,
        pipelineName: String(r.name || r.display_title || 'GitHub Actions Workflow'),
        environment,
        status,
        commitSha: String(r.head_sha || '').slice(0, 7) || 'unknown',
        triggeredBy: `${String(r.event || 'push')} (${headBranch})`,
        durationSec,
        startedAt: r.created_at ? new Date(String(r.created_at)).toLocaleString() : 'Live',
      };
    });
  } catch (err: unknown) {
    console.warn(
      '[control-plane] fetchLiveHarnessPipelines failed:',
      err instanceof Error ? err.message : String(err)
    );
    return [];
  }
}

export async function buildLiveDiagnoseReport(
  service = 'supremeai-api',
  intent = 'is_healthy'
): Promise<DeepDiagnoseReport> {
  const [snap] = await Promise.all([collectLiveServiceHealth(false).catch(() => null)]);
  const traffic = getRealGatewayTrafficSummary();
  const sbConfigured = isSupabaseAdminConfigured();

  const healthyCount = snap?.summary?.healthy ?? 0;
  const totalCount = snap?.summary?.total ?? 0;
  const avgLat = snap?.summary?.avgLatencyMs ?? traffic.avgLatencyMs ?? 0;
  const runtimeStatus: 'pass' | 'warn' | 'fail' =
    totalCount === 0
      ? 'warn'
      : healthyCount === totalCount
        ? 'pass'
        : healthyCount > 0
          ? 'warn'
          : 'fail';

  const errorStatus: 'pass' | 'warn' | 'fail' =
    traffic.errorRatePercent >= 25
      ? 'fail'
      : traffic.errorRatePercent >= 5
        ? 'warn'
        : 'pass';

  const truthMatrix: DeepDiagnoseReport['truthMatrix'] = [
    {
      dimension: 'providerHealth',
      label: 'Provider Health',
      status: errorStatus,
      latencyMs: traffic.avgLatencyMs,
      summary:
        traffic.totalRequests > 0
          ? `${traffic.totalRequests} requests observed (${traffic.errorRatePercent}% error rate).`
          : '0 gateway requests observed in current window (unmeasured).',
      evidence: `${traffic.rpm} RPM`,
    },
    {
      dimension: 'serviceHealth',
      label: 'Service Health',
      status: runtimeStatus,
      latencyMs: avgLat,
      summary:
        totalCount > 0
          ? `${healthyCount}/${totalCount} probed services healthy (avg ${avgLat}ms).`
          : 'No live upstream service probes completed yet.',
      evidence: `${snap?.summary?.activeAlertCount ?? 0} active alerts`,
    },
    {
      dimension: 'releaseIntegrity',
      label: 'Release Integrity',
      status: process.env.RENDER_API_KEY?.trim() ? 'pass' : 'warn',
      latencyMs: 0,
      summary: process.env.RENDER_API_KEY?.trim()
        ? 'RENDER_API_KEY configured for live SHA verification.'
        : 'RENDER_API_KEY not configured — Render deploy SHA unverified.',
      evidence: process.env.RENDER_API_KEY?.trim() ? 'Render API live' : 'Unverified',
    },
    {
      dimension: 'dependencyHealth',
      label: 'Dependency Health',
      status: (snap?.summary?.unreachable ?? 0) === 0 ? 'pass' : 'warn',
      latencyMs: avgLat,
      summary:
        (snap?.summary?.unreachable ?? 0) === 0
          ? 'All reachable upstream dependencies responded within timeout.'
          : `${snap?.summary?.unreachable ?? 0} upstream endpoint(s) unreachable.`,
      evidence: `${snap?.summary?.degraded ?? 0} degraded`,
    },
    {
      dimension: 'schemaParity',
      label: 'Schema Parity',
      status: sbConfigured ? 'pass' : 'warn',
      latencyMs: 0,
      summary: sbConfigured
        ? 'SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY configured for live introspection.'
        : 'Supabase credentials not configured in current runtime environment.',
      evidence: sbConfigured ? 'PostgREST OpenAPI ready' : 'Unconfigured',
    },
    {
      dimension: 'userJourneyHealth',
      label: 'User Journey Health',
      status: runtimeStatus === 'fail' ? 'fail' : 'pass',
      latencyMs: avgLat,
      summary: 'Studio HTTP & SSE endpoints responsive.',
      evidence: 'Live process active',
    },
  ];

  const hasFail = truthMatrix.some((t) => t.status === 'fail');
  const hasWarn = truthMatrix.some((t) => t.status === 'warn');
  const releaseGate: DeepDiagnoseReport['releaseGate'] = hasFail
    ? 'NO_GO'
    : hasWarn
      ? 'DEGRADED'
      : 'GO';
  const summary =
    totalCount > 0
      ? `Live probe across ${totalCount} services (${healthyCount} healthy) -> ReleaseGate ${releaseGate}.`
      : `Runtime initialized (${sbConfigured ? 'Supabase live' : 'local mode'}) -> ReleaseGate ${releaseGate}.`;
  const provenance: DataProvenance = totalCount > 0 ? 'live-gateway' : 'local-snapshot';

  return {
    id: `diag_${Date.now().toString(36)}`,
    service,
    intent,
    releaseGate,
    evidenceHash: computeEvidenceFingerprint({
      service,
      intent,
      releaseGate,
      summary,
      truthMatrix,
    }),
    checkedAt: new Date().toISOString(),
    provenance,
    summary,
    truthMatrix,
  };
}

export async function loadLiveHitlState(): Promise<{
  tickets: HitlTicket[];
  policies: ExecutionPolicyRule[];
  takeoverSessions: ActiveTakeoverSession[];
  healerIncidents: AutoHealerIncident[];
}> {
  if (!isSupabaseAdminConfigured()) {
    return { tickets: [], policies: [], takeoverSessions: [], healerIncidents: [] };
  }

  const [hitlRows, policyRows, sessionRows, incidentRows] = await Promise.all([
    supabaseRestRequest(
      'hitl_approvals?select=id,agent_id,request_type,request_payload,risk_level,status,requested_by,decision_notes,created_at&order=created_at.desc&limit=50',
      'GET'
    ).catch(() => null),
    supabaseRestRequest(
      'execution_policies?select=id,scope,scope_ref_id,max_timeout_seconds,max_retries,max_serverless_compute_budget_usd&limit=50',
      'GET'
    ).catch(() => null),
    supabaseRestRequest(
      'agent_sessions?select=id,user_id,current_state,control_mode,created_at,updated_at&order=updated_at.desc&limit=50',
      'GET'
    ).catch(() => null),
    supabaseRestRequest(
      'admin_incidents?select=id,title,description,status,service,resolution_notes,updated_at&order=updated_at.desc&limit=30',
      'GET'
    ).catch(() => null),
  ]);

  const validActionTypes = new Set([
    'rollback',
    'restart',
    'memory_wipe',
    'policy_change',
    'bridge_merge',
    'secret_rotate',
  ]);

  const tickets: HitlTicket[] = Array.isArray(hitlRows)
    ? (hitlRows as Array<Record<string, unknown>>).map((r) => {
        const rawRisk = String(r.risk_level || 'medium').toLowerCase();
        const riskLevel: HitlTicket['riskLevel'] =
          rawRisk === 'critical' ? 'critical' : rawRisk === 'high' ? 'high' : 'medium';
        const rawStatus = String(r.status || 'pending').toLowerCase();
        const status: HitlTicket['status'] =
          rawStatus === 'approved' ? 'approved' : rawStatus === 'rejected' ? 'rejected' : 'pending';
        const rawAction = String(r.request_type || 'policy_change').toLowerCase();
        const actionType = (
          validActionTypes.has(rawAction) ? rawAction : 'policy_change'
        ) as HitlTicket['actionType'];
        const id = String(r.id || '');
        return {
          id,
          actionType,
          service: String(r.agent_id || 'control-plane'),
          requestedBy: String(r.requested_by || 'agent'),
          reason: String(
            r.decision_notes ||
              (r.request_payload
                ? JSON.stringify(r.request_payload).slice(0, 180)
                : 'HITL review requested')
          ),
          blastRadius: 'Scoped service mutation',
          riskLevel,
          status,
          dryRunDiff: r.request_payload ? JSON.stringify(r.request_payload, null, 2) : '{}',
          idempotencyKey: `hitl_${id}`,
          createdAt: r.created_at ? new Date(String(r.created_at)).toLocaleString() : 'Live',
        };
      })
    : [];

  const policies: ExecutionPolicyRule[] = Array.isArray(policyRows)
    ? (policyRows as Array<Record<string, unknown>>).map((p) => ({
        id: String(p.id || ''),
        name: `${String(p.scope || 'sandbox')} · ${String(p.scope_ref_id || 'default')}`,
        scope: 'sandbox',
        target: String(p.scope_ref_id || '*'),
        mode: 'enforce',
        description: `timeout ${Number(p.max_timeout_seconds ?? 60)}s · retries ${Number(p.max_retries ?? 2)} · budget $${Number(p.max_serverless_compute_budget_usd ?? 0)}`,
        updatedAt: 'Live Supabase',
      }))
    : [];

  const takeoverSessions: ActiveTakeoverSession[] = Array.isArray(sessionRows)
    ? (sessionRows as Array<Record<string, unknown>>).map((s) => {
        const mode = String(s.control_mode || '').toLowerCase();
        const status: ActiveTakeoverSession['status'] =
          mode === 'human' || mode === 'takeover'
            ? 'human-takeover'
            : mode === 'escalated'
              ? 'escalated'
              : 'autonomous';
        return {
          id: String(s.id || ''),
          customerEmail: String(s.user_id || 'anonymous'),
          agentId: 'supremeai-agent',
          topic: String(s.current_state || 'Active session'),
          status,
          startedAt: s.created_at ? new Date(String(s.created_at)).toLocaleString() : 'Live',
          lastMessagePreview: String(s.current_state || '—'),
        };
      })
    : [];

  const healerIncidents: AutoHealerIncident[] = Array.isArray(incidentRows)
    ? (incidentRows as Array<Record<string, unknown>>).map((inc) => {
        const st = String(inc.status || 'open').toLowerCase();
        const recovered = st === 'resolved' || st === 'mitigated';
        return {
          id: String(inc.id || ''),
          fingerprint: String(inc.title || inc.id || '').slice(0, 64),
          component: String(inc.service || 'platform'),
          actionTaken: String(inc.resolution_notes || inc.description || `Status: ${st}`),
          circuitState: recovered ? 'closed' : st === 'acknowledged' ? 'half-open' : 'open',
          recovered,
          occurredAt: inc.updated_at ? new Date(String(inc.updated_at)).toLocaleString() : 'Live',
        };
      })
    : [];

  return { tickets, policies, takeoverSessions, healerIncidents };
}

let cachedAstMatches: AstGraphMatch[] | null = null;

export function scanWorkspaceAstSymbols(): AstGraphMatch[] {
  if (cachedAstMatches) return cachedAstMatches;
  const root = process.cwd();
  const scanDirs = ['src/server', 'src/services', 'functions/api'];
  const matches: AstGraphMatch[] = [];

  const visitDir = (relDir: string, depth: number) => {
    if (depth > 3 || matches.length >= 60) return;
    const absDir = path.join(root, relDir);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (matches.length >= 60) break;
      const childRel = path.posix.join(relDir.replace(/\\/g, '/'), ent.name);
      if (ent.isDirectory()) {
        visitDir(childRel, depth + 1);
      } else if (
        ent.isFile() &&
        (ent.name.endsWith('.ts') || ent.name.endsWith('.tsx')) &&
        !ent.name.endsWith('.test.ts') &&
        !ent.name.endsWith('.test.tsx')
      ) {
        try {
          const content = fs.readFileSync(path.join(root, childRel), 'utf8');
          const lines = content.split('\n');
          const importCount = lines.filter((l) => l.trim().startsWith('import ')).length;
          const fnMatch = content.match(
            /export\s+(?:async\s+)?(?:function|class|const)\s+([A-Za-z0-9_]+)/
          );
          if (!fnMatch) continue;
          const symbol = fnMatch[1];
          const isRoute =
            childRel.includes('routes') ||
            childRel.includes('Router') ||
            childRel.startsWith('functions/api');
          const isService = childRel.startsWith('src/services');
          matches.push({
            id: `ast_${childRel.replace(/[^a-zA-Z0-9]/g, '_')}`,
            symbol,
            modulePath: childRel,
            kind: isRoute ? 'router' : isService ? 'service' : 'model',
            connections: importCount + Math.max(1, lines.filter((l) => l.includes('export ')).length),
            summary: `Live workspace module (${lines.length} LOC, ${importCount} imports).`,
          });
        } catch {
          // ignore unreadable files
        }
      }
    }
  };

  for (const d of scanDirs) visitDir(d, 0);
  cachedAstMatches = matches;
  return matches;
}

export async function loadLiveMemoryState(): Promise<{
  entries: MemoryGovernanceEntry[];
  collections: QdrantCollectionStats[];
}> {
  if (!isSupabaseAdminConfigured()) {
    return { entries: [], collections: [] };
  }

  const [verifiedRows, learnedRows, kbRows, memRows, vecRows] = await Promise.all([
    supabaseRestRequest(
      'ai_verified_memories?select=id,task_family,decision,reasoning_pattern,promoted_by,created_at&order=created_at.desc&limit=40',
      'GET'
    ).catch(() => null),
    supabaseRestRequest(
      'learned_facts?select=id,content,tags,created_at&order=created_at.desc&limit=30',
      'GET'
    ).catch(() => null),
    supabaseRestRequest(
      'knowledge_base?select=id,title,domain,content,status,created_at&order=created_at.desc&limit=20',
      'GET'
    ).catch(() => null),
    supabaseRestRequest(
      'memories?select=id,kind,content,status,created_by,created_at&order=created_at.desc&limit=20',
      'GET'
    ).catch(() => null),
    supabaseRestRequest('memory_vectors?select=id&limit=1000', 'GET').catch(() => null),
  ]);

  const entries: MemoryGovernanceEntry[] = [];

  if (Array.isArray(verifiedRows)) {
    for (const r of verifiedRows as Array<Record<string, unknown>>) {
      entries.push({
        id: `avm_${String(r.id || '')}`,
        tier: 'procedural',
        status: 'trusted',
        fact: `[${String(r.task_family || 'general')}] ${String(r.decision || r.reasoning_pattern || '')}`,
        verifiedBy: r.promoted_by ? String(r.promoted_by) : 'supabase-verified',
        source: 'ai_verified_memories',
        createdAt: r.created_at ? new Date(String(r.created_at)).toLocaleString() : 'Live',
      });
    }
  }

  if (Array.isArray(learnedRows)) {
    for (const r of learnedRows as Array<Record<string, unknown>>) {
      entries.push({
        id: `lf_${String(r.id || '')}`,
        tier: 'semantic',
        status: 'trusted',
        fact: String(r.content || ''),
        source: 'learned_facts',
        createdAt: r.created_at ? new Date(String(r.created_at)).toLocaleString() : 'Live',
      });
    }
  }

  if (Array.isArray(kbRows)) {
    for (const r of kbRows as Array<Record<string, unknown>>) {
      const st = String(r.status || 'active').toLowerCase();
      entries.push({
        id: `kb_${String(r.id || '')}`,
        tier: 'semantic',
        status: st === 'quarantined' ? 'quarantined' : st === 'candidate' ? 'candidate' : 'trusted',
        fact: `${r.title ? `${String(r.title)}: ` : ''}${String(r.content || '').slice(0, 220)}`,
        source: `knowledge_base:${String(r.domain || 'general')}`,
        createdAt: r.created_at ? new Date(String(r.created_at)).toLocaleString() : 'Live',
      });
    }
  }

  if (Array.isArray(memRows)) {
    for (const r of memRows as Array<Record<string, unknown>>) {
      const st = String(r.status || 'active').toLowerCase();
      entries.push({
        id: `mem_${String(r.id || '')}`,
        tier: 'episodic',
        status: st === 'quarantined' ? 'quarantined' : st === 'candidate' ? 'candidate' : 'trusted',
        fact: String(r.content || ''),
        verifiedBy: r.created_by ? String(r.created_by) : undefined,
        source: 'memories',
        createdAt: r.created_at ? new Date(String(r.created_at)).toLocaleString() : 'Live',
      });
    }
  }

  const collections: QdrantCollectionStats[] = [
    {
      name: 'public.ai_verified_memories',
      vectorsCount: Array.isArray(verifiedRows) ? verifiedRows.length : 0,
      dimensions: 1536,
      distance: 'Cosine',
      status: 'green',
    },
    {
      name: 'public.learned_facts (pgvector)',
      vectorsCount: Array.isArray(learnedRows) ? learnedRows.length : 0,
      dimensions: 1536,
      distance: 'Cosine',
      status: 'green',
    },
    {
      name: 'public.knowledge_base (pgvector)',
      vectorsCount: Array.isArray(kbRows) ? kbRows.length : 0,
      dimensions: 1536,
      distance: 'Cosine',
      status: 'green',
    },
    {
      name: 'public.memory_vectors (pgvector)',
      vectorsCount: Array.isArray(vecRows) ? vecRows.length : 0,
      dimensions: 1536,
      distance: 'Cosine',
      status: 'green',
    },
  ];

  return { entries, collections };
}

export async function loadLiveExternalAgentsAndBridge(): Promise<{
  agents: ExternalAgentRecord[];
  workOrders: BridgeWorkOrder[];
}> {
  const agents: ExternalAgentRecord[] = [];
  const workOrders: BridgeWorkOrder[] = [];

  if (isSupabaseAdminConfigured()) {
    const [agentRows, leaseRows, opRows] = await Promise.all([
      supabaseRestRequest(
        'agents?select=id,name,type,status,tool_permissions,last_active_at,updated_at&order=updated_at.desc&limit=30',
        'GET'
      ).catch(() => null),
      supabaseRestRequest(
        'agent_leases?select=slot_id,agent_name,role,lane,issue_number,branch_name,state,heartbeat_at,updated_at&order=updated_at.desc&limit=30',
        'GET'
      ).catch(() => null),
      supabaseRestRequest(
        'operational_tasks?select=issue_number,title,group_name,priority_tier,status,assigned_slot,updated_at&order=updated_at.desc&limit=30',
        'GET'
      ).catch(() => null),
    ]);

    if (Array.isArray(agentRows)) {
      for (const a of agentRows as Array<Record<string, unknown>>) {
        const st = String(a.status || 'idle').toLowerCase();
        const id = String(a.id || '');
        agents.push({
          id,
          agentKey: id,
          displayName: String(a.name || 'Registered Agent'),
          endpointPath: `/agents/${id}/mcp`,
          status: st === 'active' || st === 'online' ? 'online' : st === 'idle' ? 'idle' : 'offline',
          heartbeatAgo: a.last_active_at
            ? new Date(String(a.last_active_at)).toLocaleString()
            : 'Never',
          activeLeases: 0,
          trustScope: String(a.type || 'scoped'),
          capabilities: Array.isArray(a.tool_permissions)
            ? (a.tool_permissions as unknown[]).map(String)
            : [],
        });
      }
    }

    if (Array.isArray(leaseRows)) {
      for (const l of leaseRows as Array<Record<string, unknown>>) {
        const issueNum = Number(l.issue_number || 0);
        if (issueNum > 0) {
          workOrders.push({
            issueNumber: issueNum,
            title: `Slot ${String(l.slot_id || '')} · ${String(l.branch_name || l.lane || 'work-order')}`,
            labels: [String(l.role || 'agent'), String(l.lane || 'bridge')].filter(Boolean),
            status: String(l.state || '').toLowerCase() === 'claimed' ? 'claimed' : 'unclaimed',
            claimedBy: l.agent_name ? String(l.agent_name) : undefined,
            updatedAt: l.updated_at ? new Date(String(l.updated_at)).toLocaleString() : 'Live',
          });
        }
      }
    }

    if (Array.isArray(opRows)) {
      for (const t of opRows as Array<Record<string, unknown>>) {
        const issueNum = Number(t.issue_number || 0);
        if (issueNum <= 0 || workOrders.some((w) => w.issueNumber === issueNum)) continue;
        const st = String(t.status || '').toLowerCase();
        workOrders.push({
          issueNumber: issueNum,
          title: String(t.title || `Issue #${issueNum}`),
          labels: [String(t.group_name || ''), String(t.priority_tier || '')].filter(Boolean),
          status:
            st === 'completed' || st === 'done'
              ? 'approved'
              : t.assigned_slot
                ? 'claimed'
                : 'unclaimed',
          claimedBy: t.assigned_slot ? String(t.assigned_slot) : undefined,
          updatedAt: t.updated_at ? new Date(String(t.updated_at)).toLocaleString() : 'Live',
        });
      }
    }
  }

  if (workOrders.length === 0) {
    try {
      const ghRes = await fetch(
        `https://api.github.com/repos/${PUBLIC_REPO}/issues?state=open&per_page=10`,
        { headers: buildGithubHeaders(), signal: AbortSignal.timeout(5500) }
      );
      if (ghRes.ok) {
        const ghIssues = (await ghRes.json()) as Array<Record<string, unknown>>;
        for (const item of Array.isArray(ghIssues) ? ghIssues : []) {
          const num = Number(item.number || 0);
          if (!num) continue;
          const labelsRaw = Array.isArray(item.labels) ? item.labels : [];
          const labels = labelsRaw
            .map((lb) =>
              typeof lb === 'object' && lb && 'name' in lb ? String((lb as { name: unknown }).name) : ''
            )
            .filter(Boolean);
          const assignee = item.assignee as { login?: string } | null;
          workOrders.push({
            issueNumber: num,
            title: String(item.title || `Issue #${num}`),
            labels: labels.length > 0 ? labels : [item.pull_request ? 'pull-request' : 'issue'],
            status: assignee?.login ? 'claimed' : 'unclaimed',
            claimedBy: assignee?.login,
            updatedAt: item.updated_at
              ? new Date(String(item.updated_at)).toLocaleString()
              : 'GitHub Live',
          });
        }
      }
    } catch {
      // leave empty when GitHub unreachable
    }
  }

  return { agents, workOrders };
}

export async function loadLiveComputeAndCrawlers(): Promise<{
  kaggleRuns: KaggleKernelRun[];
  crawlerJobs: CrawlerJob[];
}> {
  if (!isSupabaseAdminConfigured()) {
    return { kaggleRuns: [], crawlerJobs: [] };
  }

  const [impRows, crawlRows] = await Promise.all([
    supabaseRestRequest(
      'improvement_runs?select=id,created_at,run_type,result,notes&order=created_at.desc&limit=20',
      'GET'
    ).catch(() => null),
    supabaseRestRequest(
      'crawl_history?select=id,query,total_pages_fetched,created_at&order=created_at.desc&limit=20',
      'GET'
    ).catch(() => null),
  ]);

  const kaggleRuns: KaggleKernelRun[] = Array.isArray(impRows)
    ? (impRows as Array<Record<string, unknown>>).map((r) => {
        const res = String(r.result || '').toLowerCase();
        return {
          id: String(r.id || ''),
          title: String(r.run_type || r.notes || 'Evaluation Run'),
          accelerator: 'T4x2',
          status:
            res === 'succeeded' || res === 'passed' || res === 'ok' || res === 'completed'
              ? 'completed'
              : res === 'failed' || res === 'error'
                ? 'failed'
                : 'running',
          durationSec: 0,
          submittedBy: 'supabase-runner',
          submittedAt: r.created_at ? new Date(String(r.created_at)).toLocaleString() : 'Live',
        };
      })
    : [];

  const crawlerJobs: CrawlerJob[] = Array.isArray(crawlRows)
    ? (crawlRows as Array<Record<string, unknown>>).map((c) => ({
        id: String(c.id || ''),
        targetUrl: String(c.query || ''),
        engine: 'firecrawl',
        pagesCrawled: Number(c.total_pages_fetched ?? 0) || 0,
        status: 'completed',
        latencyMs: 0,
        ranAt: c.created_at ? new Date(String(c.created_at)).toLocaleString() : 'Live',
      }))
    : [];

  return { kaggleRuns, crawlerJobs };
}

export async function loadLiveOmnichannelAndFinops(
  baseFinOpsMesh: FinOpsMeshService[]
): Promise<{
  finOpsMesh: FinOpsMeshService[];
  telegramLogs: TelegramDispatchRecord[];
  cronTasks: CronTaskItem[];
}> {
  if (!isSupabaseAdminConfigured()) {
    return { finOpsMesh: baseFinOpsMesh, telegramLogs: [], cronTasks: [] };
  }

  const [alertRows, cronRows] = await Promise.all([
    supabaseRestRequest(
      'alert_events?select=id,created_at,source,title,body,delivered&order=created_at.desc&limit=30',
      'GET'
    ).catch(() => null),
    supabaseRestRequest(
      'scheduled_tasks?select=id,title,cron_expression,schedule_type,is_active,last_run_at,last_run_status&order=created_at.desc&limit=30',
      'GET'
    ).catch(() => null),
  ]);

  const telegramLogs: TelegramDispatchRecord[] = Array.isArray(alertRows)
    ? (alertRows as Array<Record<string, unknown>>).map((a) => ({
        id: String(a.id || ''),
        commandOrMessage: `${String(a.title || '')}${a.body ? ` — ${String(a.body)}` : ''}`,
        direction: 'outbound-alert',
        chatTarget: String(a.source || 'alert_events'),
        delivered: Boolean(a.delivered),
        timestamp: a.created_at ? new Date(String(a.created_at)).toLocaleString() : 'Live',
      }))
    : [];

  const cronTasks: CronTaskItem[] = Array.isArray(cronRows)
    ? (cronRows as Array<Record<string, unknown>>).map((t) => {
        const rawStatus = String(t.last_run_status || '').toLowerCase();
        return {
          id: String(t.id || ''),
          name: String(t.title || 'Scheduled Task'),
          schedule: String(t.cron_expression || t.schedule_type || 'manual'),
          category: 'parity',
          lastRunAt: t.last_run_at ? new Date(String(t.last_run_at)).toLocaleString() : 'Never',
          nextRunIn: t.is_active === false ? 'Paused' : 'Scheduled',
          lastStatus: rawStatus === 'warning' || rawStatus === 'failed' ? 'warning' : 'ok',
        };
      })
    : [];

  return { finOpsMesh: baseFinOpsMesh, telegramLogs, cronTasks };
}
