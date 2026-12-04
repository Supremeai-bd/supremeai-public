import React, { useEffect, useMemo, useState } from 'react';
import { CommandPalette } from './CommandPalette';
import { ADMIN_PRIMARY_GROUPS, ADMIN_SECTIONS } from '../config/adminSections';
import { SUBVIEW_TITLES, getLocalizedSubviewTitle } from '../config/navigationTabs';
import { useAdminHealthSummary } from '../hooks/useAdminHealthSummary';
import type { DashboardActionType } from '../services/intentOrchestrator';
import { useChatStore } from '../stores/useChatStore';
import { useAdminStore } from '../stores/useAdminStore';
import { useAdminHealthStore } from '../stores/useAdminHealthStore';
import { useAdminInspectorStore } from '../stores/useAdminInspectorStore';
import {
  OPEN_COMMAND_PALETTE_EVENT,
  isPaletteShortcut,
  type PaletteItem,
} from '../utils/commandPalette';
import { useI18n } from '../utils/i18n';
import type { TranslationKeys } from '../locales/en';
import { isBanglaAppLanguage, toChatLanguage } from '../utils/appLanguage';

/**
 * বাংলা মন্তব্য: Ctrl+K (⌘K) — যেকোনো জায়গা থেকে পেজ, ৪টি অ্যাডমিন গ্রুপ হাব, লাইভ এনটিটি
 * (Customers, Services, Keys, Jobs, IPs), চ্যাট আর দ্রুত কাজ খুঁজে এক Enter-এ খোলা।
 * কোনো লাইভ অ্যাডমিন এনটিটি সিলেক্ট করলে সরাসরি ডানপাশের স্লাইড-আউট ইনস্পেক্টর ড্রয়ার খুলে যায়।
 */

type T = Record<TranslationKeys, string>;

interface AppCommandPaletteProps {
  isAdmin: boolean;
  onSelectTab: (tab: string) => void;
}

const USER_PAGES = [
  'universal-inbox',
  'user-projects',
  'video-studio',
  'boost-limit',
  'user-team',
  'user-billing',
  'user-settings',
] as const;

function dispatchAction(action: DashboardActionType, language: string) {
  window.dispatchEvent(
    new CustomEvent('supremeai-dashboard-action', {
      detail: { action, language: toChatLanguage(language) },
    })
  );
}

