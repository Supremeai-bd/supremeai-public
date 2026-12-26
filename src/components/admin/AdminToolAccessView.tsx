import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Layers,
  Lock,
  Plus,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wrench,
  AlertTriangle,
} from 'lucide-react';
import { useI18n } from '../../utils/i18n';
import { adminWriteErrorMessage } from '../../utils/adminWriteError';
import { guardAdminAction } from '../../utils/adminGuard';
import { DataSourceBadge } from '../common/DataSourceBadge';
import {
  adminToolAccessService,
  type ToolAccessEffect,
  type ToolAccessScopeType,
  type ToolCapabilityRow,
  type ToolPolicyRow,
  type ToolAccessOverview,
  type ToolRiskLevel,
} from '../../services/adminToolAccessService';

/**
 * Admin → Security & Audit → Tool Access (#1694 ধাপ ৩)
 *
 * Dynamic tool-access management UI. Reads/writes the Supabase SSOT
 * (`tool_access_policy` per-scope allow/deny grants + `tool_capabilities`
 * pattern-based metadata) through the admin-authenticated `/api/admin/tool-access/*`
 * routes. Every mutation is audited server-side.
 */

const RISK_STYLE: Record<ToolRiskLevel, string> = {
  R0: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
  R1: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
  R2: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20',
  R3: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
  R4: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20',
  R5: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20',
  R6: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20',
};

const EFFECT_STYLE: Record<ToolAccessEffect, string> = {
  allow: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
  deny: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20',
};

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

const INPUT_CLASS =
  'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400';

const DeleteRowButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <td className="px-4 py-2 text-right">
    <button onClick={onClick} className="text-rose-500 hover:text-rose-700" aria-label="Delete">
      <Trash2 className="h-4 w-4" />
    </button>
  </td>
);

