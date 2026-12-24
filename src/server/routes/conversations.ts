import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { routeRateLimit } from '../routeRateLimit';
import { resolveSupabaseAdminCredentials } from '../supabaseRest';

/**
 * Persistent Local Conversations API — `GET/POST /api/v1/conversations*`
 *
 * WHY THIS FILE EXISTS
 *   The conversations surface (6 route handlers + 2 stores + Supabase
 *   persistence + file persistence) lived inline in `server.ts` (~377
 *   lines). It is cohesive (single `expressConversationStore`, single
 *   `conversationPersistFile`, dual local/Supabase writes) and has no
 *   other consumer except the federation proxy that must sit AFTER it
 *   (registration order matters). Moving it keeps the monolith shrinking
 *   with only 1 external dependency.
 *
 * CONTRACT WITH server.ts
 *   - `studioDataDir: path.join(process.cwd(), '.studio-data')` is the
 *     single persisted datum that would otherwise be imported. It is
 *     re-derived here (same expression, same semantics) so the module
 *     owns its persistence path. `server.ts` keeps its own identical
 *     `studioDataDir` for any remaining consumers (none after this split
 *     except federation, which does not use it).
 *   - `resolveAuthenticatedEmail` is injected via ctx because it closes
 *     over `customerDirectory`, JWT secrets, etc. inside `startServer()`
 *     and cannot be imported. A lazy method ref avoids TDZ.
 *   - `app.use('/api', federationProxy)` is registered AFTER this call
 *     in server.ts — that ordering is preserved (conversations must be
 *     mounted BEFORE the federation catch-all, otherwise the proxy would
 *     swallow them).
 *   - All Supabase helpers (`CONV_SB_URL/KEY`, `convSupabaseRest`, …)
 *     are owned here; no other route reads `expressConversationStore`.
 */

interface StoredConversation {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  model?: string;
  ownerEmail?: string;
  messages: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    created_at: string;
  }>;
}

export interface ConversationsContext {
  resolveAuthenticatedEmail: (req: Request) => Promise<string | null>;
  /** Optional override for persisted local conversations directory (defaults to `.studio-data`). */
  dataDir?: string;
}