export function buildBaseItems(opts: {
  t: T;
  lang: string;
  isAdmin: boolean;
  onSelectTab: (tab: string) => void;
  onOpenChat: (id: string) => void;
  sessions: ReturnType<typeof useChatStore.getState>['sessions'];
}): PaletteItem[] {
  const { t, lang, isAdmin, onSelectTab, onOpenChat, sessions } = opts;
  const act = (
    id: DashboardActionType,
    title: string,
    keywords: string[],
    subtitle?: string
  ): PaletteItem => ({
    id: `action:${id}`,
    title,
    subtitle,
    group: 'actions',
    keywords,
    run: () => dispatchAction(id, lang),
  });

  const items: PaletteItem[] = [
    act('new_chat', t.cpNewChat, ['new', 'chat', 'নতুন', 'চ্যাট']),
    act('open_workspace_dock', t.cpOpenWorkspace, ['workspace', 'code', 'dock', 'ওয়ার্কস্পেস']),
    act('toggle_voice', t.cpToggleVoice, ['voice', 'jarvis', 'mic', 'ভয়েস']),
    act('toggle_dark_mode', t.cpDarkMode, ['dark', 'theme', 'ডার্ক', 'থিম']),
    act('toggle_light_mode', t.cpLightMode, ['light', 'theme', 'লাইট', 'থিম']),
    act(
      isBanglaAppLanguage(lang) ? 'switch_lang_en' : 'switch_lang_bn',
      isBanglaAppLanguage(lang) ? 'Switch to English' : 'বাংলায় দেখাও (Switch to Bangla)',
      ['language', 'bangla', 'english', 'ভাষা', 'বাংলা']
    ),
    {
      id: 'page:chat',
      title: t.cpPageChat,
      group: 'pages',
      keywords: ['chat', 'home', 'চ্যাট'],
      run: () => onSelectTab('chat'),
    },
  ];

  for (const tab of USER_PAGES) {
    const title = tab === 'universal-inbox' ? t.cpPageInbox : getLocalizedSubviewTitle(tab, t);
    items.push({
      id: `page:${tab}`,
      title,
      group: 'pages',
      keywords: [tab.replace(/-/g, ' '), SUBVIEW_TITLES[tab] || ''],
      run: () => onSelectTab(tab),
    });
  }

  if (isAdmin) {
    for (const grp of ADMIN_PRIMARY_GROUPS) {
      items.push({
        id: `admin:${grp.tabId}`,
        title: `Group › ${grp.label}`,
        subtitle: grp.summary,
        group: 'admin',
        keywords: ['admin', 'group', grp.id, grp.kicker, grp.shortLabel],
        run: () => onSelectTab(grp.tabId),
      });
    }
    for (const section of ADMIN_SECTIONS) {
      for (const tab of section.tabs) {
        items.push({
          id: `admin:${tab.id}`,
          title: tab.label === section.label ? tab.label : `${section.label} › ${tab.label}`,
          subtitle: section.description,
          group: 'admin',
          keywords: [
            'admin',
            tab.id.replace(/-/g, ' '),
            SUBVIEW_TITLES[tab.id] || '',
            getLocalizedSubviewTitle(tab.id, t),
          ],
          run: () => onSelectTab(tab.id),
        });
      }
    }
  }

  const chats = sessions
    .filter((s) => s.messages.some((m) => m.role !== 'system'))
    .sort((a, b) => Number(!!b.isPinned) - Number(!!a.isPinned) || b.updatedAt - a.updatedAt)
    .slice(0, 50);
  for (const s of chats) {
    const lastUser = [...s.messages].reverse().find((m) => m.role === 'user');
    items.push({
      id: `chat:${s.id}`,
      title: s.title || t.inboxAiUntitled,
      subtitle: t.inboxAiMessages.replace('{n}', String(s.messages.length)),
      group: 'chats',
      keywords: lastUser ? [lastUser.content.slice(0, 200)] : [],
      run: () => onOpenChat(s.id),
    });
  }
  return items;
}