export const AdminToolAccessView: React.FC = () => {
  useI18n();
  const [overview, setOverview] = useState<ToolAccessOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // policy form
  const [scopeType, setScopeType] = useState<ToolAccessScopeType>('role');
  const [scopeValue, setScopeValue] = useState('agent');
  const [toolName, setToolName] = useState('');
  const [effect, setEffect] = useState<ToolAccessEffect>('allow');
  const [priority, setPriority] = useState('100');

  // capability form
  const [capPatternType, setCapPatternType] = useState<'exact' | 'prefix'>('exact');
  const [capPattern, setCapPattern] = useState('');
  const [capAccess, setCapAccess] = useState<'safe' | 'restricted'>('restricted');
  const [capRisk, setCapRisk] = useState<ToolRiskLevel>('R0');
  const [capDataClass, setCapDataClass] = useState<'public' | 'internal' | 'secret'>('internal');

  const [capRequiredScope, setCapRequiredScope] = useState('');
  const [capApproval, setCapApproval] = useState(false);
  const [capPriority, setCapPriority] = useState('100');
  const [capDescription, setCapDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const [policyMsg, setPolicyMsg] = useState<string | null>(null);
  const [capMsg, setCapMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await adminToolAccessService.getOverview();
      setOverview(data);
    } catch (err) {
      setError(adminWriteErrorMessage(err, 'Failed to load tool-access SSOT'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const sortedPolicies = useMemo(
    () => [...(overview?.policies ?? [])].sort((a, b) => b.priority - a.priority),
    [overview?.policies]
  );
  const sortedCapabilities = useMemo(
    () => [...(overview?.capabilities ?? [])].sort((a, b) => b.priority - a.priority),
    [overview?.capabilities]
  );

  const addPolicy = useCallback(async () => {
    setPolicyMsg(null);
    if (
      !toolName.trim() ||
      !scopeValue.trim() ||
      !/^\d+$/.test(priority) ||
      Number(priority) > 10_000
    ) {
      setPolicyMsg('Tool, scope এবং 0–10000 integer priority প্রয়োজন।');
      return;
    }
    setSaving(true);
    try {
      await adminToolAccessService.setPolicy({
        scopeType,
        scopeValue: scopeValue.trim(),
        toolName: toolName.trim(),
        effect,
        priority: Number(priority),
      });
      setToolName('');
      await load();
      setPolicyMsg(`Policy saved: ${effect} ${toolName.trim()} → ${scopeType}:${scopeValue}`);
    } catch (err) {
      setPolicyMsg(adminWriteErrorMessage(err, 'Failed to set policy'));
    } finally {
      setSaving(false);
    }
  }, [scopeType, scopeValue, toolName, effect, priority, load]);

  const removePolicy = useCallback(
    (id: string) => {
      guardAdminAction({
        title: 'Tool-access policy মুছে ফেলুন',
        description: 'এই policy মুছলে এরপর অন্য matching rule অথবা default-deny কার্যকর হতে পারে।',
        impactSummary: `policy=${id}`,
        riskLevel: 'high',
        run: async () => {
          setPolicyMsg(null);
          try {
            await adminToolAccessService.deletePolicy(id);
            await load();
            setPolicyMsg('Policy rule deleted.');
          } catch (err) {
            setPolicyMsg(adminWriteErrorMessage(err, 'Failed to delete policy'));
          }
        },
      });
    },
    [load]
  );

  const addCapability = useCallback(async () => {
    setCapMsg(null);
    if (!capPattern.trim() || !/^\d+$/.test(capPriority) || Number(capPriority) > 10_000) {
      setCapMsg('Pattern এবং 0–10000 integer priority প্রয়োজন।');
      return;
    }
    setSaving(true);
    try {
      await adminToolAccessService.setCapability({
        patternType: capPatternType,
        pattern: capPattern.trim(),
        access: capAccess,
        riskLevel: capRisk,
        dataClass: capDataClass,
        requiredScope: capRequiredScope.trim() || null,
        approvalRequired: capApproval,
        priority: Number(capPriority),
        description: capDescription.trim() || null,
      });
      setCapPattern('');
      await load();
      setCapMsg(`Capability set: ${capPatternType}:${capPattern.trim()} → ${capAccess}/${capRisk}`);
    } catch (err) {
      setCapMsg(adminWriteErrorMessage(err, 'Failed to set capability'));
    } finally {
      setSaving(false);
    }
  }, [
    capPatternType,
    capPattern,
    capAccess,
    capRisk,
    capDataClass,
    capRequiredScope,
    capApproval,
    capPriority,
    capDescription,
    load,
  ]);

  const removeCapability = useCallback(
    (id: string) => {
      guardAdminAction({
        title: 'Tool capability মুছে ফেলুন',
        description: 'এই capability মুছলে Tower-এর fallback metadata কার্যকর হবে।',
        impactSummary: `capability=${id}`,
        riskLevel: 'high',
        run: async () => {
          setCapMsg(null);
          try {
            await adminToolAccessService.deleteCapability(id);
            await load();
            setCapMsg('Capability row cleared.');
          } catch (err) {
            setCapMsg(adminWriteErrorMessage(err, 'Failed to clear capability'));
          }
        },
      });
    },
    [load]
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-slate-500 dark:text-slate-400">
        <RefreshCw className="mr-2 h-5 w-5 animate-spin" /> Loading tool-access policy…
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto w-full space-y-6">
      <div className="flex items-center justify-between">
        <DataSourceBadge
          source={error ? 'degraded' : 'live'}
          reason={error || 'Supabase tool_access_policy & tool_capabilities SSOT'}
        />
      </div>
      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-600 dark:text-rose-400">
          <AlertTriangle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}

      <p className="rounded-lg border border-amber-500/30 p-3 text-sm text-amber-700 dark:text-amber-300">
        Allow rule RBAC, slot verification বা TOTP guard bypass করে না। শুধু প্রয়োজনীয় tool ও client-এ
        অনুমতি দিন; prefix literal (supabase_), glob নয়। Capability পরিবর্তন Tower-এর পরবর্তী refresh-এ
        (প্রায় ৩০ সেকেন্ড cache TTL শেষে, পরবর্তী tool call-এ) কার্যকর হয়।
      </p>
      {/* Overview strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          icon={<ShieldCheck className="h-5 w-5" />}
          label="Policy Rules"
          value={overview?.counts.policies ?? 0}
          tone="emerald"
        />
        <StatCard
          icon={<Layers className="h-5 w-5" />}
          label="Capability Rows"
          value={overview?.counts.capabilities ?? 0}
          tone="sky"
        />
        <StatCard
          icon={<Wrench className="h-5 w-5" />}
          label="Registered Tools"
          value={overview?.counts.tools ?? 0}
          tone="amber"
        />
      </div>

      {/* Policy rules */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
            <ShieldCheck className="h-4 w-4" /> Tool Access Policy
          </h3>
          <button
            onClick={() => void load()}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className="h-3 w-3" /> Refresh
          </button>
        </div>

        <div className="border-b border-slate-200 p-4 dark:border-slate-800">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
            <Field label="Scope Type">
              <select
                value={scopeType}
                onChange={(e) => setScopeType(e.target.value as ToolAccessScopeType)}
                className={INPUT_CLASS}
              >
                <option value="role">role</option>
                <option value="client">client</option>
                <option value="profile">profile</option>
              </select>
            </Field>
            <Field label="Scope Value">
              <input
                className={INPUT_CLASS}
                value={scopeValue}
                onChange={(e) => setScopeValue(e.target.value)}
                placeholder="agent"
              />
            </Field>
            <Field label="Tool Name">
              <input
                className={INPUT_CLASS}
                value={toolName}
                onChange={(e) => setToolName(e.target.value)}
                placeholder="github_push_file"
              />
            </Field>
            <Field label="Effect">
              <select
                value={effect}
                onChange={(e) => setEffect(e.target.value as ToolAccessEffect)}
                className={INPUT_CLASS}
              >
                <option value="allow">allow</option>
                <option value="deny">deny</option>
              </select>
            </Field>
            <Field label="Priority">
              <input
                className={INPUT_CLASS}
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              />
            </Field>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <button
              disabled={saving || !!error}
              onClick={() => void addPolicy()}
              className="flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" /> Grant Rule
            </button>
            {policyMsg && (
              <span className="text-xs text-slate-500 dark:text-slate-400">{policyMsg}</span>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2 font-medium">Scope</th>
                <th className="px-4 py-2 font-medium">Tool</th>
                <th className="px-4 py-2 font-medium">Effect</th>
                <th className="px-4 py-2 font-medium">Priority</th>
                <th className="px-4 py-2 font-medium">Updated</th>
                <th className="px-4 py-2">Edit</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sortedPolicies.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                    কোনো policy নেই — SSOT সক্রিয় থাকলে unmatched tool default-deny হবে।
                  </td>
                </tr>
              )}
              {sortedPolicies.map((p: ToolPolicyRow) => (
                <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2 font-mono text-xs">
                    {p.scope_type}:{p.scope_value}
                  </td>
                  <td className="px-4 py-2 font-mono text-xs">{p.tool_name}</td>
                  <td className="px-4 py-2">
                    <span
                      className={`inline-flex rounded border px-1.5 py-0.5 text-xs ${EFFECT_STYLE[p.effect]}`}
                    >
                      {p.effect}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-xs text-slate-500">{p.priority}</td>
                  <td className="px-4 py-2 text-xs text-slate-400">
                    {formatDateTime(p.updated_at)}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <button
                      aria-label={`Edit policy ${p.tool_name}`}
                      onClick={() => {
                        setScopeType(p.scope_type);
                        setScopeValue(p.scope_value);
                        setToolName(p.tool_name);
                        setEffect(p.effect);
                        setPriority(String(p.priority));
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  </td>
                  <DeleteRowButton onClick={() => void removePolicy(p.id)} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Capability metadata */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
            <Layers className="h-4 w-4" /> Tool Capability Metadata (Rule 12 SSOT)
          </h3>
        </div>

        <div className="border-b border-slate-200 p-4 dark:border-slate-800">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
            <Field label="Pattern Type">
              <select
                value={capPatternType}
                onChange={(e) => setCapPatternType(e.target.value as 'exact' | 'prefix')}
                className={INPUT_CLASS}
              >
                <option value="exact">exact</option>
                <option value="prefix">prefix</option>
              </select>
            </Field>
            <Field label="Pattern">
              <input
                className={INPUT_CLASS}
                value={capPattern}
                onChange={(e) => setCapPattern(e.target.value)}
                placeholder="supabase_"
              />
            </Field>
            <Field label="Access">
              <select
                value={capAccess}
                onChange={(e) => setCapAccess(e.target.value as 'safe' | 'restricted')}
                className={INPUT_CLASS}
              >
                <option value="safe">safe</option>
                <option value="restricted">restricted</option>
              </select>
            </Field>
            <Field label="Risk">
              <select
                value={capRisk}
                onChange={(e) => setCapRisk(e.target.value as ToolRiskLevel)}
                className={INPUT_CLASS}
              >
                {(['R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6'] as ToolRiskLevel[]).map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Data Class">
              <select
                value={capDataClass}
                onChange={(e) =>
                  setCapDataClass(e.target.value as 'public' | 'internal' | 'secret')
                }
                className={INPUT_CLASS}
              >
                <option value="public">public</option>
                <option value="internal">internal</option>
                <option value="secret">secret</option>
              </select>
            </Field>
            <div className="flex items-end">
              <button
                disabled={saving || !!error}
                onClick={() => void addCapability()}
                className="w-full rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-700"
              >
                <Plus className="mr-1 inline h-4 w-4" /> Set
              </button>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
            <Field label="Required Scope">
              <input
                className={INPUT_CLASS}
                value={capRequiredScope}
                onChange={(e) => setCapRequiredScope(e.target.value)}
              />
            </Field>
            <Field label="Capability Priority">
              <input
                className={INPUT_CLASS}
                value={capPriority}
                onChange={(e) => setCapPriority(e.target.value)}
              />
            </Field>
            <Field label="Description">
              <input
                className={INPUT_CLASS}
                value={capDescription}
                onChange={(e) => setCapDescription(e.target.value)}
              />
            </Field>
            <Field label="Approval Required">
              <input
                type="checkbox"
                checked={capApproval}
                onChange={(e) => setCapApproval(e.target.checked)}
              />
            </Field>
          </div>
          {capMsg && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{capMsg}</p>}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2 font-medium">Pattern</th>
                <th className="px-4 py-2 font-medium">Type</th>
                <th className="px-4 py-2 font-medium">Access</th>
                <th className="px-4 py-2 font-medium">Risk</th>
                <th className="px-4 py-2 font-medium">Data</th>
                <th className="px-4 py-2 font-medium">Priority</th>
                <th className="px-4 py-2">Edit</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sortedCapabilities.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-slate-400">
                    No capability metadata rows.
                  </td>
                </tr>
              )}
              {sortedCapabilities.map((c: ToolCapabilityRow) => (
                <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2 font-mono text-xs">{c.pattern}</td>
                  <td className="px-4 py-2 text-xs text-slate-500">{c.pattern_type}</td>
                  <td className="px-4 py-2">
                    <span
                      className={`inline-flex rounded border px-1.5 py-0.5 text-xs ${c.access === 'safe' ? EFFECT_STYLE.allow : EFFECT_STYLE.deny}`}
                    >
                      {c.access}
                    </span>
                  </td>
                  <td className="px-4 py-2">
                    <span
                      className={`inline-flex rounded border px-1.5 py-0.5 text-xs ${RISK_STYLE[c.risk_level]}`}
                    >
                      {c.risk_level}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-xs text-slate-500">{c.data_class}</td>
                  <td className="px-4 py-2 text-xs text-slate-500">{c.priority}</td>
                  <td className="px-4 py-2 text-right">
                    <button
                      aria-label={`Edit capability ${c.pattern}`}
                      onClick={() => {
                        setCapPatternType(c.pattern_type);
                        setCapPattern(c.pattern);
                        setCapAccess(c.access);
                        setCapRisk(c.risk_level);
                        setCapDataClass(c.data_class);
                        setCapRequiredScope(c.required_scope ?? '');
                        setCapApproval(c.approval_required);
                        setCapPriority(String(c.priority));
                        setCapDescription(c.description ?? '');
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  </td>
                  <DeleteRowButton onClick={() => void removeCapability(c.id)} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="flex items-center gap-1.5 text-xs text-slate-400">
        <Lock className="h-3 w-3" /> All changes are admin-authenticated and written to the audit
        trail.
      </p>
    </div>
  );
};

function StatCard({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
  tone: 'emerald' | 'sky' | 'amber';
}) {
  const toneMap = {
    emerald: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10',
    sky: 'text-sky-600 dark:text-sky-400 bg-sky-500/10',
    amber: 'text-amber-600 dark:text-amber-400 bg-amber-500/10',
  } as const;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${toneMap[tone]}`}>
        {icon}
      </div>
      <div>
        <div className="text-2xl font-bold text-slate-800 dark:text-slate-100">{value}</div>
        <div className="text-xs text-slate-500 dark:text-slate-400">{label}</div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</span>
      {children}
    </label>
  );
}
