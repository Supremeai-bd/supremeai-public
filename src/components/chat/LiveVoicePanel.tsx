import React, { useEffect, useRef, useState } from 'react';
import { Camera, Mic, MicOff, Monitor, X } from 'lucide-react';
import { LiveSessionStatus, LiveVisionMode, LiveVoiceName } from '../../hooks/useLiveVoiceSession';
import { LiveVoiceAvatarCanvas } from './LiveVoiceAvatarCanvas';
import { useThemeStore } from '../../stores/useThemeStore';
import { useChatStore } from '../../stores/useChatStore';
import { useAvatarExpression } from '../../hooks/useAvatarExpression';
import {
  AvatarPreference,
  loadAvatarPreference,
  resolveAvatarSource,
  VOICE_AVATAR_SYNC_EVENT,
} from '../../utils/hologramAvatar';
import { useI18n } from '../../utils/i18n';

interface LiveVoicePanelProps {
  isOpen: boolean;
  status: LiveSessionStatus;
  voiceName: LiveVoiceName;
  liveModelText: string;
  levelsRef: React.MutableRefObject<{ input: number; output: number }>;
  isMuted?: boolean;
  visionMode?: LiveVisionMode;
  latestVisionDataUrl?: string | null;
  onToggleMute?: () => void;
  onToggleVision?: (mode: 'screen' | 'camera') => void;
  onClose?: () => void;
}

/**
 * বাংলা মন্তব্য: ভয়েস ও জার্ভিসের জন্য সরলীকৃত 3D হলো-অবতার প্যানেল।
 * অপ্রয়োজনীয় Mic Gain ও Voice Pitch স্লাইডার সরিয়ে দেওয়া হয়েছে — ব্রাউজারের অটো-গেইন
 * এবং স্মার্ট ভয়েস কমান্ড থেকেই স্বয়ংক্রিয়ভাবে অডিও নিয়ন্ত্রিত হয়।
 */