/** Admin-only extras: open issues first, issue counts, and direct slide-out inspector entity search. */
const AdminPaletteBody: React.FC<{
  base: PaletteItem[];
  onSelectTab: (tab: string) => void;
  onClose: () => void;
}> = ({ base, onSelectTab, onClose }) => {
  const { t } = useI18n();
  const { issues, issuesBySection } = useAdminHealthSummary();
  const customers = useAdminStore((s) => s.customers);
  const mcpServices = useAdminStore((s) => s.mcpServices);
  const queueJobs = useAdminStore((s) => s.queueJobs);
  const securityEvents = useAdminStore((s) => s.securityEvents);
  const providers = useAdminHealthStore((s) => s.providers);
  const openInspector = useAdminInspectorStore((s) => s.openInspector);

  const items = useMemo(() => {
    const attention: PaletteItem[] = issues
      .filter((i) => i.severity !== 'info')
      .sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'))
      .slice(0, 6)
      .map((i) => ({
        id: `issue:${i.id}`,
        title: i.title,
        subtitle: i.detail,
        group: 'attention' as const,
        keywords: ['issue', 'problem', 'fix', 'সমস্যা'],
        badge: {
          text: i.severity === 'critical' ? t.cpCritical : t.cpWarning,
          tone: i.severity === 'critical' ? ('critical' as const) : ('warning' as const),
        },
        run: () => onSelectTab(i.targetTab),
      }));

    // বাংলা মন্তব্য: লাইভ সার্ভিস, কাস্টমার, প্রোভাইডার কী, কিউ জব ও সিকিউরিটি আইপি সরাসরি ড্রয়ারে খোলার আইটেম।
    const entityItems: PaletteItem[] = [
      ...mcpServices.slice(0, 10).map((svc) => ({
        id: `entity:svc:${svc.id}`,
        title: `Service › ${svc.displayName || svc.name}`,
        subtitle: `${svc.status} · ${svc.latencyMs}ms · port ${svc.port}`,
        group: 'admin' as const,
        keywords: ['service', 'mcp', svc.name, svc.displayName, svc.endpoint],
        run: () => {
          onSelectTab('admin-group-monitor');
          openInspector({
            entityType: 'mcp-node',
            id: svc.id,
            title: svc.displayName || svc.name,
            subtitle: `${svc.endpoint} · :${svc.port}`,
            status:
              svc.status === 'healthy' ? 'ok' : svc.status === 'degraded' ? 'warning' : 'critical',
            statusLabel: svc.status,
            latencyLabel: `${svc.latencyMs}ms`,
            sourceTab: 'mcp-tower',
            metrics: [
              { label: 'Category', value: svc.category },
              { label: 'Errors', value: String(svc.errorCount) },
              {
                label: 'CPU',
                value: typeof svc.cpuPercent === 'number' ? `${svc.cpuPercent}%` : '—',
              },
              {
                label: 'Memory',
                value: typeof svc.memoryMb === 'number' ? `${svc.memoryMb} MB` : '—',
              },
            ],
            payload: { serviceId: svc.id },
          });
        },
      })),
      ...customers.slice(0, 12).map((c) => ({
        id: `entity:cust:${c.id}`,
        title: `Customer › ${c.name}`,
        subtitle: `${c.email} · ${c.tier} · $${c.mrr}/mo`,
        group: 'admin' as const,
        keywords: ['customer', 'user', c.name, c.email, c.tier],
        run: () => {
          onSelectTab('customers');
          openInspector({
            entityType: 'customer',
            id: c.id,
            title: c.name,
            subtitle: `${c.email} · ${c.region}`,
            status: c.status === 'active' ? 'ok' : c.status === 'past_due' ? 'warning' : 'critical',
            statusLabel: c.status,
            sourceTab: 'customers',
            metrics: [
              { label: 'Plan Tier', value: c.tier },
              { label: 'MRR', value: `$${c.mrr}/mo` },
              {
                label: 'Tokens Used',
                value: `${c.tokensUsed.toLocaleString()} / ${c.tokenLimit.toLocaleString()}`,
              },
              { label: 'Repos', value: String(c.connectedRepos) },
            ],
            payload: { customer: c },
          });
        },
      })),
      ...(providers ?? []).slice(0, 8).map((p) => ({
        id: `entity:prov:${p.id}`,
        title: `Provider Key › ${p.displayName}`,
        subtitle: `${p.status} · priority #${p.priority} · ${p.latencyMs}ms`,
        group: 'admin' as const,
        keywords: ['provider', 'key', 'api', p.displayName, p.provider],
        run: () => {
          onSelectTab('provider-keys');
          openInspector({
            entityType: 'provider-key',
            id: p.id,
            title: p.displayName,
            subtitle: `${p.provider} · ${p.maskedKey}`,
            status:
              p.status === 'healthy' ? 'ok' : p.status === 'degraded' ? 'warning' : 'critical',
            statusLabel: p.status,
            latencyLabel: `${p.latencyMs}ms`,
            sourceTab: 'provider-keys',
            metrics: [
              { label: 'Priority', value: `#${p.priority}` },
              { label: 'Rate Limit', value: p.rateLimitTpm || '—' },
            ],
            payload: { providerId: p.id },
          });
        },
      })),
      ...queueJobs.slice(0, 6).map((j) => ({
        id: `entity:job:${j.id}`,
        title: `Queue Job › ${j.taskType}`,
        subtitle: `${j.status} · ${j.queueName} · attempts ${j.attempts}/${j.maxAttempts}`,
        group: 'admin' as const,
        keywords: ['queue', 'job', j.taskType, j.queueName, j.status],
        run: () => {
          onSelectTab('task-queue');
          openInspector({
            entityType: 'queue-job',
            id: j.id,
            title: j.taskType,
            subtitle: `${j.queueName} · ${j.id}`,
            status: j.status === 'failed' ? 'critical' : j.status === 'active' ? 'ok' : 'warning',
            statusLabel: j.status,
            sourceTab: 'task-queue',
            metrics: [
              { label: 'Queue', value: j.queueName },
              { label: 'Attempts', value: `${j.attempts} / ${j.maxAttempts}` },
            ],
            logs: j.errorDetails ? [j.errorDetails] : undefined,
            payload: { jobId: j.id },
          });
        },
      })),
      ...securityEvents.slice(0, 6).map((ev) => ({
        id: `entity:sec:${ev.id}`,
        title: `Threat › ${ev.sourceIp} (${ev.category})`,
        subtitle: `${ev.severity} · ${ev.description}`,
        group: 'admin' as const,
        keywords: ['security', 'threat', 'ip', ev.sourceIp, ev.category, ev.severity],
        run: () => {
          onSelectTab('security');
          openInspector({
            entityType: 'security-event',
            id: ev.id,
            title: `${ev.category} · ${ev.sourceIp}`,
            subtitle: `${ev.customerEmail} · ${ev.timestamp}`,
            status: ev.severity === 'critical' || ev.severity === 'high' ? 'critical' : 'warning',
            statusLabel: ev.blocked ? 'Blocked' : ev.severity,
            summary: ev.description,
            sourceTab: 'security',
            metrics: [
              { label: 'Source IP', value: ev.sourceIp },
              { label: 'Severity', value: ev.severity },
            ],
            payload: { sourceIp: ev.sourceIp },
          });
        },
      })),
    ];

    const withBadges = base.map((it) => {
      if (it.group !== 'admin') return it;
      const section = ADMIN_SECTIONS.find((s) => `admin:${s.tabs[0].id}` === it.id);
      const c = section ? issuesBySection[section.id] : undefined;
      if (!c || (c.critical === 0 && c.warning === 0)) return it;
      return {
        ...it,
        badge: {
          text: String(c.critical || c.warning),
          tone: c.critical ? ('critical' as const) : ('warning' as const),
        },
      };
    });
    return [...attention, ...withBadges, ...entityItems];
  }, [
    base,
    issues,
    issuesBySection,
    customers,
    mcpServices,
    queueJobs,
    securityEvents,
    providers,
    openInspector,
    onSelectTab,
    t,
  ]);
  return <CommandPalette open onClose={onClose} items={items} />;
};

const PaletteBody: React.FC<AppCommandPaletteProps & { onClose: () => void }> = ({
  isAdmin,
  onSelectTab,
  onClose,
}) => {
  const { t, lang } = useI18n();
  const sessions = useChatStore((s) => s.sessions);
  const selectSession = useChatStore((s) => s.selectSession);
  const base = useMemo(
    () =>
      buildBaseItems({
        t,
        lang,
        isAdmin,
        onSelectTab,
        sessions,
        onOpenChat: (id) => {
          void selectSession(id);
          onSelectTab('chat');
        },
      }),
    [t, lang, isAdmin, onSelectTab, sessions, selectSession]
  );
  return isAdmin ? (
    <AdminPaletteBody base={base} onSelectTab={onSelectTab} onClose={onClose} />
  ) : (
    <CommandPalette open onClose={onClose} items={base} />
  );
};

export const AppCommandPalette: React.FC<AppCommandPaletteProps> = (props) => {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPaletteShortcut(e)) return;
      e.preventDefault();
      setOpen((v) => !v);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    };
  }, []);

  if (!open) return null;
  return <PaletteBody {...props} onClose={() => setOpen(false)} />;
};
