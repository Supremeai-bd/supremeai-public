import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  Lock,
  Play,
  Eye,
  X,
  KeyRound,
  AlertTriangle,
  Smartphone,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { useDialogFocusTrap } from '../../hooks/useDialogFocusTrap';
import { useAuthStore } from '../../stores/useAuthStore';
import { secureRandomToken } from '../../utils/secureRandom';
import {
  controlCenterService,
  getActiveStepUpSession,
  clearStepUpSession,
  subscribeStepUpSession,
} from '../../services/controlCenterService';
import type {
  AdminStepUpMethod,
  AdminStepUpSession,
  ControlPlaneSafetyMode,
  DataProvenance,
} from '../../types/controlCenter';

const PROVENANCE_LABELS: Record<DataProvenance, string> = {
  'live-mcp': 'Live MCP Tower',
  'live-gateway': 'Live Backend Gateway',
  'live-github': 'Live GitHub Main',
  'live-render': 'Live Render Deploy',
  'local-snapshot': 'Resilient Snapshot Fallback',
};

function formatCountdown(expiresAt: string, nowMs: number): string {
  const remainingSec = Math.max(0, Math.floor((Date.parse(expiresAt) - nowMs) / 1000));
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

interface ControlCenterSafetyBarProps {
  provenance?: DataProvenance;
  subtitle?: string;
}

export const ControlCenterSafetyBar: React.FC<ControlCenterSafetyBarProps> = ({
  provenance = 'local-snapshot',
  subtitle,
}) => {
  const safetyMode = useControlCenterStore((s) => s.safetyMode);
  const setSafetyMode = useControlCenterStore((s) => s.setSafetyMode);
  const authUser = useAuthStore((s) => s.authUser);

  const modes: { id: ControlPlaneSafetyMode; label: string }[] = [
    { id: 'read-only', label: 'Read-Only' },
    { id: 'dry-run-hitl', label: 'Dry-Run + Step-Up' },
    { id: 'operator-override', label: 'Fast Override' },
  ];

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-4 border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
        <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
        <span className="font-medium text-slate-900 dark:text-slate-100">
          Source: {PROVENANCE_LABELS[provenance] ?? PROVENANCE_LABELS['local-snapshot']}
        </span>
        {subtitle && (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-slate-500 dark:text-slate-400">{subtitle}</span>
          </>
        )}
      </div>

      <div className="flex items-center gap-2">
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
          Safety Mode:
        </span>
        <div
          role="group"
          aria-label="Control Center safety posture"
          className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
        >
          {modes.map((m) => {
            const active = safetyMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setSafetyMode(m.id, authUser?.email)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? m.id === 'operator-override'
                      ? 'bg-rose-600 text-white'
                      : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

// বাংলা মন্তব্য: আগের ক্লায়েন্ট-সাইড Math.random() ভুয়া টোকেন সম্পূর্ণ বাদ দিয়ে
// সার্ভার-যাচাইকৃত HMAC স্টেপ-আপ টোকেন (TOTP বা Admin Passkey) ব্যবহার করা হচ্ছে।
export const ControlCenterSafetyGateModal: React.FC = () => {
  const safetyMode = useControlCenterStore((s) => s.safetyMode);
  const setSafetyMode = useControlCenterStore((s) => s.setSafetyMode);
  const pendingGate = useControlCenterStore((s) => s.pendingGate);
  const isExecutingGate = useControlCenterStore((s) => s.isExecutingGate);
  const closeGuardedAction = useControlCenterStore((s) => s.closeGuardedAction);
  const executeGuardedAction = useControlCenterStore((s) => s.executeGuardedAction);
  const authUser = useAuthStore((s) => s.authUser);

  const [stepUpSession, setStepUpSession] = useState<AdminStepUpSession | null>(() =>
    getActiveStepUpSession()
  );
  const [verifyMethod, setVerifyMethod] = useState<AdminStepUpMethod>('totp');
  const [verificationCode, setVerificationCode] = useState('');
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [operatorReason, setOperatorReason] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // #512 P1-37 phase 2 — shared focus trap: Escape দিয়ে বন্ধ, Cancel-এ initial focus, Tab containment
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>({
    active: true,
    onEscape: closeGuardedAction,
    initialFocusRef: cancelRef,
  });

  useEffect(() => {
    const unsub = subscribeStepUpSession(() => {
      setStepUpSession(getActiveStepUpSession());
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!stepUpSession) return;
    const timer = window.setInterval(() => {
      const active = getActiveStepUpSession();
      setStepUpSession(active);
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [stepUpSession]);

  useEffect(() => {
    if (pendingGate) {
      setVerificationCode('');
      setVerifyError(null);
      setOperatorReason('');
      setStepUpSession(getActiveStepUpSession());
      setIdempotencyKey(`idem_${Date.now().toString(36)}_${secureRandomToken(6)}`);
    }
  }, [pendingGate]);

  if (!pendingGate) return null;

  const isReadOnly = safetyMode === 'read-only';
  const requiresStepUp = safetyMode === 'dry-run-hitl';
  const hasVerifiedStepUp = Boolean(stepUpSession && getActiveStepUpSession());
  const canExecuteLive =
    !isReadOnly && (!requiresStepUp || (hasVerifiedStepUp && idempotencyKey.trim().length >= 8));

  const handleVerifyStepUp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = verificationCode.trim();
    if (!cleanCode) {
      setVerifyError(
        verifyMethod === 'totp'
          ? 'Enter the 6-digit authenticator code.'
          : 'Enter the configured admin passkey.'
      );
      return;
    }
    setIsVerifying(true);
    setVerifyError(null);
    try {
      const session = await controlCenterService.verifyAdminStepUp(verifyMethod, cleanCode);
      setStepUpSession(session);
      setVerificationCode('');
      setNowMs(Date.now());
    } catch (err: unknown) {
      setVerifyError(err instanceof Error ? err.message : 'Step-up verification failed.');
    } finally {
      setIsVerifying(false);
    }
  };

  return (
    <div
      data-testid="control-center-safety-gate-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
    >
      {/* বাংলা মন্তব্য (#585): স্ক্রিন রিডার ও E2E যেন এটিকে শিরোনামসহ modal dialog হিসেবে চেনে */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="safety-gate-title"
        className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden text-slate-800 dark:text-slate-200"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            {pendingGate.riskLevel === 'critical' ? (
              <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            )}
            <div>
              <h3
                id="safety-gate-title"
                className="text-sm font-semibold text-slate-900 dark:text-white"
              >
                {pendingGate.title}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Risk: {String(pendingGate.riskLevel || 'medium').toUpperCase()} · Posture:{' '}
                {safetyMode}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeGuardedAction}
            aria-label="Close safety gate"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
            {pendingGate.description}
          </p>

          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-all">
            {pendingGate.impactSummary}
          </div>

          {isReadOnly && (
            <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
                <Lock className="w-4 h-4 shrink-0" />
                <span>
                  Read-Only mode blocks live state changes. Run Dry-Run or switch posture.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSafetyMode('dry-run-hitl', authUser?.email)}
                className="px-2.5 py-1 rounded-md border border-amber-400 dark:border-amber-700 font-medium whitespace-nowrap shrink-0 cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-900/40"
              >
                Enable Step-Up Mode
              </button>
            </div>
          )}

          {requiresStepUp && (
            <div className="space-y-3 pt-1">
              {hasVerifiedStepUp && stepUpSession ? (
                <div
                  data-testid="step-up-verified-banner"
                  className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800/70 bg-emerald-50/80 dark:bg-emerald-950/30 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <div>
                      <div className="font-semibold">
                        Step-Up Verified ({stepUpSession.method.toUpperCase()})
                      </div>
                      <div className="text-[11px] opacity-80 font-mono tabular-nums">
                        Held in memory only · expires in{' '}
                        {formatCountdown(stepUpSession.expiresAt, nowMs)}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      clearStepUpSession();
                      setStepUpSession(null);
                    }}
                    className="px-2.5 py-1 rounded-md border border-emerald-400/60 dark:border-emerald-700 text-[11px] font-medium hover:bg-emerald-100 dark:hover:bg-emerald-900/40 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Revoke
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={handleVerifyStepUp}
                  data-testid="step-up-verify-form"
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      Server Step-Up Verification Required
                    </span>
                    <div className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 p-0.5 bg-white dark:bg-slate-900">
                      <button
                        type="button"
                        onClick={() => {
                          setVerifyMethod('totp');
                          setVerifyError(null);
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                          verifyMethod === 'totp'
                            ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <Smartphone className="w-3 h-3" />
                        <span>TOTP</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setVerifyMethod('passkey');
                          setVerifyError(null);
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                          verifyMethod === 'passkey'
                            ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <KeyRound className="w-3 h-3" />
                        <span>Passkey</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      data-testid="step-up-code-input"
                      aria-label={verifyMethod === 'totp' ? 'Authenticator code' : 'Admin passkey'}
                      type={verifyMethod === 'passkey' ? 'password' : 'text'}
                      inputMode={verifyMethod === 'totp' ? 'numeric' : 'text'}
                      autoComplete="one-time-code"
                      value={verificationCode}
                      onChange={(e) => setVerificationCode(e.target.value)}
                      placeholder={
                        verifyMethod === 'totp'
                          ? 'Enter 6-digit authenticator code'
                          : 'Enter configured admin passkey'
                      }
                      className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs focus:outline-none focus:border-cyan-500"
                    />
                    <button
                      type="submit"
                      data-testid="step-up-verify-submit"
                      disabled={isVerifying || !verificationCode.trim()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-cyan-600 hover:bg-slate-800 dark:hover:bg-cyan-500 text-white font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
                    >
                      {isVerifying ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5" />
                      )}
                      <span>{isVerifying ? 'Verifying…' : 'Verify'}</span>
                    </button>
                  </div>

                  {verifyError && (
                    <p
                      role="alert"
                      className="text-[11px] text-rose-600 dark:text-rose-400 font-medium"
                    >
                      {verifyError}
                    </p>
                  )}
                </form>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="safety-gate-reason"
                    className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Operator Reason (Audit Trail)
                  </label>
                  <input
                    id="safety-gate-reason"
                    type="text"
                    value={operatorReason}
                    onChange={(e) => setOperatorReason(e.target.value)}
                    placeholder="Why is this change needed?"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="safety-gate-idempotency"
                    className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Idempotency Key
                  </label>
                  <input
                    id="safety-gate-idempotency"
                    type="text"
                    value={idempotencyKey}
                    onChange={(e) => setIdempotencyKey(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs focus:outline-none focus:border-cyan-500"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/50">
          <button
            type="button"
            disabled={isExecutingGate}
            onClick={() =>
              executeGuardedAction({
                dryRun: true,
                actor: authUser?.email || 'platform-admin',
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Dry-Run Preview</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              ref={cancelRef}
              type="button"
              onClick={closeGuardedAction}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="safety-gate-execute-live"
              disabled={!canExecuteLive || isExecutingGate}
              onClick={() =>
                executeGuardedAction({
                  dryRun: false,
                  stepUpToken: stepUpSession?.token,
                  operatorReason: operatorReason.trim() || undefined,
                  idempotencyKey: idempotencyKey.trim() || `idem_${Date.now()}`,
                  actor: authUser?.email || 'platform-admin',
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{isExecutingGate ? 'Executing...' : 'Execute Live'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