export const LiveVoicePanel: React.FC<LiveVoicePanelProps> = ({
  isOpen,
  status,
  voiceName,
  liveModelText,
  levelsRef,
  isMuted = false,
  visionMode = 'off',
  latestVisionDataUrl = null,
  onToggleMute,
  onToggleVision,
  onClose,
}) => {
  const [avatarPref, setAvatarPref] = useState<AvatarPreference>(() => loadAvatarPreference());
  const panelRef = useRef<HTMLElement | null>(null);
  const { t } = useI18n();

  const isStreaming = useChatStore((s) => s.isStreaming);
  const streamingContent = useChatStore((s) => s.streamingContent);
  const latestAssistantContent = useChatStore((s) => {
    const session = s.sessions.find((sess) => sess.id === s.activeSessionId);
    if (!session || session.messages.length === 0) return '';
    for (let i = session.messages.length - 1; i >= 0; i--) {
      if (session.messages[i].role === 'assistant' && session.messages[i].content.trim()) {
        return session.messages[i].content;
      }
    }
    return '';
  });
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';

  const activeAvatarSource = resolveAvatarSource(avatarPref);

  useEffect(() => {
    const handleSync = () => {
      setAvatarPref(loadAvatarPreference());
    };
    window.addEventListener(VOICE_AVATAR_SYNC_EVENT, handleSync);
    return () => window.removeEventListener(VOICE_AVATAR_SYNC_EVENT, handleSync);
  }, []);

  // Stream real-time microphone RMS & voice output amplitude into CSS custom properties
  // directly on the panel node without triggering 60fps React re-renders.
  useEffect(() => {
    if (!isOpen) return;
    let rafId: number | null = null;
    let smoothedMic = 0;
    let smoothedOut = 0;

    const tick = () => {
      if (document.visibilityState === 'hidden') {
        rafId = null;
        return;
      }
      const el = panelRef.current;
      if (el) {
        const rawMic = Math.max(0, Math.min(1, levelsRef.current.input || 0));
        const rawOut = Math.max(0, Math.min(1, levelsRef.current.output || 0));
        smoothedMic += (rawMic - smoothedMic) * (rawMic > smoothedMic ? 0.52 : 0.24);
        smoothedOut += (rawOut - smoothedOut) * (rawOut > smoothedOut ? 0.52 : 0.24);

        el.style.setProperty('--avatar-mic-rms', smoothedMic.toFixed(3));
        el.style.setProperty('--avatar-audio-level', smoothedOut.toFixed(3));

        const isSpeechActive = smoothedMic > 0.03 || smoothedOut > 0.03 || status === 'speaking';
        el.classList.toggle('avatar-speech-active', isSpeechActive);
      }
      rafId = requestAnimationFrame(tick);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && rafId === null) {
        rafId = requestAnimationFrame(tick);
      }
    };

    if (document.visibilityState === 'visible') {
      rafId = requestAnimationFrame(tick);
    }
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [isOpen, levelsRef, status]);

  const { expression, expressionClass, intensity } = useAvatarExpression({
    streamingContent,
    isStreaming,
    voiceText: liveModelText,
    latestAssistantContent,
    isConnecting: status === 'connecting',
  });

  if (!isOpen) return null;

  const statusWhisper =
    status === 'connecting'
      ? t.voiceStatusConnecting
      : status === 'speaking'
        ? `${t.voiceStatusSpeaking} · ${voiceName}`
        : status === 'listening'
          ? t.voiceStatusListening
          : status === 'muted'
            ? t.voiceStatusMuted
            : `${t.voiceStatusReady} · ${voiceName}`;

  return (
    <aside
      ref={panelRef}
      data-testid="live-voice-panel"
      aria-label={t.voiceCompanionLabel}
      data-expression={expression}
      data-theme={isDark ? 'dark' : 'light'}
      // বাংলা মন্তব্য (মোবাইল JARVIS fix, 2026-12-24): আগে একই class-string-এ
      // `fixed` ও `relative` দুটোই ছিল — Tailwind-এ conflict করে `relative` জিতে
      // যাওয়ায় প্যানেল overlay না হয়ে flex-এ বসে চ্যাট কলাম চিপে ধরছিল
      // (সরু bubble, কাটা header/composer, transparent-এর ওপর দিয়ে chat ভেসে ওঠা)।
      // এখন: মোবাইলে full-screen voice sheet (নিজস্ব হালকা bg + blur), sm+ তে
      // আগের মতোই transparent static side-panel — desktop আচরণ অপরিবর্তিত।
      className={`${expressionClass} fixed inset-0 z-50 flex h-full w-full shrink-0 select-none flex-col overflow-hidden border-0 bg-white/85 backdrop-blur-xl dark:bg-slate-950/85 sm:static sm:z-auto sm:h-full sm:w-[230px] sm:bg-transparent sm:backdrop-blur-none dark:sm:bg-transparent md:w-[300px] lg:w-[350px] xl:w-[390px]`}
    >
      {/* মোবাইলে উপরে বাঁ-দিকে দ্রুত বন্ধ বাটন (vision preview ডান-দিকে থাকে বলে
          close এদিকে রাখা)। sm+ তে নিচের Off বাটনই যথেষ্ট, তাই hidden। */}
      {onClose && (
        <button
          type="button"
          data-testid="live-voice-mobile-close-btn"
          onClick={onClose}
          aria-label={t.voiceTurnOff}
          className="absolute left-3 top-3 z-30 inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200/80 bg-white/85 text-slate-600 shadow-xs backdrop-blur-md transition-colors hover:text-rose-500 dark:border-slate-700 dark:bg-slate-900/85 dark:text-slate-300 sm:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      )}
      {/* বাংলা মন্তব্য: প্যানেলের নিজস্ব রঙ নেই — চ্যাটের একই থিম-ব্যাকগ্রাউন্ড দেখা যায়, তাই চ্যাট ও
          অবতার এক জায়গায় মনে হয়। শুধু খুব হালকা, থিম-রঙা একটা রেখা (কোনো নিয়ন গ্লো নয়)। */}
      <div
        aria-hidden="true"
        data-testid="live-voice-divider"
        className="hidden sm:block pointer-events-none absolute left-0 top-[12%] bottom-[12%] w-px bg-gradient-to-b from-transparent via-slate-200/70 to-transparent dark:via-slate-700/50"
      />

      {/* বাংলা মন্তব্য: শেয়ার চলাকালে লাইভ প্রিভিয়ো — কী পাঠানো হচ্ছে তা ব্যবহারকারী
          নিজে দেখতে পান (আগে শুধু বাটন সবুজ হত, কোনো ফিডব্যাক ছিল না)। */}
      {visionMode !== 'off' && latestVisionDataUrl && (
        <div
          data-testid="live-voice-vision-preview"
          className="absolute top-2 right-2 z-20 w-24 sm:w-28 md:w-32 rounded-lg overflow-hidden border border-emerald-500/50 shadow-lg bg-slate-900/70"
        >
          <img
            src={latestVisionDataUrl}
            alt=""
            className="block w-full h-auto"
            aria-hidden="true"
          />
          <div className="flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300">
            <span
              className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"
              aria-hidden="true"
            />
            {visionMode === 'screen' ? t.voiceScreen : t.voiceCamera}
          </div>
        </div>
      )}
      <div className="flex-1 w-full h-full min-h-[240px] relative bg-transparent overflow-hidden">
        <LiveVoiceAvatarCanvas
          status={status}
          voiceName={voiceName}
          levelsRef={levelsRef}
          avatarSrc={activeAvatarSource.src}
          isPrestyledHologram={activeAvatarSource.isPrestyledHologram}
          avatarPreset={avatarPref.preset}
          customTraits={avatarPref.customTraits}
          expression={expression}
          expressionIntensity={intensity}
          isStreaming={isStreaming}
          isDark={isDark}
        />
      </div>

      {/* সরল ও এক-ক্লিক ভয়েস কন্ট্রোল (অপ্রয়োজনীয় স্লাইডার সরানো হয়েছে) */}
      {/* বাংলা মন্তব্য: pb-[max(...)] ইচ্ছাকৃত — ইস্যু-প্যাচের pb-ax(...) strip-ক্ষত সংশোধন; strip-damage-allow
          মোবাইলে safe-area-aware নিচের ফাঁক দরকার (env(safe-area-inset-bottom))। */}
      <div className="flex flex-col items-center gap-2.5 px-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2 sm:pb-5 sm:pt-0">
        <div className="inline-flex items-center gap-2 text-[11px] font-medium tracking-wide text-slate-600/90 dark:text-cyan-200/85 drop-shadow-[0_1px_6px_rgba(255,255,255,0.65)] dark:drop-shadow-[0_1px_8px_rgba(0,0,0,0.8)] whitespace-nowrap">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              status === 'speaking'
                ? 'bg-emerald-400 animate-ping'
                : status === 'listening'
                  ? 'bg-cyan-400 animate-pulse'
                  : status === 'connecting'
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-slate-400'
            }`}
          />
          <span
            aria-hidden="true"
            className="avatar-mouth-sim inline-block w-3.5 h-1 rounded-full bg-cyan-500/85 dark:bg-cyan-300/90"
          />
          <span>{statusWhisper}</span>
        </div>

        {(onToggleMute || onToggleVision || onClose) && (
          <div className="inline-flex items-center justify-center gap-1.5 flex-wrap">
            {onToggleMute && (
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={isMuted ? t.voiceUnmuteMic : t.voiceMuteMic}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[11px] font-semibold backdrop-blur-md transition-colors cursor-pointer ${
                  isMuted || status === 'muted'
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-300'
                    : 'bg-white/80 dark:bg-slate-900/75 border-slate-200/80 dark:border-cyan-500/30 text-slate-700 dark:text-cyan-100 hover:border-cyan-400'
                }`}
              >
                {isMuted || status === 'muted' ? (
                  <MicOff className="w-3.5 h-3.5" />
                ) : (
                  <Mic className="w-3.5 h-3.5 text-cyan-500" />
                )}
                <span>{isMuted || status === 'muted' ? t.voiceMicMuted : t.voiceMicLive}</span>
              </button>
            )}
            {onToggleVision && (
              <>
                <button
                  type="button"
                  data-testid="live-voice-screen-btn"
                  onClick={() => onToggleVision('screen')}
                  aria-label={t.voiceShareScreen}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-[11px] font-medium backdrop-blur-md transition-colors cursor-pointer ${
                    visionMode === 'screen'
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-600 dark:text-emerald-300'
                      : 'bg-white/80 dark:bg-slate-900/75 border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-cyan-400'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>{t.voiceScreen}</span>
                </button>
                <button
                  type="button"
                  data-testid="live-voice-camera-btn"
                  onClick={() => onToggleVision('camera')}
                  aria-label={t.voiceShareCamera}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border text-[11px] font-medium backdrop-blur-md transition-colors cursor-pointer ${
                    visionMode === 'camera'
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-600 dark:text-emerald-300'
                      : 'bg-white/80 dark:bg-slate-900/75 border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-cyan-400'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{t.voiceCamera}</span>
                </button>
              </>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label={t.voiceTurnOff}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full border border-slate-200/80 dark:border-slate-700 bg-white/80 dark:bg-slate-900/75 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-rose-500 hover:border-rose-400 backdrop-blur-md transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>{t.voiceOff}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
