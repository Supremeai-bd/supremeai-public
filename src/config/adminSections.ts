/**
 * বাংলা মন্তব্য: অ্যাডমিন কনসোলের একমাত্র কাঠামো (SSOT)। আগে ১৯টা ছড়ানো ট্যাব ছিল — এখন ৯টা
 * পরিষ্কার সেকশন, প্রতিটার ভেতরে দরকারি সাব-ট্যাব। পুরনো ট্যাব আইডিগুলো সাব-ট্যাব হিসেবেই থাকে,
 * তাই পুরনো লিংক/বাটন (onNavigateTab('task-queue') ইত্যাদি) ভাঙে না।
 */

export type AdminSectionId =
  'overview' | 'services' | 'logs' | 'users' | 'ai' | 'agents' | 'security' | 'deploy' | 'settings';

export type AdminPrimaryGroupId = 'monitor' | 'users' | 'ai' | 'govern' | 'delivery';

export type AdminPrimaryGroupTabId =
  | 'admin-group-monitor'
  | 'admin-group-users'
  | 'admin-group-ai'
  | 'admin-group-govern'
  | 'admin-group-delivery';

export interface AdminPrimaryGroup {
  id: AdminPrimaryGroupId;
  tabId: AdminPrimaryGroupTabId;
  label: string;
  shortLabel: string;
  kicker: string;
  summary: string;
  sectionIds: readonly Exclude<AdminSectionId, 'overview'>[];
  /** Routable child tabs displayed as Level-2 sub-group tiles inside this Group Hub */
  childTabs: readonly {
    tabId: string;
    label: string;
    subtitle: string;
    sectionId: Exclude<AdminSectionId, 'overview'>;
    badgeNote?: string;
  }[];
}

