/**
 * DeviceBridgePairingCard — OA-007 Android bridge pairing UI (Universal Inbox)।
 *
 * বাংলা মন্তব্য: সৎ ধাপে ধাপে — (১) Android app-এ bridge available কিনা,
 * (২) "Pair this device" → server 6-digit code দেয়, (৩) ইউজার code confirm
 * করলে তবেই device active, (৪) Settings → Notification access আলাদা করে
 * ইউজারকেই খুলতে হয়। bridge নেই এমন প্ল্যাটফর্মে ভান করা connected state
 * নয় — সৎ কারণ দেখায়।
 */

import { useCallback, useEffect, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  Link2,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  confirmDevicePairing,
  getDeviceBridgeState,
  openDeviceBridgeNotificationAccessSettings,
  requestDeviceBridgeNotificationPermission,
  requestDevicePairing,
  setDeviceBridgePaused,
  type DeviceBridgeState,
} from '../../services/deviceBridgeClient';
import { useAuthStore } from '../../stores/useAuthStore';

export function DeviceBridgePairingCard() {
  const authUser = useAuthStore((s) => s.authUser);
  const isGuestSession = !authUser || authUser.id === 'guest' || authUser.role === 'guest';
  const [state, setState] = useState<DeviceBridgeState>(() => getDeviceBridgeState());
  const [pairingCode, setPairingCode] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setState(getDeviceBridgeState());
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handlePair = async () => {
    // বাংলা মন্তব্য (#4 guest-token identity trap): রিয়েল লগইন ছাড়া গেস্ট সেশনে পেয়ারিং ব্লক করা হচ্ছে
    if (isGuestSession) {
      setError('Sign in with your SupremeAI account before pairing this Android device.');
      return;
    }
    setBusy(true);
    setError(null);
    // বাংলা: pairing-এর সাথে reply-notification permission-ও চাওয়া হয় (API 33+)।
    requestDeviceBridgeNotificationPermission();
    try {
      const result = await requestDevicePairing();
      setPairingCode(result.pairingCode);
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Device pairing failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await confirmDevicePairing(confirmCode);
      setPairingCode('');
      setConfirmCode('');
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pairing confirmation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePaused = () => {
    setState(setDeviceBridgePaused(!state.paused));
  };

  if (!state.supported) {
    return (
      <div
        data-testid="device-bridge-unsupported"
        className="mx-auto max-w-md rounded-xl border border-slate-300/50 dark:border-white/10 bg-white/30 dark:bg-slate-900/30 p-3 text-left space-y-1"
      >
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
          <SmartphoneBridgeIcon /> Android Notification Bridge
        </p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
          This browser/device has no Android bridge. WhatsApp, Messenger &amp; Instagram sync needs
          the SupremeAI Android app with Notification access granted — no cloud scraping.
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="device-bridge-pairing-card"
      className="mx-auto max-w-md rounded-xl border border-slate-300/50 dark:border-white/10 bg-white/30 dark:bg-slate-900/30 p-3 text-left space-y-2"
    >
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
          <SmartphoneBridgeIcon /> Android Notification Bridge
        </p>
        <button
          type="button"
          onClick={refresh}
          disabled={busy}
          className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-50"
          aria-label="Refresh bridge state"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      </div>

      <ul className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
        <li className="flex items-center gap-1.5">
          {state.active ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          ) : (
            <Link2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          )}
          {state.active
            ? `Paired device active${state.deviceId ? ` (${state.deviceId})` : ''}`
            : state.paired
              ? 'Device registered — waiting for your pairing confirmation'
              : 'Not paired yet'}
        </li>
        <li className="flex items-center gap-1.5">
          <BellRing className="w-3.5 h-3.5 shrink-0 text-slate-400" />
          {state.listenerBound
            ? 'Notification access granted'
            : 'Notification access NOT granted yet'}
          <span className="text-slate-400">· {state.queuedEvents} queued event(s)</span>
        </li>
      </ul>

      {pairingCode && (
        <div
          data-testid="device-bridge-pairing-code"
          className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-2 space-y-1"
        >
          <p className="text-[11px] text-slate-600 dark:text-slate-300">
            Server pairing code — confirm it below to activate this device:
          </p>
          <p className="text-lg font-bold tracking-[0.3em] text-center text-slate-800 dark:text-slate-100">
            {pairingCode}
          </p>
        </div>
      )}

      {error && (
        <p data-testid="device-bridge-error" className="text-[11px] text-red-500 leading-relaxed">
          {error}
        </p>
      )}

      {!state.active && (
        <div className="flex gap-2">
          <input
            data-testid="device-bridge-confirm-input"
            value={confirmCode}
            onChange={(e) => setConfirmCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="6-digit code"
            inputMode="numeric"
            maxLength={6}
            className="flex-1 min-w-0 rounded-lg border border-slate-300/60 dark:border-white/15 bg-white/40 dark:bg-slate-900/40 px-2 py-1.5 text-xs text-slate-800 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={busy || confirmCode.length !== 6}
            className="rounded-lg border border-slate-300/60 dark:border-white/15 bg-white/40 dark:bg-slate-900/40 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50"
          >
            Confirm
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {!state.active && (
          <button
            type="button"
            onClick={() => void handlePair()}
            disabled={busy}
            className="rounded-lg border border-slate-300/60 dark:border-white/15 bg-white/40 dark:bg-slate-900/40 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50"
          >
            {busy ? 'Working…' : 'Pair this device'}
          </button>
        )}
        {!state.listenerBound && (
          <button
            type="button"
            onClick={() => openDeviceBridgeNotificationAccessSettings()}
            className="rounded-lg border border-slate-300/60 dark:border-white/15 bg-white/40 dark:bg-slate-900/40 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1"
          >
            <ShieldCheck className="w-3.5 h-3.5" /> Open Notification access
          </button>
        )}
        <button
          type="button"
          onClick={handleTogglePaused}
          className="rounded-lg border border-slate-300/60 dark:border-white/15 bg-white/40 dark:bg-slate-900/40 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1"
        >
          {state.paused ? (
            <>
              <PlayCircle className="w-3.5 h-3.5" /> Resume capture
            </>
          ) : (
            <>
              <PauseCircle className="w-3.5 h-3.5" /> Pause capture
            </>
          )}
        </button>
      </div>
    </div>
  );
}

function SmartphoneBridgeIcon() {
  return <Link2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
}
