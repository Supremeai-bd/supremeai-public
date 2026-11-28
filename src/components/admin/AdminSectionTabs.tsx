import React, { useEffect, useState } from 'react';
import { ChevronRight, Layers, LayoutGrid, X } from 'lucide-react';
import {
  ADMIN_PILLAR_META,
  ADMIN_SECTIONS,
  ADMIN_SECTION_GROUPS,
  findAdminSection,
  requestAdminSubView,
  type AdminSectionId,
} from '../../config/adminSections';
import { useAdminAutoRefresh } from '../../hooks/useAdminHealthSummary';
import { useAdminVisualMap } from '../../hooks/useAdminVisualMap';
import { StackedProportionBar, TONE_TEXT } from './AdminDataVizPrimitives';
import type { AdminAreaStatus } from '../../utils/adminHealthSummary';

/**
 * বাংলা মন্তব্য: সাইডবার-মুক্ত অ্যাডমিন নেভিগেশন ও ৪-স্তরের ভিজুয়াল সাব-ট্যাব বার।
 * ১) ওপরে ৪-স্তরের ব্রেডক্রাম্ব (Overview → Group → Sub-Group → Detailed Data View) +
 *    ৯টি সেকশনের এক-ক্লিক ভিজুয়াল সুইচার রিবন।
 * ২) "All Tabs" ম্যাপ বাটন দিয়ে ৪টি গ্রুপ (Monitor / Manage / Protect & Ship / Configure)-এর
 *    সব ডোমেইন, সাব-ট্যাব ও সাব-সাব-সাব ডেটা ভিউয়ে এক ক্লিকেই যাওয়া যায় (অপ্রয়োজনীয় Jump বাটন বাদ)।
 * ৩) নিচে বর্তমান সেকশনের প্রতিটা সাব-ট্যাব ক্লিকেবল মিনি ডেটা-ভিজুয়ালাইজেশন কার্ড হিসেবে দেখায়।
 */

interface AdminSectionTabsProps {
  activeTab: string;
  onSelectTab: (tab: string) => void;
}

const STATUS_DOT: Record<AdminAreaStatus, string> = {
  ok: 'bg-emerald-500',
  warning: 'bg-amber-500',
  critical: 'bg-rose-500',
  unknown: 'bg-slate-400',
};

const SHORT_LABEL: Record<AdminSectionId, string> = {
  overview: 'Overview',
  services: 'Services',
  logs: 'Logs',
  users: 'Users',
  ai: 'AI',
  agents: 'Agents',
  security: 'Security',
  deploy: 'Deploy',
  settings: 'Settings',
};

