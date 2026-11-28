/**
 * বাংলা মন্তব্য: Cross-AI Memory Live Auto-Sync via Remote MCP (`#208` — Memolyn ধাঁচের জিরো কপি-পেস্ট সিঙ্ক)।
 *
 * এই রুট-গ্রুপ দুটি পরিপূরক সক্ষমতা দেয়:
 * ১) `/api/mcp/memory` ও `/api/mcp/memory/:token` — Streamable HTTP JSON-RPC 2.0 Remote MCP Server।
 *    ChatGPT Connectors, Claude Integrations, Claude Code (`claude mcp add`), Codex, Cursor এবং Gemini CLI
 *    সরাসরি সংযুক্ত হয়ে `search_memories`, `list_memories`, `save_memory`, `update_memory`, `forget_memory`
 *    টুল কল করতে পারে — কোনো ম্যানুয়াল কপি-পেস্ট ছাড়াই একই ইউজার মেমরিতে পড়ে ও লেখে।
 * ২) `/api/user/mcp-sync/*` — ইউজারের জন্য ক্লায়েন্ট টোকেন তৈরি (SHA-256 হ্যাশ হিসেবে `public.mcp_clients`-এ সংরক্ষিত),
 *    ভ্যানিটি স্লাগ (`*.mcp.supremeai.ai`) দাবি, কোয়ারেন্টিন পলিসি (`candidate` বনাম `confirmed`) ও টোকেন রিভোক।
 */

import { Hono } from 'hono';
import { resolveUpstreamOrigin, verifyUpstreamSession } from '../../../functions/_lib/edgeHelpers';
import { resolveSupabaseAdmin } from '../../../functions/_lib/adminRealData';
import {
  MAX_MEMORY_CHARS,
  mapMemory,
  normalizeMemory,
  type MemoryKind,
} from '../../../functions/_lib/userMemories';
import { type ApiContext, type ApiDeps, type ApiEnv } from '../app';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
const ALLOWED_PROVIDERS = new Set([
  'chatgpt',
  'claude',
  'claude-code',
  'codex',
  'gemini',
  'cursor',
  'copilot',
  'other',
]);
const ALLOWED_KINDS = new Set<MemoryKind>([
  'fact',
  'decision',
  'task',
  'preference',
  'contact',
  'doc_chunk',
]);
const MEMORY_COLS = 'id,content,kind,source_type,source_ref,created_by,status,created_at,updated_at';

export interface McpSyncClientDto {
  id: string;
  name: string;
  provider: string;
  tokenPrefix: string;
  status: string;
  lastSeenAt: string | null;
  createdAt: string;
}

interface LocalMcpClientRecord extends McpSyncClientDto {
  tenantId: string;
  tokenHash: string;
}

interface LocalMemoryRecord {
  id: string;
  owner_id: string;
  content: string;
  kind: MemoryKind;
  source_type: string;
  source_ref: string | null;
  created_by: string;
  status: 'candidate' | 'confirmed';
  created_at: string;
  updated_at: string;
}

// টেস্ট বা আনলিঙ্কড লোকাল ডেভের জন্য বাউন্ডেড ফলব্যাক স্টোর (প্রোডাকশনে সবসময় Supabase)
const localClients = new Map<string, LocalMcpClientRecord>();
const localSlugs = new Map<string, string>(); // tenantId -> slug
const localQuarantine = new Map<string, boolean>(); // tenantId -> quarantineEnabled
const localMemories: LocalMemoryRecord[] = [];
const MAX_LOCAL_ITEMS = 300;

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function generateMcpToken(): { raw: string; prefix: string } {
  const rand = crypto.getRandomValues(new Uint8Array(24));
  let bin = '';
  for (let i = 0; i < rand.length; i++) bin += String.fromCharCode(rand[i]);
  const b64u = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  const raw = `smcp_${b64u}`;
  return { raw, prefix: `${raw.slice(0, 10)}…` };
}

