// বাংলা মন্তব্য: জরুরি মেইনটেন্যান্স অ্যাকশন (Restart Node / Drain Traffic) চালানোর আগে বাধ্যতামূলক কনফার্মেশন ডায়ালগ।

import React, { useRef, useState } from 'react';
import { AlertTriangle, Loader2, PauseCircle, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { useDialogFocusTrap } from '../../../hooks/useDialogFocusTrap';
import { normalizeOverlayHealth } from './NodeStatusIconOverlay';

export type EmergencyMaintenanceAction = 'restart' | 'drain';

export interface NodeMaintenanceTarget {
  id: string;
  topologyNodeId?: string;
  title: string;
  subtitle?: string;
  status: string;
  statusText?: string;
  blastRadius?: string;
  entityType?: string;
  serviceId?: string;
}

interface NodeMaintenanceConfirmModalProps {
  pending: {
    node: NodeMaintenanceTarget;
    action: EmergencyMaintenanceAction;
  } | null;
  onCancel: () => void;
  onConfirm: (params: {
    node: NodeMaintenanceTarget;
    action: EmergencyMaintenanceAction;
    reason: string;
  }) => Promise<void>;
}

const ACTION_COPY: Record<
  EmergencyMaintenanceAction,
  {
    title: string;
    buttonLabel: string;
    defaultReason: string;
    riskLabel: string;
    impact: string;
    accentBorder: string;
    accentBg: string;
    accentText: string;
    buttonCls: string;
  }
> = {
  restart: {
    title: 'Confirm Emergency Node Restart',
    buttonLabel: 'Confirm Restart Node',
    defaultReason: 'Emergency maintenance restart initiated from topology node overlay',
    riskLabel: 'HIGH RISK · SERVICE RESTART',
    impact:
      'Queues an audited restart request via the control plane (and triggers service reboot when directly managed). Active in-flight requests on this node may briefly interrupt.',
    accentBorder: 'border-red-500/50',
    accentBg: 'bg-red-500/10',
    accentText: 'text-red-300',
    buttonCls: 'bg-red-600 hover:bg-red-500 text-white',
  },
  drain: {
    title: 'Confirm Traffic Drain & Maintenance Mode',
    buttonLabel: 'Confirm Drain Traffic',
    defaultReason: 'Emergency traffic drain & maintenance isolation from topology node overlay',
    riskLabel: 'EMERGENCY MAINTENANCE · TRAFFIC DRAIN',
    impact:
      'Marks this node in maintenance mode via the control plane to drain new traffic routing and pause alert paging escalations while engineers investigate.',
    accentBorder: 'border-amber-500/50',
    accentBg: 'bg-amber-500/10',
    accentText: 'text-amber-300',
    buttonCls: 'bg-amber-600 hover:bg-amber-500 text-white',
  },
};

export const NodeMaintenanceConfirmModal: React.FC<NodeMaintenanceConfirmModalProps> = ({
  pending,
  onCancel,
  onConfirm,
}) => {
  const pendingKey = pending ? `${pending.action}:${pending.node.id}` : '';
  const [lastKey, setLastKey] = useState(pendingKey);
  const [reason, setReason] = useState(() =>
    pending ? ACTION_COPY[pending.action].defaultReason : ''
  );
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // #512 P1-37 (phase 2): আগের hand-rolled window-Escape listener-এর বদলে
  // shared hook — Tab containment + close-এ focus restore এখন এই dialog-ও পায়;
  // pending (busy) অবস্থায় Escape বন্ধ থাকে (hook-এর onEscape undefined = ignore)।
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useDialogFocusTrap<HTMLFormElement>({
    active: pending !== null,
    onEscape: busy ? undefined : onCancel,
    initialFocusRef: cancelRef,
  });

  if (pendingKey !== lastKey) {
    setLastKey(pendingKey);
    setReason(pending ? ACTION_COPY[pending.action].defaultReason : '');
    setBusy(false);
    setErrorMsg(null);
  }

  if (!pending) return null;

  const { node, action } = pending;
  const copy = ACTION_COPY[action];
  const health = normalizeOverlayHealth(node.status);
  const trimmedReason = reason.trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedReason || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await onConfirm({ node, action, reason: trimmedReason });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to execute emergency maintenance action.'
      );
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="node-maintenance-confirm-backdrop"
      role="presentation"
      onClick={() => {
        if (!busy) onCancel();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4"
    >
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="node-maintenance-confirm-title"
        data-testid="node-maintenance-confirm-modal"
        data-maintenance-action={action}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleSubmit(e)}
        className={`w-full max-w-lg rounded-xl border ${copy.accentBorder} bg-[#0b1222] text-slate-100 shadow-2xl overflow-hidden`}
      >
        {/* Dialog Header */}
        <div className="flex items-start justify-between gap-3 px-4 py-3.5 border-b border-slate-800 bg-[#080e1c]">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className={`p-2 rounded-lg border ${copy.accentBorder} ${copy.accentBg} shrink-0`}>
              {action === 'restart' ? (
                <RotateCcw className="w-4 h-4 text-red-400" />
              ) : (
                <PauseCircle className="w-4 h-4 text-amber-400" />
              )}
            </div>
            <div className="min-w-0">
              <div
                className={`text-[10px] font-mono font-bold tracking-wider uppercase ${copy.accentText}`}
              >
                {copy.riskLabel}
              </div>
              <h2
                id="node-maintenance-confirm-title"
                className="mt-0.5 text-sm font-bold text-white"
              >
                {copy.title}
              </h2>
            </div>
          </div>
          <button
            type="button"
            data-testid="cancel-maintenance-x-btn"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close confirmation dialog"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5 text-xs">
          {/* Target Node Summary */}
          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-slate-100 text-sm">{node.title}</span>
              <span className="font-mono text-[11px] text-slate-400 uppercase">
                {node.statusText || health}
              </span>
            </div>
            {node.subtitle && (
              <div className="font-mono text-[11px] text-slate-400">{node.subtitle}</div>
            )}
            {node.blastRadius && (
              <div className="pt-1 flex items-center gap-1.5 text-[11px] text-amber-300">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>Blast Radius: {node.blastRadius}</span>
              </div>
            )}
          </div>

          {/* Explicit Impact Statement */}
          <div
            className={`rounded-lg border ${copy.accentBorder} ${copy.accentBg} p-3 flex items-start gap-2`}
          >
            <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${copy.accentText}`} />
            <p className="text-slate-200 leading-relaxed">{copy.impact}</p>
          </div>

          {/* Audit Reason Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="maintenance-audit-reason"
              className="block text-[11px] font-mono uppercase tracking-wider text-slate-400"
            >
              Operator Audit Reason (Required)
            </label>
            <textarea
              id="maintenance-audit-reason"
              data-testid="maintenance-reason-input"
              rows={2}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={busy}
              placeholder="Explain why this emergency maintenance action is required…"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>

          {errorMsg && (
            <div
              data-testid="maintenance-error-banner"
              className="rounded-lg border border-red-500/50 bg-red-500/15 px-3 py-2 text-red-200"
            >
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer Buttons */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-800 bg-[#080e1c]">
          <button
            ref={cancelRef}
            type="button"
            data-testid="cancel-maintenance-btn"
            disabled={busy}
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="confirm-maintenance-execute-btn"
            disabled={busy || !trimmedReason}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors ${copy.buttonCls}`}
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {busy ? 'Executing…' : copy.buttonLabel}
          </button>
        </div>
      </form>
    </div>
  );
};