export const ADMIN_PRIMARY_GROUPS: readonly AdminPrimaryGroup[] = [
  {
    id: 'monitor',
    tabId: 'admin-group-monitor',
    label: 'Infrastructure & Runtime',
    shortLabel: 'Infrastructure',
    kicker: 'Runtime & Health',
    summary: 'Service probes, MCP Tower & Model Registry, topology, alerts & unified logs',
    sectionIds: ['services', 'logs'],
    childTabs: [
      {
        tabId: 'health-monitor',
        label: 'Service Health',
        subtitle: 'Live probes, latency & host telemetry',
        sectionId: 'services',
      },
      {
        tabId: 'mcp-tower',
        label: 'MCP Tower',
        subtitle: 'Service Mesh · MCP Tools · AI Model Registry',
        sectionId: 'services',
      },
      {
        tabId: 'architecture-map',
        label: 'Topology Map',
        subtitle: 'Interactive dependency & blast-radius graph',
        sectionId: 'services',
      },
      {
        tabId: 'incidents',
        label: 'Incidents',
        subtitle: 'Open, acknowledge, mitigate & resolve lifecycle',
        sectionId: 'services',
      },
      {
        tabId: 'alerts',
        label: 'Alerts & Telegram Ops',
        subtitle: 'Alert channels, events & Telegram bot ops',
        sectionId: 'services',
      },
      {
        tabId: 'admin-logs',
        label: 'Unified Logs',
        subtitle: 'Cross-service real-time event log stream',
        sectionId: 'logs',
      },
    ],
  },
  {
    id: 'users',
    tabId: 'admin-group-users',
    label: 'People & Business',
    shortLabel: 'People',
    kicker: 'Customers & Revenue',
    summary: 'Customers, MRR ledger, live RBAC team, active sessions & credit packages',
    sectionIds: ['users'],
    childTabs: [
      {
        tabId: 'business-overview',
        label: 'Business Overview',
        subtitle: 'Customer totals, plan mix & recorded MRR',
        sectionId: 'users',
      },
      {
        tabId: 'customers',
        label: 'Customers & MRR',
        subtitle: 'Accounts, plans, quotas & impersonation',
        sectionId: 'users',
      },
      {
        tabId: 'team-access',
        label: 'Team & RBAC',
        subtitle: 'Live admin members, invites & suspensions',
        sectionId: 'users',
      },
      {
        tabId: 'sessions',
        label: 'Active Sessions',
        subtitle: 'Live sign-in devices, MFA & revocation',
        sectionId: 'users',
      },
      {
        tabId: 'packages',
        label: 'Plans & Packages',
        subtitle: 'Live subscription tiers & credit top-ups',
        sectionId: 'users',
      },
    ],
  },
  {
    id: 'ai',
    tabId: 'admin-group-ai',
    label: 'AI & Agent Operations',
    shortLabel: 'AI & Agents',
    kicker: 'Providers, Routing & Fleet',
    summary: 'Provider keys, LLM routing, usage limits, task queue, swarm, memory & compute',
    sectionIds: ['ai', 'agents'],
    childTabs: [
      {
        tabId: 'provider-keys',
        label: 'Provider Keys & Vault',
        subtitle: 'API key health, failover priority & Infisical',
        sectionId: 'ai',
      },
      {
        tabId: 'llm-gateway',
        label: 'Routing & Pricing',
        subtitle: 'LLM routes, margins & Model Matrix',
        sectionId: 'ai',
      },
      {
        tabId: 'usage-limits',
        label: 'Usage Limits & Cost Guard',
        subtitle: 'Token quotas, RPM caps & FinOps runway',
        sectionId: 'ai',
      },
      {
        tabId: 'finops-omnichannel',
        label: 'FinOps & Channels',
        subtitle: 'Cost operations, channels & scheduling',
        sectionId: 'ai',
      },
      {
        tabId: 'task-queue',
        label: 'Task Queue & Cron',
        subtitle: 'Active jobs, DLQ retries & scheduled cron runs',
        sectionId: 'agents',
      },
      {
        tabId: 'agent-swarm',
        label: 'Agent Workers',
        subtitle: 'Swarm load, concurrency & live worker logs',
        sectionId: 'agents',
      },
      {
        tabId: 'external-agents',
        label: 'External Bridge',
        subtitle: 'MCP & IDE external agent bridge',
        sectionId: 'agents',
      },
      {
        tabId: 'memory-graph',
        label: 'Memory & AST Graph',
        subtitle: 'Qdrant vector recall & code AST index',
        sectionId: 'agents',
        badgeNote: 'MCP-linked',
      },
      {
        tabId: 'compute-fleet',
        label: 'Compute Fleet',
        subtitle: 'Kaggle GPU & CDP headless browser pool',
        sectionId: 'agents',
        badgeNote: 'Conditional',
      },
    ],
  },
  {
    id: 'govern',
    tabId: 'admin-group-govern',
    label: 'Security & Governance',
    shortLabel: 'Security',
    kicker: 'Protect & Approve',
    summary: 'Threats & firewall, HITL approvals, tool access policy & audit trail',
    sectionIds: ['security'],
    childTabs: [
      {
        tabId: 'security',
        label: 'Threats & Firewall',
        subtitle: 'Security events, severity & blocked IPs',
        sectionId: 'security',
      },
      {
        tabId: 'hitl-policies',
        label: 'Approvals & Policies',
        subtitle: 'HITL safety gates & guardrails',
        sectionId: 'security',
      },
      {
        tabId: 'tool-access',
        label: 'Tool Access Policy',
        subtitle: 'Per-scope tool grants & capability metadata',
        sectionId: 'security',
      },
      {
        tabId: 'agent-rules',
        label: 'Agent Rules',
        subtitle: 'rules.yml & AGENTS.md update proposals',
        sectionId: 'security',
      },
      {
        tabId: 'system-audit',
        label: 'Audit & Tower Radar',
        subtitle: 'Admin audit trail, federation & Tower Audit',
        sectionId: 'security',
      },
    ],
  },
  {
    id: 'delivery',
    tabId: 'admin-group-delivery',
    label: 'Platform & Delivery',
    shortLabel: 'Delivery',
    kicker: 'Ship & Configure',
    summary: 'GitHub CI/CD, release gate, database schema, backups, settings & integrations',
    sectionIds: ['deploy', 'settings'],
    childTabs: [
      {
        tabId: 'github-pipeline',
        label: 'GitHub CI/CD',
        subtitle: 'Workflow runs, errors & open PRs',
        sectionId: 'deploy',
      },
      {
        tabId: 'release-gate',
        label: 'Release Gate',
        subtitle: 'Go / No-Go checks & deploy readiness',
        sectionId: 'deploy',
      },
      {
        tabId: 'schema-parity',
        label: 'Database Schema',
        subtitle: 'Table parity, column drift & RLS audit',
        sectionId: 'deploy',
      },
      {
        tabId: 'backups',
        label: 'Database Backups',
        subtitle: 'Encrypted nightly pg_dump snapshots',
        sectionId: 'deploy',
      },
      {
        tabId: 'platform-settings',
        label: 'Platform Settings',
        subtitle: 'Maintenance lock, signups & feature flags',
        sectionId: 'settings',
      },
      {
        tabId: 'integrations',
        label: 'Integrations & Accounts',
        subtitle: 'Multi-account registry, permissions & unified search',
        sectionId: 'settings',
      },
      {
        tabId: 'ops-config',
        label: 'Ops Config',
        subtitle: 'Timeouts & TTLs, API key vault, web-learning policy & AI routing',
        sectionId: 'settings',
      },
    ],
  },
] as const;

