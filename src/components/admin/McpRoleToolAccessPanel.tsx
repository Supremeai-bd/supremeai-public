import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  adminToolAccessService,
  type ToolAccessOverview,
  type ToolAccessScopeType,
  type ToolPolicyRow,
} from '../../services/adminToolAccessService';
import { adminWriteErrorMessage } from '../../utils/adminWriteError';

const inputClass =
  'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

/** MCP Tower view of the existing Supabase tool_access_policy SSOT. */
export const McpRoleToolAccessPanel: React.FC<{ tools: Array<{ name: string }> }> = ({ tools }) => {
  const [overview, setOverview] = useState<ToolAccessOverview | null>(null);
  const [scopeType, setScopeType] = useState<ToolAccessScopeType>('role');
  const [scopeValue, setScopeValue] = useState('');
  const [toolName, setToolName] = useState('');
  const [effect, setEffect] = useState<'allow' | 'deny'>('allow');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    setBusy(true);
    setMessage('');
    try {
      setOverview(await adminToolAccessService.getOverview());
    } catch (error) {
      setMessage(adminWriteErrorMessage(error, 'Could not load role/client tool policies.'));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const values = useMemo(
    () =>
      [
        ...new Set(
          (overview?.policies ?? [])
            .filter((row) => row.scope_type === scopeType)
            .map((row) => row.scope_value)
        ),
      ].sort(),
    [overview, scopeType]
  );
  const policies = useMemo(
    () =>
      (overview?.policies ?? [])
        .filter((row) => row.scope_type === scopeType && row.scope_value === scopeValue)
        .sort((a, b) => a.tool_name.localeCompare(b.tool_name)),
    [overview, scopeType, scopeValue]
  );

  const savePolicy = async () => {
    if (!scopeValue.trim() || !toolName.trim()) {
      setMessage('Client/role এবং tool নির্বাচন/লিখুন।');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await adminToolAccessService.setPolicy({
        scopeType,
        scopeValue: scopeValue.trim(),
        toolName: toolName.trim(),
        effect,
        priority: 100,
      });
      setToolName('');
      setMessage('Policy saved to Supabase.');
      await load();
    } catch (error) {
      setMessage(adminWriteErrorMessage(error, 'Could not save policy.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row: ToolPolicyRow) => {
    if (
      !window.confirm(
        `Remove ${row.effect} access for ${row.tool_name} from ${row.scope_type} “${row.scope_value}”?`
      )
    )
      return;
    setBusy(true);
    setMessage('');
    try {
      await adminToolAccessService.deletePolicy(row.id);
      setMessage('Policy removed.');
      await load();
    } catch (error) {
      setMessage(adminWriteErrorMessage(error, 'Could not remove policy.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      aria-label="MCP role tool access"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Client &amp; Role Tool Access
          </h2>
          <p className="text-xs text-slate-500">
            Supabase tool_access_policy থেকে scoped grants/denials পরিচালনা করুন।
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={busy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
        <select
          aria-label="Scope type"
          className={inputClass}
          value={scopeType}
          onChange={(event) => {
            setScopeType(event.target.value as ToolAccessScopeType);
            setScopeValue('');
          }}
        >
          <option value="role">Role</option>
          <option value="client">Client</option>
        </select>
        <input
          aria-label="Client or role name"
          list="mcp-policy-scope-values"
          className={inputClass}
          value={scopeValue}
          onChange={(event) => setScopeValue(event.target.value)}
          placeholder={scopeType === 'role' ? 'e.g. analyst' : 'e.g. acme'}
        />
        <datalist id="mcp-policy-scope-values">
          {values.map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
        <select
          aria-label="Tool"
          className={inputClass}
          value={toolName}
          onChange={(event) => setToolName(event.target.value)}
        >
          <option value="">Select live MCP tool</option>
          {tools.map((tool) => (
            <option key={tool.name} value={tool.name}>
              {tool.name}
            </option>
          ))}
        </select>
        <div className="flex gap-2">
          <select
            aria-label="Policy effect"
            className={`${inputClass} min-w-0 flex-1`}
            value={effect}
            onChange={(event) => setEffect(event.target.value as 'allow' | 'deny')}
          >
            <option value="allow">Allow</option>
            <option value="deny">Deny</option>
          </select>
          <button
            type="button"
            disabled={busy || !tools.length}
            onClick={() => void savePolicy()}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" /> Save
          </button>
        </div>
      </div>
      <p className="my-2 text-xs text-slate-500">
        Use Edit to load a saved rule, then change its effect and save. The database upsert updates
        the same client/role + tool combination.
      </p>
      {message && (
        <p role="status" className="mb-2 text-xs text-slate-600 dark:text-slate-300">
          {message}
        </p>
      )}
      {!overview && !message ? (
        <p className="py-4 text-sm text-slate-500">Loading policies…</p>
      ) : null}
      {overview && (
        <div className="mt-3 overflow-x-auto">
          {!scopeValue ? (
            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-500 dark:bg-slate-800">
              Choose or enter a {scopeType} name to view its dedicated tool list.
            </p>
          ) : policies.length === 0 ? (
            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-500 dark:bg-slate-800">
              No explicit tool policies for {scopeType} “{scopeValue}”. Unmatched tools remain
              governed by the server-side default policy.
            </p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-xs text-slate-500">
                  <th className="py-2">Tool</th>
                  <th>Access</th>
                  <th>Updated</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {policies.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 font-mono text-xs">{row.tool_name}</td>
                    <td>
                      <span
                        className={row.effect === 'allow' ? 'text-emerald-600' : 'text-rose-600'}
                      >
                        {row.effect}
                      </span>
                    </td>
                    <td className="text-xs text-slate-500">
                      {new Date(row.updated_at).toLocaleString()}
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setToolName(row.tool_name);
                          setEffect(row.effect);
                        }}
                        className="mr-2 text-xs text-blue-600 hover:underline"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${row.tool_name} policy`}
                        onClick={() => void remove(row)}
                        className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
};
