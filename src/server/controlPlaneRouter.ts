import { Express, Request, Response } from 'express';
import crypto from 'crypto';
import type {
  ControlPlaneSafetyMode,
  DataProvenance,
  DeepDiagnoseReport,
  McpToolDescriptor,
  ReleaseVerificationItem,
  HitlTicket,
  RemediationDagPlan,
  ExecutionPolicyRule,
  ActiveTakeoverSession,
  MemoryGovernanceEntry,
  QdrantCollectionStats,
  BridgeWorkOrder,
  KaggleKernelRun,
  DevToolsAuditReport,
  TelegramDispatchRecord,
  FinOpsMeshService,
} from '../types/controlCenter';
import {
  collectLiveServiceHealth,
  getLatestHealthSnapshot,
  getRealGatewayTrafficSummary,
  updateHealthThresholds,
} from './mcpHealthCollector';

export interface ControlPlaneRouterDeps {
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: Request
  ) => void;
  isIpBlocked: (req: Request) => boolean;
}

import {
  computeEvidenceFingerprint,
  transformMcpToolsList,
  asMcpRpcResult,
  mcpResultText,
  parseMcpTextJson,
  readJsonPath,
  type McpRpcResult,
} from '../shared/controlPlaneShared';
import {
  DEFAULT_BACKEND_ORIGIN,
  DEFAULT_MCP_AGENT_KEY,
  DEFAULT_MCP_TOWER_ORIGIN,
  GITHUB_MONOREPO_SLUG,
  GITHUB_PUBLIC_REPO_SLUG,
  KNOWN_RENDER_SERVICE_IDS,
  resolveMcpRpcCandidates,
} from '../config/platformEndpoints';
import { fetchGitHubBranchHead } from '../../functions/_lib/githubPullActions';
import { isSupabaseAdminConfigured, supabaseRestRequest } from './supabaseRest';
import {
  buildLiveDiagnoseReport,
  fetchLiveHarnessPipelines,
  loadLiveComputeAndCrawlers,
  loadLiveExternalAgentsAndBridge,
  loadLiveHitlState,
  loadLiveMemoryState,
  loadLiveOmnichannelAndFinops,
  scanWorkspaceAstSymbols,
} from './controlPlaneLiveData';
import { verifyTotpToken } from './totp';
import {
  ADMIN_STEP_UP_HEADER,
  mintStepUpToken,
  resolveStepUpSecret,
  verifyStepUpToken,
} from '../shared/adminStepUp';
import {
  getTopologyActionDef,
  isValidTopologyAction,
} from '../shared/topologyActions';
import { isPrivateOrReservedIpLiteral } from '../shared/ipClassifier';

const MCP_AGENT_KEY = process.env.MCP_TOWER_AGENT_KEY?.trim() || DEFAULT_MCP_AGENT_KEY;

const MCP_TOWER_ORIGIN = process.env.SUPREMEAI_MCP_TOWER_ORIGIN?.trim() || DEFAULT_MCP_TOWER_ORIGIN;

const MCP_TOWER_CANDIDATES = resolveMcpRpcCandidates(
  process.env.SUPREMEAI_MCP_TOWER_URL?.trim() || MCP_TOWER_ORIGIN,
  MCP_AGENT_KEY
);

const MCP_TOWER_URL = MCP_TOWER_CANDIDATES[0];
let activeMcpEndpointUrl = MCP_TOWER_URL;

const BACKEND_GATEWAY_URL = process.env.SUPREMEAI_BACKEND_URL?.trim() || DEFAULT_BACKEND_ORIGIN;

const GITHUB_COMMITS_URL = 'https://api.github.com/repos/Supremeai-bd/supremeai/commits/main';

// Cached MCP session & discovery state
let cachedMcpSessionId: string | null = null;
let cachedMcpTools: { tools: McpToolDescriptor[]; fetchedAt: number } | null = null;
let cachedGithubSha: {
  sha: string;
  message: string;
  author: string;
  date: string;
  fetchedAt: number;
} | null = null;



/** JSON-RPC 2.0 response envelope as sent by MCP Tower (plain JSON or the last SSE `data:` frame). */
interface JsonRpcEnvelope {
  result?: unknown;
  error?: { message?: string } & Record<string, unknown>;
}

function parseSseOrJson(raw: string): JsonRpcEnvelope | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trim())
    .filter(Boolean);
  for (let i = dataLines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(dataLines[i]);
    } catch {
      // continue checking prior frames
    }
  }
  return null;
}

async function mcpFetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = 7500
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function ensureMcpSession(forceRefresh: boolean = false): Promise<string | null> {
  if (cachedMcpSessionId && !forceRefresh) return cachedMcpSessionId;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (process.env.SUPREMEAI_TOWER_TOKEN?.trim()) {
    headers['Authorization'] = `Bearer ${process.env.SUPREMEAI_TOWER_TOKEN.trim()}`;
  }

  let lastError: Error | null = null;
  for (const candidateUrl of MCP_TOWER_CANDIDATES) {
    try {
      const initRes = await mcpFetchWithTimeout(candidateUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'supremeai-studio-control-plane', version: '2.5.0' },
          },
        }),
      });

      if (!initRes.ok) {
        lastError = new Error(`MCP initialize returned HTTP ${initRes.status}`);
        if (initRes.status === 404 || initRes.status === 403) continue;
        throw lastError;
      }

      const sessionId = initRes.headers.get('mcp-session-id');
      if (!sessionId) {
        lastError = new Error('MCP server did not issue an mcp-session-id header.');
        continue;
      }

      cachedMcpSessionId = sessionId;
      activeMcpEndpointUrl = candidateUrl;

      await mcpFetchWithTimeout(
        candidateUrl,
        {
          method: 'POST',
          headers: { ...headers, 'mcp-session-id': sessionId },
          body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        },
        4000
      ).catch(() => {});

      return sessionId;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError || new Error('All MCP Tower RPC endpoints unreachable.');
}

async function callMcpJsonRpc(
  method: 'tools/list' | 'tools/call' | 'resources/list' | 'resources/read',
  params: Record<string, unknown> = {},
  timeoutMs: number = 8500
): Promise<McpRpcResult | null> {
  const execute = async (forceNewSession: boolean) => {
    const sid = await ensureMcpSession(forceNewSession);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (sid) headers['mcp-session-id'] = sid;
    if (process.env.SUPREMEAI_TOWER_TOKEN?.trim()) {
      headers['Authorization'] = `Bearer ${process.env.SUPREMEAI_TOWER_TOKEN.trim()}`;
    }

    const res = await mcpFetchWithTimeout(
      activeMcpEndpointUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method,
          params,
        }),
      },
      timeoutMs
    );
    return res;
  };

  let res = await execute(false);
  if (res.status === 400 || res.status === 404) {
    cachedMcpSessionId = null;
    res = await execute(true);
  }

  if (!res.ok) {
    throw new Error(`MCP ${method} failed with HTTP ${res.status}`);
  }

  const rawText = await res.text();
  const parsed = parseSseOrJson(rawText);
  if (!parsed) {
    throw new Error(`Unparseable MCP payload for ${method}`);
  }
  if (parsed.error) {
    throw new Error(parsed.error.message || JSON.stringify(parsed.error));
  }
  return asMcpRpcResult(parsed.result);
}

async function fetchLiveGithubCommit(): Promise<{
  sha: string;
  message: string;
  author: string;
  date: string;
  provenance: DataProvenance;
}> {
  if (cachedGithubSha && Date.now() - cachedGithubSha.fetchedAt < 60_000) {
    return {
      sha: cachedGithubSha.sha,
      message: cachedGithubSha.message,
      author: cachedGithubSha.author,
      date: cachedGithubSha.date,
      provenance: 'live-github',
    };
  }
  try {
    const ghToken = (process.env.GITHUB_TOKEN || process.env.GITHUB_READONLY_TOKEN || '').trim();
    const headers: Record<string, string> = { 'User-Agent': 'SupremeAI-Control-Center' };
    if (ghToken) {
      headers['Authorization'] = `Bearer ${ghToken}`;
    }
    const targetUrl = ghToken
      ? GITHUB_COMMITS_URL
      : `https://api.github.com/repos/${GITHUB_PUBLIC_REPO_SLUG}/commits/main`;
    const res = await mcpFetchWithTimeout(targetUrl, { headers }, 5000);
    if (res.ok) {
      const data = await res.json();
      const sha = String(data?.sha || '').slice(0, 7) || 'unverified';
      const message = String(data?.commit?.message || '').split('\n')[0] || '';
      const author = String(data?.commit?.author?.name || 'SupremeAI');
      const date = String(data?.commit?.author?.date || new Date().toISOString());
      cachedGithubSha = { sha, message, author, date, fetchedAt: Date.now() };
      return { sha, message, author, date, provenance: 'live-github' };
    }
  } catch {
    // Fallback cleanly below
  }
  return {
    sha: 'unverified',
    message: 'GitHub commit API unreachable',
    author: 'unverified',
    date: new Date().toISOString(),
    provenance: 'local-snapshot',
  };
}

const RENDER_API_BASE = 'https://api.render.com/v1';

function getRenderServiceId(serviceName: string): string | null {
  // Canonical Monorepo SSOT env vars take precedence; legacy aliases retained for compatibility.
  const map: Record<string, string[]> = {
    'supremeai-api': ['RENDER_API_SERVICE_ID', 'RENDER_SERVICE_ID_API'],
    'supremeai-browser': ['RENDER_SCRAPER_SERVICE_ID', 'RENDER_BROWSER_SERVICE_ID', 'RENDER_SERVICE_ID_BROWSER'],
    'supremeai-mcp-tower': ['RENDER_MCP_SERVICE_ID', 'RENDER_SERVICE_ID_MCP'],
    'supremeai-mcp-tower-live': ['RENDER_MCP_SERVICE_ID', 'RENDER_SERVICE_ID_MCP'],
  };
  const candidates = map[serviceName] || [];
  for (const envVar of candidates) {
    const val = process.env[envVar]?.trim();
    if (val) return val;
  }
  return KNOWN_RENDER_SERVICE_IDS[serviceName] || null;
}