/** বাংলা মন্তব্য: রুট না বদলে কাজের ধরন অনুযায়ী প্রতিটি গ্রুপের একক নেভিগেশন শ্রেণিবিন্যাস। */
export interface AdminUseCaseGroup {
  id: string;
  label: string;
  tabIds: readonly string[];
}

export const ADMIN_USE_CASE_GROUPS: Record<AdminPrimaryGroupId, readonly AdminUseCaseGroup[]> = {
  monitor: [
    {
      id: 'health',
      label: 'Service health & topology',
      tabIds: ['health-monitor', 'mcp-tower', 'architecture-map'],
    },
    { id: 'incidents', label: 'Incidents & alerts', tabIds: ['incidents', 'alerts'] },
    { id: 'logs', label: 'Logs', tabIds: ['admin-logs'] },
  ],
  users: [
    { id: 'overview', label: 'Business overview', tabIds: ['business-overview'] },
    { id: 'accounts', label: 'Customer accounts', tabIds: ['customers'] },
    { id: 'plans', label: 'Plans & packages', tabIds: ['packages'] },
    { id: 'access', label: 'Team access & sessions', tabIds: ['team-access', 'sessions'] },
  ],
  ai: [
    { id: 'providers', label: 'Providers & routing', tabIds: ['provider-keys', 'llm-gateway'] },
    { id: 'usage', label: 'Usage & cost', tabIds: ['usage-limits', 'finops-omnichannel'] },
    {
      id: 'workers',
      label: 'Agents & tasks',
      tabIds: ['task-queue', 'agent-swarm', 'external-agents'],
    },
    { id: 'resources', label: 'Memory & compute', tabIds: ['memory-graph', 'compute-fleet'] },
  ],
  govern: [
    {
      id: 'security',
      label: 'Security & approvals',
      tabIds: ['security', 'hitl-policies', 'tool-access', 'agent-rules', 'system-audit'],
    },
  ],
  delivery: [
    { id: 'release', label: 'Delivery & releases', tabIds: ['github-pipeline', 'release-gate'] },
    { id: 'data', label: 'Database & backups', tabIds: ['schema-parity', 'backups'] },
    {
      id: 'configuration',
      label: 'Platform configuration',
      tabIds: ['platform-settings', 'integrations', 'ops-config'],
    },
  ],
};

export function getAdminUseCaseGroups(group: AdminPrimaryGroup) {
  return ADMIN_USE_CASE_GROUPS[group.id].map((category) => ({
    ...category,
    children: category.tabIds.flatMap((tabId) => {
      const child = group.childTabs.find((item) => item.tabId === tabId);
      return child ? [child] : [];
    }),
  }));
}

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
  tabs: AdminSubTab[];
}

