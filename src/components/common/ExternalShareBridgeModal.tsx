import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Brain, MessageSquare, Share2, Sparkles, X } from 'lucide-react';
import { memorySourceFor } from '../../constants/memorySources';
import { userMemoryService } from '../../services/userMemoryService';
import { toast } from '../../stores/useToastStore';
import { useDialogFocusTrap } from '../../hooks/useDialogFocusTrap';
import {
  buildMemoryItemsFromSharedText,
  detectSharedPayloadSource,
} from '../../utils/inboxMemoryExtractor';

export interface IncomingSharePayload {
  title?: string;
  text: string;
  url?: string;
  action?: string;
}

declare global {
  interface Window {
    __SUPREMEAI_PENDING_SHARE__?: IncomingSharePayload | null;
  }
}

interface ExternalShareBridgeModalProps {
  isGuest: boolean;
  onSendToChat: (promptText: string) => void;
  onSelectTab: (tab: string) => void;
}

function readShareQueryFromUrl(): IncomingSharePayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const url = new URL(window.location.href);
    const sharedText = (url.searchParams.get('shared_text') || '').trim();
    const sharedTitle = (url.searchParams.get('shared_title') || '').trim();
    const sharedUrl = (url.searchParams.get('shared_url') || '').trim();
    const combinedText = [sharedText, sharedUrl].filter(Boolean).join('\n').trim();
    if (!combinedText) return null;

    url.searchParams.delete('shared_text');
    url.searchParams.delete('shared_title');
    url.searchParams.delete('shared_url');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);

    return {
      title: sharedTitle || undefined,
      text: combinedText.slice(0, 16000),
      url: sharedUrl || undefined,
      action: 'pwa_share_target',
    };
  } catch {
    return null;
  }
}

export const ExternalShareBridgeModal: React.FC<ExternalShareBridgeModalProps> = ({
  isGuest,
  onSendToChat,
  onSelectTab,
}) => {
  const [payload, setPayload] = useState<IncomingSharePayload | null>(() => {
    if (typeof window !== 'undefined' && window.__SUPREMEAI_PENDING_SHARE__?.text) {
      const pending = window.__SUPREMEAI_PENDING_SHARE__;
      window.__SUPREMEAI_PENDING_SHARE__ = null;
      return pending;
    }
    return readShareQueryFromUrl();
  });
  const [saving, setSaving] = useState(false);

  const consumeEvent = useCallback((ev: Event) => {
    const detail = (ev as CustomEvent<IncomingSharePayload | undefined>).detail;
    if (detail && typeof detail.text === 'string' && detail.text.trim()) {
      if (typeof window !== 'undefined') {
        window.__SUPREMEAI_PENDING_SHARE__ = null;
      }
      setPayload({
        title: detail.title,
        text: detail.text.trim().slice(0, 16000),
        url: detail.url,
        action: detail.action,
      });
    }
  }, []);

  useEffect(() => {
    window.addEventListener('supremeai-external-share', consumeEvent);
    return () => window.removeEventListener('supremeai-external-share', consumeEvent);
  }, [consumeEvent]);

  const detectedSource = useMemo(
    () => (payload ? detectSharedPayloadSource(payload) : 'mobile-share'),
    [payload]
  );

  const memoryItems = useMemo(
    () => (payload ? buildMemoryItemsFromSharedText(payload) : []),
    [payload]
  );

  // #512 P1-37 phase 2 — dialog semantics + shared focus trap: Escape দিয়ে বন্ধ,
  // Close বাটনে initial focus, Tab containment (আগে কোনো role/trap ছিল না)।
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>({
    active: payload !== null,
    onEscape: () => setPayload(null),
    initialFocusRef: closeRef,
  });

  if (!payload) return null;

  const sourceBadge = memorySourceFor(detectedSource);

  const handleAskInChat = () => {
    const formattedPrompt = payload.title ? `${payload.title}\n\n${payload.text}` : payload.text;
    onSelectTab('chat');
    onSendToChat(formattedPrompt);
    setPayload(null);
  };

  const handleSaveToMemory = async () => {
    if (isGuest) {
      toast.info('Sign in required', 'Sign in to save shared insights to AI Memory.');
      return;
    }
    if (!memoryItems.length) return;
    setSaving(true);
    try {
      const res = await userMemoryService.importItems(detectedSource, memoryItems);
      toast.success(
        'Saved to AI Memory',
        `${res.added} memory item(s) imported from ${sourceBadge.label}`
      );
      setPayload(null);
      onSelectTab('ai-memory');
    } catch (err: unknown) {
      toast.error('Could not save to AI Memory', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="external-share-bridge-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="external-share-bridge-title"
        className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Share2 className="w-4 h-4 text-cyan-500 shrink-0" />
            <h2
              id="external-share-bridge-title"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate"
            >
              Shared to SupremeAI Studio
            </h2>
            <span
              data-testid="share-bridge-source-badge"
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${sourceBadge.tone}`}
            >
              {sourceBadge.icon} {sourceBadge.label}
            </span>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={() => setPayload(null)}
            aria-label="Close"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {payload.title && (
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {payload.title}
            </div>
          )}
          <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
            {payload.text}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-violet-500 shrink-0" />
            <span>
              {memoryItems.length} structured item(s) ready for AI Memory or instant chat analysis.
            </span>
          </p>
        </div>

        <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-950/60 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            data-testid="share-bridge-save-memory"
            disabled={saving || memoryItems.length === 0}
            onClick={() => void handleSaveToMemory()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-violet-500/35 bg-violet-500/10 text-violet-700 dark:text-violet-300 hover:bg-violet-500/20 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Brain className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving…' : `Save to AI Memory (${memoryItems.length})`}</span>
          </button>
          <button
            type="button"
            data-testid="share-bridge-open-chat"
            onClick={handleAskInChat}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Ask SupremeAI in Chat</span>
          </button>
        </div>
      </div>
    </div>
  );
};