async function sbFetch(
  env: Record<string, string | undefined> | undefined,
  path: string,
  init: { method?: string; body?: unknown; prefer?: string },
  fetchImpl: typeof fetch
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const cfg = resolveSupabaseAdmin(env);
  if (!cfg) return { ok: false, status: 503, data: null };
  try {
    const res = await fetchImpl(`${cfg.url}/rest/v1/${path}`, {
      method: init.method || 'GET',
      headers: {
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(init.prefer ? { Prefer: init.prefer } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => null) };
  } catch {
    return { ok: false, status: 504, data: null };
  }
}

async function resolveAuthenticatedOwner(
  c: ApiContext,
  deps: ApiDeps
): Promise<{ ok: true; userId: string; email: string } | { ok: false; status: number; error: string }> {
  if (deps.resolveWebCallerEmail) {
    const localEmail = await deps.resolveWebCallerEmail(c.req.raw).catch(() => null);
    if (localEmail && UUID_RE.test(localEmail)) {
      return { ok: true, userId: localEmail, email: localEmail };
    }
  }
  const upstream = resolveUpstreamOrigin(c.env);
  const session = await verifyUpstreamSession(c.req.raw, upstream);
  if (session.unavailable) {
    return { ok: false, status: 503, error: 'Session verification temporarily unavailable.' };
  }
  if (!session.valid || session.isGuest) {
    return { ok: false, status: 401, error: 'Sign in to configure live Cross-AI Memory sync.' };
  }
  const userId = String(session.user_id || '').trim();
  const email = String(session.email || userId).trim().toLowerCase();
  if (!userId) {
    return { ok: false, status: 401, error: 'Missing account identifier.' };
  }
  return { ok: true, userId, email };
}

async function ensureTenantAndPolicy(
  env: Record<string, string | undefined> | undefined,
  userId: string,
  email: string,
  fetchImpl: typeof fetch
): Promise<{ quarantineEnabled: boolean }> {
  if (!resolveSupabaseAdmin(env)) {
    return { quarantineEnabled: localQuarantine.get(userId) ?? false };
  }
  const existing = await sbFetch(
    env,
    `mcp_tenants?select=id,allowed_categories&id=eq.${encodeURIComponent(userId)}&limit=1`,
    {},
    fetchImpl
  );
  const rows = Array.isArray(existing.data) ? (existing.data as Array<Record<string, unknown>>) : [];
  if (rows[0]) {
    const cats = Array.isArray(rows[0].allowed_categories)
      ? rows[0].allowed_categories.map(String)
      : [];
    return { quarantineEnabled: cats.includes('quarantine_on') };
  }
  await sbFetch(
    env,
    'mcp_tenants?on_conflict=id',
    {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: {
        id: userId,
        name: email.split('@')[0] || 'SupremeAI User',
        owner_email: email,
        type: 'personal',
        status: 'active',
        plan: 'free',
        allowed_categories: ['memory'],
      },
    },
    fetchImpl
  );
  return { quarantineEnabled: false };
}

async function authenticateMcpBearerToken(
  env: Record<string, string | undefined> | undefined,
  rawToken: string,
  fetchImpl: typeof fetch
): Promise<{
  ok: true;
  clientId: string;
  clientName: string;
  provider: string;
  tenantId: string;
  quarantineEnabled: boolean;
} | null> {
  const clean = String(rawToken || '').trim();
  if (!clean.startsWith('smcp_') || clean.length < 16 || clean.length > 128) return null;
  const tokenHash = await sha256Hex(clean);

  if (!resolveSupabaseAdmin(env)) {
    for (const rec of localClients.values()) {
      if (rec.tokenHash === tokenHash && rec.status === 'active') {
        rec.lastSeenAt = new Date().toISOString();
        return {
          ok: true,
          clientId: rec.id,
          clientName: rec.name,
          provider: rec.provider,
          tenantId: rec.tenantId,
          quarantineEnabled: localQuarantine.get(rec.tenantId) ?? false,
        };
      }
    }
    return null;
  }

  const res = await sbFetch(
    env,
    `mcp_clients?select=id,tenant_id,name,provider,status&token_hash=eq.${tokenHash}&status=eq.active&limit=1`,
    {},
    fetchImpl
  );
  const rows = Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : [];
  const hit = rows[0];
  if (!hit?.tenant_id) return null;

  const tenantId = String(hit.tenant_id);
  const clientId = String(hit.id);
  // Update last_seen_at asynchronously / best-effort
  void sbFetch(
    env,
    `mcp_clients?id=eq.${encodeURIComponent(clientId)}`,
    { method: 'PATCH', body: { last_seen_at: new Date().toISOString() } },
    fetchImpl
  );

  const policy = await ensureTenantAndPolicy(env, tenantId, tenantId, fetchImpl);
  return {
    ok: true,
    clientId,
    clientName: String(hit.name || 'MCP Client'),
    provider: String(hit.provider || 'other'),
    tenantId,
    quarantineEnabled: policy.quarantineEnabled,
  };
}

function extractMcpToken(c: ApiContext): string {
  const pathToken = c.req.param('token');
  if (pathToken && pathToken.startsWith('smcp_')) return pathToken;
  const auth = c.req.header('Authorization') || '';
  if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  const queryToken = c.req.query('token');
  if (queryToken && queryToken.startsWith('smcp_')) return queryToken;
  return '';
}

const MCP_MEMORY_TOOLS = [
  {
    name: 'search_memories',
    description:
      'Search the user’s unified Cross-AI Memory across SupremeAI, ChatGPT, Claude, Claude Code, Codex, and Gemini. Call this before answering personal, coding-preference, or project-context questions.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords or topic to search in user memory.' },
        source: { type: 'string', description: 'Optional source filter (e.g. chatgpt, claude, supremeai).' },
        limit: { type: 'number', description: 'Max items to return (1-50, default 15).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'list_memories',
    description:
      'List the user’s confirmed Cross-AI memories (newest first) so you immediately know their preferences, stack, language, and past decisions without copy-paste.',
    inputSchema: {
      type: 'object',
      properties: {
        source: { type: 'string', description: 'Optional source filter.' },
        kind: {
          type: 'string',
          enum: ['fact', 'preference', 'decision', 'task', 'contact', 'doc_chunk'],
        },
        limit: { type: 'number', description: 'Max items (1-100, default 25).' },
      },
    },
  },
  {
    name: 'save_memory',
    description:
      'Save one or more durable facts, preferences, or architectural decisions learned during this conversation to the user’s unified SupremeAI Cross-AI Memory.',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Single memory sentence (1-1000 chars).' },
        kind: {
          type: 'string',
          enum: ['fact', 'preference', 'decision', 'task', 'contact'],
          description: 'Category of memory (default: fact).',
        },
        items: {
          type: 'array',
          description: 'Optional batch of memories to save at once.',
          items: {
            type: 'object',
            properties: {
              content: { type: 'string' },
              kind: { type: 'string' },
            },
            required: ['content'],
          },
        },
      },
    },
  },
  {
    name: 'update_memory',
    description: 'Update an existing saved memory by its UUID when a user preference or fact changes.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'UUID of the memory to update.' },
        content: { type: 'string', description: 'Updated memory content.' },
        kind: {
          type: 'string',
          enum: ['fact', 'preference', 'decision', 'task', 'contact'],
        },
      },
      required: ['id', 'content'],
    },
  },
  {
    name: 'forget_memory',
    description: 'Delete a saved memory by its UUID when the user asks to forget it.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'UUID of the memory to delete.' },
      },
      required: ['id'],
    },
  },
];

