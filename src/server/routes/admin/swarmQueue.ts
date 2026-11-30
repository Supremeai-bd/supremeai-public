import type { Express, Request, Response } from 'express';
import { getLiveMcpTowerServices } from '../../mcpHealthCollector';
import { loadRedisJson, saveRedisJson } from '../../redisStore';
import { isSupabaseAdminConfigured, supabaseRestRequest } from '../../supabaseRest';

const REDIS_QUEUE_KEY = 'supremeai:swarm:queue_jobs';

/**
 * Admin Swarm & Queue — live Supabase (`agents`, `agent_leases`, `operational_tasks`,
 * `task_records`, `outbox_events`) + live MCP Tower services + Redis persistence.
 *
 * বাংলা মন্তব্য: আগের হার্ডকোডেড worker-solver-01..04 এবং job_q_101..106 ভুয়া ডেটা সম্পূর্ণ বাদ দেওয়া হয়েছে।
 */

interface SwarmWorker {
  id: string;
  name: string;
  type: string;
  status: string;
  currentTask: string;
  currentIssueOrPr: string;
  processedCount: number;
  successRate: number;
  cpuPercent: number;
  memoryMb: number;
  uptime: string;
  logs: string[];
}

interface QueueJob {
  id: string;
  queueName: string;
  taskType: string;
  payloadSummary: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  latencyMs: number;
  createdAt: string;
  errorDetails?: string;
}

export interface AdminSwarmQueueContext {
  devSwarmWorkers?: SwarmWorker[];
  getRealGatewayTrafficSummary: () => { rpm: number; avgLatencyMs: number };
  resolveAuditActor: (req?: Request, explicitActor?: unknown) => string;
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: Request
  ) => unknown;
}

export function createDefaultSwarmWorkers(
  _isProduction?: boolean,
  _agentKey?: string
): SwarmWorker[] {
  return [];
}

function normalizeTaskStatus(raw: string): string {
  const s = raw.toLowerCase();
  if (s === 'completed' || s === 'done' || s === 'succeeded' || s === 'processed') return 'completed';
  if (s === 'dlq' || s === 'dead_letter') return 'dlq';
  if (s === 'failed' || s === 'error') return 'failed';
  if (s === 'active' || s === 'running' || s === 'in_progress' || s === 'claimed') return 'active';
  return 'waiting';
}

