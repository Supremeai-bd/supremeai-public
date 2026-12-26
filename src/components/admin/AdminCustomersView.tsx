import React, { useMemo, useState } from 'react';
import { Search, Download, Plus, X, Edit2, Trash2, UserCheck, BarChart3 } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Cell,
  CartesianGrid,
} from 'recharts';
import { CustomerRecord } from '../../types';
import { PLAN_CATALOG, getPlanSpec } from '../../config/plans';
import { useI18n } from '../../utils/i18n';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { useAdminCollectionSource } from '../../hooks/useAdminCollectionSource';
import { guardAdminAction } from '../../utils/adminGuard';
import { useAdminInspectorStore } from '../../stores/useAdminInspectorStore';
import {
  ADMIN_AXIS_TICK,
  ADMIN_AXIS_TICK_SM,
  ADMIN_GRID_STROKE,
  ADMIN_TOOLTIP_CURSOR,
  AdminChartTooltip,
} from './AdminChartTooltip';

interface AdminCustomersViewProps {
  customers: CustomerRecord[];
  onAddCustomer: (customer: Omit<CustomerRecord, 'id' | 'joinedDate' | 'lastActive'>) => void;
  onUpdateCustomer: (id: string, updates: Partial<CustomerRecord>) => void;
  onDeleteCustomer: (id: string) => void;
  onImpersonateCustomer?: (customer: CustomerRecord) => void;
}