async function listTenantMemories(
  env: Record<string, string | undefined> | undefined,
  tenantId: string,
  fetchImpl: typeof fetch
) {
  if (!resolveSupabaseAdmin(env)) {
    return localMemories
      .filter((m) => m.owner_id === tenantId && m.status === 'confirmed')
      .map((m) => mapMemory(m));
  }
  if (!UUID_RE.test(tenantId)) return [];
  const res = await sbFetch(
    env,
    `memories?select=${MEMORY_COLS}&owner_id=eq.${tenantId}&workspace_id=is.null&status=eq.confirmed&order=created_at.desc&limit=200`,
    {},
    fetchImpl
  );
  return Array.isArray(res.data) ? res.data.map(mapMemory) : [];
}

async function insertTenantMemories(
  env: Record<string, string | undefined> | undefined,
  params: {
    tenantId: string;
    provider: string;
    clientName: string;
    quarantineEnabled: boolean;
    entries: Array<{ content: string; kind: MemoryKind }>;
  },
  fetchImpl: typeof fetch
): Promise<{ added: number; skipped: number; status: 'candidate' | 'confirmed' }> {
  const targetStatus: 'candidate' | 'confirmed' = params.quarantineEnabled
    ? 'candidate'
    : 'confirmed';

  if (!resolveSupabaseAdmin(env)) {
    const seen = new Set(
      localMemories
        .filter((m) => m.owner_id === params.tenantId)
        .map((m) => normalizeMemory(m.content))
    );
    let added = 0;
    let skipped = 0;
    for (const item of params.entries) {
      const clean = item.content.trim();
      const norm = normalizeMemory(clean);
      if (!clean || clean.length > MAX_MEMORY_CHARS || seen.has(norm)) {
        skipped++;
        continue;
      }
      seen.add(norm);
      const nowIso = new Date().toISOString();
      localMemories.unshift({
        id: crypto.randomUUID(),
        owner_id: params.tenantId,
        content: clean,
        kind: item.kind,
        source_type: params.provider,
        source_ref: `mcp:${params.clientName}`,
        created_by: `mcp:${params.provider}`,
        status: targetStatus,
        created_at: nowIso,
        updated_at: nowIso,
      });
      while (localMemories.length > MAX_LOCAL_ITEMS) localMemories.pop();
      added++;
    }
    return { added, skipped, status: targetStatus };
  }

  if (!UUID_RE.test(params.tenantId)) {
    return { added: 0, skipped: params.entries.length, status: targetStatus };
  }

  const existing = await sbFetch(
    env,
    `memories?select=content&owner_id=eq.${params.tenantId}&workspace_id=is.null&status=in.(candidate,confirmed)&limit=500`,
    {},
    fetchImpl
  );
  const seen = new Set(
    (Array.isArray(existing.data) ? existing.data : []).map((r) =>
      normalizeMemory(String((r as Record<string, unknown>).content || ''))
    )
  );

  const rows: Array<Record<string, unknown>> = [];
  let skipped = 0;
  for (const item of params.entries) {
    const clean = item.content.trim();
    const norm = normalizeMemory(clean);
    if (!clean || clean.length > MAX_MEMORY_CHARS || seen.has(norm)) {
      skipped++;
      continue;
    }
    seen.add(norm);
    rows.push({
      owner_id: params.tenantId,
      content: clean,
      kind: item.kind,
      source_type: params.provider,
      source_ref: `mcp:${params.clientName.slice(0, 60)}`,
      created_by: `mcp:${params.provider}`,
      status: targetStatus,
      confidence: params.quarantineEnabled ? 0.85 : 1,
    });
  }

  if (rows.length === 0) return { added: 0, skipped, status: targetStatus };
  const ins = await sbFetch(
    env,
    `memories?select=${MEMORY_COLS}`,
    { method: 'POST', body: rows, prefer: 'return=representation' },
    fetchImpl
  );
  const insertedCount = Array.isArray(ins.data) ? ins.data.length : 0;
  return { added: insertedCount, skipped, status: targetStatus };
}

