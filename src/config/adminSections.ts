/**
 * বাংলা মন্তব্য: অ্যাডমিন কনসোলের একমাত্র কাঠামো (SSOT)। আগে ১৯টা ছড়ানো ট্যাব ছিল — এখন ৯টা
 * পরিষ্কার সেকশন, প্রতিটার ভেতরে দরকারি সাব-ট্যাব। পুরনো ট্যাব আইডিগুলো সাব-ট্যাব হিসেবেই থাকে,
 * তাই পুরনো লিংক/বাটন (onNavigateTab('task-queue') ইত্যাদি) ভাঙে না।
 */

export type AdminSectionId =
  'overview' | 'services' | 'logs' | 'users' | 'ai' | 'agents' | 'security' | 'deploy' | 'settings';

export type AdminSectionGroup = 'Monitor' | 'Manage' | 'Protect & Ship' | 'Configure';

export const ADMIN_SECTION_GROUPS: readonly AdminSectionGroup[] = [
  'Monitor',
  'Manage',
  'Protect & Ship',
  'Configure',
] as const;

export interface AdminPillarMeta {
  group: AdminSectionGroup;
  slug: 'monitor' | 'manage' | 'protect' | 'configure';
  summary: string;
}

export const ADMIN_PILLAR_META: readonly AdminPillarMeta[] = [
  {
    group: 'Monitor',
    slug: 'monitor',
    summary: 'Service health, MCP mesh, topology, alerts & unified logs',
  },
  {
    group: 'Manage',
    slug: 'manage',
    summary: 'Customers, team RBAC, AI keys & routing, task queue & swarm',
  },
  {
    group: 'Protect & Ship',
    slug: 'protect',
    summary: 'Firewall threats, HITL policies, audit trail, CI/CD & backups',
  },
  {
    group: 'Configure',
    slug: 'configure',
    summary: 'Integrations, governance lock, feature flags & model access',
  },
] as const;

export interface AdminSubView {
  /** Internal sub-sub-sub-tab identifier inside a parent admin view */
  id: string;
  label: string;
}

export interface AdminSubTab {
  /** Routable tab id rendered by App.tsx */
  id: string;
  label: string;
  /** Short description of the full detailed end-data list shown in this view */
  dataListLabel: string;
  /** Optional Level-4 detailed slices rendered inside this view */
  subViews?: readonly AdminSubView[];
}

export interface AdminSection {
  id: AdminSectionId;
  label: string;
  /** One-line plain description shown under the page title */
  description: string;
  group: AdminSectionGroup;
  tabs: AdminSubTab[];
}

