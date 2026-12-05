import { apiClient } from './apiClient';

/**
 * বাংলা মন্তব্য: Ops Config (Phase 3)-এর থিন ক্লায়েন্ট — `/api/admin/*` edge relay হয়ে প্রাইভেট
 * গেটওয়ের SSOT endpoint-এ যায় (operational configs, API key vault, web-learning policy, AI routing)।
 * চারটি অংশ আলাদাভাবে লোড হয় — একটি endpoint ব্যর্থ হলে বাকিগুলো দেখা যায়, ত্রুটি সেকশনেই দেখায়।
 * কোনো ব্যবসায়িক লজিক নেই; যাচাই (টাইপ, ঋণাত্মক, অজানা key) সার্ভার করে।
 */
export type OpsConfigCategories = Record<string, Record<string, number>>;
export interface OpsVaultSlot {
  status: 'present' | 'missing' | string;
  source: string;
}
export interface OpsWebPolicy {
  allow: string[];
  block: string[];
  strict: boolean;
}
export interface OpsRoutingEntry {
  task: string;
  provider: string;
  model: string;
  fallback: string[];
}
export type OpsSection<T> = { ok: true; data: T } | { ok: false; error: unknown };
export interface OpsConfigSnapshot {
  configs: OpsSection<OpsConfigCategories>;
  vault: OpsSection<Record<string, OpsVaultSlot>>;
  webPolicy: OpsSection<OpsWebPolicy>;
  routing: OpsSection<OpsRoutingEntry[]>;
}

const BASE = '/api/admin';
const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((v) => String(v)) : [];
const asObject = <T>(value: unknown): Record<string, T> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, T>) : {};

async function section<T>(path: string, pick: (body: Record<string, unknown>) => T) {
  try {
    const body = await apiClient.get<Record<string, unknown>>(`${BASE}${path}`);
    return { ok: true, data: pick(asObject(body)) } as OpsSection<T>;
  } catch (error) {
    return { ok: false, error } as OpsSection<T>;
  }
}

export const adminOpsConfigService = {
  async getSnapshot(): Promise<OpsConfigSnapshot> {
    const [configs, vault, webPolicy, routing] = await Promise.all([
      section('/operational-configs', (b) => asObject<Record<string, number>>(b.configs)),
      section('/api-key-vault/status', (b) => asObject<OpsVaultSlot>(b.status)),
      section<OpsWebPolicy>('/web-learning-policy', (b) => ({
        allow: asStrings(b.allow),
        block: asStrings(b.block),
        strict: b.strict !== false,
      })),
      section('/ai-routing', (b) =>
        (Array.isArray(b.routing) ? b.routing : []).map((raw) => {
          const r = asObject<unknown>(raw);
          return {
            task: String(r.task ?? '—'),
            provider: String(r.provider ?? '—'),
            model: String(r.model ?? '—'),
            fallback: asStrings(r.fallback),
          };
        })
      ),
    ]);
    return { configs, vault, webPolicy, routing };
  },
  /** সার্ভার key-এর টাইপে রূপান্তর করে কার্যকর মান ফেরত দেয় (422 = অবৈধ মান)। */
  async setConfig(category: string, key: string, value: number): Promise<number> {
    const res = await apiClient.post<{ value?: unknown }>(`${BASE}/operational-configs/set`, {
      category,
      key,
      value,
    });
    return typeof res.value === 'number' ? res.value : value;
  },
};