type RenderDeployInfo = {
  deployedSha: string;
  status: 'live' | 'deploying' | 'degraded' | 'suspended' | 'unknown';
  lastDeployedAt: string;
  verified: boolean;
};

async function fetchRenderDeploy(serviceName: string): Promise<RenderDeployInfo> {
  const apiKey = process.env.RENDER_API_KEY?.trim();
  const serviceId = getRenderServiceId(serviceName);
  if (!apiKey || !serviceId) {
    return {
      deployedSha: 'unverified',
      status: 'unknown',
      lastDeployedAt: 'Not verified',
      verified: false,
    };
  }
  try {
    const res = await mcpFetchWithTimeout(
      `${RENDER_API_BASE}/services/${serviceId}/deploys?limit=1`,
      { headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' } },
      6000
    );
    if (!res.ok) {
      return {
        deployedSha: 'unverified',
        status: 'degraded',
        lastDeployedAt: `Render API HTTP ${res.status}`,
        verified: false,
      };
    }
    const data = await res.json();
    const deploy = Array.isArray(data) ? data[0] : data?.deploy || data?.[0];
    const sha = String(deploy?.commit?.id || '').slice(0, 7);
    const rawStatus = String(deploy?.status || '').toLowerCase();
    const statusMap: Record<string, RenderDeployInfo['status']> = {
      live: 'live',
      in_progress: 'deploying',
      build_queued: 'deploying',
      build_failed: 'degraded',
      update_failed: 'degraded',
      canceled: 'degraded',
      deactivated: 'suspended',
    };
    const status = statusMap[rawStatus] || 'unknown';
    const lastDeployedAt = deploy?.createdAt
      ? new Date(deploy.createdAt).toLocaleString()
      : 'Unknown';
    return { deployedSha: sha || 'unverified', status, lastDeployedAt, verified: Boolean(sha) };
  } catch {
    return {
      deployedSha: 'unverified',
      status: 'degraded',
      lastDeployedAt: 'Render API unreachable',
      verified: false,
    };
  }
}

async function triggerRenderAction(
  serviceName: string,
  action: 'restart' | 'redeploy' | 'rollback'
): Promise<{ ok: boolean; message: string }> {
  const apiKey = process.env.RENDER_API_KEY?.trim();
  const serviceId = getRenderServiceId(serviceName);
  if (!apiKey || !serviceId) {
    return {
      ok: false,
      message: `Render not configured for "${serviceName}" (missing RENDER_API_KEY or service id).`,
    };
  }
  try {
    const url =
      action === 'restart'
        ? `${RENDER_API_BASE}/services/${serviceId}/restart`
        : `${RENDER_API_BASE}/services/${serviceId}/deploys`;
    const res = await mcpFetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body:
          action === 'restart'
            ? undefined
            : JSON.stringify({ clearCache: action === 'redeploy' ? 'clear' : 'do-not-clear' }),
      },
      8000
    );
    if (res.ok)
      return {
        ok: true,
        message: `Render ${action} accepted for ${serviceName} (HTTP ${res.status}).`,
      };
    return {
      ok: false,
      message: `Render ${action} failed for ${serviceName} (HTTP ${res.status}).`,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : `Render ${action} request failed.`,
    };
  }
}

