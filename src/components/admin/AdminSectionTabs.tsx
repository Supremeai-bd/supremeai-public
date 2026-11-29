import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Layers,
  LayoutGrid,
  PanelLeft,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  ADMIN_PRIMARY_GROUPS,
  ADMIN_SECTIONS,
  findAdminPrimaryGroup,
  findAdminSection,
  isAdminGroupHubTab,
  requestAdminSubView,
  type AdminPrimaryGroupId,
} from '../../config/adminSections';
import { useAdminAutoRefresh } from '../../hooks/useAdminHealthSummary';
import { useAdminVisualMap } from '../../hooks/useAdminVisualMap';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useAdminStore } from '../../stores/useAdminStore';
import {
  useAdminInspectorStore,
  type AdminTimeRange,
} from '../../stores/useAdminInspectorStore';
import { OPEN_COMMAND_PALETTE_EVENT } from '../../utils/commandPalette';
import { TONE_TEXT } from './AdminDataVizPrimitives';
import type { AdminAreaStatus } from '../../utils/adminHealthSummary';

/**
 * বাংলা মন্তব্য: একক ৫২px অ্যাডমিন কমান্ড হেডার (ডবল টপ-বার সংঘর্ষ নির্মূল)।
 * বামে Chat/Home ব্যাক + ক্লিকেবল ব্রেডক্রাম্ব (Overview / Group / Sub-Group),
 * মাঝে বিদ্যমান গ্লোবাল Ctrl+K কমান্ড প্যালেট সার্চ ট্রিগার, এবং ডানে
 * ৪-গ্রুপ কুইক সুইচার, টাইম-রেঞ্জ (24h/7d/30d), All Tabs ম্যাপ, Refresh ও Close।
 */

interface AdminSectionTabsProps {
  activeTab: string;
  onSelectTab: (tab: string) => void;
  onBackToChat?: () => void;
  sidebarOpen?: boolean;
  onOpenSidebar?: () => void;
}

const STATUS_DOT: Record<AdminAreaStatus, string> = {
  ok: 'bg-emerald-500',
  warning: 'bg-amber-500',
  critical: 'bg-rose-500',
  unknown: 'bg-slate-400',
};

const TIME_RANGES: readonly AdminTimeRange[] = ['24h', '7d', '30d'];

