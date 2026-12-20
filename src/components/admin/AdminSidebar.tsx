import React from 'react';
import {
  Activity,
  ArrowLeft,
  Bot,
  Gauge,
  Rocket,
  ShieldCheck,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  ADMIN_PRIMARY_GROUPS,
  findAdminPrimaryGroup,
  type AdminPrimaryGroup,
  type AdminPrimaryGroupId,
} from '../../config/adminSections';
import { useAdminHealthSummary } from '../../hooks/useAdminHealthSummary';

// বাংলা মন্তব্য: Dedicated Admin Shell-এর বামপাশের persistent sidebar। Studio Sidebar-এর
// বদলে admin scope-এ এটি দেখানো হয় — Control Center → Domain → Feature (সর্বোচ্চ ৩ স্তর)।
// সব domain ও child tab `adminSections` registry থেকে derive হয়, আলাদা navigation list নয়।

interface AdminSidebarProps {
  isOpen: boolean;
  onToggleOpen: () => void;
  activeTab: string;
  onSelectTab: (tab: string) => void;
}

const DOMAIN_ICONS: Record<AdminPrimaryGroupId, LucideIcon> = {
  monitor: Activity,
  users: Users,
  ai: Bot,
  govern: ShieldCheck,
  delivery: Rocket,
};

const OVERVIEW_ICON = Gauge;

const groupIssueCounts = (
  group: AdminPrimaryGroup,
  issuesBySection: Partial<Record<string, { critical: number; warning: number }>>
) => {
  return group.sectionIds.reduce(
    (acc, secId) => {
      const c = issuesBySection[secId];
      if (c) {
        acc.critical += c.critical;
        acc.warning += c.warning;
      }
      return acc;
    },
    { critical: 0, warning: 0 }
  );
};

export const AdminSidebar: React.FC<AdminSidebarProps> = ({
  isOpen,
  onToggleOpen,
  activeTab,
  onSelectTab,
}) => {
  const { issuesBySection } = useAdminHealthSummary();

  if (!isOpen) return null;

  const activeGroup = findAdminPrimaryGroup(activeTab);
  const isOverview = activeTab === 'admin-overview';

  return (
    <>
      {/* Mobile-only dismiss backdrop (mirrors Studio Sidebar behaviour) */}
      <div
        onClick={onToggleOpen}
        aria-hidden="true"
        className="md:hidden fixed inset-0 z-30 bg-slate-950/45 backdrop-blur-[1px]"
      />
      <aside
        data-testid="admin-sidebar"
        aria-label="Admin navigation"
        className="fixed md:static inset-y-0 left-0 z-40 md:z-auto w-64 max-w-[82vw] h-full min-h-0 border-r theme-admin-header theme-ink-scope flex flex-col shrink-0 transition-all select-none overflow-hidden shadow-2xl md:shadow-none"
      >
        {/* Brand: SUPREMEAI / CONTROL CENTER */}
        <div className="px-4 pt-4 pb-3 border-b border-[var(--theme-admin-border)] flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] font-mono tracking-[0.18em] text-slate-400 dark:text-slate-500">
              SUPREMEAI
            </p>
            <h1 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
              Control Center
            </h1>
          </div>
          <button
            type="button"
            onClick={onToggleOpen}
            aria-label="Close admin navigation"
            title="Close navigation"
            className="md:hidden p-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-slate-500 dark:text-slate-400 cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Domain navigation: Command Center + 5 management domains */}
        <nav
          aria-label="Admin domains"
          className="flex-1 min-h-0 overflow-y-auto px-2 py-3 space-y-1 chat-scroll-clean"
        >
          <button
            type="button"
            data-testid="admin-sidebar-overview"
            aria-current={isOverview ? 'page' : undefined}
            onClick={() => onSelectTab('admin-overview')}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer text-left ${
              isOverview
                ? 'theme-btn-primary'
                : 'text-slate-600 dark:text-slate-300 hover:bg-[var(--theme-accent-soft)]'
            }`}
          >
            <OVERVIEW_ICON className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Command Center</span>
          </button>

          <div className="pt-1.5 pb-1 px-2.5">
            <span className="text-[10px] font-mono tracking-wider text-slate-400 dark:text-slate-500 uppercase">
              Domains
            </span>
          </div>

          {ADMIN_PRIMARY_GROUPS.map((group) => {
            const Icon = DOMAIN_ICONS[group.id];
            const isActive = activeGroup?.id === group.id;
            const counts = groupIssueCounts(group, issuesBySection);
            const hasCrit = counts.critical > 0;
            const hasWarn = !hasCrit && counts.warning > 0;
            return (
              <div key={group.id} className="space-y-0.5">
                <button
                  type="button"
                  data-testid={`admin-sidebar-${group.id}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => onSelectTab(group.tabId)}
                  title={group.summary}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer text-left ${
                    isActive
                      ? 'bg-[var(--theme-accent-soft)] theme-accent-text font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0 opacity-80" aria-hidden="true" />
                  <span className="truncate flex-1">{group.label}</span>
                  {hasCrit && (
                    <span
                      title={`${counts.critical} critical`}
                      className="font-mono text-[10px] font-bold tabular-nums text-red-600 dark:text-red-400 shrink-0"
                    >
                      {counts.critical}
                    </span>
                  )}
                  {hasWarn && (
                    <span
                      title={`${counts.warning} warnings`}
                      className="font-mono text-[10px] font-bold tabular-nums text-amber-600 dark:text-amber-400 shrink-0"
                    >
                      {counts.warning}
                    </span>
                  )}
                </button>

                {/* Active domain expands to its Level-2 feature tabs (accordion) */}
                {isActive && group.childTabs.length > 0 && (
                  <ul
                    aria-label={`${group.label} features`}
                    className="ml-4 pl-2.5 border-l border-[var(--theme-admin-border)] space-y-0.5 pt-0.5"
                  >
                    {group.childTabs.map((child) => {
                      const isChildActive = child.tabId === activeTab;
                      return (
                        <li key={child.tabId}>
                          <button
                            type="button"
                            data-testid={`admin-sidebar-child-${child.tabId}`}
                            aria-current={isChildActive ? 'page' : undefined}
                            onClick={() => onSelectTab(child.tabId)}
                            className={`w-full text-left px-2 py-1.5 rounded-md text-[11.5px] transition-colors cursor-pointer ${
                              isChildActive
                                ? 'bg-[var(--theme-accent-soft)] theme-accent-text font-semibold'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-slate-800/60 font-medium'
                            }`}
                          >
                            <span className="truncate block">{child.label}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </nav>

        {/* Back to Studio */}
        <div className="p-2 border-t border-[var(--theme-admin-border)]">
          <button
            type="button"
            data-testid="admin-sidebar-back-to-studio"
            onClick={() => onSelectTab('chat')}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 shrink-0 theme-accent-text" aria-hidden="true" />
            <span>Back to Studio</span>
          </button>
        </div>
      </aside>
    </>
  );
};

export default AdminSidebar;