export const ADMIN_SECTIONS: readonly AdminSection[] = [
  {
    id: 'overview',
    label: 'Overview',
    description: 'Everything at a glance — red means it needs you.',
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
    tabs: [
      {
        id: 'health-monitor',
        label: 'Service Health',
        dataListLabel: 'Live service probes, latency & CPU/RAM list',
      },
      {
        id: 'mcp-tower',
        label: 'MCP Tower',
        dataListLabel: 'Tower nodes, MCP tools, model registry & tenant quotas',
        subViews: [
          { id: 'mesh', label: 'Service Mesh' },
          { id: 'tools', label: 'MCP Tools' },
          { id: 'models', label: 'Model Registry' },
          { id: 'tenants', label: 'Tenants & Quotas' },
        ],
      },
      {
        id: 'architecture-map',
        label: 'Topology',
        dataListLabel: 'Service dependency & integration graph',
      },
      {
        id: 'incidents',
        label: 'Incidents',
        dataListLabel:
          'Incident lifecycle (Open, Acknowledged, Mitigated, Resolved) & severity tracking',
      },
      {
        id: 'alerts',
        label: 'Alerts',
        dataListLabel: 'Alert channels & open alert events',
      },
    ],
  },
  {
    id: 'logs',
    label: 'Logs',
    description: 'One timeline of logs from every provider and service.',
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
    tabs: [
      {
        id: 'business-overview',
        label: 'Business Overview',
        dataListLabel: 'Customer totals, package catalog and recorded MRR overview',
      },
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
    tabs: [
      {
        id: 'provider-keys',
        label: 'Provider Keys',
        dataListLabel: 'API keys, failover priority, vault latency & community pool',
        subViews: [
          { id: 'providers', label: 'Provider Keys' },
          { id: 'infisical', label: 'Infisical Vault' },
          { id: 'community', label: 'Community Pool' },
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
      {
        id: 'finops-omnichannel',
        label: 'FinOps & Channels',
        dataListLabel: 'Cost operations, channels & scheduling',
      },
    ],
  },
  {
    id: 'agents',
    label: 'Agents & Queue',
    description: 'Background jobs, failed tasks and agent workers.',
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
        id: 'tool-access',
        label: 'Tool Access Policy',
        dataListLabel: 'Dynamic per-scope tool grants & capability metadata (SSOT)',
      },
      {
        id: 'agent-rules',
        label: 'Agent Rules & AGENTS.md',
        dataListLabel: 'rules.yml / AGENTS.md update proposal queue (Supabase)',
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
    tabs: [
      {
        id: 'platform-settings',
        label: 'Platform Settings',
        dataListLabel: 'Integrations, governance lock & feature flags',
      },
      {
        id: 'integrations',
        label: 'Integrations & Accounts',
        dataListLabel: 'Platform accounts, permission tiers, token health & unified search',
      },
      {
        id: 'ops-config',
        label: 'Ops Config',
        dataListLabel: 'Operational configs, API key vault, web-learning policy & AI routing',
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
 * Tabs that still exist for old deep links or group hub routes. They map cleanly to the
 * canonical section for backward-compatible highlighting and breadcrumb lookup.
 */
const LEGACY_TAB_SECTION: Record<string, AdminSectionId> = {
  'compute-fleet': 'agents',
  'memory-graph': 'agents',
  'admin-group-monitor': 'services',
  'admin-group-users': 'users',
  'admin-group-ai': 'ai',
  'admin-group-govern': 'security',
  'admin-group-delivery': 'deploy',
};

const TAB_TO_SECTION = new Map<string, AdminSectionId>();
for (const section of ADMIN_SECTIONS) {
  for (const tab of section.tabs) TAB_TO_SECTION.set(tab.id, section.id);
}

const TAB_TO_PRIMARY_GROUP = new Map<string, AdminPrimaryGroup>();
for (const group of ADMIN_PRIMARY_GROUPS) {
  TAB_TO_PRIMARY_GROUP.set(group.tabId, group);
  for (const child of group.childTabs) {
    TAB_TO_PRIMARY_GROUP.set(child.tabId, group);
  }
}

export function findAdminPrimaryGroup(tabId: string | null | undefined): AdminPrimaryGroup | null {
  if (!tabId) return null;
  return TAB_TO_PRIMARY_GROUP.get(tabId) ?? null;
}

export function isAdminGroupHubTab(
  tabId: string | null | undefined
): tabId is AdminPrimaryGroupTabId {
  return (
    tabId === 'admin-group-monitor' ||
    tabId === 'admin-group-users' ||
    tabId === 'admin-group-ai' ||
    tabId === 'admin-group-govern' ||
    tabId === 'admin-group-delivery'
  );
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
