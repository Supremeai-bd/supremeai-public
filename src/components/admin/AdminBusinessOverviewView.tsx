import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, CircleDollarSign, Package, Users } from 'lucide-react';
import type { CustomerRecord } from '../../types';
import { creditPackageService, type CreditPackage } from '../../services/creditPackageService';
import { useAdminCollectionSource } from '../../hooks/useAdminCollectionSource';
import { useLastLoadDataSource } from '../../hooks/useDataSource';
import { DataSourceBadge } from '../common/DataSourceBadge';

interface Props {
  customers: CustomerRecord[];
  onNavigate: (tab: 'customers' | 'packages') => void;
}

const money = (amount: number) =>
  new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(amount);

export const AdminBusinessOverviewView: React.FC<Props> = ({ customers, onNavigate }) => {
  const [packages, setPackages] = useState<CreditPackage[] | null>(null);
  const [packageError, setPackageError] = useState<string | null>(null);
  const { dataSource: packageSource, markLoaded } = useLastLoadDataSource({
    hasData: packages !== null,
    error: packageError,
    staleAfterMs: Infinity,
  });
  const customerSource = useAdminCollectionSource(
    'customers',
    'Customer totals use the current admin customer collection; verify its source badge before relying on the numbers.'
  );
  const loadPackages = useCallback(async () => {
    try {
      setPackages(await creditPackageService.listAll());
      setPackageError(null);
      markLoaded();
    } catch (error) {
      setPackageError(error instanceof Error ? error.message : 'Could not load packages.');
    }
  }, [markLoaded]);
  useEffect(() => {
    void loadPackages();
  }, [loadPackages]);

  const tiers = useMemo(() => {
    const grouped = new Map<string, number>();
    for (const customer of customers)
      grouped.set(customer.tier, (grouped.get(customer.tier) ?? 0) + 1);
    return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [customers]);
  const totalMrr = customers.reduce(
    (sum, customer) => sum + (Number.isFinite(customer.mrr) ? customer.mrr : 0),
    0
  );
  const activePackages = packages?.filter((item) => item.active).length ?? 0;

  const cardClass =
    'rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900';
  return (
    <div className="h-full overflow-y-auto p-4 sm:p-6" data-testid="admin-business-overview">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Business Overview
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Customers, plan distribution and recorded recurring revenue in one place.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onNavigate('customers')}
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Customers <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('packages')}
            className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            Plans &amp; Packages <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </header>
      <div className="mb-4 flex flex-wrap gap-2">
        <DataSourceBadge
          source={customerSource.source}
          reason={customerSource.reason}
          ageMs={customerSource.ageMs}
        />
        <DataSourceBadge
          source={packageSource.source}
          reason={packageError ?? packageSource.reason}
          ageMs={packageSource.ageMs}
        />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <article className={cardClass}>
          <div className="flex items-center justify-between text-sm text-slate-500">
            <span>Total customers</span>
            <Users className="h-4 w-4" />
          </div>
          <p className="mt-3 text-3xl font-bold tabular-nums">
            {customers.length.toLocaleString()}
          </p>
          <div className="mt-3 space-y-1">
            {tiers.length ? (
              tiers.map(([tier, count]) => (
                <div key={tier} className="flex justify-between text-xs text-slate-500">
                  <span>{tier}</span>
                  <span>{count.toLocaleString()}</span>
                </div>
              ))
            ) : (
              <p className="text-xs text-slate-500">No customer records loaded.</p>
            )}
          </div>
        </article>
        <article className={cardClass}>
          <div className="flex items-center justify-between text-sm text-slate-500">
            <span>Recorded MRR</span>
            <CircleDollarSign className="h-4 w-4" />
          </div>
          <p className="mt-3 text-3xl font-bold tabular-nums">{money(totalMrr)}</p>
          <p className="mt-2 text-xs text-slate-500">
            Sum of customer MRR fields. This is not payment-collected income.
          </p>
        </article>
        <article className={cardClass}>
          <div className="flex items-center justify-between text-sm text-slate-500">
            <span>Active packages</span>
            <Package className="h-4 w-4" />
          </div>
          <p className="mt-3 text-3xl font-bold tabular-nums">
            {packages === null ? '—' : activePackages.toLocaleString()}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            {packages === null
              ? (packageError ?? 'Loading package catalog…')
              : `${packages.length} total configured packages`}
          </p>
        </article>
      </div>
      <section className={`${cardClass} mt-4`}>
        <h2 className="text-sm font-semibold">Revenue data note</h2>
        <p className="mt-1 text-sm text-slate-500">
          The admin customer records currently expose MRR, not a payment transaction ledger. To show
          collected income, refunds, or a date range, connect a verified billing/payments source
          rather than treating MRR as cash received.
        </p>
      </section>
    </div>
  );
};
