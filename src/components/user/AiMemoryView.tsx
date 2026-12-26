import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Brain,
  Check,
  ClipboardCopy,
  Download,
  ExternalLink,
  Lightbulb,
  Loader2,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  mcpMemorySyncService,
  type CreatedMcpClientResponse,
  type McpSyncClient,
} from '../../services/mcpMemorySyncService';
import { useI18n } from '../../utils/i18n';
import { getWorkspaceAuthHeaders } from '../../utils/workspaceAuth';
import { toast } from '../../stores/useToastStore';
import {
  IMPORTABLE_MEMORY_SOURCES,
  MEMORY_EXPORT_PROMPT,
  memorySourceFor,
  parseMemoryText,
} from '../../constants/memorySources';
import {
  SAVED_MEMORIES_UPDATED_EVENT,
  type SavedMemory,
  getCachedSavedMemories,
  userMemoryService,
} from '../../services/userMemoryService';
import { isDesktopTauri, localBrowserFetch } from '../../bridge/desktopBridge';
import { resolveDomainSessionCookieHeader } from '../../services/browserVaultService';
import { stripHtmlTags } from '../../shared/browserProxyHtml';
import { useWorkspaceStore } from '../../stores/useWorkspaceStore';
import {
  clearUserMemory,
  forgetUserMemoryTopic,
  loadUserMemory,
  USER_MEMORY_UPDATED_EVENT,
  type UserMemoryProfile,
} from '../../services/intentOrchestrator';
import { isBanglaAppLanguage } from '../../utils/appLanguage';

/**
 * বাংলা মন্তব্য: AI Memory — সব AI-এর মেমরি এক জায়গায় দেখা ও সামলানো।
 *
 * ১) "এই ডিভাইসে শেখা" — চ্যাট থেকে নিজে শেখা ভাষা/উত্তরের ধরন/বিষয় (আগের প্যানেল)।
 * ২) সেভ করা মেমরি — ChatGPT/Claude/Gemini… থেকে আনা বা নিজে লেখা; উৎস ধরে ফিল্টার, খোঁজা,
 *    এডিট, মুছে ফেলা। নিশ্চিত মেমরি প্রতিটা চ্যাটে SupremeAI নিজেই ব্যবহার করে।
 * ৩) "অন্য AI থেকে আনুন" — উৎস বাছুন → সরাসরি মেমরি পেজের লিংক + কপি-করার প্রম্পট → পেস্ট →
 *    লাইন ধরে প্রিভিউ → সেভ। কোনো আলাদা "Run" নেই।
 */

interface AiMemoryViewProps {
  isGuest?: boolean;
}

type Filter = 'all' | 'device' | string;