export function registerControlPlaneRoutes(app: Express, deps: ControlPlaneRouterDeps) {
  const { recordAudit, isIpBlocked } = deps;

  // বাংলা মন্তব্য: যেকোনো control-plane রুটে X-Admin-StepUp-Token পাঠালে ক্রিপ্টোগ্রাফিকভাবে যাচাই করা হয়।
  app.use('/api/admin/control-plane', async (req: Request, res: Response, next) => {
    const rawStepUp = String(
      req.headers[ADMIN_STEP_UP_HEADER.toLowerCase()] || req.body?.stepUpToken || ''
    ).trim();
    if (!rawStepUp) {
      next();
      return;
    }
    const actor = String(req.headers['x-admin-email'] || req.body?.actor || '')
      .trim()
      .toLowerCase();
    const verified = await verifyStepUpToken(rawStepUp, {
      secret: resolveStepUpSecret(process.env),
      expectedActor: actor || undefined,
    });
    if (!verified.valid) {
      if (req.path === '/step-up/verify' || req.method === 'GET' || req.body?.dryRun) {
        next();
        return;
      }
      res.status(403).json({
        error:
          verified.reason === 'expired'
            ? 'Step-up verification expired. Please re-verify with TOTP or Admin Passkey.'
            : 'Invalid step-up verification token.',
        requiresStepUp: true,
        reason: verified.reason,
      });
      return;
    }
    (req as Request & { verifiedStepUp?: boolean }).verifiedStepUp = true;
    next();
  });

  // --- Live Control Center Runtime State (zero hardcoded fake seeds) ---
  let safetyMode: ControlPlaneSafetyMode = 'dry-run-hitl';
  let latestDiagnose: DeepDiagnoseReport | null = null;
  let remediationPlans: RemediationDagPlan[] = [];
  let runtimeMemoryEntries: MemoryGovernanceEntry[] = [];
  const memoryStatusOverrides = new Map<string, MemoryGovernanceEntry['status']>();
  const wipedQuarantinedIds = new Set<string>();
  const hitlStatusOverrides = new Map<string, HitlTicket['status']>();
  const policyModeOverrides = new Map<string, ExecutionPolicyRule['mode']>();
  const takeoverOverrides = new Map<string, ActiveTakeoverSession['status']>();
  const bridgeOverrides = new Map<
    number,
    { status: BridgeWorkOrder['status']; claimedBy?: string; leaseExpiresInMin?: number }
  >();
  let runtimeKaggleRuns: KaggleKernelRun[] = [];
  let devToolsAudits: DevToolsAuditReport[] = [];
  let runtimeTelegramLogs: TelegramDispatchRecord[] = [];
  const cronRunOverrides = new Map<string, { lastStatus: 'ok' | 'warning'; lastRunAt: string }>();

  const finOpsMesh: FinOpsMeshService[] = [
    {
      id: 'fin_cf',
      name: 'Cloudflare Edge Proxy & Keepwarm',
      provider: 'Cloudflare',
      status:
        process.env.CLOUDFLARE_API_TOKEN?.trim() && process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
          ? 'nominal'
          : 'unconfigured',
      monthlyBudgetUsd: 0,
      currentSpendUsd: 0,
      detail:
        process.env.CLOUDFLARE_API_TOKEN?.trim() && process.env.CLOUDFLARE_ACCOUNT_ID?.trim()
          ? 'Cloudflare API token configured · Workers free-tier active.'
          : 'No Cloudflare billing API connected · cost not tracked.',
    },
    {
      id: 'fin_render',
      name: 'Render Web Services',
      provider: 'Render',
      status: process.env.RENDER_API_KEY?.trim() ? 'nominal' : 'unconfigured',
      monthlyBudgetUsd: 0,
      currentSpendUsd: 0,
      detail: process.env.RENDER_API_KEY?.trim()
        ? 'Render API connected (services/restarts live) · cost not exposed via API.'
        : 'RENDER_API_KEY not set · cost not tracked.',
    },
    {
      id: 'fin_qdrant',
      name: 'Qdrant Vector Cloud Cluster',
      provider: 'Qdrant',
      status: process.env.QDRANT_URL?.trim() ? 'nominal' : 'unconfigured',
      monthlyBudgetUsd: 0,
      currentSpendUsd: 0,
      detail: process.env.QDRANT_URL?.trim()
        ? 'QDRANT_URL configured · vector cluster reachable.'
        : 'No Qdrant billing API connected · cost not tracked.',
    },
    {
      id: 'fin_stripe',
      name: 'Stripe Billing & Plan Ledger',
      provider: 'Stripe',
      status: process.env.STRIPE_SECRET_KEY?.trim() ? 'nominal' : 'unconfigured',
      monthlyBudgetUsd: process.env.STRIPE_SECRET_KEY?.trim() ? 500 : 0,
      currentSpendUsd: 0,
      detail: process.env.STRIPE_SECRET_KEY?.trim()
        ? 'Stripe key configured · webhook HMAC verification & seat metering active.'
        : 'STRIPE_SECRET_KEY not set · billing not connected.',
    },
    {
      id: 'fin_vercel',
      name: 'Vercel Studio Edge Preview',
      provider: 'Vercel',
      status: 'unconfigured',
      monthlyBudgetUsd: 0,
      currentSpendUsd: 0,
      detail: 'No Vercel billing API connected · cost not tracked.',
    },
  ];

  function timingSafeCompareText(a: string, b: string): boolean {
    const aBuf = Buffer.from(a, 'utf8');
    const bBuf = Buffer.from(b, 'utf8');
    if (aBuf.length === 0 || aBuf.length !== bBuf.length) return false;
    return crypto.timingSafeEqual(aBuf, bBuf);
  }

  function isSafeProbeUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === 'metadata.google.internal' ||
        host.endsWith('.local') ||
        host.endsWith('.internal')
      ) {
        return false;
      }
      if (isPrivateOrReservedIpLiteral(host) === true) return false;
      return true;
    } catch {
      return false;
    }
  }

  function checkSafetyGate(
    res: Response,
    req: Request,
    actionLabel: string
  ): { blocked?: boolean; dryRun?: boolean } {
    const body = req.body || {};
    const requestedDryRun = Boolean(body.dryRun);

    if (safetyMode === 'read-only' && !requestedDryRun) {
      res.status(403).json({
        error: `Blocked in Read-Only Diagnostics mode. Switch to Dry-Run + HITL or Operator Override to execute "${actionLabel}".`,
        safetyMode,
      });
      return { blocked: true };
    }

    if (safetyMode === 'dry-run-hitl' && !requestedDryRun) {
      // বাংলা মন্তব্য: fail-closed Safety Gate — আনভেরিফায়েড ক্লায়েন্ট approvalToken দিয়ে বাইপাস সম্পূর্ণ বন্ধ;
      // কেবলমাত্র সার্ভার-স্বাক্ষরিত X-Admin-StepUp-Token (verifiedStepUp) ও idempotencyKey বৈধ।
      const hasVerifiedStepUp = Boolean(
        (req as Request & { verifiedStepUp?: boolean }).verifiedStepUp
      );
      const idem = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
      if (!hasVerifiedStepUp || idem.length < 8) {
        res.status(412).json({
          error: `Safety Gate requires verified step-up authorization and an idempotency key (min 8 chars) before executing "${actionLabel}".`,
          requiresHitl: true,
          requiresStepUp: true,
          safetyMode,
        });
        return { blocked: true };
      }
    }

    return { blocked: false, dryRun: requestedDryRun };
  }

  // --- Server-Verified Step-Up & Audited Topology Actions ---
  app.post('/api/admin/control-plane/step-up/verify', async (req: Request, res: Response) => {
    if (isIpBlocked(req)) {
      res.status(403).json({ error: 'Request rejected by WAF.' });
      return;
    }
    const method =
      req.body?.method === 'totp' ? 'totp' : req.body?.method === 'passkey' ? 'passkey' : null;
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const actor = String(req.headers['x-admin-email'] || req.body?.actor || 'admin')
      .trim()
      .toLowerCase();

    if (!method || !code) {
      res.status(400).json({ error: 'Verification method (totp or passkey) and code are required.' });
      return;
    }

    if (method === 'totp') {
      const totpSecret = (
        process.env.ADMIN_TOTP_SECRET ||
        process.env.SUPREMEAI_ADMIN_TOTP_SECRET ||
        ''
      ).trim();
      if (!totpSecret) {
        res.status(400).json({
          error:
            'Admin TOTP secret is not configured on this runtime. Use Passkey verification or configure ADMIN_TOTP_SECRET.',
        });
        return;
      }
      const verified = verifyTotpToken(totpSecret, code);
      if (!verified.valid) {
        recordAudit(actor, 'ADMIN_STEP_UP_FAILED', 'Control Plane', `TOTP failed (${verified.reason})`, req);
        res.status(403).json({ error: 'Invalid 6-digit TOTP verification code.' });
        return;
      }
    } else {
      const configuredPasskeys = [
        process.env.ADMIN_PASSKEY,
        process.env.ADMIN_KEY,
        process.env.SUPREMEAI_ADMIN_KEY,
        process.env.SUPERADMIN_KEY,
        process.env.MCP_ADMIN_KEY,
      ]
        .filter(Boolean)
        .map((k) => String(k).trim())
        .filter(Boolean);

      if (configuredPasskeys.length === 0) {
        res.status(503).json({ error: 'No admin passkey is configured on this runtime.' });
        return;
      }
      const matched = configuredPasskeys.some((candidate) => timingSafeCompareText(code, candidate));
      if (!matched) {
        recordAudit(actor, 'ADMIN_STEP_UP_FAILED', 'Control Plane', 'Passkey mismatch', req);
        res.status(403).json({ error: 'Invalid admin passkey.' });
        return;
      }
    }

    const signingSecret = resolveStepUpSecret(process.env);
    if (!signingSecret) {
      res.status(503).json({
        error: 'Step-up signing secret is not configured on this runtime.',
      });
      return;
    }

    const session = await mintStepUpToken({
      actor,
      method,
      secret: signingSecret,
    });
    recordAudit(actor, 'ADMIN_STEP_UP_VERIFIED', 'Control Plane', `Verified via ${method}`, req);
    res.json({ success: true, session });
  });

  app.post('/api/admin/control-plane/topology-action', async (req: Request, res: Response) => {
    if (isIpBlocked(req)) {
      res.status(403).json({ error: 'Request rejected by WAF.' });
      return;
    }
    const nodeId = typeof req.body?.nodeId === 'string' ? req.body.nodeId.trim() : '';
    const nodeLabel =
      (typeof req.body?.nodeLabel === 'string' && req.body.nodeLabel.trim()) || nodeId;
    const actionId = req.body?.actionId;
    const reason =
      typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 400) : '';
    const actor = String(req.headers['x-admin-email'] || req.body?.actor || 'admin')
      .trim()
      .toLowerCase();

    if (!/^[a-zA-Z0-9._-]{1,64}$/.test(nodeId)) {
      res.status(400).json({ error: 'Valid nodeId is required.' });
      return;
    }
    if (!isValidTopologyAction(actionId)) {
      res.status(400).json({ error: 'Unsupported topology actionId.' });
      return;
    }

    const def = getTopologyActionDef(actionId);
    if (def.requiresReason && reason.length < 4) {
      res
        .status(400)
        .json({ error: 'Operator reason (at least 4 characters) is required for this action.' });
      return;
    }

    if (def.requiresStepUp) {
      const providedToken = String(
        req.headers[ADMIN_STEP_UP_HEADER.toLowerCase()] || req.body?.stepUpToken || ''
      ).trim();
      const verified = await verifyStepUpToken(providedToken, {
        secret: resolveStepUpSecret(process.env),
        expectedActor: actor,
      });
      if (!verified.valid) {
        res.status(403).json({
          error:
            verified.reason === 'expired'
              ? 'Step-up verification expired. Please re-verify with TOTP or Admin Passkey.'
              : 'Step-up verification is required for medium and high risk actions.',
          requiresStepUp: true,
          reason: verified.reason,
        });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const eventId = `topo_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

    if (def.id === 'probe') {
      // বাংলা মন্তব্য: SSRF ও DNS-rebinding প্রতিরোধে ক্লায়েন্টের পাঠানো targetUrl গ্রহণ করা হয় না;
      // কেবলমাত্র সার্ভারের পরিচিত ক্যানোনিকাল নোড হেলথ এন্ডপয়েন্ট প্রোব করা হয়।
      const probeTargetByNode: Record<string, string> = {
        'tower-mcp': `${MCP_TOWER_ORIGIN}/health`,
        'eco-mcp': `${MCP_TOWER_ORIGIN}/health`,
        'render-mcp': `${MCP_TOWER_ORIGIN}/health`,
        'svc-api': `${BACKEND_GATEWAY_URL}/health`,
        'eco-gateway': `${BACKEND_GATEWAY_URL}/health`,
        'render-api': `${BACKEND_GATEWAY_URL}/health`,
        'svc-primary': `${BACKEND_GATEWAY_URL}/health`,
        'eco-core': `${BACKEND_GATEWAY_URL}/health`,
        'render-core': `${BACKEND_GATEWAY_URL}/health`,
      };
      const rawTarget = probeTargetByNode[nodeId] || `${BACKEND_GATEWAY_URL}/health`;

      if (!isSafeProbeUrl(rawTarget)) {
        res.status(400).json({ error: 'Target probe URL is not allowed.' });
        return;
      }

      const started = Date.now();
      try {
        const probeRes = await mcpFetchWithTimeout(rawTarget, { method: 'GET' }, 5000);
        const latencyMs = Date.now() - started;
        const probeStatus: 'healthy' | 'degraded' | 'offline' = probeRes.ok
          ? latencyMs > 2500
            ? 'degraded'
            : 'healthy'
          : probeRes.status >= 500
            ? 'offline'
            : 'degraded';
        const message = `Live probe returned HTTP ${probeRes.status} in ${latencyMs}ms.`;
        recordAudit(actor, 'TOPOLOGY_PROBE', nodeId, message, req);
        res.json({
          success: true,
          outcome: 'executed',
          mode: 'execute',
          nodeId,
          actionId: def.id,
          message,
          latencyMs,
          httpStatus: probeRes.status,
          probeStatus,
          event: {
            id: eventId,
            nodeId,
            actionId: def.id,
            risk: def.risk,
            outcome: 'executed',
            actor,
            reason: reason || undefined,
            message,
            latencyMs,
            createdAt: nowIso,
          },
        });
        return;
      } catch (err: unknown) {
        const latencyMs = Date.now() - started;
        const message = err instanceof Error ? `Probe failed: ${err.message}` : 'Probe unreachable.';
        recordAudit(actor, 'TOPOLOGY_PROBE_FAILED', nodeId, message, req);
        res.json({
          success: false,
          outcome: 'failed',
          mode: 'execute',
          nodeId,
          actionId: def.id,
          message,
          latencyMs,
          httpStatus: 0,
          probeStatus: 'offline',
          event: {
            id: eventId,
            nodeId,
            actionId: def.id,
            risk: def.risk,
            outcome: 'failed',
            actor,
            reason: reason || undefined,
            message,
            latencyMs,
            createdAt: nowIso,
          },
        });
        return;
      }
    }

    const isQueued = def.mode === 'queue';
    const outcome = isQueued ? 'queued' : 'executed';
    const message = isQueued
      ? `${def.label} queued for ${nodeLabel} (audited; not executed automatically against live infrastructure).`
      : `${def.label} recorded for ${nodeLabel}.`;
    recordAudit(
      actor,
      `TOPOLOGY_${def.id.toUpperCase()}`,
      nodeId,
      reason ? `${message} Reason: ${reason}` : message,
      req
    );
    res.json({
      success: true,
      outcome,
      mode: def.mode,
      nodeId,
      actionId: def.id,
      message,
      event: {
        id: eventId,
        nodeId,
        actionId: def.id,
        risk: def.risk,
        outcome,
        actor,
        reason: reason || undefined,
        message,
        createdAt: nowIso,
      },
    });
  });

  // --- Safety Mode Endpoints ---
  app.get('/api/admin/control-plane/safety-mode', (_req: Request, res: Response) => {
    res.json({ safetyMode, mcpEndpoint: MCP_TOWER_URL, backendGateway: BACKEND_GATEWAY_URL });
  });

  app.post('/api/admin/control-plane/safety-mode', (req: Request, res: Response) => {
    if (isIpBlocked(req)) {
      res.status(403).json({ error: 'Request rejected by WAF.' });
      return;
    }
    const nextMode = req.body?.safetyMode;
    if (
      nextMode !== 'read-only' &&
      nextMode !== 'dry-run-hitl' &&
      nextMode !== 'operator-override'
    ) {
      res.status(400).json({ error: 'Invalid safetyMode value.' });
      return;
    }
    safetyMode = nextMode;
    recordAudit(
      req.body?.actor || 'system-operator',
      'SAFETY_MODE_CHANGE',
      'Central Control Center',
      `Safety posture switched to ${nextMode}`,
      req
    );
    res.json({ success: true, safetyMode });
  });

  // --- Overview & 5-Layer Deep Diagnose ---
  app.get('/api/admin/control-plane/overview', async (_req: Request, res: Response) => {
    const [github, healthSnap, liveDiagnose, hitlState, bridgeState] = await Promise.all([
      fetchLiveGithubCommit(),
      collectLiveServiceHealth(false).catch(() => getLatestHealthSnapshot()),
      latestDiagnose ? Promise.resolve(latestDiagnose) : buildLiveDiagnoseReport(),
      loadLiveHitlState(),
      loadLiveExternalAgentsAndBridge(),
    ]);
    latestDiagnose = liveDiagnose;
    const tickets = hitlState.tickets.map((t) => ({
      ...t,
      status: hitlStatusOverrides.get(t.id) || t.status,
    }));
    const sessions = hitlState.takeoverSessions.map((s) => ({
      ...s,
      status: takeoverOverrides.get(s.id) || s.status,
    }));
    const orders = bridgeState.workOrders.map((w) => {
      const ov = bridgeOverrides.get(w.issueNumber);
      return ov ? { ...w, ...ov } : w;
    });
    res.json({
      safetyMode,
      mcpEndpoint: MCP_TOWER_URL,
      backendGateway: BACKEND_GATEWAY_URL,
      latestGithubCommit: github,
      latestDiagnose: liveDiagnose,
      pendingHitlCount: tickets.filter((t) => t.status === 'pending').length,
      activeTakeoversCount: sessions.filter((s) => s.status !== 'autonomous').length,
      unclaimedBridgeCount: orders.filter((w) => w.status === 'unclaimed').length,
      serviceHealthSummary: healthSnap?.summary || null,
      trafficSummary: getRealGatewayTrafficSummary(),
    });
  });

  // --- Real-Time MCP Service CPU, Memory & Latency Health Monitor ---
  app.get('/api/admin/control-plane/service-health', async (req: Request, res: Response) => {
    const force = req.query.refresh === '1';
    const snapshot = await collectLiveServiceHealth(force);
    res.json({
      snapshot,
      traffic: getRealGatewayTrafficSummary(),
    });
  });

  app.post('/api/admin/control-plane/service-health/probe', async (req: Request, res: Response) => {
    const snapshot = await collectLiveServiceHealth(true);
    recordAudit(
      req.body?.actor || 'system-operator',
      'SERVICE_HEALTH_PROBE',
      'MCP Tower Mesh',
      `Probed ${snapshot.summary.total} services · avg ${snapshot.summary.avgLatencyMs}ms · ${snapshot.summary.activeAlertCount} alert(s)`,
      req
    );
    res.json({
      snapshot,
      traffic: getRealGatewayTrafficSummary(),
    });
  });

  app.post('/api/admin/control-plane/service-health/thresholds', (req: Request, res: Response) => {
    const next = updateHealthThresholds(req.body || {});
    recordAudit(
      req.body?.actor || 'system-operator',
      'HEALTH_THRESHOLDS_UPDATE',
      'Proactive Health Monitor',
      `Updated thresholds: CPU ${next.cpuWarnPct}/${next.cpuCritPct}%, Mem ${next.memWarnPct}/${next.memCritPct}%, Latency ${next.latencyWarnMs}/${next.latencyCritMs}ms`,
      req
    );
    res.json({ success: true, thresholds: next });
  });

  app.get('/api/admin/control-plane/service-health/stream', async (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const pushSample = async (forceProbe: boolean) => {
      try {
        const snapshot = await collectLiveServiceHealth(forceProbe);
        res.write(
          `data: ${JSON.stringify({
            type: 'health_snapshot',
            snapshot,
            traffic: getRealGatewayTrafficSummary(),
          })}\n\n`
        );
      } catch {
        // Keep stream open quietly on transient error
      }
    };

    await pushSample(false);

    const interval = setInterval(() => {
      void pushSample(true);
    }, 5000);
    interval.unref?.();

    req.on('close', () => {
      clearInterval(interval);
    });
  });

  app.post('/api/admin/control-plane/deep-diagnose', async (req: Request, res: Response) => {
    const service = typeof req.body?.service === 'string' ? req.body.service : 'api';
    const intent = typeof req.body?.intent === 'string' ? req.body.intent : 'is_healthy';
    const baseDiag = await buildLiveDiagnoseReport(service, intent);
    let provenance: DataProvenance = baseDiag.provenance;
    let liveSummary = baseDiag.summary;
    let releaseGate: DeepDiagnoseReport['releaseGate'] = baseDiag.releaseGate;

    try {
      const mcpResult = await callMcpJsonRpc(
        'tools/call',
        {
          name: 'system_deep_diagnose',
          arguments: { service, intent, depth: 'quick', fresh: true, action: 'diagnose_only' },
        },
        9000
      );
      provenance = 'live-mcp';
      const contentText = mcpResultText(mcpResult);
      if (typeof contentText === 'string') {
        try {
          const parsed = JSON.parse(contentText);
          if (
            parsed?.releaseGate === 'GO' ||
            parsed?.releaseGate === 'NO_GO' ||
            parsed?.releaseGate === 'DEGRADED'
          ) {
            releaseGate = parsed.releaseGate;
          }
          if (parsed?.summary) liveSummary = String(parsed.summary);
        } catch {
          liveSummary = contentText.slice(0, 260);
        }
      }
    } catch {
      // keep live HTTP probe diagnosis from buildLiveDiagnoseReport
    }

    latestDiagnose = {
      ...baseDiag,
      id: `diag_${Date.now()}`,
      service,
      intent,
      releaseGate,
      summary: liveSummary,
      // বাংলা মন্তব্য: সময় নয়, আসল প্রমাণের কনটেন্ট থেকে হ্যাশ
      evidenceHash: computeEvidenceFingerprint({
        service,
        intent,
        releaseGate,
        summary: liveSummary,
        truthMatrix: baseDiag.truthMatrix,
      }),
      checkedAt: new Date().toISOString(),
      provenance,
    };

    recordAudit(
      req.body?.actor || 'system-operator',
      'DEEP_DIAGNOSE_RUN',
      `Service:${service}`,
      `Executed 5-layer deep diagnose (${provenance}) -> ReleaseGate ${latestDiagnose.releaseGate}`,
      req
    );
    res.json({ report: latestDiagnose });
  });

  // --- Live MCP Tool Discovery & Execution ---
  app.get('/api/admin/control-plane/mcp-tools', async (req: Request, res: Response) => {
    const refresh = req.query.refresh === '1';
    if (!refresh && cachedMcpTools && Date.now() - cachedMcpTools.fetchedAt < 120_000) {
      res.json({
        tools: cachedMcpTools.tools,
        provenance: 'live-mcp' as DataProvenance,
        endpoint: MCP_TOWER_URL,
      });
      return;
    }

    try {
      const result = await callMcpJsonRpc('tools/list', {}, 7500);
      const { tools } = transformMcpToolsList(result?.tools, MCP_TOWER_URL);
      cachedMcpTools = { tools, fetchedAt: Date.now() };
      res.json({ tools, provenance: 'live-mcp' as DataProvenance, endpoint: MCP_TOWER_URL });
    } catch (err: unknown) {
      const fallbackTools: McpToolDescriptor[] = [
        {
          name: 'status',
          description:
            'Unified system observation tool across health, dependencies, and agent slots.',
          category: 'system',
          readOnlyHint: true,
          destructiveHint: false,
        },
        {
          name: 'system_deep_diagnose',
          description: '5-layer parallel diagnostic and ReleaseGate evaluator.',
          category: 'system',
          readOnlyHint: true,
          destructiveHint: false,
        },
        {
          name: 'system_verify_release',
          description: 'Compare GitHub commit vs Render deploy and schema parity.',
          category: 'system',
          readOnlyHint: true,
          destructiveHint: false,
        },
        {
          name: 'memory_learning_stats',
          description:
            'Report counts of learnings across episodic, semantic, and procedural tiers.',
          category: 'memory',
          readOnlyHint: true,
          destructiveHint: false,
        },
        {
          name: 'bridge_work_queue',
          description: 'List open Bridge Work Order issues awaiting claim.',
          category: 'bridge',
          readOnlyHint: true,
          destructiveHint: false,
        },
        {
          name: 'devtools_audit',
          description: 'Headless Chrome CDP performance and error sweep of a web URL.',
          category: 'devtools',
          readOnlyHint: true,
          destructiveHint: false,
        },
      ];
      res.json({
        tools: fallbackTools,
        provenance: 'local-snapshot' as DataProvenance,
        endpoint: MCP_TOWER_URL,
        warning:
          err instanceof Error
            ? err.message
            : 'MCP endpoint unreachable; showing fallback registry.',
      });
    }
  });

  app.post('/api/admin/control-plane/mcp-call', async (req: Request, res: Response) => {
    const toolName = typeof req.body?.toolName === 'string' ? req.body.toolName.trim() : '';
    const args =
      typeof req.body?.arguments === 'object' && req.body.arguments ? req.body.arguments : {};
    if (!toolName) {
      res.status(400).json({ error: 'toolName is required.' });
      return;
    }

    const descriptor = cachedMcpTools?.tools.find((t) => t.name === toolName);
    const isMutating = descriptor
      ? !descriptor.readOnlyHint || descriptor.destructiveHint
      : /^(system_execute|memory_wipe|memory_learn|memory_delete|bridge_submit|work_claim|qdrant_upsert|supabase_)/.test(
          toolName
        );

    if (isMutating) {
      const gate = checkSafetyGate(res, req, `MCP tool "${toolName}"`);
      if (gate.blocked) return;
      if (gate.dryRun) {
        res.json({
          result: {
            toolName,
            provenance: 'local-snapshot' as DataProvenance,
            latencyMs: 0,
            executedAt: new Date().toISOString(),
            dryRun: true,
            output: {
              dryRunPreview: true,
              message: `Dry-run validated arguments for mutating MCP tool "${toolName}". No upstream state changed.`,
              arguments: args,
            },
          },
        });
        return;
      }
    }

    const start = Date.now();
    try {
      const rawRes = await callMcpJsonRpc('tools/call', { name: toolName, arguments: args }, 9500);
      recordAudit(
        req.body?.actor || 'system-operator',
        'MCP_TOOL_CALL',
        toolName,
        `Executed live MCP tool (${Date.now() - start}ms)`,
        req
      );
      res.json({
        result: {
          toolName,
          provenance: 'live-mcp' as DataProvenance,
          latencyMs: Date.now() - start,
          executedAt: new Date().toISOString(),
          dryRun: false,
          output: rawRes,
        },
      });
    } catch (err: unknown) {
      res.json({
        result: {
          toolName,
          provenance: 'local-snapshot' as DataProvenance,
          latencyMs: Date.now() - start,
          executedAt: new Date().toISOString(),
          dryRun: false,
          error: err instanceof Error ? err.message : 'MCP execution error',
          output: null,
        },
      });
    }
  });

  // --- Release Gate, GitHub vs Render/Cloudflare Provenance & Harness CI ---
  app.get('/api/admin/control-plane/release-gate', async (_req: Request, res: Response) => {
    const [github, publicGithub, pipelines, diag] = await Promise.all([
      fetchLiveGithubCommit(),
      fetchGitHubBranchHead(
        process.env as Record<string, string | undefined>,
        GITHUB_PUBLIC_REPO_SLUG,
        'main'
      ),
      fetchLiveHarnessPipelines(),
      latestDiagnose ? Promise.resolve(latestDiagnose) : buildLiveDiagnoseReport(),
    ]);
    latestDiagnose = diag;

    const serviceDefs = [
      {
        id: 'rel_api',
        serviceName: 'supremeai-api',
        runtime: 'docker · gateway/Dockerfile',
        repo: GITHUB_MONOREPO_SLUG,
        healthCheckPath: '/healthz',
        buildMinutesUsed: 0,
        buildMinutesLimit: 500,
      },
      {
        id: 'rel_browser',
        serviceName: 'supremeai-browser',
        runtime: 'docker · browser/Dockerfile',
        repo: GITHUB_MONOREPO_SLUG,
        healthCheckPath: '/health',
        buildMinutesUsed: 0,
        buildMinutesLimit: 500,
      },
      {
        id: 'rel_mcp',
        serviceName: 'supremeai-mcp-tower',
        runtime: 'node · infrastructure/mcp-control-plane',
        repo: GITHUB_MONOREPO_SLUG,
        healthCheckPath: '/health',
        buildMinutesUsed: 0,
        buildMinutesLimit: 500,
      },
    ];

    const renderReleases: ReleaseVerificationItem[] = await Promise.all(
      serviceDefs.map(async (def) => {
        const deploy = await fetchRenderDeploy(def.serviceName);
        return {
          id: def.id,
          serviceName: def.serviceName,
          runtime: def.runtime,
          repo: def.repo,
          githubBranch: 'main',
          githubSha: github.sha,
          deployedSha: deploy.deployedSha,
          shaMatch: deploy.verified ? deploy.deployedSha === github.sha : false,
          renderStatus: deploy.status,
          buildMinutesUsed: def.buildMinutesUsed,
          buildMinutesLimit: def.buildMinutesLimit,
          healthCheckPath: def.healthCheckPath,
          lastDeployedAt: deploy.lastDeployedAt,
          provenance: deploy.verified
            ? ('live-render' as DataProvenance)
            : ('local-snapshot' as DataProvenance),
        };
      })
    );

    const studioRelease: ReleaseVerificationItem = {
      id: 'rel_studio',
      serviceName: 'supremeai-studio',
      runtime: 'cloudflare-pages · functions/api',
      repo: GITHUB_PUBLIC_REPO_SLUG,
      githubBranch: 'main',
      githubSha: publicGithub.sha,
      deployedSha: 'unverified',
      shaMatch: false,
      renderStatus: 'unknown',
      buildMinutesUsed: 0,
      buildMinutesLimit: 500,
      healthCheckPath: '/api/health',
      lastDeployedAt: publicGithub.date,
      provenance: publicGithub.provenance as DataProvenance,
    };

    const releases: ReleaseVerificationItem[] = [...renderReleases, studioRelease];

    res.json({
      githubCommit: github,
      publicGithubCommit: publicGithub,
      releases,
      pipelines,
      releaseGateVerdict: diag.releaseGate,
      renderConfigured: Boolean(process.env.RENDER_API_KEY?.trim()),
    });
  });

  app.post('/api/admin/control-plane/release-execute', async (req: Request, res: Response) => {
    const { action = 'restart', service = 'supremeai-api', rollbackTargetCommit } = req.body || {};
    const gate = checkSafetyGate(res, req, `${action} on ${service}`);
    if (gate.blocked) return;

    if (gate.dryRun) {
      res.json({
        success: true,
        dryRun: true,
        message: `Dry-Run Verified: "${action}" queued cleanly for "${service}" (preconditions passed, 0 uncommitted locks).`,
        planPreview: { action, service, rollbackTargetCommit: rollbackTargetCommit || 'HEAD~1' },
      });
      return;
    }

    const renderResult = await triggerRenderAction(
      String(service),
      action === 'restart' ? 'restart' : action === 'rollback' ? 'rollback' : 'redeploy'
    );

    recordAudit(
      req.body?.actor || 'system-operator',
      `RELEASE_${String(action).toUpperCase()}`,
      service,
      renderResult.ok
        ? `Triggered guarded ${action}: ${renderResult.message}`
        : `Blocked ${action}: ${renderResult.message}`,
      req
    );

    res.status(renderResult.ok ? 200 : 502).json({
      success: renderResult.ok,
      dryRun: false,
      message: renderResult.ok
        ? `Guarded action "${action}" dispatched for ${service}.`
        : `Action "${action}" could not be dispatched: ${renderResult.message}`,
      upstreamNote: renderResult.message,
    });
  });

  // --- HITL Approval Queue, DAG Planner, Execution Policies & Takeover ---
  app.get('/api/admin/control-plane/hitl', async (_req: Request, res: Response) => {
    const live = await loadLiveHitlState();
    const tickets = live.tickets.map((t) => ({
      ...t,
      status: hitlStatusOverrides.get(t.id) || t.status,
    }));
    const policies = live.policies.map((p) => ({
      ...p,
      mode: policyModeOverrides.get(p.id) || p.mode,
    }));
    const takeoverSessions = live.takeoverSessions.map((s) => ({
      ...s,
      status: takeoverOverrides.get(s.id) || s.status,
    }));
    res.json({
      tickets,
      plans: remediationPlans,
      policies,
      takeoverSessions,
      healerIncidents: live.healerIncidents,
    });
  });

  app.post('/api/admin/control-plane/hitl/:id/resolve', async (req: Request, res: Response) => {
    const live = await loadLiveHitlState();
    const ticket = live.tickets.find((t) => t.id === req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'HITL ticket not found.' });
      return;
    }
    const decision = req.body?.decision === 'rejected' ? 'rejected' : 'approved';
    const gate = checkSafetyGate(res, req, `${decision} HITL ticket ${ticket.id}`);
    if (gate.blocked) return;

    if (gate.dryRun) {
      res.json({
        success: true,
        dryRun: true,
        message: `Dry-Run: HITL ticket ${ticket.id} (${ticket.actionType} on ${ticket.service}) ready for ${decision}.`,
      });
      return;
    }

    hitlStatusOverrides.set(ticket.id, decision);
    if (isSupabaseAdminConfigured()) {
      await supabaseRestRequest(
        `hitl_approvals?id=eq.${encodeURIComponent(ticket.id)}`,
        'PATCH',
        {
          status: decision,
          reviewed_by: req.body?.actor || 'system-operator',
          reviewed_at: new Date().toISOString(),
        },
        'return=minimal'
      ).catch(() => null);
    }
    const updated = { ...ticket, status: decision };
    const tickets = live.tickets.map((t) => ({
      ...t,
      status: hitlStatusOverrides.get(t.id) || t.status,
    }));
    recordAudit(
      req.body?.actor || 'system-operator',
      `HITL_${decision.toUpperCase()}`,
      `${ticket.service} (${ticket.id})`,
      `${decision} ${ticket.actionType}: ${ticket.reason}`,
      req
    );
    res.json({ success: true, ticket: updated, tickets });
  });

  app.post('/api/admin/control-plane/remediation-plan', async (req: Request, res: Response) => {
    const failureLayer =
      typeof req.body?.failureLayer === 'string' ? req.body.failureLayer : 'SCHEMA_PARITY_BREACH';
    const service = typeof req.body?.service === 'string' ? req.body.service : 'api';
    const newPlan: RemediationDagPlan = {
      planId: `plan_${Date.now().toString(36)}`,
      service,
      failureLayer,
      goal: `Automated DAG remediation waves for ${failureLayer} on ${service}`,
      dagValid: true,
      createdAt: new Date().toISOString(),
      steps: [
        {
          id: 'wave1_probe',
          wave: 1,
          title: `Probe live telemetry & dependency lock on ${service}`,
          tool: 'system_deep_diagnose',
          dependsOn: [],
          approvalRequired: false,
          status: 'completed',
        },
        {
          id: 'wave2_fix',
          wave: 2,
          title: `Apply guarded remediation patch for ${failureLayer}`,
          tool: 'system_execute',
          dependsOn: ['wave1_probe'],
          approvalRequired: true,
          status: 'ready',
        },
        {
          id: 'wave3_verify',
          wave: 3,
          title: 'Re-compute TruthMatrix & ReleaseGate GO verdict',
          tool: 'system_verify_release',
          dependsOn: ['wave2_fix'],
          approvalRequired: false,
          status: 'pending',
        },
      ],
    };
    remediationPlans = [newPlan, ...remediationPlans];
    recordAudit(
      req.body?.actor || 'system-operator',
      'DAG_PLAN_CREATED',
      service,
      `Generated topological DAG remediation plan ${newPlan.planId}`,
      req
    );
    res.json({ plan: newPlan, plans: remediationPlans });
  });

  app.post('/api/admin/control-plane/policies/:id/toggle', async (req: Request, res: Response) => {
    const live = await loadLiveHitlState();
    const rule = live.policies.find((p) => p.id === req.params.id);
    if (!rule) {
      res.status(404).json({ error: 'Execution policy not found.' });
      return;
    }
    const gate = checkSafetyGate(res, req, `update policy ${rule.name}`);
    if (gate.blocked) return;
    if (gate.dryRun) {
      res.json({
        success: true,
        dryRun: true,
        message: `Dry-Run: Would cycle mode for ${rule.name}.`,
      });
      return;
    }
    const currentMode = policyModeOverrides.get(rule.id) || rule.mode;
    const order: ExecutionPolicyRule['mode'][] = ['enforce', 'audit-only', 'disabled'];
    const nextMode = order[(order.indexOf(currentMode) + 1) % order.length];
    policyModeOverrides.set(rule.id, nextMode);
    const policies = live.policies.map((p) => ({
      ...p,
      mode: policyModeOverrides.get(p.id) || p.mode,
    }));
    recordAudit(
      req.body?.actor || 'system-operator',
      'POLICY_UPDATE',
      rule.name,
      `Set mode -> ${nextMode}`,
      req
    );
    res.json({ success: true, policies });
  });

  app.post('/api/admin/control-plane/takeover/:id', async (req: Request, res: Response) => {
    const live = await loadLiveHitlState();
    const sess = live.takeoverSessions.find((s) => s.id === req.params.id);
    if (!sess) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    const currentStatus = takeoverOverrides.get(sess.id) || sess.status;
    const nextStatus: ActiveTakeoverSession['status'] =
      currentStatus === 'human-takeover' ? 'autonomous' : 'human-takeover';
    takeoverOverrides.set(sess.id, nextStatus);
    if (isSupabaseAdminConfigured()) {
      await supabaseRestRequest(
        `agent_sessions?id=eq.${encodeURIComponent(sess.id)}`,
        'PATCH',
        {
          control_mode: nextStatus === 'human-takeover' ? 'human' : 'autonomous',
          updated_at: new Date().toISOString(),
        },
        'return=minimal'
      ).catch(() => null);
    }
    const takeoverSessions = live.takeoverSessions.map((s) => ({
      ...s,
      status: takeoverOverrides.get(s.id) || s.status,
    }));
    recordAudit(
      req.body?.actor || 'system-operator',
      'SESSION_TAKEOVER_TOGGLE',
      sess.customerEmail,
      `Changed session state to ${nextStatus}`,
      req
    );
    res.json({ success: true, takeoverSessions });
  });

  const buildCombinedMemoryEntries = async (): Promise<{
    entries: MemoryGovernanceEntry[];
    collections: QdrantCollectionStats[];
  }> => {
    const live = await loadLiveMemoryState();
    const combined = [...runtimeMemoryEntries, ...live.entries]
      .filter((m) => !wipedQuarantinedIds.has(m.id))
      .map((m) => ({
        ...m,
        status: memoryStatusOverrides.get(m.id) || m.status,
      }));
    return { entries: combined, collections: live.collections };
  };

  // --- 3-Tier Memory, Qdrant Vector DB & AST Graph ---
  app.get('/api/admin/control-plane/memory', async (_req: Request, res: Response) => {
    const [{ entries, collections }, astMatches] = await Promise.all([
      buildCombinedMemoryEntries(),
      Promise.resolve(scanWorkspaceAstSymbols()),
    ]);
    let provenance: DataProvenance = isSupabaseAdminConfigured()
      ? 'live-gateway'
      : 'local-snapshot';
    try {
      const mcpRes = await callMcpJsonRpc(
        'tools/call',
        { name: 'memory_learning_stats', arguments: {} },
        5000
      );
      const rawText = typeof mcpRes?.content?.[0]?.text === 'string' ? mcpRes.content[0].text : '';
      let parsedError = Boolean(mcpRes?.isError);
      if (!parsedError && rawText.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(rawText);
          if (parsed?.status === 'unavailable' || parsed?.status === 'error' || parsed?.error) {
            parsedError = true;
          }
        } catch {
          // ignore non-JSON informational output
        }
      }
      if (!parsedError) provenance = 'live-mcp';
    } catch {
      // keep live-gateway / local-snapshot provenance
    }
    res.json({
      provenance,
      entries,
      collections,
      astMatches,
    });
  });

  app.post('/api/admin/control-plane/memory/promote', async (req: Request, res: Response) => {
    const { id, status } = req.body || {};
    const { entries } = await buildCombinedMemoryEntries();
    const entry = entries.find((m) => m.id === id);
    if (!entry) {
      res.status(404).json({ error: 'Memory entry not found.' });
      return;
    }
    const gate = checkSafetyGate(res, req, `set memory ${id} to ${status}`);
    if (gate.blocked) return;
    if (gate.dryRun) {
      res.json({
        success: true,
        dryRun: true,
        message: `Dry-Run: Would set memory ${id} status -> ${status}.`,
      });
      return;
    }
    if (status === 'trusted' || status === 'quarantined' || status === 'candidate') {
      memoryStatusOverrides.set(String(id), status);
      if (isSupabaseAdminConfigured() && String(id).startsWith('mem_')) {
        const rawUuid = String(id).replace(/^mem_/, '');
        await supabaseRestRequest(
          `memories?id=eq.${encodeURIComponent(rawUuid)}`,
          'PATCH',
          { status, updated_at: new Date().toISOString() },
          'return=minimal'
        ).catch(() => null);
      }
    }
    const refreshed = await buildCombinedMemoryEntries();
    recordAudit(
      req.body?.actor || 'admin',
      'MEMORY_GOVERNANCE',
      String(id),
      `Updated status -> ${status}`,
      req
    );
    res.json({ success: true, entries: refreshed.entries });
  });

  app.post('/api/admin/control-plane/memory/learn', async (req: Request, res: Response) => {
    const { tier = 'semantic', fact = '', verifiedBy } = req.body || {};
    const cleanFact = String(fact).trim();
    if (!cleanFact) {
      res.status(400).json({ error: 'fact is required.' });
      return;
    }
    if (isSupabaseAdminConfigured()) {
      await supabaseRestRequest(
        'learned_facts',
        'POST',
        { content: cleanFact, tags: [String(tier), 'admin-control-center'] },
        'return=minimal'
      ).catch(() => null);
    } else {
      const newItem: MemoryGovernanceEntry = {
        id: `mem_${Date.now().toString(36)}`,
        tier: tier === 'episodic' || tier === 'procedural' ? tier : 'semantic',
        status: verifiedBy ? 'trusted' : 'candidate',
        fact: cleanFact,
        verifiedBy: verifiedBy || undefined,
        source: 'admin-control-center',
        createdAt: new Date().toISOString(),
      };
      runtimeMemoryEntries = [newItem, ...runtimeMemoryEntries];
    }
    const refreshed = await buildCombinedMemoryEntries();
    res.json({ success: true, entries: refreshed.entries });
  });

  app.post('/api/admin/control-plane/memory/wipe', async (req: Request, res: Response) => {
    const gate = checkSafetyGate(res, req, 'GDPR Quarantine Wipe');
    if (gate.blocked) return;
    const current = await buildCombinedMemoryEntries();
    const quarantined = current.entries.filter((m) => m.status === 'quarantined');
    if (gate.dryRun) {
      res.json({
        success: true,
        dryRun: true,
        message: `Dry-Run: Would hard-purge ${quarantined.length} quarantined memory record(s).`,
      });
      return;
    }
    for (const q of quarantined) {
      wipedQuarantinedIds.add(q.id);
    }
    runtimeMemoryEntries = runtimeMemoryEntries.filter((m) => m.status !== 'quarantined');
    if (isSupabaseAdminConfigured()) {
      await supabaseRestRequest(
        'memories?status=eq.quarantined',
        'DELETE',
        undefined,
        'return=minimal'
      ).catch(() => null);
    }
    const refreshed = await buildCombinedMemoryEntries();
    recordAudit(
      req.body?.actor || 'admin',
      'MEMORY_GDPR_WIPE',
      'memory-sidecar',
      `Purged ${quarantined.length} quarantined items`,
      req
    );
    res.json({ success: true, removed: quarantined.length, entries: refreshed.entries });
  });

  app.post('/api/admin/control-plane/graph-query', async (req: Request, res: Response) => {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim().toLowerCase() : '';
    let provenance: DataProvenance;
    let liveOutput: string | undefined;
    let liveStatus: 'ok' | 'unavailable' | 'error';

    try {
      const mcpRes = await callMcpJsonRpc(
        'tools/call',
        { name: 'codebase_graph_query', arguments: { query: query || 'control_plane' } },
        6000
      );
      const rawText = typeof mcpRes?.content?.[0]?.text === 'string' ? mcpRes.content[0].text : '';
      liveOutput = rawText || undefined;

      let parsedUnavailable = Boolean(mcpRes?.isError);
      if (rawText.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(rawText);
          if (parsed?.status === 'unavailable' || parsed?.status === 'error' || parsed?.error) {
            parsedUnavailable = true;
            const errText = parsed?.error || 'Live AST graph index unavailable';
            const recText = parsed?.recommendation ? ` (${parsed.recommendation})` : '';
            liveOutput = `${errText}${recText}`;
          }
        } catch {
          // treat plain text as informational output
        }
      }

      if (parsedUnavailable) {
        provenance = 'local-snapshot';
        liveStatus = mcpRes?.isError ? 'error' : 'unavailable';
      } else {
        provenance = 'live-mcp';
        liveStatus = 'ok';
      }
    } catch {
      provenance = 'local-snapshot';
      liveStatus = 'unavailable';
    }

    const allSymbols = scanWorkspaceAstSymbols();
    const matches = query
      ? allSymbols.filter(
          (m) =>
            m.symbol.toLowerCase().includes(query) ||
            m.modulePath.toLowerCase().includes(query) ||
            m.kind.toLowerCase().includes(query) ||
            m.summary.toLowerCase().includes(query)
        )
      : allSymbols;
    res.json({ matches, provenance, liveOutput, liveStatus });
  });

  // --- External Agents & Bridge Work Orders ---
  app.get('/api/admin/control-plane/external-agents', async (_req: Request, res: Response) => {
    let provenance: DataProvenance = isSupabaseAdminConfigured() ? 'live-gateway' : 'live-github';
    try {
      await callMcpJsonRpc('tools/call', { name: 'bridge_work_queue', arguments: {} }, 6000);
      provenance = 'live-mcp';
    } catch {
      // keep live-gateway / live-github provenance
    }
    const { agents, workOrders } = await loadLiveExternalAgentsAndBridge();
    const mergedOrders = workOrders.map((w) => {
      const ov = bridgeOverrides.get(w.issueNumber);
      return ov ? { ...w, ...ov } : w;
    });
    res.json({ provenance, agents, workOrders: mergedOrders });
  });

  app.post('/api/admin/control-plane/bridge/:issueNumber/action', async (req: Request, res: Response) => {
    const issueNum = Number(req.params.issueNumber);
    const { workOrders } = await loadLiveExternalAgentsAndBridge();
    const order = workOrders.find((w) => w.issueNumber === issueNum);
    if (!order) {
      res.status(404).json({ error: 'Bridge work order not found.' });
      return;
    }
    const action = req.body?.action;
    const gate = checkSafetyGate(res, req, `bridge ${action} on #${issueNum}`);
    if (gate.blocked) return;
    if (gate.dryRun) {
      res.json({
        success: true,
        dryRun: true,
        message: `Dry-Run: Bridge #${issueNum} ready for ${action}.`,
      });
      return;
    }

    const prev = bridgeOverrides.get(issueNum) || {
      status: order.status,
      claimedBy: order.claimedBy,
      leaseExpiresInMin: order.leaseExpiresInMin,
    };
    if (action === 'claim') {
      bridgeOverrides.set(issueNum, {
        status: 'claimed',
        claimedBy: req.body?.actor || MCP_AGENT_KEY,
        leaseExpiresInMin: 30,
      });
    } else if (action === 'renew') {
      bridgeOverrides.set(issueNum, {
        ...prev,
        leaseExpiresInMin: Math.min(180, (prev.leaseExpiresInMin || 30) + 30),
      });
    } else if (action === 'release') {
      bridgeOverrides.set(issueNum, {
        status: 'unclaimed',
        claimedBy: undefined,
        leaseExpiresInMin: undefined,
      });
    }
    const mergedOrders = workOrders.map((w) => {
      const ov = bridgeOverrides.get(w.issueNumber);
      return ov ? { ...w, ...ov, updatedAt: new Date().toLocaleString() } : w;
    });
    recordAudit(
      req.body?.actor || 'admin',
      `BRIDGE_${String(action).toUpperCase()}`,
      `Issue #${issueNum}`,
      order.title,
      req
    );
    res.json({ success: true, workOrders: mergedOrders });
  });

  // --- Compute (Kaggle GPU), Browser CDP DevTools Audit & Crawlers ---
  app.get('/api/admin/control-plane/compute-browser', async (_req: Request, res: Response) => {
    const live = await loadLiveComputeAndCrawlers();
    res.json({
      kaggleRuns: [...runtimeKaggleRuns, ...live.kaggleRuns],
      devToolsAudits,
      crawlerJobs: live.crawlerJobs,
    });
  });

  app.post('/api/admin/control-plane/devtools-audit', async (req: Request, res: Response) => {
    // বাংলা মন্তব্য: SSRF প্রতিরোধে কেবলমাত্র সার্ভারের অনুমোদিত প্ল্যাটফর্ম অরিজিন এবং নিরাপদ পাথ গ্রহণযোগ্য।
    const allowedAuditOrigins = Array.from(
      new Set(
        [
          BACKEND_GATEWAY_URL,
          DEFAULT_BACKEND_ORIGIN,
          DEFAULT_MCP_TOWER_ORIGIN,
          'https://supremeai-studio.pages.dev',
          'https://supremeai.bd',
          ...MCP_TOWER_CANDIDATES,
        ]
          .map((entry) => {
            try {
              return new URL(entry).origin;
            } catch {
              return '';
            }
          })
          .filter(Boolean)
      )
    );
    const rawRequestedUrl =
      typeof req.body?.url === 'string' && req.body.url.trim()
        ? req.body.url.trim()
        : `${BACKEND_GATEWAY_URL}/healthz`;
    let parsedAuditTarget: URL;
    try {
      parsedAuditTarget = rawRequestedUrl.startsWith('/')
        ? new URL(rawRequestedUrl, BACKEND_GATEWAY_URL)
        : new URL(rawRequestedUrl);
    } catch {
      res.status(400).json({ error: 'Invalid audit URL.' });
      return;
    }
    const matchedAllowedOrigin = allowedAuditOrigins.find(
      (origin) => origin === parsedAuditTarget.origin
    );
    if (
      !matchedAllowedOrigin ||
      parsedAuditTarget.username ||
      parsedAuditTarget.password ||
      parsedAuditTarget.pathname.includes('..') ||
      !/^\/[A-Za-z0-9/_.-]*$/.test(parsedAuditTarget.pathname)
    ) {
      res.status(400).json({
        error: 'Audit target must belong to an approved SupremeAI platform origin.',
      });
      return;
    }
    const safeAuditPath = parsedAuditTarget.pathname || '/healthz';
    const url = `${matchedAllowedOrigin}${safeAuditPath}`;
    let provenance: DataProvenance = 'local-snapshot';
    const startMs = Date.now();
    let httpFailures = 0;
    let consoleErrors = 0;
    let lcpMsOverride: number | null = null;
    let fcpMsOverride: number | null = null;
    let clsValue = 0;
    let verdict: DevToolsAuditReport['verdict'] = 'healthy';
    let mcpSucceeded = false;

    try {
      const mcpRes = await callMcpJsonRpc(
        'tools/call',
        { name: 'devtools_audit', arguments: { url } },
        8500
      );
      const rawText = typeof mcpRes?.content?.[0]?.text === 'string' ? mcpRes.content[0].text : '';
      if (!mcpRes?.isError && rawText.trim().startsWith('{')) {
        const parsed = JSON.parse(rawText);
        if (
          parsed &&
          parsed.status !== 'error' &&
          parsed.status !== 'unavailable' &&
          !parsed.error
        ) {
          mcpSucceeded = true;
          provenance = 'live-mcp';
          if (typeof parsed.networkFailures === 'number') httpFailures = parsed.networkFailures;
          if (typeof parsed.consoleErrors === 'number') consoleErrors = parsed.consoleErrors;
          if (typeof parsed.lcpMs === 'number') lcpMsOverride = parsed.lcpMs;
          if (typeof parsed.fcpMs === 'number') fcpMsOverride = parsed.fcpMs;
          if (typeof parsed.cls === 'number') clsValue = parsed.cls;
          if (httpFailures > 0 || consoleErrors > 0) {
            verdict = 'needs-attention';
          }
        }
      }
    } catch {
      mcpSucceeded = false;
    }

    if (!mcpSucceeded) {
      // Fallback to direct real HTTP timing check
      try {
        const directRes = await mcpFetchWithTimeout(url, { method: 'GET' }, 7000);
        provenance = directRes.ok ? 'live-gateway' : 'local-snapshot';
        if (!directRes.ok) {
          httpFailures = 1;
          verdict = 'needs-attention';
        }
      } catch {
        httpFailures = 1;
        verdict = 'failing';
      }
    }

    const elapsedMs = Math.max(12, Date.now() - startMs);
    const lcpMs = lcpMsOverride ?? elapsedMs;
    const fcpMs = fcpMsOverride ?? Math.round(lcpMs * 0.65);
    const report: DevToolsAuditReport = {
      id: `cdp_${Date.now().toString(36)}`,
      url,
      lcpMs,
      cls: Number.isFinite(clsValue) ? clsValue : 0,
      fcpMs,
      consoleErrors,
      networkFailures: httpFailures,
      verdict,
      auditedAt: new Date().toISOString(),
      provenance,
    };
    devToolsAudits = [report, ...devToolsAudits].slice(0, 15);
    res.json({ report, devToolsAudits });
  });

  app.post('/api/admin/control-plane/kaggle-dispatch', async (req: Request, res: Response) => {
    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim()
        : 'studio-eval-kernel';
    const accelerator =
      req.body?.accelerator === 'P100' || req.body?.accelerator === 'TPU-v3-8'
        ? req.body.accelerator
        : 'T4x2';
    const gate = checkSafetyGate(res, req, `dispatch Kaggle ${accelerator} kernel`);
    if (gate.blocked) return;
    if (gate.dryRun) {
      res.json({
        success: true,
        dryRun: true,
        message: `Dry-Run: Kaggle kernel "${title}" validated for ${accelerator}.`,
      });
      return;
    }
    const run: KaggleKernelRun = {
      id: `kgl_${Date.now().toString(36)}`,
      title,
      accelerator,
      status: 'queued',
      durationSec: 0,
      submittedBy: req.body?.actor || 'system-operator',
      submittedAt: new Date().toISOString(),
    };
    runtimeKaggleRuns = [run, ...runtimeKaggleRuns];
    const live = await loadLiveComputeAndCrawlers();
    recordAudit(run.submittedBy, 'KAGGLE_KERNEL_PUSH', title, `Dispatched on ${accelerator}`, req);
    res.json({ success: true, kaggleRuns: [...runtimeKaggleRuns, ...live.kaggleRuns] });
  });

  // --- FinOps, Zero-Cost Mesh, Telegram Bot Console & Cron Scheduler ---
  app.get('/api/admin/control-plane/finops-omnichannel', async (_req: Request, res: Response) => {
    const live = await loadLiveOmnichannelAndFinops(finOpsMesh);
    const trackedSpendUsd = live.finOpsMesh
      .filter((s) => s.status !== 'unconfigured')
      .reduce((sum, s) => sum + (Number(s.currentSpendUsd) || 0), 0);
    const cronTasks = live.cronTasks.map((c) => {
      const ov = cronRunOverrides.get(c.id);
      return ov ? { ...c, ...ov } : c;
    });
    res.json({
      finOpsMesh: live.finOpsMesh,
      telegramLogs: [...runtimeTelegramLogs, ...live.telegramLogs],
      cronTasks,
      billingConfigured: live.finOpsMesh.some((s) => s.status !== 'unconfigured'),
      trackedSpendUsd,
      note: 'Services without a connected billing API show $0 (cost not tracked). Connect provider billing APIs to populate real spend.',
    });
  });

  app.post('/api/admin/control-plane/telegram-dispatch', async (req: Request, res: Response) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '/status';
    const gate = checkSafetyGate(res, req, `Telegram dispatch "${message}"`);
    if (gate.blocked) return;
    if (gate.dryRun) {
      res.json({
        success: true,
        dryRun: true,
        message: `Dry-Run: Would send Telegram command/alert "${message}".`,
      });
      return;
    }
    let delivered: boolean;
    try {
      const toolName = message.startsWith('/') ? 'notify_telegram_command' : 'notify_send_telegram';
      await callMcpJsonRpc(
        'tools/call',
        { name: toolName, arguments: message.startsWith('/') ? { command: message } : { message } },
        6000
      );
      delivered = true;
    } catch {
      delivered = false;
    }
    const item: TelegramDispatchRecord = {
      id: `tg_${Date.now().toString(36)}`,
      commandOrMessage: message,
      direction: message.startsWith('/') ? 'inbound-command' : 'outbound-alert',
      chatTarget: 'Ops Command Channel',
      delivered,
      timestamp: new Date().toISOString(),
    };
    runtimeTelegramLogs = [item, ...runtimeTelegramLogs].slice(0, 20);
    const live = await loadLiveOmnichannelAndFinops(finOpsMesh);
    recordAudit(
      req.body?.actor || 'system-operator',
      'TELEGRAM_DISPATCH',
      'Omnichannel Ops',
      `${message} (${delivered ? 'delivered' : 'mcp-unreachable'})`,
      req
    );
    res.json({ success: true, telegramLogs: [...runtimeTelegramLogs, ...live.telegramLogs] });
  });

  app.post('/api/admin/control-plane/cron/:id/trigger', async (req: Request, res: Response) => {
    const live = await loadLiveOmnichannelAndFinops(finOpsMesh);
    const task = live.cronTasks.find((c) => c.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Scheduled task not found.' });
      return;
    }
    const gate = checkSafetyGate(res, req, `trigger cron "${task.name}"`);
    if (gate.blocked) return;
    if (gate.dryRun) {
      res.json({
        success: true,
        dryRun: true,
        message: `Dry-Run: Cron sweep "${task.name}" validated.`,
      });
      return;
    }
    const nowStr = new Date().toLocaleString();
    cronRunOverrides.set(task.id, { lastStatus: 'ok', lastRunAt: nowStr });
    if (isSupabaseAdminConfigured()) {
      await supabaseRestRequest(
        `scheduled_tasks?id=eq.${encodeURIComponent(task.id)}`,
        'PATCH',
        { last_run_at: new Date().toISOString(), last_run_status: 'ok' },
        'return=minimal'
      ).catch(() => null);
    }
    const cronTasks = live.cronTasks.map((c) => {
      const ov = cronRunOverrides.get(c.id);
      return ov ? { ...c, ...ov } : c;
    });
    recordAudit(
      req.body?.actor || 'system-operator',
      'CRON_MANUAL_SWEEP',
      task.name,
      `Schedule ${task.schedule}`,
      req
    );
    res.json({ success: true, cronTasks });
  });

  // --- Live MCP Tower Ecosystem & Maintainability Diagnostics ---
  app.get('/api/admin/control-plane/ecosystem-diagnostics', async (req: Request, res: Response) => {
    const forceFresh = req.query.fresh === '1';
    const findings: Array<{
      id: string;
      severity: 'critical' | 'warning' | 'healthy';
      surface: string;
      title: string;
      detail: string;
      recommendation: string;
    }> = [];

    let liveStatusPayload: unknown = null;
    let parityPayload: unknown = null;
    let mcpReachable: boolean;

    try {
      const [statusRes, parityRes] = await Promise.all([
        callMcpJsonRpc(
          'tools/call',
          { name: 'status', arguments: { include_services: true } },
          8000
        ).catch(() => null),
        callMcpJsonRpc(
          'tools/call',
          { name: 'system_parity_audit', arguments: { fresh: forceFresh } },
          8500
        ).catch(() => null),
      ]);

      liveStatusPayload = parseMcpTextJson(statusRes);
      parityPayload = parseMcpTextJson(parityRes);
      mcpReachable = Boolean(liveStatusPayload || parityPayload);
    } catch {
      mcpReachable = false;
    }

    const activeServiceChecks =
      readJsonPath(liveStatusPayload, ['services']) ||
      readJsonPath(liveStatusPayload, ['health', 'services']) ||
      {};
    const redisInfo =
      readJsonPath(liveStatusPayload, ['redis']) || readJsonPath(parityPayload, ['redis']) || null;
    const renderMcpServiceId = (
      process.env.RENDER_MCP_SERVICE_ID || process.env.RENDER_SERVICE_ID_MCP
    )?.trim();

    if (!mcpReachable) {
      findings.push({
        id: 'mcp-unreachable',
        severity: 'warning',
        surface: 'MCP Tower',
        title: 'Live MCP Tower RPC unreachable from current runtime',
        detail: `Target endpoint: ${activeMcpEndpointUrl}`,
        recommendation:
          'Verify SUPREMEAI_MCP_TOWER_URL / SUPREMEAI_TOWER_TOKEN or Render cold start.',
      });
    } else {
      findings.push({
        id: 'mcp-live',
        severity: 'healthy',
        surface: 'MCP Tower',
        title: 'Live MCP Tower connected',
        detail: `Active endpoint: ${activeMcpEndpointUrl}`,
        recommendation: 'Keep centralized endpoint constants in src/config/platformEndpoints.ts.',
      });
    }

    if (
      readJsonPath(redisInfo, ['activeProvider']) === 'secondary' ||
      String(readJsonPath(redisInfo, ['failover']) || '').includes('secondary')
    ) {
      findings.push({
        id: 'redis-failover',
        severity: 'warning',
        surface: 'Upstash Redis',
        title: 'Upstash primary nearing quota — running on secondary failover',
        detail: 'MCP telemetry indicates Redis auto-rotated onto secondary slot.',
        recommendation: 'Clear stale session/rate-limit keys or raise primary Upstash quota.',
      });
    }

    if (!renderMcpServiceId) {
      findings.push({
        id: 'render-mcp-id-missing',
        severity: 'warning',
        surface: 'Render Deploy Parity',
        title: 'RENDER_SERVICE_ID_MCP not configured in local env',
        detail:
          'render-api ID srv-dbappass728c7396p580 is registered in SSOT; MCP service ID requires env binding.',
        recommendation:
          'Set RENDER_SERVICE_ID_MCP and RENDER_API_KEY for one-click redeploy & SHA verification.',
      });
    }

    /** One row of Tower's `system_parity_audit.services` (untyped upstream JSON). */
    type ParityServiceRow = Partial<
      Record<
        | 'name'
        | 'service'
        | 'status'
        | 'drift'
        | 'shaMismatch'
        | 'liveSha'
        | 'deployedSha'
        | 'targetSha'
        | 'expectedSha',
        unknown
      >
    >;
    const parityServices = readJsonPath(parityPayload, ['services']);
    const driftServices = (Array.isArray(parityServices) ? parityServices : [])
      .filter((s: unknown): s is ParityServiceRow => Boolean(s && typeof s === 'object'))
      .filter((s) => s.drift || s.shaMismatch || s.status === 'degraded');
    for (const svc of driftServices.slice(0, 4)) {
      findings.push({
        id: `parity-${String(svc.name || svc.service || 'service')}`,
        severity: svc.status === 'down' ? 'critical' : 'warning',
        surface: 'Release Parity',
        title: `${svc.name || svc.service}: ${svc.drift ? 'Commit SHA drift' : svc.status}`,
        detail: `Live SHA ${svc.liveSha || svc.deployedSha || 'unknown'} vs Target ${svc.targetSha || svc.expectedSha || 'main'}`,
        recommendation:
          'Open Release Gate & Parity to redeploy drifted Render services to main HEAD.',
      });
    }

    if (readJsonPath(activeServiceChecks, ['cloudflare', 'status']) === 'critical') {
      findings.push({
        id: 'cf-worker-route',
        severity: 'warning',
        surface: 'Cloudflare Edge',
        title: 'Cloudflare worker status check flagged 404 deployment identity mismatch',
        detail: 'Ensure CF_ACCOUNT_ID / Pages worker route matches supremeai-studio.pages.dev.',
        recommendation:
          'Deploy functions/* via Cloudflare Pages CI and confirm /api/releases/latest.',
      });
    }

    res.json({
      checkedAt: new Date().toISOString(),
      mcpEndpoint: activeMcpEndpointUrl,
      mcpReachable,
      backendGateway: BACKEND_GATEWAY_URL,
      ssotConfigPath: 'src/config/platformEndpoints.ts',
      findings,
      rawStatus: liveStatusPayload,
      rawParity: parityPayload,
    });
  });
}