async function handleMcpJsonRpc(
  c: ApiContext,
  fetchImpl: typeof fetch
): Promise<Response> {
  const token = extractMcpToken(c);
  if (!token) {
    return c.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32001,
          message:
            'Missing MCP authentication token. Pass Authorization: Bearer smcp_... or connect via your unique /api/mcp/memory/<token> URL from SupremeAI AI Memory settings.',
        },
      },
      401
    );
  }

  const auth = await authenticateMcpBearerToken(c.env, token, fetchImpl);
  if (!auth) {
    return c.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'Invalid or revoked SupremeAI MCP memory token.' },
      },
      401
    );
  }

  if (c.req.method === 'GET') {
    return c.json({
      protocol: 'mcp-streamable-http',
      protocolVersion: '2025-03-26',
      serverInfo: { name: 'supremeai-cross-ai-memory', version: '2.5.0' },
      client: { name: auth.clientName, provider: auth.provider },
      status: 'connected',
    });
  }

  if (c.req.method === 'DELETE') {
    return new Response(null, { status: 204 });
  }

  const payload = (await c.req.json().catch(() => null)) as
    | { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }
    | Array<{ jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> }>
    | null;

  if (!payload || typeof payload !== 'object') {
    return c.json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
      400
    );
  }

  const processSingle = async (rpc: {
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  }) => {
    const id = rpc.id ?? null;
    const method = String(rpc.method || '');
    const params = rpc.params && typeof rpc.params === 'object' ? rpc.params : {};

    if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
      return null;
    }

    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion:
            typeof params.protocolVersion === 'string' ? params.protocolVersion : '2025-03-26',
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: {
            name: 'supremeai-cross-ai-memory',
            version: '2.5.0',
          },
          instructions:
            'Unified Cross-AI Memory server for SupremeAI. Use search_memories or list_memories to recall user context across ChatGPT, Claude, Claude Code, Codex, and Gemini, and use save_memory when the user states durable preferences, facts, or decisions.',
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: MCP_MEMORY_TOOLS } };
    }

    if (method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: [
            {
              uri: 'memory://supremeai/active',
              name: 'SupremeAI Unified Cross-AI Memory',
              description: 'All confirmed user memories synced across connected AI assistants.',
              mimeType: 'text/markdown',
            },
          ],
        },
      };
    }

    if (method === 'resources/read') {
      const items = await listTenantMemories(c.env, auth.tenantId, fetchImpl);
      const md =
        items.length === 0
          ? '# Unified Cross-AI Memory\n\nNo confirmed memories saved yet.'
          : `# Unified Cross-AI Memory (${items.length})\n\n` +
            items.map((m) => `- **[${m.source} · ${m.kind}]** ${m.content} _(id: ${m.id})_`).join('\n');
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [{ uri: 'memory://supremeai/active', mimeType: 'text/markdown', text: md }],
        },
      };
    }

    if (method === 'tools/call') {
      const toolName = String(params.name || '');
      const args =
        params.arguments && typeof params.arguments === 'object'
          ? (params.arguments as Record<string, unknown>)
          : {};

      if (toolName === 'list_memories' || toolName === 'search_memories') {
        const all = await listTenantMemories(c.env, auth.tenantId, fetchImpl);
        const sourceFilter = typeof args.source === 'string' ? args.source.trim().toLowerCase() : '';
        const kindFilter = typeof args.kind === 'string' ? args.kind.trim().toLowerCase() : '';
        const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
        const limit = Math.max(1, Math.min(100, Number(args.limit) || (query ? 15 : 25)));

        const terms = query.split(/\s+/).filter((t) => t.length >= 2);
        const filtered = all
          .filter((m) => (!sourceFilter || m.source === sourceFilter) && (!kindFilter || m.kind === kindFilter))
          .map((m) => {
            const hay = `${m.content} ${m.kind} ${m.source}`.toLowerCase();
            const score =
              terms.length === 0
                ? 1
                : terms.reduce((acc, term) => acc + (hay.includes(term) ? 1 : 0), 0);
            return { m, score };
          })
          .filter((entry) => entry.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, limit)
          .map((entry) => entry.m);

        const text =
          filtered.length === 0
            ? 'No matching memories found.'
            : filtered
                .map((m) => `[${m.id}] (${m.source}/${m.kind}) ${m.content}`)
                .join('\n');

        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text }],
            structuredContent: { count: filtered.length, memories: filtered },
          },
        };
      }

      if (toolName === 'save_memory') {
        const entries: Array<{ content: string; kind: MemoryKind }> = [];
        const defaultKind: MemoryKind = ALLOWED_KINDS.has(args.kind as MemoryKind)
          ? (args.kind as MemoryKind)
          : 'fact';
        if (typeof args.content === 'string' && args.content.trim()) {
          entries.push({ content: args.content.trim(), kind: defaultKind });
        }
        if (Array.isArray(args.items)) {
          for (const raw of args.items.slice(0, 50)) {
            if (raw && typeof raw === 'object') {
              const rec = raw as Record<string, unknown>;
              const content = String(rec.content || '').trim();
              const k = ALLOWED_KINDS.has(rec.kind as MemoryKind)
                ? (rec.kind as MemoryKind)
                : defaultKind;
              if (content) entries.push({ content, kind: k });
            }
          }
        }
        if (entries.length === 0) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: 'Provide non-empty `content` or `items`.' }],
            },
          };
        }

        const res = await insertTenantMemories(
          c.env,
          {
            tenantId: auth.tenantId,
            provider: auth.provider,
            clientName: auth.clientName,
            quarantineEnabled: auth.quarantineEnabled,
            entries,
          },
          fetchImpl
        );

        const note =
          res.status === 'candidate'
            ? `Saved ${res.added} memory item(s) to quarantine review queue (${res.skipped} duplicate/skipped).`
            : `Live-synced ${res.added} memory item(s) across SupremeAI (${res.skipped} duplicate/skipped).`;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: note }],
            structuredContent: res,
          },
        };
      }

      if (toolName === 'update_memory') {
        const memId = String(args.id || '').trim();
        const content = String(args.content || '').trim();
        if (!UUID_RE.test(memId) || !content || content.length > MAX_MEMORY_CHARS) {
          return {
            jsonrpc: '2.0',
            id,
            result: { isError: true, content: [{ type: 'text', text: 'Invalid id or content.' }] },
          };
        }
        const patch: Record<string, unknown> = { content };
        if (ALLOWED_KINDS.has(args.kind as MemoryKind)) patch.kind = args.kind;

        if (!resolveSupabaseAdmin(c.env)) {
          const hit = localMemories.find((m) => m.id === memId && m.owner_id === auth.tenantId);
          if (!hit) {
            return {
              jsonrpc: '2.0',
              id,
              result: { isError: true, content: [{ type: 'text', text: 'Memory not found.' }] },
            };
          }
          hit.content = content;
          if (patch.kind) hit.kind = patch.kind as MemoryKind;
          hit.updated_at = new Date().toISOString();
          return {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: `Updated memory ${memId}.` }] },
          };
        }

        const upd = await sbFetch(
          c.env,
          `memories?id=eq.${memId}&owner_id=eq.${auth.tenantId}&select=id`,
          { method: 'PATCH', body: patch, prefer: 'return=representation' },
          fetchImpl
        );
        const ok = upd.ok && Array.isArray(upd.data) && upd.data.length > 0;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: !ok,
            content: [{ type: 'text', text: ok ? `Updated memory ${memId}.` : 'Memory not found.' }],
          },
        };
      }

      if (toolName === 'forget_memory') {
        const memId = String(args.id || '').trim();
        if (!UUID_RE.test(memId)) {
          return {
            jsonrpc: '2.0',
            id,
            result: { isError: true, content: [{ type: 'text', text: 'Invalid memory UUID.' }] },
          };
        }
        if (!resolveSupabaseAdmin(c.env)) {
          const idx = localMemories.findIndex((m) => m.id === memId && m.owner_id === auth.tenantId);
          if (idx === -1) {
            return {
              jsonrpc: '2.0',
              id,
              result: { isError: true, content: [{ type: 'text', text: 'Memory not found.' }] },
            };
          }
          localMemories.splice(idx, 1);
          return {
            jsonrpc: '2.0',
            id,
            result: { content: [{ type: 'text', text: `Deleted memory ${memId}.` }] },
          };
        }

        const del = await sbFetch(
          c.env,
          `memories?id=eq.${memId}&owner_id=eq.${auth.tenantId}&select=id`,
          { method: 'DELETE', prefer: 'return=representation' },
          fetchImpl
        );
        const ok = del.ok && Array.isArray(del.data) && del.data.length > 0;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: !ok,
            content: [{ type: 'text', text: ok ? `Deleted memory ${memId}.` : 'Memory not found.' }],
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unsupported MCP method: ${method}` },
    };
  };

  if (Array.isArray(payload)) {
    const responses = (await Promise.all(payload.map(processSingle))).filter(Boolean);
    if (responses.length === 0) return new Response(null, { status: 202 });
    return c.json(responses, 200, { 'Cache-Control': 'no-store' });
  }

  const single = await processSingle(payload);
  if (!single) return new Response(null, { status: 202 });
  return c.json(single, 200, { 'Cache-Control': 'no-store' });
}

export function createMcpMemoryRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  const fetchImpl = deps.fetch ?? fetch;

  // 1. Streamable HTTP Remote MCP Server endpoints (Bearer header OR URL token)
  routes.all('/api/mcp/memory', (c) => {
    if (!['GET', 'POST', 'DELETE'].includes(c.req.method)) {
      return c.json({ error: 'Method not allowed' }, 405, { Allow: 'GET, POST, DELETE, OPTIONS' });
    }
    return handleMcpJsonRpc(c, fetchImpl);
  });

  routes.all('/api/mcp/memory/:token', (c) => {
    if (!['GET', 'POST', 'DELETE'].includes(c.req.method)) {
      return c.json({ error: 'Method not allowed' }, 405, { Allow: 'GET, POST, DELETE, OPTIONS' });
    }
    return handleMcpJsonRpc(c, fetchImpl);
  });

  // 2. User Management API (`/api/user/mcp-sync/*`)
  routes.get('/api/user/mcp-sync', async (c) => {
    const owner = await resolveAuthenticatedOwner(c, deps);
    if (!owner.ok) return c.json({ success: false, error: owner.error }, owner.status as 401 | 503);

    const origin = new URL(c.req.url).origin;
    const policy = await ensureTenantAndPolicy(c.env, owner.userId, owner.email, fetchImpl);

    let slug: string | null;
    let clients: McpSyncClientDto[];

    if (!resolveSupabaseAdmin(c.env)) {
      slug = localSlugs.get(owner.userId) ?? null;
      clients = [...localClients.values()]
        .filter((item) => item.tenantId === owner.userId && item.status === 'active')
        .map(({ tenantId: _t, tokenHash: _h, ...dto }) => dto);
    } else {
      const [slugRes, clientRes] = await Promise.all([
        sbFetch(
          c.env,
          `mcp_slugs?select=slug&tenant_id=eq.${encodeURIComponent(owner.userId)}&status=eq.active&order=is_primary.desc,created_at.desc&limit=1`,
          {},
          fetchImpl
        ),
        sbFetch(
          c.env,
          `mcp_clients?select=id,name,provider,token_prefix,status,last_seen_at,created_at&tenant_id=eq.${encodeURIComponent(owner.userId)}&status=eq.active&order=created_at.desc&limit=30`,
          {},
          fetchImpl
        ),
      ]);
      const slugRows = Array.isArray(slugRes.data)
        ? (slugRes.data as Array<{ slug?: string }>)
        : [];
      slug = slugRows[0]?.slug ? String(slugRows[0].slug) : null;
      clients = (Array.isArray(clientRes.data) ? clientRes.data : []).map((raw) => {
        const r = raw as Record<string, unknown>;
        return {
          id: String(r.id || ''),
          name: String(r.name || 'AI Client'),
          provider: String(r.provider || 'other'),
          tokenPrefix: String(r.token_prefix || 'smcp_…'),
          status: String(r.status || 'active'),
          lastSeenAt: r.last_seen_at ? String(r.last_seen_at) : null,
          createdAt: String(r.created_at || ''),
        };
      });
    }

    return c.json(
      {
        success: true,
        slug,
        vanityEndpoint: slug ? `https://${slug}.mcp.supremeai.ai/mcp` : null,
        serverEndpoint: `${origin}/api/mcp/memory`,
        quarantineEnabled: policy.quarantineEnabled,
        clients,
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  });

  routes.post('/api/user/mcp-sync/slug', async (c) => {
    const owner = await resolveAuthenticatedOwner(c, deps);
    if (!owner.ok) return c.json({ success: false, error: owner.error }, owner.status as 401 | 503);

    const body = (await c.req.json().catch(() => ({}))) as { slug?: string };
    const clean = String(body.slug || '')
      .trim()
      .toLowerCase();
    if (!SLUG_RE.test(clean)) {
      return c.json(
        { success: false, error: 'Slug must be 3–30 lowercase letters, numbers, or hyphens.' },
        400
      );
    }

    await ensureTenantAndPolicy(c.env, owner.userId, owner.email, fetchImpl);

    if (!resolveSupabaseAdmin(c.env)) {
      for (const [tid, s] of localSlugs.entries()) {
        if (s === clean && tid !== owner.userId) {
          return c.json({ success: false, error: 'That MCP vanity slug is already taken.' }, 409);
        }
      }
      localSlugs.set(owner.userId, clean);
      return c.json({
        success: true,
        slug: clean,
        vanityEndpoint: `https://${clean}.mcp.supremeai.ai/mcp`,
      });
    }

    const check = await sbFetch(
      c.env,
      `mcp_slugs?select=tenant_id&slug=eq.${encodeURIComponent(clean)}&limit=1`,
      {},
      fetchImpl
    );
    const existing = Array.isArray(check.data)
      ? (check.data as Array<{ tenant_id?: string }>)
      : [];
    if (existing[0]?.tenant_id && existing[0].tenant_id !== owner.userId) {
      return c.json({ success: false, error: 'That MCP vanity slug is already taken.' }, 409);
    }

    const ins = await sbFetch(
      c.env,
      'mcp_slugs?on_conflict=slug',
      {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: {
          slug: clean,
          tenant_id: owner.userId,
          target_type: 'memory',
          is_primary: true,
          status: 'active',
        },
      },
      fetchImpl
    );
    if (!ins.ok) {
      return c.json({ success: false, error: 'Could not save MCP slug.' }, 502);
    }
    return c.json({
      success: true,
      slug: clean,
      vanityEndpoint: `https://${clean}.mcp.supremeai.ai/mcp`,
    });
  });

  routes.post('/api/user/mcp-sync/clients', async (c) => {
    const owner = await resolveAuthenticatedOwner(c, deps);
    if (!owner.ok) return c.json({ success: false, error: owner.error }, owner.status as 401 | 503);

    const body = (await c.req.json().catch(() => ({}))) as { name?: string; provider?: string };
    const providerRaw = String(body.provider || 'claude').trim().toLowerCase();
    const provider = ALLOWED_PROVIDERS.has(providerRaw) ? providerRaw : 'other';
    const name =
      String(body.name || `${provider.toUpperCase()} Live Memory Sync`).trim().slice(0, 80) ||
      'AI Client';

    await ensureTenantAndPolicy(c.env, owner.userId, owner.email, fetchImpl);
    const { raw: token, prefix } = generateMcpToken();
    const tokenHash = await sha256Hex(token);
    const clientId = `mcpc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const nowIso = new Date().toISOString();
    const origin = new URL(c.req.url).origin;

    if (!resolveSupabaseAdmin(c.env)) {
      localClients.set(clientId, {
        id: clientId,
        tenantId: owner.userId,
        name,
        provider,
        tokenPrefix: prefix,
        tokenHash,
        status: 'active',
        lastSeenAt: null,
        createdAt: nowIso,
      });
    } else {
      const ins = await sbFetch(
        c.env,
        'mcp_clients',
        {
          method: 'POST',
          prefer: 'return=representation',
          body: {
            id: clientId,
            tenant_id: owner.userId,
            name,
            provider,
            protocol: 'streamable-http',
            role: 'memory-sync',
            scopes: ['memory:read', 'memory:write'],
            token_hash: tokenHash,
            token_prefix: prefix,
            status: 'active',
          },
        },
        fetchImpl
      );
      if (!ins.ok) {
        return c.json({ success: false, error: 'Failed to create MCP sync client.' }, 502);
      }
    }

    const connectorUrl = `${origin}/api/mcp/memory/${token}`;
    const serverEndpoint = `${origin}/api/mcp/memory`;

    return c.json(
      {
        success: true,
        token,
        connectorUrl,
        serverEndpoint,
        claudeCodeCli: `claude mcp add --transport http supremeai-memory "${connectorUrl}"`,
        client: {
          id: clientId,
          name,
          provider,
          tokenPrefix: prefix,
          status: 'active',
          lastSeenAt: null,
          createdAt: nowIso,
        },
      },
      201,
      { 'Cache-Control': 'no-store' }
    );
  });

  routes.patch('/api/user/mcp-sync/policy', async (c) => {
    const owner = await resolveAuthenticatedOwner(c, deps);
    if (!owner.ok) return c.json({ success: false, error: owner.error }, owner.status as 401 | 503);

    const body = (await c.req.json().catch(() => ({}))) as { quarantineEnabled?: boolean };
    const quarantineEnabled = Boolean(body.quarantineEnabled);
    await ensureTenantAndPolicy(c.env, owner.userId, owner.email, fetchImpl);

    if (!resolveSupabaseAdmin(c.env)) {
      localQuarantine.set(owner.userId, quarantineEnabled);
      return c.json({ success: true, quarantineEnabled });
    }

    const categories = quarantineEnabled ? ['memory', 'quarantine_on'] : ['memory'];
    const upd = await sbFetch(
      c.env,
      `mcp_tenants?id=eq.${encodeURIComponent(owner.userId)}`,
      { method: 'PATCH', body: { allowed_categories: categories } },
      fetchImpl
    );
    if (!upd.ok) {
      return c.json({ success: false, error: 'Could not update quarantine policy.' }, 502);
    }
    return c.json({ success: true, quarantineEnabled });
  });

  routes.delete('/api/user/mcp-sync/clients/:id', async (c) => {
    const owner = await resolveAuthenticatedOwner(c, deps);
    if (!owner.ok) return c.json({ success: false, error: owner.error }, owner.status as 401 | 503);

    const clientId = c.req.param('id');
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(clientId)) {
      return c.json({ success: false, error: 'Invalid client identifier.' }, 400);
    }

    if (!resolveSupabaseAdmin(c.env)) {
      const hit = localClients.get(clientId);
      if (!hit || hit.tenantId !== owner.userId) {
        return c.json({ success: false, error: 'Client not found.' }, 404);
      }
      hit.status = 'revoked';
      return c.json({ success: true, revoked: clientId });
    }

    const upd = await sbFetch(
      c.env,
      `mcp_clients?id=eq.${encodeURIComponent(clientId)}&tenant_id=eq.${encodeURIComponent(owner.userId)}`,
      { method: 'PATCH', body: { status: 'revoked' }, prefer: 'return=representation' },
      fetchImpl
    );
    if (!upd.ok) {
      return c.json({ success: false, error: 'Could not revoke MCP client.' }, 502);
    }
    return c.json({ success: true, revoked: clientId });
  });

  return routes;
}