export const AdminSectionTabs: React.FC<AdminSectionTabsProps> = ({ activeTab, onSelectTab }) => {
  useAdminAutoRefresh();
  const section = findAdminSection(activeTab);
  const { summary, visualMap } = useAdminVisualMap();
  const [mapOpen, setMapOpen] = useState(false);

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
  const activeSubTab = section.tabs.find((tab) => tab.id === activeTab) ?? section.tabs[0];
  const sectionVisual = section.id !== 'overview' ? visualMap[section.id] : null;
  const isOverview = section.id === 'overview';

  const handleJump = (tabId: string, subViewId?: string) => {
    if (subViewId) {
      requestAdminSubView(tabId, subViewId);
    }
    onSelectTab(tabId);
    setMapOpen(false);
  };

  return (
    <div
      data-testid="admin-section-header"
      className="relative shrink-0 border-b theme-admin-header px-4 sm:px-6"
    >
      <div className="max-w-7xl mx-auto">
        {/* Row 1: 4-Level Breadcrumb + All-Sections Visual Switcher + All Tabs Map */}
        <div className="flex items-center justify-between gap-3 py-2.5">
          {/* Left: 4-Level Breadcrumb (Overview → Group → Domain → Detailed View) */}
          <nav
            aria-label="Admin breadcrumb"
            className="flex items-center gap-1.5 min-w-0 text-xs"
          >
            <button
              type="button"
              onClick={() => handleJump('admin-overview')}
              className={`inline-flex items-center gap-1.5 font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                isOverview
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
              <span>Overview</span>
            </button>

            {!isOverview && (
              <>
                <ChevronRight
                  className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden md:inline"
                  aria-hidden="true"
                />
                <button
                  type="button"
                  onClick={() => setMapOpen((prev) => !prev)}
                  className="hidden md:inline text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  {section.group}
                </button>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => handleJump(section.tabs[0].id)}
                  className="font-semibold text-slate-800 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {section.label}
                </button>
                {section.tabs.length > 1 && activeSubTab && (
                  <>
                    <ChevronRight
                      className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:inline"
                      aria-hidden="true"
                    />
                    <span className="hidden sm:inline text-slate-500 dark:text-slate-400 truncate max-w-[11rem]">
                      {activeSubTab.label}
                    </span>
                  </>
                )}
              </>
            )}
          </nav>

          {/* Center: Compact single-line section switcher ribbon (replaces left admin sidebar) */}
          <nav
            aria-label="Admin sections"
            className="hidden xl:flex items-center gap-0.5 overflow-x-auto"
          >
            {ADMIN_SECTIONS.map((s) => {
              const isActive = s.id === section.id;
              const counts = issuesBySection[s.id];
              const hasCrit = Boolean(counts && counts.critical > 0);
              const hasWarn = Boolean(counts && counts.warning > 0);
              return (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`admin-nav-${s.id}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleJump(s.tabs[0].id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    isActive
                      ? 'theme-btn-primary font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-[var(--theme-accent-soft)] font-medium'
                  }`}
                >
                  <span>{SHORT_LABEL[s.id]}</span>
                  {hasCrit && (
                    <span
                      title={`${counts!.critical} critical`}
                      className={`font-mono text-[10px] font-bold tabular-nums ${
                        isActive ? 'opacity-90' : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {counts!.critical}
                    </span>
                  )}
                  {!hasCrit && hasWarn && (
                    <span
                      title={`${counts!.warning} warnings`}
                      className={`font-mono text-[10px] font-bold tabular-nums ${
                        isActive ? 'opacity-90' : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {counts!.warning}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Compact section selector on <xl + All Tabs Map */}
          <div className="flex items-center gap-2 shrink-0">
            <select
              value={section.id}
              onChange={(e) => {
                const next = ADMIN_SECTIONS.find((s) => s.id === e.target.value);
                if (next) handleJump(next.tabs[0].id);
              }}
              aria-label="Admin section"
              className="xl:hidden px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              {ADMIN_SECTIONS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                  {issuesBySection[s.id]?.critical
                    ? ` (${issuesBySection[s.id]!.critical} critical)`
                    : issuesBySection[s.id]?.warning
                      ? ` (${issuesBySection[s.id]!.warning} warn)`
                      : ''}
                </option>
              ))}
            </select>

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
          </div>
        </div>

        {/* 1-Click 4-Level Visual Hierarchy Map (Group → Sub-Group → Detailed View → Data Slices) */}
        {mapOpen && (
          <div
            data-testid="admin-all-tabs-map"
            className="mb-3 p-4 rounded-xl border theme-admin-card space-y-3"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200/80 dark:border-slate-800">
              <div>
                <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                  All Admin Tabs — 4-Level Navigation Map
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  4 Groups (Sub-tabs) · 8 Sub-Groups · 21 Detailed Views · Direct End-Data Slices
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
              {ADMIN_SECTION_GROUPS.map((group) => {
                const groupSections = ADMIN_SECTIONS.filter((s) => s.group === group);
                const pillarMeta = ADMIN_PILLAR_META.find((p) => p.group === group);
                return (
                  <div
                    key={group}
                    className="rounded-lg border theme-admin-subtle p-3 space-y-2.5"
                  >
                    <div className="space-y-0.5 pb-1.5 border-b border-slate-100 dark:border-slate-900">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        {group}
                      </div>
                      {pillarMeta && (
                        <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug">
                          {pillarMeta.summary}
                        </p>
                      )}
                    </div>
                    <div className="space-y-2.5">
                      {groupSections.map((s) => {
                        const secVis = s.id !== 'overview' ? visualMap[s.id] : null;
                        return (
                          <div key={s.id} className="space-y-1">
                            <button
                              type="button"
                              onClick={() => handleJump(s.tabs[0].id)}
                              className="w-full flex items-center justify-between gap-2 text-left text-xs font-semibold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                            >
                              <span className="truncate">{s.label}</span>
                              {secVis && (
                                <span
                                  className={`text-[10.5px] font-mono tabular-nums shrink-0 ${TONE_TEXT[secVis.primaryMetric.tone]}`}
                                >
                                  {secVis.primaryMetric.value}
                                </span>
                              )}
                            </button>

                            <div className="pl-2 border-l border-slate-200 dark:border-slate-800 space-y-1">
                              {s.tabs.map((tab) => {
                                const subVis = secVis?.subTabs.find((st) => st.tabId === tab.id);
                                const isCurrent = tab.id === activeTab;
                                return (
                                  <div key={tab.id} className="space-y-1">
                                    <button
                                      type="button"
                                      data-testid={`map-jump-${tab.id}`}
                                      onClick={() => handleJump(tab.id)}
                                      className={`w-full flex items-center justify-between gap-2 px-1.5 py-1 rounded text-[11px] text-left cursor-pointer transition-colors ${
                                        isCurrent
                                          ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold'
                                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900'
                                      }`}
                                    >
                                      <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                                        <span
                                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${STATUS_DOT[subVis?.status ?? 'unknown']}`}
                                          aria-hidden="true"
                                        />
                                        <span className="truncate">{tab.label}</span>
                                      </span>
                                      {subVis && (
                                        <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                                          {subVis.primaryValue}
                                        </span>
                                      )}
                                    </button>

                                    {tab.subViews && tab.subViews.length > 0 && (
                                      <div className="flex flex-wrap gap-1 pl-4">
                                        {tab.subViews.map((sv) => (
                                          <button
                                            key={sv.id}
                                            type="button"
                                            data-testid={`map-subview-${tab.id}-${sv.id}`}
                                            onClick={() => handleJump(tab.id, sv.id)}
                                            className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 cursor-pointer whitespace-nowrap"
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
                );
              })}
            </div>
          </div>
        )}

        {/* Row 2: Level-2 Clickable Visual Sub-Tab Cards (on multi-tab sections) */}
        {section.tabs.length > 1 && sectionVisual && (
          <div className="pb-3 pt-1 border-t border-slate-100 dark:border-slate-900">
            <div className="flex items-center justify-between gap-3 mb-2">
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {section.description}
              </p>
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                {sectionVisual.primaryMetric.label}:{' '}
                <strong className={TONE_TEXT[sectionVisual.primaryMetric.tone]}>
                  {sectionVisual.primaryMetric.value}
                </strong>
              </span>
            </div>

            <div
              role="tablist"
              aria-label={`${section.label} pages`}
              className="grid grid-cols-2 sm:grid-cols-4 gap-2"
            >
              {section.tabs.map((tab) => {
                const isActive = tab.id === activeTab;
                const sub = sectionVisual.subTabs.find((s) => s.tabId === tab.id);
                const status = sub?.status ?? 'unknown';

                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={`admin-subtab-${tab.id}`}
                    onClick={() => handleJump(tab.id)}
                    className={`text-left px-3 py-2 rounded-lg border cursor-pointer transition-colors space-y-1.5 ${
                      isActive
                        ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)]'
                        : 'theme-admin-subtle hover:border-[var(--theme-accent)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-semibold truncate ${
                          isActive
                            ? 'theme-accent-text'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {tab.label}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {tab.subViews && tab.subViews.length > 0 && (
                          <span className="text-[10px] font-mono tabular-nums text-slate-400">
                            {tab.subViews.length}v
                          </span>
                        )}
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${STATUS_DOT[status]}`}
                          aria-hidden="true"
                        />
                      </div>
                    </div>

                    {sub && (
                      <>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-none">
                            {sub.primaryValue}
                          </span>
                          <span className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                            {sub.secondaryLabel}
                          </span>
                        </div>
                        {sub.vizKind === 'segments' && sub.segments ? (
                          <StackedProportionBar segments={sub.segments} height={4} />
                        ) : sub.ratio ? (
                          <StackedProportionBar
                            height={4}
                            segments={[
                              {
                                id: 'val',
                                label: sub.secondaryLabel,
                                value: sub.ratio.value,
                                tone: sub.ratio.tone,
                              },
                              {
                                id: 'rem',
                                label: 'Remaining',
                                value: Math.max(0, sub.ratio.total - sub.ratio.value),
                                tone: 'muted',
                              },
                            ]}
                          />
                        ) : null}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Row 2 (Single-tab non-overview views: Logs & Platform Settings): Live Visual Context Bar */}
        {section.tabs.length === 1 && !isOverview && sectionVisual && (
          <div className="pb-2.5 pt-1 border-t border-slate-100 dark:border-slate-900 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {section.description}
              </p>
            </div>
            <div className="flex items-center gap-4 min-w-[220px] max-w-md flex-1 justify-end">
              {sectionVisual.segments && (
                <div className="w-40 sm:w-52">
                  <StackedProportionBar segments={sectionVisual.segments} height={6} />
                </div>
              )}
              <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                {sectionVisual.primaryMetric.label}:{' '}
                <strong className={TONE_TEXT[sectionVisual.primaryMetric.tone]}>
                  {sectionVisual.primaryMetric.value}
                </strong>
                {sectionVisual.secondaryMetric && (
                  <>
                    {' · '}
                    {sectionVisual.secondaryMetric.label}:{' '}
                    <strong className={TONE_TEXT[sectionVisual.secondaryMetric.tone]}>
                      {sectionVisual.secondaryMetric.value}
                    </strong>
                  </>
                )}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminSectionTabs;
