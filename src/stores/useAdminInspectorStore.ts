import { create } from 'zustand';
import type { DataSourceKind } from '../components/common/DataSourceBadge';

/**
 * বাংলা মন্তব্য: সর্বজনীন Topology-স্টাইল স্লাইড-আউট ইনস্পেক্টর ড্রয়ারের গ্লোবাল স্টেট।
 * যেকোনো গ্রুপ হাব চার্ট, ডেটা টেবিল রো, অ্যাটেনশন স্ট্রিপ বা Ctrl+K কমান্ড প্যালেট থেকে
 * এক ক্লিকেই ডানপাশের ডিটেইলস ও অ্যাকশন ড্রয়ার খোলা যায়।
 */

export type AdminTimeRange = '24h' | '7d' | '30d';

export type AdminInspectorEntityType =
  | 'service'
  | 'mcp-node'
  | 'mcp-model'
  | 'alert'
  | 'log'
  | 'customer'
  | 'team-member'
  | 'session'
  | 'package'
  | 'provider-key'
  | 'llm-route'
  | 'queue-job'
  | 'worker'
  | 'security-event'
  | 'hitl'
  | 'deployment'
  | 'schema-table'
  | 'backup'
  | 'setting'
  | 'issue';

export type AdminInspectorTone = 'ok' | 'warning' | 'critical' | 'unknown';

export interface AdminInspectorMetric {
  label: string;
  value: string;
  tone?: AdminInspectorTone;
}

export interface AdminInspectorEntity {
  entityType: AdminInspectorEntityType;
  id: string;
  title: string;
  subtitle?: string;
  status: AdminInspectorTone;
  statusLabel: string;
  latencyLabel?: string;
  sourceTab?: string;
  sourceKind?: DataSourceKind;
  sourceReason?: string;
  sourceAgeMs?: number | null;
  summary?: string;
  blastRadius?: string;
  metrics?: AdminInspectorMetric[];
  sparkline?: number[];
  logs?: string[];
  /** Raw typed record used by live action handlers inside the drawer */
  payload?: Record<string, unknown>;
}

interface AdminInspectorState {
  entity: AdminInspectorEntity | null;
  timeRange: AdminTimeRange;
  openInspector: (entity: AdminInspectorEntity) => void;
  closeInspector: () => void;
  setTimeRange: (range: AdminTimeRange) => void;
}

export const useAdminInspectorStore = create<AdminInspectorState>((set) => ({
  entity: null,
  timeRange: '24h',
  openInspector: (entity) => set({ entity }),
  closeInspector: () => set({ entity: null }),
  setTimeRange: (timeRange) => set({ timeRange }),
}));
