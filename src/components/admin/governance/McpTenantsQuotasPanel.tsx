import React, { useCallback, useEffect, useState } from 'react';
import { Save, Shield, Ban, CheckCircle2 } from 'lucide-react';
import { adminDbGovernanceService, type GovernanceStorageSource } from '../../../services/adminDbGovernanceService';
import type { McpTenantItem, TenantLimitItem } from '../../../types/adminDbGovernance';
import { guardAdminAction, adminWriteErrorMessage } from '../../../utils/adminGuard';
import { toast } from '../../../stores/useToastStore';
import { GovernanceSectionHeader } from './GovernanceSectionHeader';

// বাংলা মন্তব্য: MCP Tower মাল্টি-টেন্যান্ট কোটা (mcp_tenants ও tenant_limits) নিয়ন্ত্রণ প্যানেল।
export const McpTenantsQuotasPanel: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [storage, setStorage] = useState<GovernanceStorageSource>('memory');
  const [tenants, setTenants] = useState<McpTenantItem[]>([]);
  const [limits, setLimits] = useState<TenantLimitItem[]>([]);
  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        max_clients: number;
        max_tools_per_min: number;
        requests_per_minute: number;
        max_tokens_per_day: number;
        categoriesCsv: string;
      }
    >
  >({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminDbGovernanceService.fetchTenants();
      setStorage(res.storage);
      setTenants(res.tenants || []);
      setLimits(res.limits || []);
      const nextDrafts: typeof drafts = {};
      for (const t of res.tenants || []) {
        const lim = (res.limits || []).find((l) => l.tenant_id === t.id);
        nextDrafts[t.id] = {
          max_clients: t.max_clients,
          max_tools_per_min: t.max_tools_per_min,
          requests_per_minute: lim?.requests_per_minute ?? 120,
          max_tokens_per_day: lim?.max_tokens_per_day ?? 500_000,
          categoriesCsv: Array.isArray(t.allowed_categories)
            ? t.allowed_categories.join(', ')
            : '',
        };
      }
      setDrafts(nextDrafts);
    } catch (err) {
      toast.error('MCP Tenants', adminWriteErrorMessage(err, 'টেন্যান্ট ডেটা লোড করা যায়নি।'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveTenant = (tenant: McpTenantItem, nextStatus?: 'active' | 'suspended') => {
    const d = drafts[tenant.id];
    if (!d) return;
    const allowed_categories = d.categoriesCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    guardAdminAction({
      title: `Update MCP Tenant: ${tenant.name} (${tenant.id})`,
      description: 'টেন্যান্টের RPM, টুল রেট-লিমিট, টোকেন ক্যাপ ও স্ট্যাটাস ডাটাবেসে সেভ হবে।',
      impactSummary: `tenant=${tenant.id}\nstatus=${nextStatus ?? tenant.status}\nmax_tools_per_min=${d.max_tools_per_min}\nrpm=${d.requests_per_minute}`,
      riskLevel: nextStatus === 'suspended' ? 'high' : 'medium',
      run: async () => {
        await adminDbGovernanceService.updateTenant(tenant.id, {
          status: nextStatus,
          max_clients: d.max_clients,
          max_tools_per_min: d.max_tools_per_min,
          allowed_categories,
          requests_per_minute: d.requests_per_minute,
          max_tokens_per_day: d.max_tokens_per_day,
        });
        toast.success('Tenant Saved', `${tenant.name} quotas updated.`);
        await load();
      },
    });
  };

  return (
    <div data-testid="mcp-tenants-quotas-panel" className="space-y-4">
      <GovernanceSectionHeader
        title={
          <>
            <Shield className="w-4 h-4 text-cyan-500" />
            <span>MCP Tenants &amp; Rate-Limit Quotas (`mcp_tenants` + `tenant_limits`)</span>
          </>
        }
        storage={storage}
        loading={loading}
        onRefresh={() => void load()}
        refreshLabel="Refresh"
      />

      <div className="space-y-3">
        {tenants.map((tenant) => {
          const d = drafts[tenant.id];
          const lim = limits.find((l) => l.tenant_id === tenant.id);
          if (!d) return null;
          return (
            <div
              key={tenant.id}
              data-testid={`mcp-tenant-card-${tenant.id}`}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                    <span>{tenant.name}</span>
                    <span className="font-mono text-xs text-slate-500">({tenant.id})</span>
                    <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 text-[10px] uppercase font-bold">
                      {lim?.billing_tier || tenant.plan}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] uppercase font-bold ${
                        tenant.status === 'active'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {tenant.status}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {tenant.status === 'active' ? (
                    <button
                      type="button"
                      onClick={() => handleSaveTenant(tenant, 'suspended')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-xs font-medium cursor-pointer"
                    >
                      <Ban className="w-3 h-3" />
                      <span>Suspend</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSaveTenant(tenant, 'active')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-xs font-medium cursor-pointer"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Activate</span>
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid={`save-tenant-${tenant.id}`}
                    onClick={() => handleSaveTenant(tenant)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Save className="w-3 h-3" />
                    <span>Save Quotas</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500">Max Clients</span>
                  <input
                    type="number"
                    value={d.max_clients}
                    onChange={(e) =>
                      setDrafts((p) => ({
                        ...p,
                        [tenant.id]: { ...d, max_clients: Number(e.target.value) || 1 },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500">Max Tools / Min</span>
                  <input
                    type="number"
                    value={d.max_tools_per_min}
                    onChange={(e) =>
                      setDrafts((p) => ({
                        ...p,
                        [tenant.id]: { ...d, max_tools_per_min: Number(e.target.value) || 1 },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500">Gateway RPM</span>
                  <input
                    type="number"
                    value={d.requests_per_minute}
                    onChange={(e) =>
                      setDrafts((p) => ({
                        ...p,
                        [tenant.id]: { ...d, requests_per_minute: Number(e.target.value) || 1 },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-500">Daily Token Cap</span>
                  <input
                    type="number"
                    value={d.max_tokens_per_day}
                    onChange={(e) =>
                      setDrafts((p) => ({
                        ...p,
                        [tenant.id]: { ...d, max_tokens_per_day: Number(e.target.value) || 1000 },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="text-[11px] text-slate-500">
                  Allowed Tool Categories (comma-separated)
                </span>
                <input
                  type="text"
                  value={d.categoriesCsv}
                  onChange={(e) =>
                    setDrafts((p) => ({
                      ...p,
                      [tenant.id]: { ...d, categoriesCsv: e.target.value },
                    }))
                  }
                  placeholder="core, github, memory, diagnostics"
                  className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
                />
              </label>
            </div>
          );
        })}
      </div>
    </div>
  );
};
