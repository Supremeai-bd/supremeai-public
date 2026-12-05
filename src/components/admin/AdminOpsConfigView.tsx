import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Save, ShieldCheck, Sliders, KeyRound, Globe, GitBranch } from 'lucide-react';

interface RoutingEntry {
  task?: string;
  provider?: string;
  model?: string;
  fallback?: string;
  [key: string]: unknown;
}

export const AdminOpsConfigView: React.FC = () => {
  const [configs, setConfigs] = useState<Record<string, Record<string, number>>>({});
  const [vaultStatus, setVaultStatus] = useState<Record<string, unknown>>({});
  const [webPolicy, setWebPolicy] = useState<{ allow: string[]; block: string[]; strict: boolean }>({
    allow: [],
    block: [],
    strict: true,
  });
  const [routing, setRouting] = useState<RoutingEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cfgRes, vaultRes, webRes, routeRes] = await Promise.all([
        fetch('/api/admin/operational-configs', { credentials: 'include' }),
        fetch('/api/admin/api-key-vault/status', { credentials: 'include' }),
        fetch('/api/admin/web-learning-policy', { credentials: 'include' }),
        fetch('/api/admin/ai-routing', { credentials: 'include' }),
      ]);
      if (cfgRes.ok) {
        const data = await cfgRes.json();
        setConfigs(data.configs ?? {});
      }
      if (vaultRes.ok) {
        const data = await vaultRes.json();
        setVaultStatus(data.status ?? {});
      }
      if (webRes.ok) {
        const data = await webRes.json();
        setWebPolicy({
          allow: Array.isArray(data.allow) ? data.allow : [],
          block: Array.isArray(data.block) ? data.block : [],
          strict: Boolean(data.strict ?? true),
        });
      }
      if (routeRes.ok) {
        const data = await routeRes.json();
        setRouting(Array.isArray(data.routing) ? data.routing : []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Ops Config');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveConfig = async (category: string, key: string, currentVal: number) => {
    const draftId = `${category}.${key}`;
    const raw = drafts[draftId] ?? String(currentVal);
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) {
      setError(`Invalid non-negative number for ${draftId}`);
      return;
    }
    setSavingKey(draftId);
    setError(null);
    try {
      const res = await fetch('/api/admin/operational-configs/set', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, key, value: num }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || `HTTP ${res.status}`);
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="space-y-6 p-4 md:p-6 text-slate-100">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2">
            <Sliders className="w-5 h-5 text-emerald-400" />
            Ops Config (P3)
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Operational timeouts/TTLs, API Key Vault, Web Learning allow/blocklist &amp; AI Routing SSOT
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium border border-slate-700"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-700/60 text-rose-200 text-xs">
          {error}
        </div>
      )}

      {/* Operational Configs */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-4">
        <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-sky-400" />
          Operational Configs (Timeouts / TTLs / Retries)
        </h3>
        {Object.keys(configs).length === 0 ? (
          <p className="text-xs text-slate-400">No operational configs loaded.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {Object.entries(configs).map(([category, entries]) => (
              <div key={category} className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">{category}</div>
                {Object.entries(entries).map(([key, val]) => {
                  const draftId = `${category}.${key}`;
                  return (
                    <div key={key} className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-slate-300 truncate">{key}</span>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          value={drafts[draftId] ?? String(val)}
                          onChange={(e) => setDrafts((prev) => ({ ...prev, [draftId]: e.target.value }))}
                          className="w-24 px-2 py-1 rounded bg-slate-900 border border-slate-700 text-right font-mono text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={savingKey === draftId}
                          onClick={() => void handleSaveConfig(category, key, val)}
                          className="p-1.5 rounded bg-emerald-600/20 hover:bg-emerald-600/40 text-emerald-300 border border-emerald-700/50"
                          title="Save"
                        >
                          <Save className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* API Key Vault & Web Learning Policy */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-400" />
            API Key Vault Status
          </h3>
          <pre className="text-xs font-mono text-slate-300 bg-slate-950/60 p-3 rounded-lg overflow-x-auto">
            {JSON.stringify(vaultStatus, null, 2)}
          </pre>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
            <Globe className="w-4 h-4 text-indigo-400" />
            Web Learning Policy ({webPolicy.strict ? 'Strict SSRF' : 'Standard'})
          </h3>
          <div className="text-xs space-y-2">
            <div>
              <span className="text-emerald-400 font-medium">Allow ({webPolicy.allow.length}):</span>{' '}
              <span className="font-mono text-slate-300">{webPolicy.allow.join(', ') || 'none'}</span>
            </div>
            <div>
              <span className="text-rose-400 font-medium">Block ({webPolicy.block.length}):</span>{' '}
              <span className="font-mono text-slate-300">{webPolicy.block.join(', ') || 'none'}</span>
            </div>
          </div>
        </section>
      </div>

      {/* AI Routing SSOT */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
        <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
          <GitBranch className="w-4 h-4 text-purple-400" />
          AI Routing SSOT ({routing.length} tasks)
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-1.5 pr-3">Task</th>
                <th className="py-1.5 pr-3">Provider</th>
                <th className="py-1.5 pr-3">Model</th>
                <th className="py-1.5">Fallback</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {routing.map((r, idx) => (
                <tr key={String(r.task ?? idx)}>
                  <td className="py-1.5 pr-3 text-slate-200">{String(r.task ?? '-')}</td>
                  <td className="py-1.5 pr-3 text-sky-300">{String(r.provider ?? '-')}</td>
                  <td className="py-1.5 pr-3 text-emerald-300">{String(r.model ?? '-')}</td>
                  <td className="py-1.5 text-slate-400">{String(r.fallback ?? '-')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};

export default AdminOpsConfigView;