export function registerConversationsRoutes(app: Express, ctx: ConversationsContext): void {
  const studioDataDir = ctx.dataDir ?? path.join(process.cwd(), '.studio-data');
  const conversationPersistFile = path.join(studioDataDir, 'conversations.json');
  const expressConversationStore = new Map<string, StoredConversation>();

  // বাংলা মন্তব্য: atomic persist — আগে সরাসরি writeFileSync ক্র্যাশের মাঝখানে
  // আটকালে conversations.json অর্ধেক-লেখা (corrupt) হয়ে সব লোকাল ইতিহাস হারাত।
  // এখন: পূর্ণ লেখা temp ফাইলে (fsync) → renameSync (একই FS-এ instant atomic swap)।
  // Crash-এর পর ভাঙা main থাকলে load শেষ সম্পূর্ণ .tmp থেকে recover করে।
  const conversationPersistTmpFile = `${conversationPersistFile}.tmp`;

  const parseStoredConversations = (raw: string): StoredConversation[] | null => {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return null;
      return parsed.filter(
        (item): item is StoredConversation =>
          typeof item === 'object' && item !== null && Boolean((item as { id?: unknown }).id)
      );
    } catch {
      return null;
    }
  };

  const loadExpressConversations = () => {
    const candidates = [conversationPersistFile, conversationPersistTmpFile];
    for (const [index, candidate] of candidates.entries()) {
      try {
        if (!fs.existsSync(candidate)) continue;
        const items = parseStoredConversations(fs.readFileSync(candidate, 'utf-8'));
        if (items) {
          for (const item of items) {
            expressConversationStore.set(String(item.id), item);
          }
          if (index > 0) {
            console.warn(
              '[conversations] Main persist file unreadable — recovered from complete temp file.'
            );
          }
          return;
        }
        console.warn(`[conversations] Persist file ${candidate} is not valid JSON — trying next.`);
      } catch (err) {
        console.warn('[conversations] Failed to load persisted conversations:', err);
      }
    }
  };

  const persistExpressConversations = (): boolean => {
    try {
      fs.mkdirSync(studioDataDir, { recursive: true });
      const payload = JSON.stringify(Array.from(expressConversationStore.values()), null, 2);
      const fd = fs.openSync(conversationPersistTmpFile, 'w');
      try {
        fs.writeFileSync(fd, payload, 'utf-8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(conversationPersistTmpFile, conversationPersistFile);
      return true;
    } catch (err) {
      console.warn('[conversations] Failed to persist conversations to disk:', err);
      try {
        fs.rmSync(conversationPersistTmpFile, { force: true });
      } catch {
        // Best-effort temp cleanup — the next persist overwrites it anyway.
      }
      return false;
    }
  };

  loadExpressConversations();

  const convSupabaseConfigured = () => resolveSupabaseAdminCredentials() !== null;
  const convSb = (value: string) => encodeURIComponent(value);
  const convSupabaseRest = async (
    pathAndQuery: string,
    method: string,
    body?: unknown,
    prefer = 'return=representation'
  ): Promise<Array<Record<string, unknown>> | null> => {
    const creds = resolveSupabaseAdminCredentials();
    if (!creds) throw new Error('Supabase admin credentials not configured');
    const res = await fetch(`${creds.url}/rest/v1/${pathAndQuery}`, {
      method,
      headers: {
        apikey: creds.key,
        Authorization: `Bearer ${creds.key}`,
        'Content-Type': 'application/json',
        Prefer: prefer,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) {
      const tableLabel = pathAndQuery.startsWith('conversation_messages')
        ? 'conversation_messages'
        : 'conversations';
      throw new Error(`Supabase ${method} ${tableLabel} -> HTTP ${res.status}`);
    }
    if (res.status === 204) return null;
    const text = (await res.text()).trim();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (err: unknown) {
      const safeParseErr = (err instanceof Error ? err.message : String(err)).replace(
        /[\r\n]/g,
        ' '
      );
      console.warn(
        '[conversations:rest] Non-JSON PostgREST response (%s): %s',
        method.replace(/[\r\n]/g, ''),
        safeParseErr
      );
      return null;
    }
  };

  const conversationsRateLimit = routeRateLimit(180);

  app.get('/api/v1/conversations', conversationsRateLimit, async (req: Request, res: Response) => {
    const owner = await ctx.resolveAuthenticatedEmail(req);
    if (!owner) {
      res.status(401).json({ error: 'Authentication is required.' });
      return;
    }
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
    if (convSupabaseConfigured()) {
      try {
        const rows = await convSupabaseRest(
          `conversations?owner_email=eq.${convSb(owner)}&select=id,title,created_at,updated_at&order=updated_at.desc&limit=${limit}`,
          'GET',
          undefined,
          'return=minimal'
        );
        const convs: Array<Record<string, unknown>> = Array.isArray(rows) ? rows : [];
        const counts: Record<string, number> = {};
        const ids = convs.map((c) => String(c.id || '')).filter(Boolean);
        if (ids.length > 0) {
          const msgs = await convSupabaseRest(
            `conversation_messages?conversation_id=in.(${ids.map((i) => convSb(String(i))).join(',')})&select=conversation_id`,
            'GET',
            undefined,
            'return=minimal'
          );
          for (const m of Array.isArray(msgs) ? msgs : []) {
            const cid = String(m.conversation_id || '');
            if (cid) counts[cid] = (counts[cid] || 0) + 1;
          }
        }
        res.setHeader('X-SupremeAI-Storage', 'supabase');
        res.json({
          conversations: convs.map((c) => ({
            id: c.id,
            title: c.title,
            created_at: c.created_at,
            updated_at: c.updated_at,
            message_count: counts[String(c.id || '')] || 0,
          })),
          storage: 'supabase',
        });
        return;
      } catch (err) {
        // বাংলা মন্তব্য: Supabase ব্যর্থ হলে লোকাল ফলব্যাকে যাওয়ার আগে ওয়ার্নিং ও হেডার যুক্ত করা হচ্ছে
        const safeErrMsg = (err instanceof Error ? err.message : String(err)).replace(
          /[\r\n]/g,
          ' '
        );
        console.warn(
          '[conversations] Supabase GET /conversations failed, falling back to local store:',
          safeErrMsg
        );
        res.setHeader('X-SupremeAI-Storage', 'local-fallback');
      }
    }
    const list = Array.from(expressConversationStore.values())
      .filter((c) => (c.ownerEmail || '') === owner)
      .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
      .slice(0, limit)
      .map((c) => ({
        id: c.id,
        title: c.title,
        created_at: c.created_at,
        updated_at: c.updated_at,
        message_count: c.messages?.length || 0,
      }));
    res.json({ conversations: list });
  });

  app.post('/api/v1/conversations', conversationsRateLimit, async (req: Request, res: Response) => {
    const owner = await ctx.resolveAuthenticatedEmail(req);
    if (!owner) {
      res.status(401).json({ error: 'Authentication is required.' });
      return;
    }
    const body = req.body || {};
    const id = String(
      body.conversationId ||
        body.id ||
        `conv_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`
    );
    const existingConv = expressConversationStore.get(id);
    if (existingConv && (existingConv.ownerEmail || '') !== owner) {
      res.status(403).json({ error: 'Cannot overwrite another user conversation.' });
      return;
    }
    const preservedMessages = existingConv?.messages || [];
    const nowIso = new Date().toISOString();
    if (convSupabaseConfigured()) {
      try {
        const titleVal =
          typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'New Chat';
        const modelVal = typeof body.model === 'string' ? body.model : 'supreme-spark';
        await convSupabaseRest('conversations', 'POST', [
          {
            id,
            owner_email: owner,
            title: titleVal,
            model: modelVal,
            created_at: nowIso,
            updated_at: nowIso,
          },
        ]);
        // বাংলা মন্তব্য: লোকাল ক্যাশেও মিরর রাখা হচ্ছে যাতে split-brain অবস্থায় ডেটা না হারায়
        expressConversationStore.set(id, {
          id,
          title: titleVal,
          created_at: nowIso,
          updated_at: nowIso,
          model: modelVal,
          messages: preservedMessages,
          ownerEmail: owner,
        });
        persistExpressConversations();
        res.setHeader('X-SupremeAI-Storage', 'supabase');
        res.status(201).json({
          id,
          title: titleVal,
          created_at: nowIso,
          updated_at: nowIso,
          model: modelVal,
          messages: preservedMessages,
          storage: 'supabase',
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.message.includes('HTTP 409')) {
          const existingRows = await convSupabaseRest(
            `conversations?select=owner_email&id=eq.${convSb(id)}&limit=1`,
            'GET'
          ).catch(() => null);
          const remoteOwner =
            Array.isArray(existingRows) && existingRows[0]
              ? String(existingRows[0].owner_email || '').toLowerCase()
              : '';
          if (remoteOwner !== owner.toLowerCase()) {
            res.status(403).json({ error: 'Cannot overwrite another user conversation.' });
            return;
          }
          res.status(409).json({ error: 'Conversation already exists.' });
          return;
        }
        const safeErrMsg = (err instanceof Error ? err.message : String(err)).replace(
          /[\r\n]/g,
          ' '
        );
        console.warn(
          '[conversations] Supabase POST /conversations failed, falling back to local store:',
          safeErrMsg
        );
        res.setHeader('X-SupremeAI-Storage', 'local-fallback');
      }
    }
    const conv: StoredConversation = {
      id,
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'New Chat',
      created_at: existingConv?.created_at || nowIso,
      updated_at: nowIso,
      model: typeof body.model === 'string' ? body.model : 'supreme-spark',
      messages: preservedMessages,
      ownerEmail: owner,
    };
    expressConversationStore.set(id, conv);
    persistExpressConversations();
    res.status(201).json(conv);
  });

  app.get(
    '/api/v1/conversations/:id/messages',
    conversationsRateLimit,
    async (req: Request, res: Response) => {
      const owner = await ctx.resolveAuthenticatedEmail(req);
      if (!owner) {
        res.status(401).json({ error: 'Authentication is required.' });
        return;
      }
      if (convSupabaseConfigured()) {
        try {
          const convRows = await convSupabaseRest(
            `conversations?id=eq.${convSb(req.params.id)}&select=owner_email`,
            'GET',
            undefined,
            'return=minimal'
          );
          const convRow = Array.isArray(convRows) ? convRows[0] : null;
          if (!convRow || convRow.owner_email !== owner) {
            res.json({ messages: [] });
            return;
          }
          const msgs = await convSupabaseRest(
            `conversation_messages?conversation_id=eq.${convSb(req.params.id)}&select=id,role,content,created_at&order=created_at.asc`,
            'GET',
            undefined,
            'return=minimal'
          );
          res.setHeader('X-SupremeAI-Storage', 'supabase');
          res.json({ messages: Array.isArray(msgs) ? msgs : [] });
          return;
        } catch (err) {
          const safeErrMsg = (err instanceof Error ? err.message : String(err)).replace(
            /[\r\n]/g,
            ' '
          );
          console.warn(
            '[conversations] Supabase GET /messages failed, falling back to local store:',
            safeErrMsg
          );
          res.setHeader('X-SupremeAI-Storage', 'local-fallback');
        }
      }
      const conv = expressConversationStore.get(req.params.id);
      if (!conv || (conv.ownerEmail || '') !== owner) {
        res.json({ messages: [] });
        return;
      }
      res.json({ messages: conv.messages || [] });
    }
  );

  app.post(
    '/api/v1/conversations/:id/messages',
    conversationsRateLimit,
    async (req: Request, res: Response) => {
      const owner = await ctx.resolveAuthenticatedEmail(req);
      if (!owner) {
        res.status(401).json({ error: 'Authentication is required.' });
        return;
      }
      if (convSupabaseConfigured()) {
        try {
          const convRows = await convSupabaseRest(
            `conversations?id=eq.${convSb(req.params.id)}&select=owner_email`,
            'GET',
            undefined,
            'return=minimal'
          );
          const convRow = Array.isArray(convRows) ? convRows[0] : null;
          if (!convRow || convRow.owner_email !== owner) {
            res.status(404).json({ error: 'Conversation not found' });
            return;
          }
          const nowIso = new Date().toISOString();
          const newMsg = {
            id: String(
              req.body?.id || `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`
            ),
            conversation_id: req.params.id,
            role: req.body?.role === 'assistant' ? 'assistant' : 'user',
            content: String(req.body?.content || ''),
            created_at: nowIso,
          };
          await convSupabaseRest('conversation_messages', 'POST', [newMsg]);
          await convSupabaseRest(`conversations?id=eq.${convSb(req.params.id)}`, 'PATCH', {
            updated_at: nowIso,
          });
          const localConv = expressConversationStore.get(req.params.id);
          if (localConv && (localConv.ownerEmail || '') === owner) {
            localConv.messages.push({
              id: newMsg.id,
              role: newMsg.role as 'user' | 'assistant',
              content: newMsg.content,
              created_at: newMsg.created_at,
            });
            localConv.updated_at = nowIso;
            persistExpressConversations();
          }
          res.setHeader('X-SupremeAI-Storage', 'supabase');
          res.status(201).json({
            id: newMsg.id,
            role: newMsg.role,
            content: newMsg.content,
            created_at: newMsg.created_at,
          });
          return;
        } catch (err) {
          const safeErrMsg = (err instanceof Error ? err.message : String(err)).replace(
            /[\r\n]/g,
            ' '
          );
          console.warn(
            '[conversations] Supabase POST /messages failed, falling back to local store:',
            safeErrMsg
          );
          res.setHeader('X-SupremeAI-Storage', 'local-fallback');
        }
      }
      const conv = expressConversationStore.get(req.params.id);
      if (!conv || (conv.ownerEmail || '') !== owner) {
        res.status(404).json({ error: 'Conversation not found' });
        return;
      }
      const body = req.body || {};
      const newMsg = {
        id: String(body.id || `msg_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`),
        role: body.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: String(body.content || ''),
        created_at: new Date().toISOString(),
      };
      conv.messages.push(newMsg);
      conv.updated_at = new Date().toISOString();
      persistExpressConversations();
      res.status(201).json(newMsg);
    }
  );

  app.patch(
    '/api/v1/conversations/:id',
    conversationsRateLimit,
    async (req: Request, res: Response) => {
      const owner = await ctx.resolveAuthenticatedEmail(req);
      if (!owner) {
        res.status(401).json({ error: 'Authentication is required.' });
        return;
      }
      if (convSupabaseConfigured()) {
        try {
          const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
          if (typeof req.body?.title === 'string') patch.title = req.body.title.trim();
          const rows = await convSupabaseRest(
            `conversations?id=eq.${convSb(req.params.id)}&owner_email=eq.${convSb(owner)}`,
            'PATCH',
            patch
          );
          const updated = Array.isArray(rows) ? rows[0] : null;
          if (!updated) {
            res.status(404).json({ error: 'Conversation not found' });
            return;
          }
          const localConv = expressConversationStore.get(req.params.id);
          if (localConv && (localConv.ownerEmail || '') === owner) {
            if (typeof patch.title === 'string') localConv.title = patch.title;
            localConv.updated_at = String(patch.updated_at);
            persistExpressConversations();
          }
          res.setHeader('X-SupremeAI-Storage', 'supabase');
          res.json(updated);
          return;
        } catch (err) {
          const safeErrMsg = (err instanceof Error ? err.message : String(err)).replace(
            /[\r\n]/g,
            ' '
          );
          console.warn(
            '[conversations] Supabase PATCH /conversations/:id failed, falling back to local store:',
            safeErrMsg
          );
          res.setHeader('X-SupremeAI-Storage', 'local-fallback');
        }
      }
      const conv = expressConversationStore.get(req.params.id);
      if (!conv || (conv.ownerEmail || '') !== owner) {
        res.status(404).json({ error: 'Conversation not found' });
        return;
      }
      if (typeof req.body?.title === 'string') {
        conv.title = req.body.title.trim();
      }
      conv.updated_at = new Date().toISOString();
      persistExpressConversations();
      res.json(conv);
    }
  );

  app.delete(
    '/api/v1/conversations/:id',
    conversationsRateLimit,
    async (req: Request, res: Response) => {
      const owner = await ctx.resolveAuthenticatedEmail(req);
      if (!owner) {
        res.status(401).json({ error: 'Authentication is required.' });
        return;
      }
      if (convSupabaseConfigured()) {
        try {
          const convRows = await convSupabaseRest(
            `conversations?id=eq.${convSb(req.params.id)}&select=owner_email`,
            'GET',
            undefined,
            'return=minimal'
          );
          const convRow = Array.isArray(convRows) ? convRows[0] : null;
          if (!convRow || convRow.owner_email !== owner) {
            res.json({ success: true, deleted: false });
            return;
          }
          await convSupabaseRest(
            `conversation_messages?conversation_id=eq.${convSb(req.params.id)}`,
            'DELETE',
            undefined,
            'return=minimal'
          );
          await convSupabaseRest(
            `conversations?id=eq.${convSb(req.params.id)}&owner_email=eq.${convSb(owner)}`,
            'DELETE',
            undefined,
            'return=minimal'
          );
          if (expressConversationStore.delete(req.params.id)) {
            persistExpressConversations();
          }
          res.setHeader('X-SupremeAI-Storage', 'supabase');
          res.json({ success: true, deleted: true });
          return;
        } catch (err) {
          const safeErrMsg = (err instanceof Error ? err.message : String(err)).replace(
            /[\r\n]/g,
            ' '
          );
          console.warn(
            '[conversations] Supabase DELETE /conversations/:id failed, falling back to local store:',
            safeErrMsg
          );
          res.setHeader('X-SupremeAI-Storage', 'local-fallback');
        }
      }
      const conv = expressConversationStore.get(req.params.id);
      if (!conv || (conv.ownerEmail || '') !== owner) {
        res.json({ success: true, deleted: false });
        return;
      }
      expressConversationStore.delete(req.params.id);
      persistExpressConversations();
      res.json({ success: true, deleted: true });
    }
  );
}
