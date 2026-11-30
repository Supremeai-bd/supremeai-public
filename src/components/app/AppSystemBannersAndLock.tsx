import React from 'react';
import { Lock, Megaphone, ShieldCheck, UserCheck, X } from 'lucide-react';
import type { CustomerRecord } from '../../types';

// বাংলা মন্তব্য: অ্যাডমিন ইম্পারসনেশন ব্যানার, গ্লোবাল সিস্টেম অ্যানাউন্সমেন্ট ব্যানার এবং মেইনটেন্যান্স লক ওভারলে।

interface AppSystemBannersProps {
  impersonatedCustomer: CustomerRecord | null;
  onExitImpersonation: () => void;
  showAnnouncement: boolean;
  announcementLevel: 'info' | 'warning' | 'critical';
  announcementMessage: string;
  onDismissAnnouncement: (message: string) => void;
}

export const AppSystemBanners: React.FC<AppSystemBannersProps> = ({
  impersonatedCustomer,
  onExitImpersonation,
  showAnnouncement,
  announcementLevel,
  announcementMessage,
  onDismissAnnouncement,
}) => {
  const bannerToneClasses =
    announcementLevel === 'critical'
      ? 'bg-rose-600 text-white border-rose-700'
      : announcementLevel === 'warning'
        ? 'bg-amber-500 text-slate-950 border-amber-600'
        : 'bg-blue-600 text-white border-blue-700';

  return (
    <>
      {impersonatedCustomer && (
        <div className="relative z-30 px-4 py-1.5 bg-purple-600 text-white text-xs flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0 truncate">
            <UserCheck className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              Viewing workspace as <strong>{impersonatedCustomer.name}</strong> (
              {impersonatedCustomer.tier} · {impersonatedCustomer.email})
            </span>
          </div>
          <button
            type="button"
            onClick={onExitImpersonation}
            className="px-2.5 py-0.5 rounded-md bg-white/20 hover:bg-white/30 text-white font-semibold cursor-pointer shrink-0 whitespace-nowrap"
          >
            Exit Impersonation
          </button>
        </div>
      )}

      {showAnnouncement && (
        <div
          className={`relative z-30 px-4 py-1.5 text-xs border-b flex items-center justify-between gap-3 shrink-0 ${bannerToneClasses}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Megaphone className="w-3.5 h-3.5 shrink-0" />
            <span className="font-medium truncate">{announcementMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => onDismissAnnouncement(announcementMessage)}
            aria-label="Dismiss announcement"
            className="p-0.5 rounded hover:bg-black/15 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </>
  );
};

interface AppMaintenanceOverlayProps {
  maintenanceMessage: string;
  canReturnToAdmin: boolean;
  isGuest: boolean;
  onReturnToAdmin: () => void;
  onAuthOrSignOut: () => void;
}

export const AppMaintenanceOverlay: React.FC<AppMaintenanceOverlayProps> = ({
  maintenanceMessage,
  canReturnToAdmin,
  isGuest,
  onReturnToAdmin,
  onAuthOrSignOut,
}) => (
  <div className="absolute inset-0 z-40 bg-slate-950/80 backdrop-blur-xl flex items-center justify-center p-6">
    <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4 shadow-2xl">
      <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-500 flex items-center justify-center mx-auto">
        <Lock className="w-6 h-6" />
      </div>
      <div className="space-y-1.5">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">
          Scheduled Maintenance Active
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          {maintenanceMessage}
        </p>
      </div>
      <div className="flex items-center justify-center gap-2 pt-2">
        {canReturnToAdmin && (
          <button
            type="button"
            onClick={onReturnToAdmin}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Return to Admin Console</span>
          </button>
        )}
        <button
          type="button"
          onClick={onAuthOrSignOut}
          className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          {isGuest ? 'Sign In' : 'Sign Out'}
        </button>
      </div>
    </div>
  </div>
);
