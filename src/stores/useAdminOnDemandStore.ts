import { create } from 'zustand';
import { adminTeamService, type TeamMember, type TeamSummary } from '../services/adminTeamService';
import { adminSessionService, type AdminSessionsState } from '../services/adminSessionService';
import { creditPackageService, type CreditPackage } from '../services/creditPackageService';
import { adminBackupService, type BackupState } from '../services/adminBackupService';
import { adminAlertService, type AlertsState } from '../services/adminAlertService';
import { logger } from '../utils/logger';
import { logSettledRejections } from '../utils/settledDiagnostics';

/**
 * বাংলা মন্তব্য: $0 ফ্রি-টিয়ার API বাজেট সুরক্ষিত রেখে অন-ডিমান্ড ও SWR (৩ মিনিট TTL) ক্যাশ।
 * Team, Sessions, Packages, Backups ও Alerts-এর আসল লাইভ ডেটা কেবল সংশ্লিষ্ট গ্রুপ হাব
 * বা ড্রয়ার খুললেই লোড হয় — Level 0 ওভারভিউতে প্রতি ৬০ সেকেন্ডে বাড়তি ফ্যান-আউট তৈরি হয় না।
 */

export type OnDemandDomain = 'team' | 'sessions' | 'packages' | 'backups' | 'alerts';

export interface DomainFetchMeta {
  loading: boolean;
  fetchedAt: number | null;
  error: string | null;
}

const DEFAULT_META: DomainFetchMeta = { loading: false, fetchedAt: null, error: null };
const SWR_TTL_MS = 180_000; // 3 minutes stale-while-revalidate window

interface AdminOnDemandState {
  team: { members: TeamMember[]; summary: TeamSummary } | null;
  sessions: AdminSessionsState | null;
  packages: CreditPackage[] | null;
  backups: BackupState | null;
  alerts: AlertsState | null;
  meta: Record<OnDemandDomain, DomainFetchMeta>;

  ensureDomain: (domain: OnDemandDomain, options?: { force?: boolean }) => Promise<void>;
  ensureGroupDomains: (
    domains: readonly OnDemandDomain[],
    options?: { force?: boolean }
  ) => Promise<void>;
}

const inFlight = new Set<OnDemandDomain>();

export const useAdminOnDemandStore = create<AdminOnDemandState>((set, get) => ({
  team: null,
  sessions: null,
  packages: null,
  backups: null,
  alerts: null,
  meta: {
    team: { ...DEFAULT_META },
    sessions: { ...DEFAULT_META },
    packages: { ...DEFAULT_META },
    backups: { ...DEFAULT_META },
    alerts: { ...DEFAULT_META },
  },

  ensureDomain: async (domain, options) => {
    const state = get();
    const m = state.meta[domain];
    const now = Date.now();
    if (!options?.force && m.fetchedAt && now - m.fetchedAt < SWR_TTL_MS) {
      return;
    }
    if (inFlight.has(domain)) return;
    inFlight.add(domain);

    set((s) => ({
      meta: {
        ...s.meta,
        [domain]: { ...s.meta[domain], loading: true, error: null },
      },
    }));

    try {
      if (domain === 'team') {
        const res = await adminTeamService.list();
        set((s) => ({
          team: res,
          meta: { ...s.meta, team: { loading: false, fetchedAt: Date.now(), error: null } },
        }));
      } else if (domain === 'sessions') {
        const res = await adminSessionService.getState();
        set((s) => ({
          sessions: res,
          meta: { ...s.meta, sessions: { loading: false, fetchedAt: Date.now(), error: null } },
        }));
      } else if (domain === 'packages') {
        const res = await creditPackageService.listAll();
        set((s) => ({
          packages: res,
          meta: { ...s.meta, packages: { loading: false, fetchedAt: Date.now(), error: null } },
        }));
      } else if (domain === 'backups') {
        const res = await adminBackupService.getState();
        set((s) => ({
          backups: res,
          meta: { ...s.meta, backups: { loading: false, fetchedAt: Date.now(), error: null } },
        }));
      } else if (domain === 'alerts') {
        const res = await adminAlertService.getState();
        set((s) => ({
          alerts: res,
          meta: { ...s.meta, alerts: { loading: false, fetchedAt: Date.now(), error: null } },
        }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Failed to load ${domain}`;
      logger.debug(`useAdminOnDemandStore: ${domain} unavailable`, err);
      set((s) => ({
        meta: { ...s.meta, [domain]: { loading: false, fetchedAt: s.meta[domain].fetchedAt, error: msg } },
      }));
    } finally {
      inFlight.delete(domain);
    }
  },

  ensureGroupDomains: async (domains, options) => {
    const { ensureDomain } = get();
    const settled = await Promise.allSettled(domains.map((d) => ensureDomain(d, options)));
    logSettledRejections('useAdminOnDemandStore.ensureGroupDomains', settled);
  },
}));
