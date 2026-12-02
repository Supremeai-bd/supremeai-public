import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ExternalLink,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { toast } from '../../stores/useToastStore';
import { guardAdminAction } from '../../utils/adminGuard';
import { useAdminInspectorStore } from '../../stores/useAdminInspectorStore';

export interface McpRegisteredModel {
  id: string;
  modelKey: string;
  displayName: string;
  provider: string;
  authUrl: string;
  role: string;
  authMethod: string;
  endpointUrl: string | null;
  enabled: boolean;
  notes: string | null;
}

const ROLES = [
  'orchestrator',
  'coder',
  'researcher',
  'critic',
  'assistant',
  'vision',
  'voice',
] as const;

const AUTH_METHODS = [
  { value: 'oauth_session', label: 'OAuth / Web Login' },
  { value: 'cookie_sync', label: 'Browser Cookie Sync' },
  { value: 'api_key', label: 'API Key / Vault' },
  { value: 'mcp_bearer', label: 'MCP Bearer Token' },
] as const;

export const McpModelRegistryPanel: React.FC = () => {
  const [models, setModels] = useState<McpRegisteredModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [source, setSource] = useState<string>('supabase');
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);

  const [modelKey, setModelKey] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [provider, setProvider] = useState('google');
  const [authUrl, setAuthUrl] = useState('https://');
  const [role, setRole] = useState<string>('assistant');
  const [authMethod, setAuthMethod] = useState<string>('oauth_session');
  const [endpointUrl, setEndpointUrl] = useState('');
  const [notes, setNotes] = useState('');

  const loadModels = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.get<{
        success: boolean;
        source?: string;
        models?: McpRegisteredModel[];
      }>('/api/admin/mcp-models');
      setModels(Array.isArray(res.models) ? res.models : []);
      if (res.source) setSource(res.source);
    } catch (err) {
      toast.error(
        'Could not load MCP Model Registry',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const openCreateForm = () => {
    setEditingId('new');
    setModelKey('');
    setDisplayName('');
    setProvider('openai');
    setAuthUrl('https://');
    setRole('assistant');
    setAuthMethod('oauth_session');
    setEndpointUrl('');
    setNotes('');
  };

  const openEditForm = (m: McpRegisteredModel) => {
    setEditingId(m.id);
    setModelKey(m.modelKey);
    setDisplayName(m.displayName);
    setProvider(m.provider);
    setAuthUrl(m.authUrl);
    setRole(m.role);
    setAuthMethod(m.authMethod);
    setEndpointUrl(m.endpointUrl || '');
    setNotes(m.notes || '');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingId === 'new') {
        const res = await apiClient.post<{ success: boolean; model: McpRegisteredModel }>(
          '/api/admin/mcp-models',
          {
            modelKey: modelKey.trim(),
            displayName: displayName.trim(),
            provider: provider.trim(),
            authUrl: authUrl.trim(),
            role,
            authMethod,
            endpointUrl: endpointUrl.trim() || undefined,
            notes: notes.trim() || undefined,
          }
        );
        if (res.model) setModels((prev) => [...prev, res.model]);
        toast.success('AI Model added to MCP Registry', res.model?.displayName);
      } else if (editingId) {
        const res = await apiClient.patch<{ success: boolean; model: McpRegisteredModel }>(
          `/api/admin/mcp-models/${encodeURIComponent(editingId)}`,
          {
            displayName: displayName.trim(),
            provider: provider.trim(),
            authUrl: authUrl.trim(),
            role,
            authMethod,
            endpointUrl: endpointUrl.trim(),
            notes: notes.trim(),
          }
        );
        if (res.model) {
          setModels((prev) => prev.map((item) => (item.id === editingId ? res.model : item)));
        }
        toast.success('AI Model updated', res.model?.displayName);
      }
      setEditingId(null);
    } catch (err) {
      toast.error('Failed to save model', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (m: McpRegisteredModel) => {
    try {
      const res = await apiClient.patch<{ success: boolean; model: McpRegisteredModel }>(
        `/api/admin/mcp-models/${encodeURIComponent(m.id)}`,
        { enabled: !m.enabled }
      );
      if (res.model) {
        setModels((prev) => prev.map((item) => (item.id === m.id ? res.model : item)));
      }
    } catch (err) {
      toast.error('Could not toggle model status', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDelete = (m: McpRegisteredModel) => {
    guardAdminAction({
      title: `Remove MCP AI Model: ${m.displayName}`,
      description: `Permanently delete ${m.modelKey} (${m.role}) from Supabase mcp_model_registry?`,
      impactSummary: `model=${m.modelKey}`,
      riskLevel: 'high',
      run: async () => {
        await apiClient.delete(`/api/admin/mcp-models/${encodeURIComponent(m.id)}`);
        setModels((prev) => prev.filter((item) => item.id !== m.id));
        toast.success('Removed AI Model', m.displayName);
      },
    });
  };

  return (
    <div data-testid="mcp-model-registry-panel" className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-500" />
              <span>MCP Tower AI Model Registry (Supabase DB-Backed)</span>
            </h2>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
              {source}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Register AI models with their Authentication URL, assigned Role, and auth transport for MCP Tower orchestration.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadModels()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={openCreateForm}
            data-testid="mcp-model-add-btn"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add AI Model</span>
          </button>
        </div>
      </div>

      {editingId && (
        <form
          onSubmit={handleSave}
          data-testid="mcp-model-form"
          className="rounded-xl border border-indigo-400/50 dark:border-indigo-500/40 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
              {editingId === 'new' ? 'Register New MCP AI Model' : `Edit Model (${modelKey})`}
            </h3>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Model Key
              </label>
              <input
                type="text"
                required
                disabled={editingId !== 'new'}
                value={modelKey}
                onChange={(e) => setModelKey(e.target.value)}
                placeholder="e.g. claude-opus-4-mcp"
                data-testid="mcp-model-key-input"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-slate-900 dark:text-white disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Display Name
              </label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Claude Opus 4 (MCP)"
                data-testid="mcp-model-name-input"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Provider
              </label>
              <input
                type="text"
                required
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                placeholder="google / anthropic / openai / openrouter"
                data-testid="mcp-model-provider-input"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Authentication URL (HTTPS)
              </label>
              <input
                type="url"
                required
                value={authUrl}
                onChange={(e) => setAuthUrl(e.target.value)}
                placeholder="https://claude.ai/login"
                data-testid="mcp-model-auth-url-input"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                MCP Role
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value)}
                data-testid="mcp-model-role-select"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-slate-900 dark:text-white"
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Auth Method
              </label>
              <select
                value={authMethod}
                onChange={(e) => setAuthMethod(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-slate-900 dark:text-white"
              >
                {AUTH_METHODS.map((am) => (
                  <option key={am.value} value={am.value}>
                    {am.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                API / Relay Endpoint URL (Optional)
              </label>
              <input
                type="url"
                value={endpointUrl}
                onChange={(e) => setEndpointUrl(e.target.value)}
                placeholder="https://api.anthropic.com/v1/messages"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Notes (Optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Routing priority or auth instructions"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              data-testid="mcp-model-save-btn"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 cursor-pointer"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>{editingId === 'new' ? 'Register Model' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading && models.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading registered MCP models…</span>
          </div>
        ) : models.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No AI models registered yet. Click &ldquo;Add AI Model&rdquo; to register one.
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
            {models.map((m) => (
              <div
                key={m.id}
                data-testid={`mcp-model-row-${m.modelKey}`}
                onClick={() =>
                  useAdminInspectorStore.getState().openInspector({
                    entityType: 'mcp-model',
                    id: m.id,
                    title: m.displayName,
                    subtitle: `${m.modelKey} · ${m.provider}`,
                    status: m.enabled ? 'ok' : 'warning',
                    statusLabel: m.enabled ? 'Enabled' : 'Disabled',
                    summary: m.notes || `Registered MCP model (${m.role}) via ${m.authMethod}.`,
                    sourceTab: 'mcp-tower',
                    sourceKind: source === 'supabase' ? 'live' : 'degraded',
                    metrics: [
                      { label: 'Role', value: m.role },
                      { label: 'Auth Method', value: m.authMethod },
                      { label: 'Provider', value: m.provider },
                      { label: 'Endpoint', value: m.endpointUrl || 'Default' },
                    ],
                    payload: { modelId: m.id, enabled: m.enabled },
                  })
                }
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {m.displayName}
                    </span>
                    <code className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                      {m.modelKey}
                    </code>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
                      <Shield className="w-2.5 h-2.5" />
                      {m.role}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {m.provider} · {m.authMethod}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                    <a
                      href={m.authUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 font-mono text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      <span>Auth: {m.authUrl}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    {m.notes && <span>· {m.notes}</span>}
                  </div>
                </div>

                <div
                  className="flex items-center gap-2 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => void handleToggleEnabled(m)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer ${
                      m.enabled
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                    }`}
                  >
                    {m.enabled ? 'Enabled' : 'Disabled'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditForm(m)}
                    data-testid={`mcp-model-edit-${m.modelKey}`}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    title="Edit model"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(m)}
                    data-testid={`mcp-model-delete-${m.modelKey}`}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                    title="Remove model"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