export const AdminSectionTabs: React.FC<AdminSectionTabsProps> = ({
  activeTab,
  onSelectTab,
  onBackToChat,
  sidebarOpen = true,
  onOpenSidebar,
}) => {
  useAdminAutoRefresh();
  const section = findAdminSection(activeTab);
  const primaryGroup = findAdminPrimaryGroup(activeTab);
  const { summary, visualMap } = useAdminVisualMap();
  const isRefreshing = useAdminHealthStore((s) => s.isRefreshing);
  const refreshAll = useAdminHealthStore((s) => s.refreshAll);
  const fetchGroupCollections = useAdminStore((s) => s.fetchGroupCollections);
  const timeRange = useAdminInspectorStore((s) => s.timeRange);
  const setTimeRange = useAdminInspectorStore((s) => s.setTimeRange);
  const [mapOpen, setMapOpen] = useState(false);

  // বাংলা মন্তব্য: লেভেল ১/২ গ্রুপ বা সাব-ট্যাবে ঢুকলে কেবল ওই গ্রুপের কালেকশন অন-ডিমান্ড রিফ্রেশ হয়।
  useEffect(() => {
    if (activeTab !== 'admin-overview' && primaryGroup) {
      void fetchGroupCollections(primaryGroup.id);
    }
  }, [activeTab, primaryGroup, fetchGroupCollections]);

  useEffect(() => {
    if (!mapOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMapOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mapOpen]);

  if (!section) return null;

  const { issuesBySection } = summary;
  const isOverview = activeTab === 'admin-overview';
  const isGroupHub = isAdminGroupHubTab(activeTab);
  const activeChildMeta = primaryGroup?.childTabs.find((c) => c.tabId === activeTab) ?? null;

  const getGroupIssueCounts = (groupId: AdminPrimaryGroupId) => {
    const grp = ADMIN_PRIMARY_GROUPS.find((g) => g.id === groupId);
    if (!grp) return { critical: 0, warning: 0 };
    return grp.sectionIds.reduce(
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

  const handleJump = (tabId: string, subViewId?: string) => {
    if (subViewId) {
      requestAdminSubView(tabId, subViewId);
    }
    onSelectTab(tabId);
    setMapOpen(false);
  };

  const handleOpenGlobalSearch = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(OPEN_COMMAND_PALETTE_EVENT));
    }
  };

  return (
    <div
      data-testid="admin-section-header"
      className="relative shrink-0 border-b theme-admin-header px-3 sm:px-5"
    >
      <div className="max-w-[1440px] mx-auto">
        {/* Single Unified 52px Admin Command Header */}
        <div className="h-[52px] flex items-center justify-between gap-2 min-w-0">
          {/* Left: Sidebar Toggle + Chat Home + 3-Level Clickable Breadcrumb */}
          <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
            {!sidebarOpen && onOpenSidebar && (
              <button
                type="button"
                onClick={onOpenSidebar}
                aria-label="Open sidebar"
                title="Open sidebar"
                className="p-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] cursor-pointer shrink-0 transition-colors"
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            )}

            {onBackToChat && (
              <button
                type="button"
                data-testid="admin-header-chat-btn"
                onClick={onBackToChat}
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5 theme-accent-text" />
                <span className="hidden sm:inline">Chat</span>
              </button>
            )}

            <nav
              aria-label="Admin breadcrumb"
              className="flex items-center gap-1 min-w-0 overflow-hidden text-xs"
            >
              <button
                type="button"
                data-testid="admin-breadcrumb-overview"
                onClick={() => handleJump('admin-overview')}
                className={`inline-flex items-center gap-1.5 px-1.5 py-1 rounded-md font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  isOverview
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0 theme-accent-text" />
                <span>Overview</span>
              </button>

              {!isOverview && primaryGroup && (
                <>
                  <ChevronRight
                    className="w-3.5 h-3.5 text-slate-400 shrink-0"
                    aria-hidden="true"
                  />
                  <button
                    type="button"
                    data-testid={`admin-breadcrumb-group-${primaryGroup.id}`}
                    onClick={() => handleJump(primaryGroup.tabId)}
                    className={`px-1.5 py-1 rounded-md whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      isGroupHub
                        ? 'font-semibold text-slate-900 dark:text-white'
                        : 'font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    {primaryGroup.shortLabel}
                  </button>
                </>
              )}

              {!isOverview && !isGroupHub && (
                <>
                  <ChevronRight
                    className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:inline"
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline font-semibold text-slate-900 dark:text-white truncate max-w-[7.5rem] 2xl:max-w-[12rem] px-1">
                    {activeChildMeta?.label || section.label}
                  </span>
                </>
              )}
            </nav>
          </div>

          {/* Center: 4 Primary Group Switcher (xl+) + Compact Non-Overlapping Global Ctrl+K Trigger */}
          <div className="flex items-center gap-1.5 shrink-0">
            <nav
              aria-label="Admin primary groups"
              className="hidden xl:flex items-center gap-0.5 p-0.5 rounded-lg border theme-admin-subtle shrink-0"
            >
              {ADMIN_PRIMARY_GROUPS.map((grp) => {
                const isActive = primaryGroup?.id === grp.id && !isOverview;
                const counts = getGroupIssueCounts(grp.id);
                const hasCrit = counts.critical > 0;
                const hasWarn = !hasCrit && counts.warning > 0;
                return (
                  <button
                    key={grp.id}
                    type="button"
                    data-testid={`admin-group-nav-${grp.id}`}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => handleJump(grp.tabId)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      isActive
                        ? 'theme-btn-primary font-semibold'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-[var(--theme-accent-soft)] font-medium'
                    }`}
                  >
                    <span>{grp.shortLabel}</span>
                    {hasCrit && (
                      <span
                        title={`${counts.critical} critical`}
                        className={`font-mono text-[10px] font-bold tabular-nums ${
                          isActive ? 'opacity-90' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {counts.critical}
                      </span>
                    )}
                    {hasWarn && (
                      <span
                        title={`${counts.warning} warnings`}
                        className={`font-mono text-[10px] font-bold tabular-nums ${
                          isActive ? 'opacity-90' : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {counts.warning}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <button
              type="button"
              data-testid="admin-global-search-trigger"
              onClick={handleOpenGlobalSearch}
              aria-label="Search admin services, users, keys (Ctrl+K)"
              title="Search admin (Ctrl+K)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs text-slate-500 dark:text-slate-400 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden 2xl:inline">Search admin…</span>
              <kbd className="hidden md:inline font-mono text-[10px] px-1 py-0.5 rounded theme-admin-subtle border text-slate-600 dark:text-slate-300">
                Ctrl+K
              </kbd>
            </button>
          </div>

          {/* Right: Time Range + All Tabs Map + Refresh + Close */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div
              role="group"
              aria-label="Time range"
              className="hidden lg:inline-flex items-center p-0.5 rounded-lg border theme-admin-subtle shrink-0"
            >
              {TIME_RANGES.map((range) => (
                <button
                  key={range}
                  type="button"
                  data-testid={`admin-timerange-${range}`}
                  aria-pressed={timeRange === range}
                  onClick={() => setTimeRange(range)}
                  className={`px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums cursor-pointer whitespace-nowrap transition-colors ${
                    timeRange === range
                      ? 'theme-btn-primary font-semibold'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {range}
                </button>
              ))}
            </div>

            <button
              type="button"
              data-testid="admin-all-tabs-map-btn"
              aria-expanded={mapOpen}
              onClick={() => setMapOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                mapOpen
                  ? 'border-[var(--theme-accent)] theme-btn-primary'
                  : 'theme-admin-subtle hover:border-[var(--theme-accent)]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">All Tabs</span>
            </button>

            <button
              type="button"
              data-testid="admin-header-refresh-btn"
              onClick={() => void refreshAll({ force: true })}
              disabled={isRefreshing}
              aria-label="Refresh telemetry"
              title="Refresh live telemetry"
              className="p-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-slate-600 dark:text-slate-300 cursor-pointer shrink-0 transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>

            {onBackToChat && (
              <button
                type="button"
                data-testid="admin-header-close-btn"
                onClick={onBackToChat}
                aria-label="Close admin console"
                title="Close admin console"
                className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-[var(--theme-accent-soft)] cursor-pointer shrink-0 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Slim 1-Row Level-2 Sibling Tab Strip (Clean hidden scrollbar, zero bulky cards) */}
        {!isOverview && !isGroupHub && primaryGroup && (
          <div
            role="tablist"
            aria-label={`${primaryGroup.label} sub-views`}
            className="flex items-center gap-1 overflow-x-auto chat-scroll-clean pb-2 pt-0.5 -mx-1 px-1"
          >
            {primaryGroup.childTabs.map((child) => {
              const isCurrent = child.tabId === activeTab;
              const secVis = visualMap[child.sectionId];
              const subVis = secVis?.subTabs.find((st) => st.tabId === child.tabId);
              const status: AdminAreaStatus = subVis?.status ?? 'unknown';
              return (
                <button
                  key={child.tabId}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  data-testid={`admin-subtab-${child.tabId}`}
                  onClick={() => handleJump(child.tabId)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    isCurrent
                      ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)] theme-accent-text font-semibold'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-[var(--theme-accent-soft)] font-medium'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${STATUS_DOT[status]}`}
                    aria-hidden="true"
                  />
                  <span>{child.label}</span>
                  {subVis?.primaryValue && (
                    <span className="font-mono text-[10px] tabular-nums opacity-75">
                      {subVis.primaryValue}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* 1-Click 4-Group All Tabs Popover Map (Group Hub → Sub-Group → Sub-View Slices) */}
        {mapOpen && (
          <div
            data-testid="admin-all-tabs-map"
            className="mb-3 p-4 rounded-xl border theme-admin-card space-y-3 shadow-lg"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--theme-admin-border)]">
              <div>
                <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                  All Admin Groups & Sub-Views
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  4 Primary Group Hubs · Direct Level-2 Routes · Sub-View Slices
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMapOpen(false)}
                aria-label="Close all tabs map"
                className="p-1 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {ADMIN_PRIMARY_GROUPS.map((grp) => {
                const counts = getGroupIssueCounts(grp.id);
                return (
                  <div
                    key={grp.id}
                    className="rounded-lg border theme-admin-subtle p-3 space-y-2"
                  >
                    <button
                      type="button"
                      data-testid={`map-group-${grp.id}`}
                      onClick={() => handleJump(grp.tabId)}
                      className="w-full text-left pb-1.5 border-b border-[var(--theme-admin-border)] cursor-pointer group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white group-hover:text-[var(--theme-accent)]">
                          {grp.label}
                        </span>
                        {counts.critical > 0 ? (
                          <span className="text-[10px] font-mono tabular-nums font-bold text-rose-600 dark:text-rose-400">
                            {counts.critical} crit
                          </span>
                        ) : counts.warning > 0 ? (
                          <span className="text-[10px] font-mono tabular-nums font-bold text-amber-600 dark:text-amber-400">
                            {counts.warning} warn
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                        {grp.kicker}
                      </p>
                    </button>

                    <div className="space-y-1">
                      {grp.childTabs.map((child) => {
                        const secVis = visualMap[child.sectionId];
                        const subVis = secVis?.subTabs.find((st) => st.tabId === child.tabId);
                        const secDef = ADMIN_SECTIONS.find((s) => s.id === child.sectionId);
                        const tabDef = secDef?.tabs.find((t) => t.id === child.tabId);
                        const isCurrent = child.tabId === activeTab;
                        return (
                          <div key={child.tabId} className="space-y-1">
                            <button
                              type="button"
                              data-testid={`map-jump-${child.tabId}`}
                              onClick={() => handleJump(child.tabId)}
                              className={`w-full flex items-center justify-between gap-2 px-1.5 py-1 rounded text-[11px] text-left cursor-pointer transition-colors ${
                                isCurrent
                                  ? 'bg-[var(--theme-accent-soft)] theme-accent-text font-semibold'
                                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900/60'
                              }`}
                            >
                              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${STATUS_DOT[subVis?.status ?? 'unknown']}`}
                                  aria-hidden="true"
                                />
                                <span className="truncate">{child.label}</span>
                              </span>
                              {subVis?.primaryValue ? (
                                <span
                                  className={`text-[10px] font-mono tabular-nums shrink-0 ${
                                    secVis ? TONE_TEXT[secVis.primaryMetric.tone] : 'text-slate-400'
                                  }`}
                                >
                                  {subVis.primaryValue}
                                </span>
                              ) : child.badgeNote ? (
                                <span className="text-[9.5px] font-mono text-slate-400 shrink-0">
                                  {child.badgeNote}
                                </span>
                              ) : null}
                            </button>

                            {tabDef?.subViews && tabDef.subViews.length > 0 && (
                              <div className="flex flex-wrap gap-1 pl-4">
                                {tabDef.subViews.map((sv) => (
                                  <button
                                    key={sv.id}
                                    type="button"
                                    data-testid={`map-subview-${child.tabId}-${sv.id}`}
                                    onClick={() => handleJump(child.tabId, sv.id)}
                                    className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-[var(--theme-accent)] cursor-pointer whitespace-nowrap"
                                  >
                                    ↳ {sv.label}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminSectionTabs;