export const AdminCustomersView: React.FC<AdminCustomersViewProps> = ({
  customers,
  onAddCustomer,
  onUpdateCustomer,
  onDeleteCustomer,
  onImpersonateCustomer,
}) => {
  const { t } = useI18n();

  // বাংলা মন্তব্য: কাস্টমার ডিরেক্টরি লাইভ সার্ভার থেকে এসেছে কি না — ব্যাজ সত্য বলে।
  const dataSource = useAdminCollectionSource(
    'customers',
    'কাস্টমার রেকর্ড এখনো লাইভ সিঙ্ক হয়নি — localStorage ক্যাশ/ফলব্যাক ডেটা দেখানো হচ্ছে।'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [tierFilter, setTierFilter] = useState<'all' | 'Paid' | 'Pro' | 'Enterprise' | 'Free'>(
    'all'
  );
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'past_due' | 'suspended'>(
    'all'
  );
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerRecord | null>(null);

  // Add Customer Form state
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newTier, setNewTier] = useState<'Free' | 'Pro' | 'Enterprise'>('Pro');
  const [newStatus, setNewStatus] = useState<'active' | 'past_due' | 'suspended'>('active');
  const [newGithub, setNewGithub] = useState('');
  const [newRegion, setNewRegion] = useState('Asia/Dhaka');

  // Filter logic
  const filteredCustomers = customers.filter((cust) => {
    const matchesTier =
      tierFilter === 'all'
        ? true
        : tierFilter === 'Paid'
          ? cust.tier === 'Pro' || cust.tier === 'Enterprise'
          : cust.tier === tierFilter;

    const matchesStatus = statusFilter === 'all' || cust.status === statusFilter;

    const query = searchQuery.toLowerCase();
    const matchesSearch =
      cust.name.toLowerCase().includes(query) ||
      cust.email.toLowerCase().includes(query) ||
      (cust.githubHandle && cust.githubHandle.toLowerCase().includes(query)) ||
      cust.region.toLowerCase().includes(query);

    return matchesTier && matchesStatus && matchesSearch;
  });

  // KPI calculations
  const totalCount = customers.length;
  const paidCount = customers.filter((c) => c.tier === 'Pro' || c.tier === 'Enterprise').length;
  const paidPercent = totalCount > 0 ? Math.round((paidCount / totalCount) * 100) : 0;
  const enterpriseCount = customers.filter((c) => c.tier === 'Enterprise').length;
  const freeCount = customers.filter((c) => c.tier === 'Free').length;
  const totalMRR = customers.reduce((acc, c) => acc + c.mrr, 0);
  const totalTokens = customers.reduce((acc, c) => acc + c.tokensUsed, 0);

  // বাংলা মন্তব্য: কাস্টমার টিয়ার ও অ্যাকাউন্ট স্ট্যাটাস ডিস্ট্রিবিউশন — ক্লিক করলেই নিচের টেবিল ফিল্টার হয়।
  const tierChartData = useMemo(
    () => [
      {
        tier: 'Free' as const,
        label: 'Free',
        count: customers.filter((c) => c.tier === 'Free').length,
        mrr: customers.filter((c) => c.tier === 'Free').reduce((sum, c) => sum + c.mrr, 0),
        color: '#64748b',
      },
      {
        tier: 'Pro' as const,
        label: 'Pro',
        count: customers.filter((c) => c.tier === 'Pro').length,
        mrr: customers.filter((c) => c.tier === 'Pro').reduce((sum, c) => sum + c.mrr, 0),
        color: '#2563eb',
      },
      {
        tier: 'Enterprise' as const,
        label: 'Enterprise',
        count: customers.filter((c) => c.tier === 'Enterprise').length,
        mrr: customers.filter((c) => c.tier === 'Enterprise').reduce((sum, c) => sum + c.mrr, 0),
        color: '#9333ea',
      },
    ],
    [customers]
  );

  const statusChartData = useMemo(
    () => [
      {
        status: 'active' as const,
        label: 'Active',
        count: customers.filter((c) => c.status === 'active').length,
        color: '#10b981',
      },
      {
        status: 'past_due' as const,
        label: 'Past Due',
        count: customers.filter((c) => c.status === 'past_due').length,
        color: '#f59e0b',
      },
      {
        status: 'suspended' as const,
        label: 'Suspended',
        count: customers.filter((c) => c.status === 'suspended').length,
        color: '#e11d48',
      },
    ],
    [customers]
  );

  const toggleTierChartFilter = (tier: 'Free' | 'Pro' | 'Enterprise') => {
    setTierFilter((prev) => (prev === tier ? 'all' : tier));
  };

  const toggleStatusChartFilter = (status: 'active' | 'past_due' | 'suspended') => {
    setStatusFilter((prev) => (prev === status ? 'all' : status));
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newEmail.trim()) return;

    const spec = getPlanSpec(newTier);

    onAddCustomer({
      name: newName.trim(),
      email: newEmail.trim(),
      tier: newTier,
      status: newStatus,
      mrr: spec.monthlyPriceUsd,
      tokensUsed: 0,
      tokenLimit: spec.monthlyTokensLimit,
      connectedRepos: 0,
      githubHandle: newGithub.trim() || undefined,
      region: newRegion.trim() || 'Global',
    });

    setNewName('');
    setNewEmail('');
    setNewGithub('');
    setIsAddModalOpen(false);
  };

  const exportCSV = () => {
    const headers = [
      'ID,Name,Email,Tier,Status,MRR($),Tokens_Used,Token_Limit,Connected_Repos,Joined_Date,Region',
    ];
    const rows = filteredCustomers.map(
      (c) =>
        `"${c.id}","${c.name}","${c.email}","${c.tier}","${c.status}",${c.mrr},${c.tokensUsed},${c.tokenLimit},${c.connectedRepos},"${c.joinedDate}","${c.region}"`
    );
    const csvContent = [headers, ...rows].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `supremeai_customers_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const getTierStyle = (tier: CustomerRecord['tier']) => {
    switch (tier) {
      case 'Enterprise':
        return 'text-purple-600 dark:text-purple-400 font-semibold';
      case 'Pro':
        return 'text-blue-600 dark:text-blue-400 font-semibold';
      default:
        return 'text-slate-500 dark:text-slate-400 font-medium';
    }
  };

  const getStatusStyle = (status: CustomerRecord['status']) => {
    switch (status) {
      case 'active':
        return 'text-emerald-600 dark:text-emerald-400 font-medium';
      case 'past_due':
        return 'text-amber-600 dark:text-amber-400 font-medium';
      case 'suspended':
        return 'text-rose-600 dark:text-rose-400 font-medium';
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 max-w-7xl mx-auto space-y-6 text-slate-800 dark:text-slate-200">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            {t.customerDirectoryTitle}
          </h1>
          <span className="sr-only">{dataSource.reason}</span>
          <DataSourceBadge
            source={dataSource.source}
            reason={dataSource.reason}
            ageMs={dataSource.ageMs}
          />
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {t.customerDirectorySubtitle}
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={exportCSV}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-700/80 transition-colors cursor-pointer shadow-xs"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.downloadCsvBtn}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsAddModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors cursor-pointer shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t.addCustomerBtn}</span>
          </button>
        </div>
      </div>

      {/* KPI Metric Strip (Tabular Figures) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-1">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
            {t.totalCustomersLabel}
          </span>
          <div className="text-xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
            {totalCount}
          </div>
          <span className="text-[10px] text-slate-400">{t.allRegisteredUsers}</span>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-1">
          <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wider block">
            {t.paidProUsersLabel}
          </span>
          <div className="text-xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
            {paidCount}{' '}
            <span className="text-xs font-normal text-slate-400 font-sans">({paidPercent}%)</span>
          </div>
          <span className="text-[10px] text-slate-400">
            {enterpriseCount} Enterprise + {paidCount - enterpriseCount} Pro
          </span>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-1">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
            {t.freeTierUsersLabel}
          </span>
          <div className="text-xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
            {freeCount}
          </div>
          <span className="text-[10px] text-slate-400">{t.basic100kQuota}</span>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-1">
          <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider block">
            {t.platformMrrLabel}
          </span>
          <div className="text-xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
            ${totalMRR.toLocaleString()}
          </div>
          <span className="text-[10px] text-slate-400">{t.monthlyRecurringRev}</span>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-1">
          <span className="text-[11px] font-semibold text-purple-600 dark:text-purple-400 uppercase tracking-wider block">
            {t.tokenIngestionLabel}
          </span>
          <div className="text-xl font-bold text-slate-900 dark:text-white font-mono tabular-nums">
            {(totalTokens / 1000000).toFixed(1)}M
          </div>
          <span className="text-[10px] text-slate-400">{t.tokensConsumedLabel}</span>
        </div>
      </div>

      {/* Interactive Recharts Breakdown: Plan Tier & Account Status (Click bar to filter) */}
      <div data-testid="customers-visual-charts" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <div>
                <h2 className="text-xs font-bold text-slate-900 dark:text-white">
                  Customers by Plan Tier
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Click any bar to filter directory by tier
                </p>
              </div>
            </div>
            {tierFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setTierFilter('all')}
                className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Clear ({tierFilter})
              </button>
            )}
          </div>

          <div className="h-36 w-full">
            <ResponsiveContainer
              width="100%"
              height="100%"
              initialDimension={{ width: 420, height: 144 }}
            >
              <BarChart data={tierChartData} margin={{ top: 6, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={ADMIN_GRID_STROKE} vertical={false} />
                <XAxis dataKey="label" tick={ADMIN_AXIS_TICK} axisLine={false} tickLine={false} />
                <YAxis
                  allowDecimals={false}
                  tick={ADMIN_AXIS_TICK_SM}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={ADMIN_TOOLTIP_CURSOR}
                  content={
                    <AdminChartTooltip
                      subtitleFormatter={(_l, items) => {
                        const mrr = Number(items[0]?.payload?.mrr ?? 0);
                        return `MRR: $${mrr.toLocaleString()}/mo`;
                      }}
                      valueFormatter={(val) => [
                        `${Number(val ?? 0).toLocaleString()} accounts`,
                        'Customers',
                      ]}
                      footerHint="Click bar to filter tier"
                    />
                  }
                />
                <Bar
                  dataKey="count"
                  name="Customers"
                  radius={[5, 5, 0, 0]}
                  isAnimationActive={false}
                  cursor="pointer"
                  onClick={(entry) => {
                    const tier = (
                      entry?.payload as { tier?: 'Free' | 'Pro' | 'Enterprise' } | undefined
                    )?.tier;
                    if (tier) toggleTierChartFilter(tier);
                  }}
                >
                  {tierChartData.map((item) => (
                    <Cell
                      key={item.tier}
                      fill={item.color}
                      fillOpacity={tierFilter === 'all' || tierFilter === item.tier ? 1 : 0.3}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {tierChartData.map((item) => {
              const active = tierFilter === item.tier;
              return (
                <button
                  key={item.tier}
                  type="button"
                  data-testid={`customers-chart-tier-${item.tier}`}
                  aria-pressed={active}
                  onClick={() => toggleTierChartFilter(item.tier)}
                  className={`px-2.5 py-1.5 rounded-lg border text-left cursor-pointer transition-colors ${
                    active
                      ? 'border-blue-600 dark:border-blue-400 bg-blue-50/70 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">{item.label}</div>
                  <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {item.count} · ${item.mrr.toLocaleString()}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <div>
                <h2 className="text-xs font-bold text-slate-900 dark:text-white">
                  Account Health Distribution
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Click any status to filter active, past-due or suspended accounts
                </p>
              </div>
            </div>
            {statusFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Clear ({statusFilter})
              </button>
            )}
          </div>

          <div className="h-36 w-full">
            <ResponsiveContainer
              width="100%"
              height="100%"
              initialDimension={{ width: 420, height: 144 }}
            >
              <BarChart data={statusChartData} margin={{ top: 6, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={ADMIN_GRID_STROKE} vertical={false} />
                <XAxis dataKey="label" tick={ADMIN_AXIS_TICK} axisLine={false} tickLine={false} />
                <YAxis
                  allowDecimals={false}
                  tick={ADMIN_AXIS_TICK_SM}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={ADMIN_TOOLTIP_CURSOR}
                  content={
                    <AdminChartTooltip
                      valueFormatter={(val) => [
                        `${Number(val ?? 0).toLocaleString()} accounts`,
                        'Status count',
                      ]}
                      footerHint="Click bar to filter status"
                    />
                  }
                />
                <Bar
                  dataKey="count"
                  name="Accounts"
                  radius={[5, 5, 0, 0]}
                  isAnimationActive={false}
                  cursor="pointer"
                  onClick={(entry) => {
                    const st = (
                      entry?.payload as { status?: 'active' | 'past_due' | 'suspended' } | undefined
                    )?.status;
                    if (st) toggleStatusChartFilter(st);
                  }}
                >
                  {statusChartData.map((item) => (
                    <Cell
                      key={item.status}
                      fill={item.color}
                      fillOpacity={statusFilter === 'all' || statusFilter === item.status ? 1 : 0.3}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {statusChartData.map((item) => {
              const active = statusFilter === item.status;
              return (
                <button
                  key={item.status}
                  type="button"
                  data-testid={`customers-chart-status-${item.status}`}
                  aria-pressed={active}
                  onClick={() => toggleStatusChartFilter(item.status)}
                  className={`px-2.5 py-1.5 rounded-lg border text-left cursor-pointer transition-colors ${
                    active
                      ? 'border-emerald-600 dark:border-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">{item.label}</div>
                  <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {item.count}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white dark:bg-slate-900/80 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800">
        {/* Tier Segmented Controls */}
        <div className="flex items-center gap-1 overflow-x-auto p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
          <button
            type="button"
            onClick={() => setTierFilter('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all cursor-pointer whitespace-nowrap ${
              tierFilter === 'all'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            {t.allCustomersFilter} ({totalCount})
          </button>
          <button
            type="button"
            onClick={() => setTierFilter('Paid')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all cursor-pointer whitespace-nowrap ${
              tierFilter === 'Paid'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            {t.paidProFilter} ({paidCount})
          </button>
          <button
            type="button"
            onClick={() => setTierFilter('Enterprise')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all cursor-pointer whitespace-nowrap ${
              tierFilter === 'Enterprise'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            Enterprise ({enterpriseCount})
          </button>
          <button
            type="button"
            onClick={() => setTierFilter('Free')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all cursor-pointer whitespace-nowrap ${
              tierFilter === 'Free'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
            }`}
          >
            {t.freeTierFilter} ({freeCount})
          </button>
        </div>

        {/* Right filters: Search + Status dropdown */}
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'all' | 'active' | 'past_due' | 'suspended')
            }
            className="text-xs py-1.5 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 focus:outline-none"
          >
            <option value="all">{t.allStatusesOption}</option>
            <option value="active">{t.activeOnlyOption}</option>
            <option value="past_due">{t.pastDueOption}</option>
            <option value="suspended">{t.suspendedOption}</option>
          </select>

          <div className="relative w-full sm:w-60">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchCustomersPlaceholder}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-400"
            />
          </div>
        </div>
      </div>

      {/* High-Density Customer Data Table */}
      <div className="bg-white dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500 uppercase tracking-wider font-semibold border-b border-slate-200/80 dark:border-slate-800">
              <tr>
                <th className="p-3.5">{t.colCustomer}</th>
                <th className="p-3.5">{t.colPlanTier}</th>
                <th className="p-3.5">{t.colStatus}</th>
                <th className="p-3.5">{t.colMonthlySpend}</th>
                <th className="p-3.5">{t.colMonthlyTokenUsage}</th>
                <th className="p-3.5">{t.colRepos}</th>
                <th className="p-3.5">{t.colJoined}</th>
                <th className="p-3.5">{t.colLastActive}</th>
                <th className="p-3.5 text-right">{t.colActions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-sans">
              {filteredCustomers.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-8 text-center text-slate-400 dark:text-slate-500">
                    {t.noCustomersFound}
                  </td>
                </tr>
              ) : (
                filteredCustomers.map((cust) => {
                  const usagePercent =
                    cust.tokenLimit > 0
                      ? Math.min(100, Math.round((cust.tokensUsed / cust.tokenLimit) * 100))
                      : 0;

                  return (
                    <tr
                      key={cust.id}
                      onClick={() =>
                        useAdminInspectorStore.getState().openInspector({
                          entityType: 'customer',
                          id: cust.id,
                          title: cust.name,
                          subtitle: `${cust.email} · ${cust.region}`,
                          status:
                            cust.status === 'active'
                              ? 'ok'
                              : cust.status === 'past_due'
                                ? 'warning'
                                : 'critical',
                          statusLabel: cust.status.replace('_', ' '),
                          sourceTab: 'customers',
                          sourceKind: dataSource.source,
                          sourceAgeMs: dataSource.ageMs,
                          metrics: [
                            { label: 'Plan Tier', value: cust.tier },
                            { label: 'MRR', value: `$${cust.mrr}/mo` },
                            {
                              label: 'Token Quota',
                              value: `${(cust.tokensUsed / 1000).toFixed(0)}k / ${(cust.tokenLimit / 1000).toFixed(0)}k (${usagePercent}%)`,
                            },
                            { label: 'Connected Repos', value: String(cust.connectedRepos) },
                          ],
                          payload: { customer: cust },
                        })
                      }
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      {/* Customer Name & Email */}
                      <td className="p-3.5">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 flex items-center justify-center font-bold text-xs shrink-0">
                            {String(cust.name || 'U')
                              .charAt(0)
                              .toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white truncate">
                              {cust.name}
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono truncate">
                              {cust.email}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Plan Tier */}
                      <td className="p-3.5">
                        <div className="flex items-center gap-1.5">
                          <span className={getTierStyle(cust.tier)}>{cust.tier}</span>
                        </div>
                      </td>

                      {/* Status */}
                      <td className="p-3.5">
                        <span className={`capitalize ${getStatusStyle(cust.status)}`}>
                          {cust.status.replace('_', ' ')}
                        </span>
                      </td>

                      {/* Monthly Spend / MRR */}
                      <td className="p-3.5 font-mono tabular-nums text-slate-900 dark:text-slate-100 font-semibold">
                        ${cust.mrr}
                        <span className="text-[10px] text-slate-400 font-normal">/mo</span>
                      </td>

                      {/* Token Quota Progress */}
                      <td className="p-3.5 min-w-[160px]">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500">
                            <span>{(cust.tokensUsed / 1000).toFixed(0)}k</span>
                            <span>
                              {(cust.tokenLimit / 1000).toFixed(0)}k ({usagePercent}%)
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all ${
                                usagePercent > 90
                                  ? 'bg-rose-500'
                                  : usagePercent > 60
                                    ? 'bg-amber-500'
                                    : 'bg-blue-600 dark:bg-blue-400'
                              }`}
                              style={{ width: `${usagePercent}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      {/* Connected Repos */}
                      <td className="p-3.5 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {cust.connectedRepos}
                      </td>

                      {/* Joined Date */}
                      <td className="p-3.5 font-mono tabular-nums text-slate-500">
                        {cust.joinedDate}
                      </td>

                      {/* Last Active */}
                      <td className="p-3.5 text-slate-500 tabular-nums">{cust.lastActive}</td>

                      {/* Actions */}
                      <td className="p-3.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          {onImpersonateCustomer && (
                            <button
                              type="button"
                              onClick={() =>
                                guardAdminAction({
                                  title: `${cust.name} হিসেবে লগইন`,
                                  description:
                                    'এই কাস্টমারের ওয়ার্কস্পেস তার চোখে দেখবেন। টোকেন ১৫ মিনিট পর বাতিল হয়।',
                                  impactSummary: `customer=${cust.email || cust.id}`,
                                  riskLevel: 'high',
                                  run: () => onImpersonateCustomer(cust),
                                })
                              }
                              aria-label="Login as this customer"
                              title="Impersonate (Switch to Customer Workspace)"
                              className="px-2 py-1 rounded-md bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-500 text-[11px] font-medium transition-colors cursor-pointer flex items-center gap-1 border border-cyan-500/20"
                            >
                              <UserCheck className="w-3 h-3" />
                              <span>{t.loginAsUserBtn}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedCustomer(cust)}
                            aria-label="Edit customer"
                            title="Edit / Change Plan"
                            className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              guardAdminAction({
                                title: `কাস্টমার মুছবেন: ${cust.name}`,
                                description: 'অ্যাকাউন্টটি ওয়ার্কস্পেস থেকে সরানো হবে।',
                                impactSummary: `customer=${cust.email || cust.id}`,
                                riskLevel: 'critical',
                                run: () => onDeleteCustomer(cust.id),
                              })
                            }
                            aria-label="Delete customer"
                            title="Remove Customer"
                            className="p-1.5 rounded-md hover:bg-rose-50 dark:hover:bg-rose-950/40 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Customer Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl max-w-md w-full p-6 text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-bold">Register New Customer</h3>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="space-y-4 pt-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Customer Name *
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Alex Rivera"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Email Address *
                </label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="member@company.com"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {t.colPlanTier}
                  </label>
                  <select
                    value={newTier}
                    onChange={(e) => setNewTier(e.target.value as 'Free' | 'Pro' | 'Enterprise')}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400"
                  >
                    <option value="Free">Free (${PLAN_CATALOG.Free.monthlyPriceUsd}/mo)</option>
                    <option value="Pro">Pro (${PLAN_CATALOG.Pro.monthlyPriceUsd}/mo)</option>
                    <option value="Enterprise">
                      Enterprise (${PLAN_CATALOG.Enterprise.monthlyPriceUsd}/mo)
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Initial Status
                  </label>
                  <select
                    value={newStatus}
                    onChange={(e) =>
                      setNewStatus(e.target.value as 'active' | 'past_due' | 'suspended')
                    }
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400"
                  >
                    <option value="active">{t.activeOnlyOption}</option>
                    <option value="past_due">{t.pastDueOption}</option>
                    <option value="suspended">{t.suspendedOption}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    GitHub Handle
                  </label>
                  <input
                    type="text"
                    value={newGithub}
                    onChange={(e) => setNewGithub(e.target.value)}
                    placeholder="handle"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Region
                  </label>
                  <input
                    type="text"
                    value={newRegion}
                    onChange={(e) => setNewRegion(e.target.value)}
                    placeholder="Asia/Dhaka"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-slate-400"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 cursor-pointer"
                >
                  {t.cancelBtn}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-white dark:text-slate-900 rounded-full transition-colors cursor-pointer shadow-xs"
                >
                  {t.addCustomerBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Customer / Change Plan Modal */}
      {selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl max-w-md w-full p-6 text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-bold">Manage Customer: {selectedCustomer.name}</h3>
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 pt-4 text-xs">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Subscription Plan Tier
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['Free', 'Pro', 'Enterprise'] as const).map((tier) => {
                    const spec = getPlanSpec(tier);
                    return (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => {
                          onUpdateCustomer(selectedCustomer.id, {
                            tier,
                            mrr: spec.monthlyPriceUsd,
                            tokenLimit: spec.monthlyTokensLimit,
                          });
                          setSelectedCustomer({
                            ...selectedCustomer,
                            tier,
                            mrr: spec.monthlyPriceUsd,
                            tokenLimit: spec.monthlyTokensLimit,
                          });
                        }}
                        className={`p-2.5 rounded-xl border text-center font-medium cursor-pointer transition-all ${
                          selectedCustomer.tier === tier
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                            : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div>{tier}</div>
                        <div className="text-[10px] opacity-80">${spec.monthlyPriceUsd}/mo</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Account Status
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(['active', 'past_due', 'suspended'] as const).map((status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => {
                        onUpdateCustomer(selectedCustomer.id, { status });
                        setSelectedCustomer({ ...selectedCustomer, status });
                      }}
                      className={`p-2 rounded-lg border text-center capitalize font-medium cursor-pointer transition-all ${
                        selectedCustomer.status === status
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {status.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                <div>
                  <span className="font-semibold block">Admin RBAC Role Access</span>
                  <span className="text-slate-400 text-[11px]">
                    Grant Admin Dashboard switch access when this email signs in
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !selectedCustomer.isAdminEligible;
                    const rbacRole = next ? 'admin' : 'user';
                    const applyRbac = () => {
                      onUpdateCustomer(selectedCustomer.id, {
                        isAdminEligible: next,
                        rbacRole,
                      });
                      setSelectedCustomer({
                        ...selectedCustomer,
                        isAdminEligible: next,
                        rbacRole,
                      });
                    };
                    if (next) {
                      guardAdminAction({
                        title: 'অ্যাডমিন অ্যাক্সেস দিন',
                        description: `"${selectedCustomer.name}"-কে Admin Dashboard switch access দেওয়া হবে।`,
                        impactSummary: `customer=${selectedCustomer.id} role=admin`,
                        riskLevel: 'critical',
                        run: applyRbac,
                      });
                    } else {
                      applyRbac();
                    }
                  }}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition-colors shrink-0 whitespace-nowrap ${
                    selectedCustomer.isAdminEligible
                      ? 'bg-purple-500/15 border-purple-500/40 text-purple-600 dark:text-purple-400'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {selectedCustomer.isAdminEligible ? 'RBAC Admin (On)' : 'User Role'}
                </button>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <span className="font-semibold block">Reset Token Quota</span>
                  <span className="text-slate-400 text-[11px]">
                    Clear currently consumed tokens back to 0
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    guardAdminAction({
                      title: 'টোকেন কোটা রিসেট করুন',
                      description: `"${selectedCustomer.name}"-এর ব্যবহৃত টোকেন 0-তে ফিরে যাবে।`,
                      impactSummary: `customer=${selectedCustomer.id} tokensUsed=0`,
                      riskLevel: 'high',
                      run: () => {
                        onUpdateCustomer(selectedCustomer.id, { tokensUsed: 0 });
                        setSelectedCustomer({ ...selectedCustomer, tokensUsed: 0 });
                      },
                    })
                  }
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                >
                  Reset Quota
                </button>
              </div>

              <div className="pt-4 flex justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedCustomer(null)}
                  className="px-4 py-2 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