export const AiMemoryView: React.FC<AiMemoryViewProps> = ({ isGuest = false }) => {
  const { t, lang } = useI18n();
  const bn = isBanglaAppLanguage(lang);
  const L = (bnText: string, enText: string) => (bn ? bnText : enText);

  // ── এই ডিভাইসে শেখা ─────────────────────────────────────────────
  const [local, setLocal] = useState<UserMemoryProfile>(() => loadUserMemory());
  useEffect(() => {
    const refresh = () => setLocal(loadUserMemory());
    window.addEventListener(USER_MEMORY_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(USER_MEMORY_UPDATED_EVENT, refresh);
  }, []);
  const localEmpty = local.interactionCount === 0 && local.recentTopics.length === 0;

  // ── সেভ করা মেমরি ───────────────────────────────────────────────
  const [memories, setMemories] = useState<SavedMemory[] | null>(() =>
    isGuest ? [] : getCachedSavedMemories().length ? getCachedSavedMemories() : null
  );
  const [loadFailed, setLoadFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(async () => {
    if (isGuest) return;
    try {
      setMemories(await userMemoryService.list());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [isGuest]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const sync = () => setMemories(getCachedSavedMemories());
    window.addEventListener(SAVED_MEMORIES_UPDATED_EVENT, sync);
    return () => window.removeEventListener(SAVED_MEMORIES_UPDATED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 5000);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of memories || []) map.set(m.source, (map.get(m.source) || 0) + 1);
    return map;
  }, [memories]);

  const pending = (memories || []).filter((m) => m.status === 'candidate');
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (memories || []).filter(
      (m) =>
        m.status === 'confirmed' &&
        (filter === 'all' || m.source === filter) &&
        (!q || m.content.toLowerCase().includes(q))
    );
  }, [memories, filter, query]);
  const totalSaved = memories?.length ?? 0;

  const fail = (title: string, err: unknown) =>
    toast.error(title, err instanceof Error ? err.message : undefined);

  const saveEdit = async (m: SavedMemory) => {
    const content = draft.trim();
    if (!content || content === m.content) {
      setEditingId(null);
      return;
    }
    try {
      await userMemoryService.update(m.id, { content });
      setEditingId(null);
    } catch (err) {
      fail(L('সেভ হয়নি', 'Not saved'), err);
    }
  };

  const remove = async (m: SavedMemory) => {
    try {
      await userMemoryService.remove(m.id);
    } catch (err) {
      fail(L('মুছে ফেলা যায়নি', 'Could not remove'), err);
    }
  };

  const keep = async (m: SavedMemory) => {
    try {
      await userMemoryService.update(m.id, { status: 'confirmed' });
    } catch (err) {
      fail(L('সেভ হয়নি', 'Not saved'), err);
    }
  };

  const clearSource = async (source: string) => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    try {
      const removed = await userMemoryService.clearSource(source);
      toast.success(L('মুছে ফেলা হয়েছে', 'Cleared'), `${memorySourceFor(source).label}: ${removed}`);
      setFilter('all');
    } catch (err) {
      fail(L('মুছে ফেলা যায়নি', 'Could not clear'), err);
    }
  };

  // ── লাইভ অটো-সিঙ্ক (Remote MCP — #208, কোনো কপি-পেস্ট ছাড়াই) ───────────
  const [mcpSyncOpen, setMcpSyncOpen] = useState(false);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpProvider, setMcpProvider] = useState('claude');
  const [mcpClients, setMcpClients] = useState<McpSyncClient[]>([]);
  const [mcpQuarantine, setMcpQuarantine] = useState(false);
  const [createdMcp, setCreatedMcp] = useState<CreatedMcpClientResponse | null>(null);

  const loadMcpSync = useCallback(async () => {
    if (isGuest) return;
    setMcpLoading(true);
    try {
      const state = await mcpMemorySyncService.getState();
      setMcpClients(Array.isArray(state.clients) ? state.clients : []);
      setMcpQuarantine(Boolean(state.quarantineEnabled));
    } catch {
      // Quietly degrade when signed out or offline
    } finally {
      setMcpLoading(false);
    }
  }, [isGuest]);

  useEffect(() => {
    if (!mcpSyncOpen || isGuest) return;
    void loadMcpSync();
    const onWinFocus = () => {
      void load();
      void loadMcpSync();
    };
    window.addEventListener('focus', onWinFocus);
    return () => window.removeEventListener('focus', onWinFocus);
  }, [mcpSyncOpen, isGuest, load, loadMcpSync]);

  const handleCreateMcpConnector = async () => {
    const labels: Record<string, string> = {
      chatgpt: 'ChatGPT Connector',
      claude: 'Claude Web & Desktop',
      'claude-code': 'Claude Code CLI',
      codex: 'OpenAI Codex',
      cursor: 'Cursor IDE',
      gemini: 'Gemini CLI',
    };
    setMcpLoading(true);
    try {
      const res = await mcpMemorySyncService.createClient(
        mcpProvider,
        labels[mcpProvider] || 'External AI Connector'
      );
      setCreatedMcp(res);
      setMcpClients((prev) => [res.client, ...prev.filter((c) => c.id !== res.client.id)]);
      toast.success(
        L('লাইভ MCP সিঙ্ক লিংক তৈরি হয়েছে', 'Live MCP sync link created'),
        L('একবার কপি করে আপনার AI অ্যাপে যুক্ত করুন', 'Copy once and paste into your AI app')
      );
    } catch (err) {
      fail(L('লিঙ্ক তৈরি হয়নি', 'Could not create MCP link'), err);
    } finally {
      setMcpLoading(false);
    }
  };

  const handleToggleQuarantine = async () => {
    const next = !mcpQuarantine;
    setMcpQuarantine(next);
    try {
      await mcpMemorySyncService.updateQuarantinePolicy(next);
      toast.info(
        next
          ? L('কোয়ারেন্টিন রিভিউ চালু', 'Quarantine review enabled')
          : L('তাৎক্ষণিক অটো-সিঙ্ক চালু', 'Instant auto-confirm enabled')
      );
    } catch (err) {
      setMcpQuarantine(!next);
      fail(L('পলিসি আপডেট হয়নি', 'Policy update failed'), err);
    }
  };

  const handleRevokeMcpClient = async (id: string) => {
    try {
      await mcpMemorySyncService.revokeClient(id);
      setMcpClients((prev) => prev.filter((c) => c.id !== id));
      if (createdMcp?.client.id === id) setCreatedMcp(null);
      toast.success(L('সংযোগ বিচ্ছিন্ন হয়েছে', 'Connector revoked'));
    } catch (err) {
      fail(L('বিচ্ছিন্ন করা যায়নি', 'Could not revoke connector'), err);
    }
  };

  // ── অন্য AI থেকে আনুন ───────────────────────────────────────────
  const [importOpen, setImportOpen] = useState(false);
  const [importSource, setImportSource] = useState<string>('chatgpt');
  const [pasted, setPasted] = useState('');
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [importing, setImporting] = useState(false);
  const parsed = useMemo(() => parseMemoryText(pasted), [pasted]);
  const selected = parsed.filter((_, i) => !excluded.has(i));
  const sourceInfo = memorySourceFor(importSource);

  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(MEMORY_EXPORT_PROMPT);
      toast.success(
        L('প্রম্পট কপি হয়েছে', 'Prompt copied'),
        L(`${sourceInfo.label}-এ পেস্ট করে পাঠান`, `Paste it into ${sourceInfo.label}`)
      );
    } catch {
      toast.info(L('কপি করুন', 'Copy it'), MEMORY_EXPORT_PROMPT);
    }
  };

  const runImport = async (source: string, items: string[]) => {
    if (!items.length) return;
    setImporting(true);
    try {
      const res = await userMemoryService.importItems(source, items);
      toast.success(
        L(`${res.added}টা মেমরি সেভ হয়েছে`, `${res.added} memories saved`),
        res.skipped
          ? L(`${res.skipped}টা আগেই ছিল — বাদ`, `${res.skipped} already there — skipped`)
          : undefined
      );
      return true;
    } catch (err) {
      fail(L('সেভ হয়নি', 'Not saved'), err);
      return false;
    } finally {
      setImporting(false);
    }
  };

  const [quickAdd, setQuickAdd] = useState('');

  const chip = (id: Filter, label: string, count: number) => (
    <button
      key={id}
      type="button"
      onClick={() => {
        setFilter(id);
        setConfirmClear(false);
      }}
      aria-pressed={filter === id}
      data-testid={`memory-filter-${id}`}
      className={`shrink-0 text-xs px-2.5 py-1 rounded-full border transition-colors cursor-pointer ${
        filter === id
          ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-400'
      }`}
    >
      {label} <span className="tabular-nums opacity-70">{count}</span>
    </button>
  );

  // বাংলা মন্তব্য: আঞ্চলিক বাংলা ডায়ালেক্ট কোডের ক্ষেত্রেও বাংলা ভাষা ব্যাজ দেখানো হচ্ছে (Issue #307)।
  const languageLabel = isBanglaAppLanguage(local.preferredLanguage)
    ? 'বাংলা'
    : local.preferredLanguage === 'banglish'
      ? 'Banglish'
      : 'English';
  const styleLabel =
    local.preferredResponseStyle === 'concise'
      ? t.memStyleConcise
      : local.preferredResponseStyle === 'detailed'
        ? t.memStyleDetailed
        : t.memStyleAuto;

  return (
    <div
      data-testid="ai-memory-view"
      className="flex-1 overflow-y-auto w-full max-w-4xl mx-auto p-4 sm:p-6 space-y-5"
    >
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Brain className="w-5 h-5 text-cyan-500" />
            {t.memTitle}
            <span className="text-sm font-medium text-slate-500 tabular-nums">
              ({totalSaved + local.recentTopics.length})
            </span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 max-w-xl mt-0.5">
            {L(
              'আপনার সব AI আপনার সম্পর্কে যা জানে — এক জায়গায়। এখানে রাখা মেমরি SupremeAI প্রতিটা চ্যাটে নিজেই কাজে লাগায়।',
              'Everything your AIs know about you — in one place. SupremeAI uses these memories in every chat automatically.'
            )}
          </p>
        </div>
        {!isGuest && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMcpSyncOpen((v) => !v)}
              data-testid="memory-mcp-sync-open"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
            >
              <Radio className="w-3.5 h-3.5 text-emerald-500" />
              {L('লাইভ অটো-সিঙ্ক (MCP)', 'Live Auto-Sync (MCP)')}
            </button>
            {!importOpen && (
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                data-testid="memory-import-open"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-600 text-white hover:bg-cyan-700 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {L('অন্য AI থেকে আনুন', 'Import from another AI')}
              </button>
            )}
          </div>
        )}
      </header>

      {/* ── রিমোট MCP দিয়ে লাইভ অটো-সিঙ্ক (#208 — কপি-পেস্ট ছাড়াই) ── */}
      {mcpSyncOpen && !isGuest && (
        <section
          data-testid="memory-mcp-sync-panel"
          className="rounded-2xl border border-emerald-400/50 dark:border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-500/5 p-4 space-y-3.5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Radio className="w-4 h-4 text-emerald-500" />
                {L(
                  'লাইভ ক্রস-এআই মেমরি অটো-সিঙ্ক (Remote MCP)',
                  'Live Cross-AI Memory Auto-Sync (Remote MCP)'
                )}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                {L(
                  'কোনো কপি-পেস্ট ছাড়াই ChatGPT, Claude, Claude Code, Codex বা Cursor সরাসরি আপনার একই মেমরিতে পড়বে ও লিখবে।',
                  'Connect ChatGPT, Claude, Claude Code, Codex, or Cursor once — they read & write directly to your unified memory with zero copy-paste.'
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void load();
                  void loadMcpSync();
                }}
                title={L('রিফ্রেশ করুন', 'Refresh synced memories')}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${mcpLoading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setMcpSyncOpen(false)}
                aria-label={L('বন্ধ করুন', 'Close')}
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
            <div className="min-w-[200px] flex-1">
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                {L('কোন AI যুক্ত করবেন?', 'Select AI client to connect')}
              </label>
              <select
                data-testid="memory-mcp-provider-select"
                value={mcpProvider}
                onChange={(e) => setMcpProvider(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-white"
              >
                <option value="claude">🟠 Claude (Web & Desktop Integrations)</option>
                <option value="chatgpt">🟢 ChatGPT (Custom MCP Connector)</option>
                <option value="claude-code">🟠 Claude Code CLI (`claude mcp add`)</option>
                <option value="codex">🟢 OpenAI Codex CLI / Agent</option>
                <option value="cursor">💠 Cursor / Windsurf IDE</option>
                <option value="gemini">🔷 Gemini CLI</option>
              </select>
            </div>
            <button
              type="button"
              disabled={mcpLoading}
              onClick={() => void handleCreateMcpConnector()}
              data-testid="memory-mcp-generate"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              {mcpLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              {L('লাইভ সিঙ্ক লিংক তৈরি করুন', 'Generate Live Sync Link')}
            </button>

            <button
              type="button"
              onClick={() => void handleToggleQuarantine()}
              data-testid="memory-mcp-quarantine-toggle"
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border cursor-pointer ${
                mcpQuarantine
                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {mcpQuarantine
                ? L('কোয়ারেন্টিন রিভিউ: চালু', 'Quarantine Review: ON')
                : L('অটো-কনফার্ম সিঙ্ক: চালু', 'Auto-Confirm Sync: ON')}
            </button>
          </div>

          {createdMcp && (
            <div
              data-testid="memory-mcp-created-credentials"
              className="rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-white dark:bg-slate-900 p-3 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                  {L(
                    'একবারই দৃশ্যমান লাইভ কানেক্টর লিংক — এখনই কপি করুন:',
                    'One-time Live MCP Connector URL — copy now:'
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(createdMcp.connectorUrl);
                    toast.success(L('কানেক্টর লিংক কপি হয়েছে', 'Connector URL copied'));
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold cursor-pointer"
                >
                  <ClipboardCopy className="w-3 h-3" />
                  {L('URL কপি', 'Copy URL')}
                </button>
              </div>
              <code className="block break-all rounded bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] text-slate-800 dark:text-slate-200">
                {createdMcp.connectorUrl}
              </code>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-medium text-slate-500">
                  Claude Code CLI / Terminal:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(createdMcp.claudeCodeCli);
                    toast.success(L('CLI কমান্ড কপি হয়েছে', 'CLI command copied'));
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
                >
                  <ClipboardCopy className="w-3 h-3" />
                  {L('কমান্ড কপি', 'Copy CLI')}
                </button>
              </div>
              <code className="block break-all rounded bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] text-slate-800 dark:text-slate-200">
                {createdMcp.claudeCodeCli}
              </code>
            </div>
          )}

          {mcpClients.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {L('সংযুক্ত AI ক্লায়েন্টসমূহ', 'Connected Live AI Clients')} ({mcpClients.length})
              </div>
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                {mcpClients.map((client) => {
                  const src = memorySourceFor(client.provider);
                  return (
                    <div
                      key={client.id}
                      data-testid={`memory-mcp-client-${client.id}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                          <span>{src.icon}</span>
                          <span>{client.name}</span>
                          <span className="text-[10px] font-mono text-slate-400">
                            ({client.tokenPrefix})
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {client.lastSeenAt
                            ? L(
                                `সর্বশেষ লাইভ সিঙ্ক: ${new Date(client.lastSeenAt).toLocaleString()}`,
                                `Last live sync: ${new Date(client.lastSeenAt).toLocaleString()}`
                              )
                            : L('প্রথম কলের অপেক্ষায় প্রস্তুত', 'Ready — waiting for first AI call')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRevokeMcpClient(client.id)}
                        data-testid={`memory-mcp-revoke-${client.id}`}
                        className="p-1.5 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                        title={L('সংযোগ বিচ্ছিন্ন করুন', 'Disconnect client')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* ── অন্য AI থেকে আনুন ── */}
      {importOpen && !isGuest && (
        <section
          data-testid="memory-import"
          className="rounded-2xl border border-cyan-300/60 dark:border-cyan-500/30 bg-cyan-50/50 dark:bg-cyan-500/5 p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {L('অন্য AI-এর মেমরি আনুন', "Bring in another AI's memory")}
            </h3>
            <button
              type="button"
              onClick={() => {
                setImportOpen(false);
                setPasted('');
              }}
              aria-label={L('বন্ধ করুন', 'Close')}
              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* বাংলা মন্তব্য: সব importable AI URL-সহ দৃশ্যমান বাটন হিসেবে দেখানো হয়। */}
          <div className="space-y-1.5">
            <span
              id="memory-import-source-label"
              className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
            >
              {L('কোন AI থেকে?', 'From which AI?')}
            </span>
            <div
              role="radiogroup"
              aria-labelledby="memory-import-source-label"
              data-testid="memory-import-source"
              className="grid grid-cols-1 sm:grid-cols-2 gap-2"
            >
              {IMPORTABLE_MEMORY_SOURCES.map((source) => {
                const active = importSource === source.id;
                const host = source.memoryPageUrl ? new URL(source.memoryPageUrl).host : null;
                return (
                  <button
                    key={source.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`memory-import-source-${source.id}`}
                    onClick={() => setImportSource(source.id)}
                    title={source.memoryPageUrl || undefined}
                    className={`group flex min-w-0 items-center gap-2.5 rounded-xl border p-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
                      active
                        ? 'border-cyan-500 bg-cyan-500/10 ring-1 ring-cyan-500/30'
                        : 'border-slate-200 bg-white hover:border-cyan-300 hover:bg-cyan-50/60 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-cyan-700 dark:hover:bg-cyan-950/30'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-base ${source.tone}`}
                    >
                      {source.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {source.label}
                      </span>
                      <span className="mt-0.5 block truncate text-[10px] text-slate-500 dark:text-slate-400">
                        {host || L('নিজস্ব উৎস', 'Custom source')}
                      </span>
                    </span>
                    <span
                      aria-hidden="true"
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                        active
                          ? 'border-cyan-600 bg-cyan-600 text-white dark:border-cyan-400 dark:bg-cyan-400 dark:text-slate-950'
                          : 'border-slate-300 text-transparent dark:border-slate-600'
                      }`}
                    >
                      <Check className="h-2.5 w-2.5" />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tips: সরাসরি মেমরি পেজ + ধাপ + প্রম্পট */}
          <div
            data-testid="memory-import-tips"
            className="rounded-xl border border-amber-200 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-500/10 p-3 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                <Lightbulb className="w-4 h-4 text-amber-500" />
                {L(`${sourceInfo.label} থেকে কীভাবে`, `How to get it from ${sourceInfo.label}`)}
              </span>
              <div className="flex items-center gap-3 flex-wrap">
                {sourceInfo.memoryPageUrl && (
                  <button
                    type="button"
                    data-testid="memory-fetch-device-session"
                    onClick={async () => {
                      const targetUrl = sourceInfo.memoryPageUrl;
                      if (!targetUrl) return;
                      if (isDesktopTauri()) {
                        try {
                          const cookie = await resolveDomainSessionCookieHeader(targetUrl, null);
                          const authorization = getWorkspaceAuthHeaders().Authorization || '';
                          const reputationBearer = authorization.replace(/^Bearer\s+/i, '').trim();
                          const res = await localBrowserFetch(targetUrl, {
                            ...(cookie ? { cookie } : {}),
                            ...(reputationBearer ? { reputationBearer } : {}),
                          });
                          if (res && res.body) {
                            const extractedText = stripHtmlTags(res.body, '\n')
                              .split(/\r?\n/)
                              .map((l) => l.trim())
                              .filter((l) => l.length >= 12 && l.length <= 360)
                              .slice(0, 40)
                              .join('\n');
                            if (extractedText) {
                              setPasted(extractedText);
                              setExcluded(new Set());
                              toast.success(
                                L('ডিভাইস সেশন থেকে লোড হয়েছে', 'Loaded via device session'),
                                sourceInfo.label
                              );
                              return;
                            }
                          }
                        } catch {
                          // Fall back to Virtual Browser navigation below
                        }
                      }
                      const ws = useWorkspaceStore.getState();
                      ws.setActiveDockTab('browser');
                      ws.setDockOpen(true);
                      void ws.navigateBrowser(targetUrl);
                      toast.info(
                        L('ভার্চুয়াল ব্রাউজারে খোলা হয়েছে', 'Opened in Virtual Browser'),
                        sourceInfo.label
                      );
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-700 dark:text-cyan-300 hover:underline cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    {isDesktopTauri()
                      ? L('ডিভাইস সেশন থেকে আনুন', 'Pull via device session')
                      : L('ভার্চুয়াল ব্রাউজারে খুলুন', 'Open in Virtual Browser')}
                  </button>
                )}
                {sourceInfo.memoryPageUrl && (
                  <a
                    href={sourceInfo.memoryPageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="memory-source-link"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:underline"
                  >
                    {L(`${sourceInfo.label} খুলুন`, `Open ${sourceInfo.label}`)}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => void copyPrompt()}
                  data-testid="memory-copy-prompt"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                >
                  <ClipboardCopy className="w-3 h-3" />
                  {L('প্রম্পট কপি করুন', 'Copy prompt')}
                </button>
              </div>
            </div>
            <ol className="list-decimal pl-5 space-y-0.5 text-xs text-slate-700 dark:text-slate-200">
              {(sourceInfo.steps || []).map((s, i) => (
                <li key={i}>{bn ? s.bn : s.en}</li>
              ))}
            </ol>
          </div>

          <textarea
            value={pasted}
            onChange={(e) => {
              setPasted(e.target.value);
              setExcluded(new Set());
            }}
            rows={5}
            data-testid="memory-import-text"
            placeholder={L(
              'এখানে পেস্ট করুন — প্রতিটা লাইন একটা আলাদা মেমরি হবে',
              'Paste here — every line becomes its own memory'
            )}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          />

          {parsed.length > 0 && (
            <div className="space-y-1.5" data-testid="memory-import-preview">
              <div className="text-[11px] text-slate-500">
                {L(
                  `${parsed.length}টা পাওয়া গেছে — যেটা চান না সেটার টিক তুলে দিন`,
                  `Found ${parsed.length} — untick anything you don't want`
                )}
              </div>
              <ul className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                {parsed.map((item, i) => (
                  <li key={`${i}-${item}`}>
                    <label className="flex items-start gap-2 px-3 py-1.5 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!excluded.has(i)}
                        onChange={() =>
                          setExcluded((prev) => {
                            const next = new Set(prev);
                            if (next.has(i)) next.delete(i);
                            else next.add(i);
                            return next;
                          })
                        }
                        className="mt-0.5"
                      />
                      <span className="text-slate-700 dark:text-slate-200">{item}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={!selected.length || importing}
              onClick={async () => {
                if (await runImport(importSource, selected)) {
                  setPasted('');
                  setImportOpen(false);
                  setFilter(importSource);
                }
              }}
              data-testid="memory-import-save"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-600 text-white hover:bg-cyan-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {importing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              {L(`${selected.length}টা মেমরি সেভ করুন`, `Save ${selected.length} memories`)}
            </button>
          </div>
        </section>
      )}

      {/* ── রিভিউ বাকি (এজেন্টের প্রস্তাব) ── */}
      {pending.length > 0 && (
        <section
          data-testid="memory-pending"
          className="rounded-2xl border border-violet-300/60 dark:border-violet-500/30 bg-violet-50/50 dark:bg-violet-500/5 p-4 space-y-2"
        >
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            {L(
              `রিভিউ বাকি (${pending.length}) — AI এগুলো মনে রাখতে চায়`,
              `Needs review (${pending.length}) — your AI wants to remember these`
            )}
          </h3>
          <ul className="space-y-1.5">
            {pending.map((m) => (
              <li key={m.id} className="flex items-start gap-2 text-xs">
                <span className="flex-1 text-slate-700 dark:text-slate-200">{m.content}</span>
                <button
                  type="button"
                  onClick={() => void keep(m)}
                  data-testid={`memory-keep-${m.id}`}
                  className="text-emerald-600 hover:underline cursor-pointer"
                >
                  {L('রাখুন', 'Keep')}
                </button>
                <button
                  type="button"
                  onClick={() => void remove(m)}
                  data-testid={`memory-discard-${m.id}`}
                  className="text-rose-600 hover:underline cursor-pointer"
                >
                  {L('বাদ দিন', 'Discard')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ── ফিল্টার + খোঁজা ── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1.5 overflow-x-auto pb-1 max-w-full">
          {chip('all', L('সব', 'All'), visibleCountAll(memories))}
          {chip('device', L('📱 এই ডিভাইস', '📱 This device'), local.recentTopics.length)}
          {[...counts.entries()].map(([source, n]) => {
            const s = memorySourceFor(source);
            return chip(source, `${s.icon} ${s.label}`, n);
          })}
        </div>
        {filter !== 'device' && totalSaved > 0 && (
          <div className="relative ml-auto">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={L('খুঁজুন…', 'Search…')}
              aria-label={L('মেমরি খুঁজুন', 'Search memories')}
              data-testid="memory-search"
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        )}
      </div>

      {/* ── এই ডিভাইসে শেখা ── */}
      {(filter === 'all' || filter === 'device') && (
        <section
          data-testid="memory-device"
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-2 text-xs text-slate-600 dark:text-slate-300"
        >
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            {L('📱 চ্যাট থেকে নিজে শেখা (এই ডিভাইস)', '📱 Learned from your chats (this device)')}
          </h3>
          {localEmpty ? (
            <p className="text-slate-500">{t.memEmpty}</p>
          ) : (
            <>
              <div className="flex justify-between max-w-xs">
                <span className="text-slate-500">{t.memLanguage}</span>
                <span>{languageLabel}</span>
              </div>
              <div className="flex justify-between max-w-xs">
                <span className="text-slate-500">{t.memStyle}</span>
                <span>{styleLabel}</span>
              </div>
              {local.recentTopics.length > 0 && (
                <div>
                  <div className="text-slate-500 mb-1">{t.memTopics}</div>
                  <ul className="flex flex-wrap gap-1">
                    {local.recentTopics.map((topic) => (
                      <li
                        key={topic}
                        className="inline-flex items-center gap-1 rounded-full bg-slate-100 dark:bg-slate-800 pl-2 pr-1 py-0.5"
                      >
                        <span className="max-w-[12rem] truncate">{topic}</span>
                        <button
                          type="button"
                          aria-label={`${t.memForget}: ${topic}`}
                          onClick={() => setLocal(forgetUserMemoryTopic(topic))}
                          className="rounded-full p-0.5 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-rose-500 cursor-pointer"
                        >
                          <X className="w-2.5 h-2.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  clearUserMemory();
                  setLocal(loadUserMemory());
                }}
                className="text-[11px] text-slate-400 hover:text-rose-500 underline cursor-pointer"
              >
                {t.memReset}
              </button>
            </>
          )}
          <p className="text-[10px] text-slate-400">{t.memLocalNote}</p>
        </section>
      )}

      {/* ── সেভ করা মেমরি ── */}
      {filter !== 'device' && (
        <section data-testid="memory-saved" className="space-y-2">
          {isGuest ? (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {L(
                'ChatGPT, Claude, Gemini-এর মেমরি এক জায়গায় রাখতে সাইন ইন করুন।',
                'Sign in to keep your ChatGPT, Claude and Gemini memories in one place.'
              )}
            </div>
          ) : memories === null && !loadFailed ? (
            <div className="text-xs text-slate-500 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {L('লোড হচ্ছে…', 'Loading…')}
            </div>
          ) : loadFailed && memories === null ? (
            <div data-testid="memory-unavailable" className="text-xs text-slate-500">
              {L(
                'মেমরি এখন আনা যায়নি — একটু পরে আবার দেখুন।',
                'Could not load your memories right now — please check back shortly.'
              )}
            </div>
          ) : totalSaved === 0 ? (
            <div
              data-testid="memory-empty"
              className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-5 text-center space-y-2"
            >
              <p className="text-sm text-slate-700 dark:text-slate-200">
                {L(
                  'ChatGPT বা Claude আপনার সম্পর্কে যা জানে, তা এখানে আনুন — তাহলে SupremeAI-কে আর নতুন করে বলতে হবে না।',
                  'Bring over what ChatGPT or Claude already knows about you — so you never have to explain yourself again.'
                )}
              </p>
              {!importOpen && (
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-600 text-white hover:bg-cyan-700 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {L('অন্য AI থেকে আনুন', 'Import from another AI')}
                </button>
              )}
            </div>
          ) : (
            <>
              <ul className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 divide-y divide-slate-100 dark:divide-slate-800">
                {visible.map((m) => {
                  const s = memorySourceFor(m.source);
                  return (
                    <li
                      key={m.id}
                      data-testid={`memory-item-${m.id}`}
                      className="px-4 py-2.5 flex items-start gap-3"
                    >
                      <span
                        className={`shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${s.tone}`}
                      >
                        {s.icon} {s.label}
                      </span>
                      {editingId === m.id ? (
                        <form
                          className="flex-1 flex gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void saveEdit(m);
                          }}
                        >
                          <input
                            autoFocus
                            value={draft}
                            maxLength={1000}
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => e.key === 'Escape' && setEditingId(null)}
                            onBlur={() => void saveEdit(m)}
                            aria-label={L('মেমরি এডিট', 'Edit memory')}
                            data-testid={`memory-edit-input-${m.id}`}
                            className="flex-1 rounded-lg border border-cyan-400 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                          />
                        </form>
                      ) : (
                        <span className="flex-1 text-xs text-slate-700 dark:text-slate-200 break-words">
                          {m.content}
                        </span>
                      )}
                      {editingId !== m.id && (
                        <div className="shrink-0 flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(m.id);
                              setDraft(m.content);
                            }}
                            aria-label={L('এডিট', 'Edit')}
                            data-testid={`memory-edit-${m.id}`}
                            className="p-1 rounded text-slate-400 hover:text-cyan-600 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void remove(m)}
                            aria-label={L('মুছুন', 'Delete')}
                            data-testid={`memory-delete-${m.id}`}
                            className="p-1 rounded text-slate-400 hover:text-rose-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
                {visible.length === 0 && (
                  <li className="px-4 py-3 text-xs text-slate-500">
                    {L('কিছু মেলেনি।', 'Nothing matches.')}
                  </li>
                )}
              </ul>
              {filter !== 'all' && (counts.get(filter) || 0) > 0 && (
                <button
                  type="button"
                  onClick={() => void clearSource(filter)}
                  data-testid="memory-clear-source"
                  className={`text-[11px] underline cursor-pointer ${
                    confirmClear
                      ? 'text-rose-600 font-semibold'
                      : 'text-slate-400 hover:text-rose-500'
                  }`}
                >
                  {confirmClear
                    ? L(
                        `নিশ্চিত? ${memorySourceFor(filter).label}-এর সব মুছে যাবে`,
                        `Sure? This removes everything from ${memorySourceFor(filter).label}`
                      )
                    : L(
                        `${memorySourceFor(filter).label}-এর সব মুছুন`,
                        `Remove all from ${memorySourceFor(filter).label}`
                      )}
                </button>
              )}
            </>
          )}

          {/* নিজে একটা মেমরি লিখুন */}
          {!isGuest && memories !== null && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const content = quickAdd.trim();
                if (content && (await runImport('manual', [content]))) setQuickAdd('');
              }}
              className="flex gap-2"
            >
              <input
                value={quickAdd}
                onChange={(e) => setQuickAdd(e.target.value)}
                maxLength={1000}
                placeholder={L(
                  'নিজে লিখুন, যেমন: আমি কুমিল্লায় থাকি, React-এ কাজ করি',
                  'Add one yourself, e.g. I live in Comilla and work with React'
                )}
                aria-label={L('নতুন মেমরি', 'New memory')}
                data-testid="memory-quick-add"
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={!quickAdd.trim() || importing}
                data-testid="memory-quick-add-save"
                className="inline-flex items-center gap-1 px-3 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:border-cyan-400 disabled:opacity-40 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {L('যোগ', 'Add')}
              </button>
            </form>
          )}
        </section>
      )}
    </div>
  );
};

function visibleCountAll(memories: SavedMemory[] | null): number {
  return (memories || []).filter((m) => m.status === 'confirmed').length;
}

export default AiMemoryView;
