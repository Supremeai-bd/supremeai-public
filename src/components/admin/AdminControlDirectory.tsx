import React, { useMemo, useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import {
  ADMIN_PRIMARY_GROUPS,
  ADMIN_SECTIONS,
  getAdminUseCaseGroups,
  requestAdminSubView,
} from '../../config/adminSections';
import { isBanglaAppLanguage } from '../../utils/appLanguage';
import { useI18n } from '../../utils/i18n';

interface AdminControlDirectoryProps {
  onNavigateTab: (tab: string) => void;
}

// বাংলা মন্তব্য: একই নেভিগেশন উৎস ব্যবহার করে কন্ট্রোল টাওয়ারের সব বিভাগ ও সাবভিউ খোঁজা যায়।
export const AdminControlDirectory: React.FC<AdminControlDirectoryProps> = ({ onNavigateTab }) => {
  const [query, setQuery] = useState('');
  const { lang } = useI18n();
  const isBn = isBanglaAppLanguage(lang);
  const term = query.trim().toLocaleLowerCase();
  const results = useMemo(() => {
    if (!term) return [];
    return ADMIN_PRIMARY_GROUPS.flatMap((group) =>
      getAdminUseCaseGroups(group).flatMap((category) =>
        category.children.flatMap((child) => {
          const tab = ADMIN_SECTIONS.find((section) => section.id === child.sectionId)?.tabs.find(
            (item) => item.id === child.tabId
          );
          const parentText =
            `${group.label} ${category.label} ${child.label} ${child.subtitle}`.toLocaleLowerCase();
          const matchingParent = parentText.includes(term);
          const parent = matchingParent
            ? [
                {
                  key: child.tabId,
                  label: child.label,
                  context: `${group.shortLabel} / ${category.label}`,
                  tabId: child.tabId,
                  subViewId: undefined as string | undefined,
                },
              ]
            : [];
          const subViews = (tab?.subViews || [])
            .filter((view) => `${parentText} ${view.label}`.toLocaleLowerCase().includes(term))
            .map((view) => ({
              key: `${child.tabId}/${view.id}`,
              label: view.label,
              context: `${group.shortLabel} / ${child.label}`,
              tabId: child.tabId,
              subViewId: view.id as string | undefined,
            }));
          return [...parent, ...subViews];
        })
      )
    );
  }, [term]);

  return (
    <section
      className="rounded-xl border theme-admin-card p-4 space-y-3"
      aria-labelledby="admin-directory-title"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="admin-directory-title"
            className="text-sm font-semibold text-slate-900 dark:text-white"
          >
            {isBn ? 'কন্ট্রোল টাওয়ার' : 'Control tower'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {isBn
              ? 'কাজ অনুযায়ী বিভাগ খুলুন বা সব admin tools খুঁজুন।'
              : 'Open a group by task or search all admin tools.'}
          </p>
        </div>
        <label className="relative w-full sm:w-72">
          <span className="sr-only">{isBn ? 'সব admin tools খুঁজুন' : 'Search all admin tools'}</span>
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={isBn ? 'Tools খুঁজুন…' : 'Search tools…'}
            className="w-full min-h-11 pl-9 pr-3 rounded-xl border theme-admin-subtle text-sm text-slate-900 dark:text-slate-100 focus-visible:outline-2 focus-visible:outline-[var(--theme-accent)]"
          />
        </label>
      </div>
      {term ? (
        results.length ? (
          <div
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2"
            aria-label={isBn ? 'অনুসন্ধানের ফলাফল' : 'Search results'}
          >
            {results.map((result) => (
              <button
                key={result.key}
                type="button"
                onClick={() => {
                  if (result.subViewId) requestAdminSubView(result.tabId, result.subViewId);
                  onNavigateTab(result.tabId);
                }}
                className="min-h-11 flex items-center justify-between gap-3 text-left p-3 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] focus-visible:outline-2 focus-visible:outline-[var(--theme-accent)] cursor-pointer"
              >
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                    {result.label}
                  </span>
                  <span className="block mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {result.context}
                  </span>
                </span>
                <ArrowRight className="w-4 h-4 shrink-0 theme-accent-text" aria-hidden="true" />
              </button>
            ))}
          </div>
        ) : (
          <p role="status" className="text-sm text-slate-500 dark:text-slate-400">
            {isBn ? 'কোনো tool পাওয়া যায়নি।' : 'No admin tools match your search.'}
          </p>
        )
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
          {ADMIN_PRIMARY_GROUPS.map((group) => (
            <button
              key={group.id}
              type="button"
              onClick={() => onNavigateTab(group.tabId)}
              className="min-h-20 text-left p-3 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] focus-visible:outline-2 focus-visible:outline-[var(--theme-accent)] cursor-pointer"
            >
              <span className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                {group.label}
                <ArrowRight className="w-4 h-4 shrink-0 theme-accent-text" aria-hidden="true" />
              </span>
              <span className="block mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {group.summary}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
};
