import React, { useCallback, useEffect, useState } from 'react';
import { Globe, Save, RefreshCw } from 'lucide-react';
import { adminDbGovernanceService, type GovernanceStorageSource } from '../../../services/adminDbGovernanceService';
import type { CrawlPolicyItem } from '../../../types/adminDbGovernance';
import { guardAdminAction, adminWriteErrorMessage } from '../../../utils/adminGuard';
import { toast } from '../../../stores/useToastStore';

// বাংলা মন্তব্য: Rule 12 Universal Source Legitimacy অনুসারে crawl_policies ডোমেইন allow/block ও রেট-লিমিট নিয়ন্ত্রণ।
export const CrawlDomainPolicyCard: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [storage, setStorage] = useState<GovernanceStorageSource>('memory');
  const [policy, setPolicy] = useState<CrawlPolicyItem>({
    id: 'default',
    tenant_id: 'tenant_default',
    name: 'Default Safe Research Crawler Policy',
    is_active: true,
    allowed_domains: [],
    blocked_domains: ['localhost', '127.0.0.1', '169.254.169.254'],
    max_depth: 2,
    max_results: 10,
    request_timeout_seconds: 12,
    default_rate_limit_per_min: 30,
    cache_ttl_hours: 24,
    updated_at: null,
  });
  const [allowedText, setAllowedText] = useState('');
  const [blockedText, setBlockedText] = useState('localhost, 127.0.0.1, 169.254.169.254');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminDbGovernanceService.fetchCrawlPolicies();
      setStorage(res.storage);
      const first = res.policies?.[0];
      if (first) {
        setPolicy(first);
        setAllowedText((first.allowed_domains || []).join(', '));
        setBlockedText((first.blocked_domains || []).join(', '));
      }
    } catch (err) {
      toast.error('Crawl Policy', adminWriteErrorMessage(err, 'ক্রল পলিসি লোড করা যায়নি।'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = () => {
    const next: CrawlPolicyItem = {
      ...policy,
      allowed_domains: allowedText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      blocked_domains: blockedText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    };

    guardAdminAction({
      title: `Save Crawler Domain Policy (${next.id})`,
      description: 'বহিঃস্থ ডোমেইন allowlist/blocklist ও রেট-লিমিট পলিসি ডাটাবেসে সংরক্ষিত হবে।',
      impactSummary: `allowed=${next.allowed_domains.length} domain(s)\nblocked=${next.blocked_domains.length} domain(s)\nrate=${next.default_rate_limit_per_min}/min`,
      riskLevel: 'medium',
      run: async () => {
        await adminDbGovernanceService.upsertCrawlPolicy(next);
        toast.success('Crawl Policy Saved', 'Domain policy persisted.');
        await load();
      },
    });
  };

  return (
    <div
      data-testid="crawl-domain-policy-card"
      className="p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-cyan-500" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Crawler &amp; Source Domain Policy (`public.crawl_policies`)
          </h3>
          <span className="text-[11px] font-mono text-slate-400">source: {storage}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            data-testid="save-crawl-policy-btn"
            onClick={handleSave}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-semibold cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Policy</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <label className="space-y-1">
          <span className="text-[11px] text-slate-500">
            Allowed Domains (comma-separated, empty = default legitimate)
          </span>
          <input
            type="text"
            value={allowedText}
            onChange={(e) => setAllowedText(e.target.value)}
            placeholder="docs.github.com, developers.cloudflare.com, supabase.com"
            className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-slate-500">Blocked Domains (SSRF / Denylist)</span>
          <input
            type="text"
            value={blockedText}
            onChange={(e) => setBlockedText(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
          />
        </label>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <label className="space-y-1">
          <span className="text-[11px] text-slate-500">Max Depth</span>
          <input
            type="number"
            value={policy.max_depth}
            onChange={(e) => setPolicy((p) => ({ ...p, max_depth: Number(e.target.value) || 1 }))}
            className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-slate-500">Max Results / Crawl</span>
          <input
            type="number"
            value={policy.max_results}
            onChange={(e) =>
              setPolicy((p) => ({ ...p, max_results: Number(e.target.value) || 1 }))
            }
            className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-slate-500">Rate Limit / Min</span>
          <input
            type="number"
            value={policy.default_rate_limit_per_min}
            onChange={(e) =>
              setPolicy((p) => ({
                ...p,
                default_rate_limit_per_min: Number(e.target.value) || 1,
              }))
            }
            className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
          />
        </label>
        <label className="space-y-1">
          <span className="text-[11px] text-slate-500">Cache TTL (hours)</span>
          <input
            type="number"
            value={policy.cache_ttl_hours}
            onChange={(e) =>
              setPolicy((p) => ({ ...p, cache_ttl_hours: Number(e.target.value) || 1 }))
            }
            className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
          />
        </label>
      </div>
    </div>
  );
};