export function registerAdminSwarmQueueRoutes(app: Express, ctx: AdminSwarmQueueContext): void {
  const customWorkers: SwarmWorker[] = [...(ctx.devSwarmWorkers ?? [])];
  const workerOverrides = new Map<string, { status?: string; cpuDelta?: number }>();
  let persistedQueueJobs: QueueJob[] = [];

  void loadRedisJson<QueueJob[]>(REDIS_QUEUE_KEY)
    .then((persisted) => {
      if (Array.isArray(persisted)) {
        persistedQueueJobs = persisted;
      }
    })
    .catch(() => {});

  const syncQueueToRedis = () => {
    void saveRedisJson(REDIS_QUEUE_KEY, persistedQueueJobs, 86_400 * 7).catch(() => {});
  };

  const loadLiveWorkers = async (): Promise<SwarmWorker[]> => {
    const out: SwarmWorker[] = [...customWorkers];
    const seen = new Set(out.map((w) => w.id));

    if (isSupabaseAdminConfigured()) {
      const [agentsRows, leaseRows] = await Promise.all([
        supabaseRestRequest(
          'agents?select=id,name,description,type,status,stats,last_active_at,updated_at&order=updated_at.desc&limit=50',
          'GET'
        ).catch(() => null),
        supabaseRestRequest(
          'agent_leases?select=slot_id,agent_name,role,lane,issue_number,branch_name,state,heartbeat_at,updated_at&order=updated_at.desc&limit=50',
          'GET'
        ).catch(() => null),
      ]);

      if (Array.isArray(agentsRows)) {
        for (const row of agentsRows as Array<Record<string, unknown>>) {
          const id = String(row.id || '');
          if (!id || seen.has(id)) continue;
          seen.add(id);
          const stats = (row.stats as Record<string, unknown>) || {};
          const override = workerOverrides.get(id);
          const rawStatus = override?.status || String(row.status || 'idle').toLowerCase();
          const baseCpu = Number(stats.cpuPercent ?? stats.cpu_percent ?? 0) || 0;
          out.push({
            id,
            name: String(row.name || id),
            type: String(row.type || 'solver'),
            status: rawStatus === 'online' ? 'active' : rawStatus,
            currentTask: String(row.description || 'Registered Supabase agent'),
            currentIssueOrPr: String(stats.currentIssueOrPr || '—'),
            processedCount: Number(stats.processedCount ?? stats.runs ?? 0) || 0,
            successRate: Number(stats.successRate ?? 100) || 100,
            cpuPercent: Math.max(0, Math.min(100, Math.round(baseCpu + (override?.cpuDelta ?? 0)))),
            memoryMb: Number(stats.memoryMb ?? 0) || 0,
            uptime: row.last_active_at ? new Date(String(row.last_active_at)).toLocaleString() : '—',
            logs: [],
          });
        }
      }

      if (Array.isArray(leaseRows)) {
        for (const row of leaseRows as Array<Record<string, unknown>>) {
          const id = `lease-${String(row.slot_id || row.agent_name || '')}`;
          if (!id || seen.has(id)) continue;
          seen.add(id);
          const override = workerOverrides.get(id);
          const state = override?.status || String(row.state || 'idle').toLowerCase();
          out.push({
            id,
            name: String(row.agent_name || row.slot_id || id),
            type: String(row.role || 'solver'),
            status: state === 'claimed' || state === 'active' ? 'active' : state === 'paused' ? 'paused' : 'idle',
            currentTask: row.lane ? `Lane: ${String(row.lane)}` : 'Lease slot registered',
            currentIssueOrPr: row.issue_number
              ? `#${String(row.issue_number)}${row.branch_name ? ` (${String(row.branch_name)})` : ''}`
              : String(row.branch_name || '—'),
            processedCount: 0,
            successRate: 100,
            cpuPercent: Math.max(0, Math.min(100, override?.cpuDelta ?? 0)),
            memoryMb: 0,
            uptime: row.heartbeat_at ? new Date(String(row.heartbeat_at)).toLocaleString() : '—',
            logs: [],
          });
        }
      }
    }

    const liveServices = await getLiveMcpTowerServices(false).catch(() => []);
    for (const svc of liveServices) {
      if (seen.has(svc.id)) continue;
      seen.add(svc.id);
      const override = workerOverrides.get(svc.id);
      const mappedStatus =
        override?.status ||
        (svc.status === 'healthy' ? 'active' : svc.status === 'unhealthy' ? 'error' : 'idle');
      const baseCpu = typeof svc.cpuPercent === 'number' ? svc.cpuPercent : 0;
      out.push({
        id: svc.id,
        name: svc.displayName || svc.name,
        type: svc.category === 'ai' ? 'verifier' : 'ecosystem-scout',
        status: mappedStatus,
        currentTask: svc.endpoint ? `Probing ${svc.endpoint} (${svc.latencyMs}ms)` : `Status: ${svc.status}`,
        currentIssueOrPr: svc.commitSha ? `SHA ${svc.commitSha}` : svc.version || 'live',
        processedCount: 0,
        successRate: svc.status === 'healthy' ? 100 : svc.status === 'degraded' ? 50 : 0,
        cpuPercent: Math.max(0, Math.min(100, Math.round(baseCpu + (override?.cpuDelta ?? 0)))),
        memoryMb: typeof svc.memoryMb === 'number' ? svc.memoryMb : 0,
        uptime: svc.uptime || svc.lastChecked || 'live',
        logs: Array.isArray(svc.logs)
          ? svc.logs.map((l) => `[${l.level}] ${l.message}`)
          : [],
      });
    }

    return out;
  };

  const loadLiveQueueJobs = async (): Promise<QueueJob[]> => {
    const jobs: QueueJob[] = [...persistedQueueJobs];
    const seen = new Set(jobs.map((j) => j.id));

    if (isSupabaseAdminConfigured()) {
      const [opTasks, taskRecs, outbox] = await Promise.all([
        supabaseRestRequest(
          'operational_tasks?select=issue_number,title,group_name,priority_tier,status,updated_at&order=updated_at.desc&limit=50',
          'GET'
        ).catch(() => null),
        supabaseRestRequest(
          'task_records?select=task_id,goal,status,error,created_at,updated_at&order=created_at.desc&limit=50',
          'GET'
        ).catch(() => null),
        supabaseRestRequest(
          'outbox_events?select=id,target_db,query_text,created_at,processed_at&order=created_at.desc&limit=40',
          'GET'
        ).catch(() => null),
      ]);

      if (Array.isArray(opTasks)) {
        for (const t of opTasks as Array<Record<string, unknown>>) {
          const id = `optask_${String(t.issue_number || '')}`;
          if (!id || seen.has(id)) continue;
          seen.add(id);
          jobs.push({
            id,
            queueName: String(t.group_name || 'operational-tasks'),
            taskType: String(t.priority_tier || 'work-order'),
            payloadSummary: String(t.title || id),
            status: normalizeTaskStatus(String(t.status || 'waiting')),
            attempts: 1,
            maxAttempts: 3,
            latencyMs: 0,
            createdAt: t.updated_at ? new Date(String(t.updated_at)).toISOString() : new Date().toISOString(),
          });
        }
      }

      if (Array.isArray(taskRecs)) {
        for (const r of taskRecs as Array<Record<string, unknown>>) {
          const id = String(r.task_id || '');
          if (!id || seen.has(id)) continue;
          seen.add(id);
          jobs.push({
            id,
            queueName: 'agent-tasks',
            taskType: 'task_execution',
            payloadSummary: String(r.goal || id),
            status: normalizeTaskStatus(String(r.status || 'waiting')),
            attempts: 1,
            maxAttempts: 3,
            latencyMs: 0,
            createdAt: r.created_at ? new Date(String(r.created_at)).toISOString() : new Date().toISOString(),
            errorDetails: r.error ? String(r.error) : undefined,
          });
        }
      }

      if (Array.isArray(outbox)) {
        for (const o of outbox as Array<Record<string, unknown>>) {
          const id = `outbox_${String(o.id || '')}`;
          if (!id || seen.has(id)) continue;
          seen.add(id);
          jobs.push({
            id,
            queueName: `outbox:${String(o.target_db || 'sync')}`,
            taskType: 'federation_outbox',
            payloadSummary: String(o.query_text || id).slice(0, 140),
            status: o.processed_at ? 'completed' : 'waiting',
            attempts: 1,
            maxAttempts: 3,
            latencyMs: 0,
            createdAt: o.created_at ? new Date(String(o.created_at)).toISOString() : new Date().toISOString(),
          });
        }
      }
    }

    return jobs;
  };

  app.get('/api/agent-swarm/stream', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    res.write(
      `data: ${JSON.stringify({ type: 'swarm_connected', timestamp: Date.now(), status: 'active' })}\n\n`
    );

    const interval = setInterval(() => {
      void (async () => {
        try {
          const [workers, traffic] = await Promise.all([
            loadLiveWorkers(),
            Promise.resolve(ctx.getRealGatewayTrafficSummary()),
          ]);
          const activeWorkersCount = workers.filter((w) => w.status === 'active').length;
          const swarmHeartbeat = {
            type: 'swarm_pulse',
            timestamp: Date.now(),
            activeWorkers: activeWorkersCount,
            throughputRps: traffic.rpm,
            logEvent: {
              id: `log-${Date.now()}`,
              timestamp: new Date().toLocaleTimeString(),
              source: 'autonomous-swarm-orchestrator',
              level: 'INFO',
              message: `Swarm heartbeat verified (${activeWorkersCount} active daemons · gateway ${traffic.rpm} RPM · avg ${traffic.avgLatencyMs}ms).`,
            },
          };
          res.write(`data: ${JSON.stringify(swarmHeartbeat)}\n\n`);
        } catch (err) {
          console.warn('[swarmQueue] SSE heartbeat error:', err);
        }
      })();
    }, 5000);
    interval.unref?.();

    req.on('close', () => {
      clearInterval(interval);
    });
  });

  app.post('/api/admin/queue/flush-dlq', async (req: Request, res: Response) => {
    persistedQueueJobs = persistedQueueJobs.map((job) =>
      job.status === 'dlq' ? { ...job, status: 'active', attempts: 1 } : job
    );
    syncQueueToRedis();
    ctx.recordAudit(
      ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
      'DLQ_FLUSH',
      'Dead-Letter Queue',
      'Reprocessed dead-letter jobs back into active queue',
      req
    );
    const jobs = await loadLiveQueueJobs();
    res.json({ success: true, jobs });
  });

  app.get('/api/admin/swarm', async (_req: Request, res: Response) => {
    const brokerConfigured = Boolean(process.env.REDIS_URL?.trim()) || isSupabaseAdminConfigured();
    const workers = await loadLiveWorkers();
    res.json({
      workers,
      simulated: false,
      brokerConfigured,
      provenance: isSupabaseAdminConfigured() ? 'live-supabase' : 'live-mcp-probe',
      note: isSupabaseAdminConfigured()
        ? 'Live agents, leases, and MCP services loaded.'
        : 'Live MCP runtime services loaded (configure SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY for agent_leases).',
    });
  });

  app.post('/api/admin/swarm/:id/toggle', async (req: Request, res: Response) => {
    const id = req.params.id;
    const workers = await loadLiveWorkers();
    const worker = workers.find((w) => w.id === id);
    if (!worker) {
      res.status(404).json({ error: 'Worker not found' });
      return;
    }
    const nextStatus = worker.status === 'active' ? 'paused' : 'active';
    const prev = workerOverrides.get(id) || {};
    workerOverrides.set(id, { ...prev, status: nextStatus });
    if (isSupabaseAdminConfigured() && !id.startsWith('lease-')) {
      await supabaseRestRequest(
        `agents?id=eq.${encodeURIComponent(id)}`,
        'PATCH',
        { status: nextStatus, updated_at: new Date().toISOString() },
        'return=minimal'
      ).catch(() => null);
    }
    res.json({ success: true, worker: { ...worker, status: nextStatus } });
  });

  app.post('/api/admin/swarm/:id/scale', async (req: Request, res: Response) => {
    const id = req.params.id;
    const delta = Number((req.body as Record<string, unknown>)?.delta) || 1;
    const workers = await loadLiveWorkers();
    const worker = workers.find((w) => w.id === id);
    if (!worker) {
      res.status(404).json({ error: 'Worker not found' });
      return;
    }
    const prev = workerOverrides.get(id) || {};
    const nextDelta = (prev.cpuDelta ?? 0) + delta * 4;
    workerOverrides.set(id, { ...prev, cpuDelta: nextDelta });
    const nextCpu = Math.max(0, Math.min(95, Math.round(worker.cpuPercent + delta * 4)));
    res.json({ success: true, worker: { ...worker, cpuPercent: nextCpu } });
  });

  app.get('/api/admin/queue', async (_req: Request, res: Response) => {
    const brokerConfigured = Boolean(process.env.REDIS_URL?.trim()) || isSupabaseAdminConfigured();
    const jobs = await loadLiveQueueJobs();
    res.json({
      jobs,
      simulated: false,
      brokerConfigured,
      provenance: isSupabaseAdminConfigured() ? 'live-supabase' : 'runtime-queue',
      note: brokerConfigured
        ? 'Live queue tasks synchronized.'
        : 'No external queue broker configured; showing live runtime queue only.',
    });
  });

  app.post('/api/admin/queue/retry/:id', async (req: Request, res: Response) => {
    const id = req.params.id;
    const localJob = persistedQueueJobs.find((j) => j.id === id);
    if (localJob) {
      localJob.status = 'active';
      localJob.attempts = 1;
      delete localJob.errorDetails;
      syncQueueToRedis();
      res.json({ success: true, job: localJob });
      return;
    }
    if (isSupabaseAdminConfigured()) {
      await supabaseRestRequest(
        `task_records?task_id=eq.${encodeURIComponent(id)}`,
        'PATCH',
        { status: 'running', error: null, updated_at: new Date().toISOString() },
        'return=minimal'
      ).catch(() => null);
    }
    const jobs = await loadLiveQueueJobs();
    const matched = jobs.find((j) => j.id === id);
    if (!matched) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json({ success: true, job: { ...matched, status: 'active' } });
  });

  app.delete('/api/admin/queue/completed', async (_req: Request, res: Response) => {
    persistedQueueJobs = persistedQueueJobs.filter((j) => j.status !== 'completed');
    syncQueueToRedis();
    const jobs = await loadLiveQueueJobs();
    res.json({ success: true, jobs });
  });
}