export const ADMIN_SECTIONS: readonly AdminSection[] = [
  {
    id: 'overview',
    label: 'Overview',
    description: 'Everything at a glance — red means it needs you.',
    group: 'Monitor',
    tabs: [
      {
        id: 'admin-overview',
        label: 'Overview',
        dataListLabel: 'Project health atlas & live issues',
      },
    ],
  },
  {
    id: 'services',
    label: 'Services & Health',
    description: 'Live status, latency, resources and where alerts are sent.',
    group: 'Monitor',
    tabs: [
      {
        id: 'health-monitor',
        label: 'Service Health',
        dataListLabel: 'Live service probes, latency & CPU/RAM list',
      },
      {
        id: 'mcp-tower',
        label: 'MCP Tower',
        dataListLabel: 'Tower nodes, MCP tools & model registry',
        subViews: [
          { id: 'mesh', label: 'Service Mesh' },
          { id: 'tools', label: 'MCP Tools' },
          { id: 'models', label: 'Model Registry' },
        ],
      },
      {
        id: 'architecture-map',
        label: 'Topology',
        dataListLabel: 'Service dependency & integration graph',
      },
      {
        id: 'alerts',
        label: 'Alerts',
        dataListLabel: 'Alert channels & open incident events',
      },
    ],
  },
  {
    id: 'logs',
    label: 'Logs',
    description: 'One timeline of logs from every provider and service.',
    group: 'Monitor',
    tabs: [
      {
        id: 'admin-logs',
        label: 'All Logs',
        dataListLabel: 'Unified cross-service event log stream',
      },
    ],
  },
  {
    id: 'users',
    label: 'Users',
    description: 'Customers, team roles, sign-in sessions, plans and account actions.',
    group: 'Manage',
    tabs: [
      {
        id: 'customers',
        label: 'Customers',
        dataListLabel: 'Customer accounts, tiers & MRR ledger',
      },
      {
        id: 'team-access',
        label: 'Team & Access',
        dataListLabel: 'RBAC members, invites & suspensions',
      },
      {
        id: 'sessions',
        label: 'Sessions',
        dataListLabel: 'Active sign-in sessions & devices',
      },
      {
        id: 'packages',
        label: 'Plans & Packages',
        dataListLabel: 'Credit packs & subscription plans',
      },
    ],
  },
  {
    id: 'ai',
    label: 'AI & Providers',
    description: 'Provider keys, health, routing, failover, pricing and usage limits.',
    group: 'Manage',
    tabs: [
      {
        id: 'provider-keys',
        label: 'Provider Keys',
        dataListLabel: 'API keys, failover priority & vault latency',
        subViews: [
          { id: 'providers', label: 'Provider Keys' },
          { id: 'infisical', label: 'Infisical Vault' },
        ],
      },
      {
        id: 'llm-gateway',
        label: 'Routing & Pricing',
        dataListLabel: 'LLM routes, RPM, margin & model matrix',
        subViews: [
          { id: 'routes', label: 'Routes & Pricing' },
          { id: 'matrix', label: 'Model Matrix' },
        ],
      },
      {
        id: 'usage-limits',
        label: 'Usage Limits',
        dataListLabel: 'Token quotas, RPM guard & top consumers',
      },
    ],
  },
  {
    id: 'agents',
    label: 'Agents & Queue',
    description: 'Background jobs, failed tasks and agent workers.',
    group: 'Manage',
    tabs: [
      {
        id: 'task-queue',
        label: 'Task Queue',
        dataListLabel: 'Queued, active, completed & failed jobs',
      },
      {
        id: 'agent-swarm',
        label: 'Agent Workers',
        dataListLabel: 'Swarm worker load, success rate & logs',
      },
      {
        id: 'external-agents',
        label: 'External Agents',
        dataListLabel: 'External MCP & IDE agent bridge',
      },
    ],
  },
  {
    id: 'security',
    label: 'Security & Audit',
    description: 'Threats, blocked IPs, approvals and the audit trail.',
    group: 'Protect & Ship',
    tabs: [
      {
        id: 'security',
        label: 'Threats & Firewall',
        dataListLabel: 'Threat events, severity & blocked IP list',
      },
      {
        id: 'hitl-policies',
        label: 'Approvals & Policies',
        dataListLabel: 'Pending HITL safety gates & guard rules',
      },
      {
        id: 'system-audit',
        label: 'Audit Trail',
        dataListLabel: 'Admin actions, federation & tower audits',
        subViews: [
          { id: 'trail', label: 'Audit Trail' },
          { id: 'federation', label: 'Federation Findings' },
          { id: 'tower-audit', label: 'Tower Audit' },
        ],
      },
    ],
  },
  {
    id: 'deploy',
    label: 'Deploy & CI',
    description: 'GitHub pipelines, release gate and database schema.',
    group: 'Protect & Ship',
    tabs: [
      {
        id: 'github-pipeline',
        label: 'GitHub Pipeline',
        dataListLabel: 'CI workflow runs, error logs & open PRs',
      },
      {
        id: 'release-gate',
        label: 'Release Gate',
        dataListLabel: 'Go / No-Go checks & deploy readiness',
      },
      {
        id: 'schema-parity',
        label: 'Database Schema',
        dataListLabel: 'Table parity, column drift & RLS audit',
      },
      {
        id: 'backups',
        label: 'Backups',
        dataListLabel: 'Encrypted nightly pg_dump snapshots',
      },
    ],
  },
  {
    id: 'settings',
    label: 'Platform Settings',
    description: 'Maintenance lock, announcements, signups, features and model access.',
    group: 'Configure',
    tabs: [
      {
        id: 'platform-settings',
        label: 'Platform Settings',
        dataListLabel: 'Integrations, governance lock & feature flags',
      },
    ],
  },
];

/**
 * বাংলা মন্তব্য: সাব-সাব-ট্যাব (Level-3) নেভিগেশনের জন্য হালকা ইভেন্ট ও পেন্ডিং স্টেট হেল্পার।
 * অ্যাডমিন "All Tabs Map" থেকে সরাসরি Model Matrix বা Tower Audit-এ ক্লিক করলে
 * মূল ট্যাব মাউন্ট হওয়ার সাথে সাথেই সঠিক সাব-ভিউ ওপেন হয়।
 */
export const ADMIN_SUBVIEW_EVENT = 'supremeai:admin-subview';

const pendingSubViews = new Map<string, string>();

export function requestAdminSubView(tabId: string, subViewId: string): void {
  pendingSubViews.set(tabId, subViewId);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<{ tabId: string; subViewId: string }>(ADMIN_SUBVIEW_EVENT, {
        detail: { tabId, subViewId },
      })
    );
  }
}

export function consumeAdminSubView(tabId: string): string | null {
  const value = pendingSubViews.get(tabId) ?? null;
  if (value) pendingSubViews.delete(tabId);
  return value;
}

/**
 * Tabs that still exist for old deep links but are hidden from navigation because their
 * backend returns no real data yet. They fall under the closest section for highlighting.
 */
const LEGACY_TAB_SECTION: Record<string, AdminSectionId> = {
  'compute-fleet': 'agents',
  'memory-graph': 'agents',
  'finops-omnichannel': 'settings',
};

const TAB_TO_SECTION = new Map<string, AdminSectionId>();
for (const section of ADMIN_SECTIONS) {
  for (const tab of section.tabs) TAB_TO_SECTION.set(tab.id, section.id);
}

export function findAdminSection(tabId: string | null | undefined): AdminSection | null {
  if (!tabId) return null;
  const id = TAB_TO_SECTION.get(tabId) ?? LEGACY_TAB_SECTION[tabId];
  return id ? (ADMIN_SECTIONS.find((s) => s.id === id) ?? null) : null;
}

export function getAdminSectionById(id: AdminSectionId): AdminSection {
  return ADMIN_SECTIONS.find((s) => s.id === id)!;
}

/** Every tab id reachable from the admin navigation. */
export const ADMIN_NAV_TAB_IDS: readonly string[] = ADMIN_SECTIONS.flatMap((s) =>
  s.tabs.map((t) => t.id)
);
