import React, { useState, useEffect, useMemo } from 'react';
import { Lightbulb, ChevronRight, X, MessageSquarePlus, Send, Check } from 'lucide-react';
import { env } from '../../config/env';
import { toast } from '../../stores/useToastStore';
import { useI18n } from '../../utils/i18n';
import { logger } from '../../utils/logger';
import { safeStorage } from '../../utils/safeStorage';
import { useThemeStore, selectThemeMotionEnabled } from '../../stores/useThemeStore';

export interface WorkspaceTipItem {
  id: string;
  title: string;
  description: string;
  actionLabel?: string;
  actionType:
    | 'open-settings'
    | 'open-knowledge'
    | 'open-recipes'
    | 'prefill-research'
    | 'open-video-studio'
    | 'open-ai-lab'
    | 'try-voice'
    | 'open-schedule'
    | 'insert-prompt';
  prompt?: string;
}

interface TipCardTheme {
  id: string;
  badge: string;
  cardClass: string;
  iconClass: string;
  badgeClass: string;
  ctaClass: string;
  progressClass: string;
}

const TIP_CARD_THEMES: readonly TipCardTheme[] = [
  {
    id: 'cyan',
    badge: '✦ Pro Tip',
    cardClass:
      'bg-gradient-to-br from-slate-900/95 via-slate-950/95 to-cyan-950/90 border-cyan-400/35 shadow-[0_20px_52px_rgba(0,0,0,0.55),0_0_28px_rgba(34,211,238,0.16)]',
    iconClass: 'bg-cyan-400/15 border-cyan-400/35 text-cyan-300',
    badgeClass: 'text-cyan-300',
    ctaClass: 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-cyan-500/25',
    progressClass: 'bg-gradient-to-r from-cyan-400 to-blue-500',
  },
  {
    id: 'aurora',
    badge: '✧ Discovery',
    cardClass:
      'bg-gradient-to-br from-violet-950/95 via-slate-950/95 to-fuchsia-950/90 border-purple-400/35 shadow-[0_20px_52px_rgba(0,0,0,0.55),0_0_30px_rgba(168,85,247,0.2)]',
    iconClass: 'bg-purple-400/15 border-purple-400/35 text-purple-300',
    badgeClass: 'text-purple-300',
    ctaClass: 'bg-gradient-to-r from-purple-600 to-pink-500 text-white shadow-purple-500/25',
    progressClass: 'bg-gradient-to-r from-purple-400 to-pink-500',
  },
  {
    id: 'emerald',
    badge: '⚡ Power Feature',
    cardClass:
      'bg-gradient-to-br from-emerald-950/95 via-slate-950/95 to-teal-950/90 border-emerald-400/35 shadow-[0_20px_52px_rgba(0,0,0,0.55),0_0_28px_rgba(16,185,129,0.18)]',
    iconClass: 'bg-emerald-400/15 border-emerald-400/35 text-emerald-300',
    badgeClass: 'text-emerald-300',
    ctaClass: 'bg-gradient-to-r from-emerald-500 to-cyan-500 text-white shadow-emerald-500/25',
    progressClass: 'bg-gradient-to-r from-emerald-400 to-cyan-400',
  },
  {
    id: 'amber',
    badge: '★ Spotlight',
    cardClass:
      'bg-gradient-to-br from-amber-950/95 via-slate-950/95 to-orange-950/90 border-amber-400/35 shadow-[0_20px_52px_rgba(0,0,0,0.55),0_0_28px_rgba(245,158,11,0.16)]',
    iconClass: 'bg-amber-400/15 border-amber-400/35 text-amber-300',
    badgeClass: 'text-amber-300',
    ctaClass: 'bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-amber-500/25',
    progressClass: 'bg-gradient-to-r from-amber-400 to-orange-500',
  },
  {
    id: 'rose',
    badge: '◈ Studio Hint',
    cardClass:
      'bg-gradient-to-br from-rose-950/95 via-slate-950/95 to-indigo-950/90 border-rose-400/35 shadow-[0_20px_52px_rgba(0,0,0,0.55),0_0_28px_rgba(244,63,94,0.18)]',
    iconClass: 'bg-rose-400/15 border-rose-400/35 text-rose-300',
    badgeClass: 'text-rose-300',
    ctaClass: 'bg-gradient-to-r from-rose-500 to-indigo-500 text-white shadow-rose-500/25',
    progressClass: 'bg-gradient-to-r from-rose-400 to-indigo-400',
  },
];

const TIP_DISPLAY_MS = 8500;
const TIP_REAPPEAR_INTERVAL_MS = 180_000;

interface WorkspaceTipBarProps {
  visible: boolean;
  onAction: (actionType: WorkspaceTipItem['actionType'], prompt?: string) => void;
  onMuteTips?: () => void;
}

export const WorkspaceTipBar: React.FC<WorkspaceTipBarProps> = ({
  visible,
  onAction,
  onMuteTips,
}) => {
  const { t } = useI18n();
  const motionEnabled = useThemeStore(selectThemeMotionEnabled);
  const [dismissedThisSession, setDismissedThisSession] = useState(false);
  const [paused, setPaused] = useState(false);
  const [popupOpen, setPopupOpen] = useState(true);

  const tips = useMemo<WorkspaceTipItem[]>(
    () => [
      {
        id: 'tip-developer-mode',
        title: t.tipDevTitle,
        description: t.tipDevDesc,
        actionLabel: t.starterBuildAppTitle,
        actionType: 'insert-prompt',
        prompt: t.starterBuildAppPrompt,
      },
      {
        id: 'tip-knowledge-rag',
        title: t.tipRagTitle,
        description: t.tipRagDesc,
        actionLabel: t.tipActionOpenSettings,
        actionType: 'open-settings',
      },
      {
        id: 'tip-deep-research',
        title: t.tipResearchTitle,
        description: t.tipResearchDesc,
        actionLabel: t.tipActionToggleResearch,
        actionType: 'prefill-research',
      },
      {
        id: 'tip-prompt-recipes',
        title: t.tipRecipesTitle,
        description: t.tipRecipesDesc,
        actionLabel: t.tipActionBrowseRecipes,
        actionType: 'open-recipes',
      },
      {
        id: 'tip-appearance',
        title: t.tipAppearanceTitle,
        description: t.tipAppearanceDesc,
        actionLabel: t.tipActionCustomize,
        actionType: 'open-settings',
      },
      {
        id: 'tip-video-studio',
        title: t.tipVideoTitle,
        description: t.tipVideoDesc,
        actionLabel: t.tipLearnMore,
        actionType: 'open-video-studio',
      },
      {
        id: 'tip-image-generate',
        title: t.tipImageTitle,
        description: t.tipImageDesc,
        actionLabel: t.tipLearnMore,
        actionType: 'open-ai-lab',
      },
      {
        id: 'tip-voice-jarvis',
        title: t.tipVoiceTitle,
        description: t.tipVoiceDesc,
        actionLabel: t.tipTryVoice,
        actionType: 'try-voice',
      },
      {
        id: 'tip-schedule',
        title: t.tipScheduleTitle,
        description: t.tipScheduleDesc,
        actionLabel: t.tipLearnMore,
        actionType: 'open-schedule',
      },
      {
        id: 'tip-inbox-memory',
        title: t.tipInboxTitle,
        description: t.tipInboxDesc,
        actionLabel: t.tipLearnMore,
        actionType: 'insert-prompt',
        prompt: t.tipInboxPrompt,
      },
      {
        id: 'tip-personal-answers',
        title: t.tipMemoryTitle,
        description: t.tipMemoryDesc,
        actionLabel: t.tipLearnMore,
        actionType: 'insert-prompt',
        prompt: t.tipMemoryPrompt,
      },
    ],
    [t]
  );

  const [tipIndex, setTipIndex] = useState(() => Math.floor(Math.random() * tips.length));
  const [themeIndex, setThemeIndex] = useState(() =>
    Math.floor(Math.random() * TIP_CARD_THEMES.length)
  );

  const pickNextTheme = (prev: number) => {
    const next = Math.floor(Math.random() * TIP_CARD_THEMES.length);
    return next === prev ? (prev + 1) % TIP_CARD_THEMES.length : next;
  };

  // বাংলা মন্তব্য: নির্দিষ্ট সময় (৮.৫ সেকেন্ড) দেখানোর পর পপ-আপটি একা বন্ধ হয়,
  // এবং ৩ মিনিট পর নতুন র‍্যান্ডম কার্ড-ডিজাইন ও টিপসহ ~১ সেকেন্ডে ধীরে ধীরে ফুটে ওঠে।
  useEffect(() => {
    if (!visible || dismissedThisSession || paused || !motionEnabled) return;
    if (popupOpen) {
      const hideId = setTimeout(() => {
        setPopupOpen(false);
      }, TIP_DISPLAY_MS);
      return () => clearTimeout(hideId);
    }
    const showId = setTimeout(() => {
      setTipIndex((prev) => (prev + 1) % tips.length);
      setThemeIndex(pickNextTheme);
      setPopupOpen(true);
    }, TIP_REAPPEAR_INTERVAL_MS);
    return () => clearTimeout(showId);
  }, [visible, dismissedThisSession, paused, motionEnabled, popupOpen, tips.length]);

  if (!visible || dismissedThisSession || !popupOpen) return null;

  const tip = tips[tipIndex % tips.length];
  const theme = TIP_CARD_THEMES[themeIndex % TIP_CARD_THEMES.length];

  const handleNext = () => {
    setTipIndex((prev) => (prev + 1) % tips.length);
    setThemeIndex(pickNextTheme);
    setPopupOpen(true);
  };

  return (
    <div
      className="fixed right-4 sm:right-6 bottom-24 z-40 w-[calc(100vw-2rem)] sm:w-[356px] pointer-events-auto"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <style>{`
        @keyframes supremeTipBloom {
          0% { opacity: 0; transform: translateY(24px) scale(0.92); filter: blur(8px); }
          100% { opacity: 1; transform: translateY(0) scale(1); filter: blur(0px); }
        }
        @keyframes supremeTipShrink {
          from { transform: scaleX(1); }
          to { transform: scaleX(0); }
        }
      `}</style>
      <div
        key={`${tip.id}-${theme.id}`}
        aria-live="polite"
        style={
          motionEnabled
            ? { animation: 'supremeTipBloom 1.05s cubic-bezier(0.22, 1, 0.36, 1) both' }
            : undefined
        }
        className={`relative overflow-hidden rounded-2xl border backdrop-blur-2xl text-left ${theme.cardClass}${motionEnabled ? ' tip-enter' : ''}`}
      >
        <div className="p-4 flex flex-col gap-2.5">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${theme.iconClass}`}
              >
                <Lightbulb className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div
                  className={`text-[10px] font-bold uppercase tracking-wider ${theme.badgeClass}`}
                >
                  {theme.badge}
                </div>
                <div className="text-sm font-semibold text-white leading-snug mt-0.5">
                  {tip.title}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDismissedThisSession(true)}
              aria-label="Dismiss tip"
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="text-xs leading-relaxed text-slate-300">{tip.description}</p>

          <div className="flex items-center justify-between gap-2 pt-1">
            {tip.actionLabel ? (
              <button
                type="button"
                onClick={() => onAction(tip.actionType, tip.prompt)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold shadow-md hover:brightness-110 transition-all cursor-pointer whitespace-nowrap ${theme.ctaClass}`}
              >
                {tip.actionLabel}
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleNext}
                title={t.tipSkip}
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[11px] font-medium text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
              >
                <span>{t.tipSkip}</span>
                <ChevronRight className="w-3 h-3" />
              </button>
              {onMuteTips && (
                <button
                  type="button"
                  onClick={onMuteTips}
                  className="px-2 py-1 rounded-lg text-[11px] text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {t.tipMute}
                </button>
              )}
            </div>
          </div>
        </div>

        {motionEnabled && (
          <div className="h-[3px] w-full bg-white/10 overflow-hidden">
            <div
              className={`h-full w-full origin-left ${theme.progressClass}`}
              style={{
                animation: `supremeTipShrink ${TIP_DISPLAY_MS}ms linear forwards`,
                animationPlayState: paused ? 'paused' : 'running',
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
};

// --- Occasional Product Micro-Survey ---

const SURVEY_STORAGE_KEY = 'supremeai_survey_state_v1';

interface SurveyPersistedState {
  lastSubmittedAt?: number;
  lastDismissedAt?: number;
  neverAsk?: boolean;
}

type SurveyRating = 'great' | 'good' | 'okay' | 'needs_work';

interface WorkspaceMicroSurveyProps {
  totalUserMessages: number;
  userEmail?: string;
  forceOpen?: boolean;
  onCloseForceOpen?: () => void;
}

export const WorkspaceMicroSurvey: React.FC<WorkspaceMicroSurveyProps> = ({
  totalUserMessages,
  userEmail,
  forceOpen = false,
  onCloseForceOpen,
}) => {
  const { t } = useI18n();
  const ratingOptions = useMemo<{ id: SurveyRating; label: string }[]>(
    () => [
      { id: 'great', label: t.surveyRatingGreat },
      { id: 'good', label: t.surveyRatingGood },
      { id: 'okay', label: t.surveyRatingOkay },
      { id: 'needs_work', label: t.surveyRatingNeedsWork },
    ],
    [t]
  );

  const [persisted, setPersisted] = useState<SurveyPersistedState>(() => {
    try {
      const saved = safeStorage.getItem(SURVEY_STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch (error) {
      logger.debug('WorkspaceTipsAndSurvey: suppressed non-fatal error', error);
    }
    return {};
  });

  const [sessionDismissed, setSessionDismissed] = useState(false);
  const [rating, setRating] = useState<SurveyRating | null>(null);
  const [suggestion, setSuggestion] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedDone, setSubmittedDone] = useState(false);

  useEffect(() => {
    if (forceOpen) {
      setSessionDismissed(false);
      setSubmittedDone(false);
    }
  }, [forceOpen]);

  // বাংলা মন্তব্য: অযাচিত পপ-আপ বন্ধ — শুধু ব্যবহারকারী Feedback বাটনে ক্লিক করলেই ফর্ম খুলবে
  const shouldAutoShow = Boolean(totalUserMessages < 0);

  const isVisible = forceOpen || (shouldAutoShow && !sessionDismissed);
  if (!isVisible) return null;

  const savePersisted = (next: SurveyPersistedState) => {
    setPersisted(next);
    try {
      safeStorage.setItem(SURVEY_STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      logger.debug('WorkspaceTipsAndSurvey: suppressed non-fatal error', error);
    }
  };

  const handleSnooze = () => {
    savePersisted({ ...persisted, lastDismissedAt: Date.now() });
    setSessionDismissed(true);
    onCloseForceOpen?.();
  };

  const handleNeverAsk = () => {
    savePersisted({ ...persisted, neverAsk: true, lastDismissedAt: Date.now() });
    setSessionDismissed(true);
    onCloseForceOpen?.();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rating) return;
    setIsSubmitting(true);
    try {
      await fetch(`${env.apiBaseUrl}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rating,
          suggestion: suggestion.trim(),
          userEmail,
        }),
      });
      savePersisted({ ...persisted, lastSubmittedAt: Date.now() });
      setSubmittedDone(true);
      toast.success('Feedback Received', 'Thank you for helping us improve SupremeAI Studio.');
      setTimeout(() => {
        setSessionDismissed(true);
        onCloseForceOpen?.();
      }, 1100);
    } catch {
      toast.error('Submission Failed', 'Could not send feedback right now.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-40 w-[min(360px,calc(100vw-2rem))] rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-slate-700 shadow-2xl p-4 space-y-3 text-slate-800 dark:text-slate-100">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="w-4 h-4 theme-accent-text shrink-0" />
          <div>
            <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
              {t.surveyTitle}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.surveySubtitle}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleSnooze}
          aria-label={t.close}
          className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {submittedDone ? (
        <div className="py-3 flex items-center justify-center gap-2 text-xs font-medium text-emerald-600 dark:text-emerald-400">
          <Check className="w-4 h-4" />
          <span>{t.surveyThanks}</span>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-4 gap-1.5">
            {ratingOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRating(opt.id)}
                className={`py-1.5 px-2 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  rating === opt.id
                    ? 'theme-accent-active font-semibold'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <textarea
            rows={2}
            value={suggestion}
            onChange={(e) => setSuggestion(e.target.value)}
            placeholder={t.surveyPlaceholder}
            className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-[var(--theme-accent)] resize-none"
          />

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={handleSnooze}
                className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer whitespace-nowrap"
              >
                {t.surveyLater}
              </button>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <button
                type="button"
                onClick={handleNeverAsk}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer whitespace-nowrap"
              >
                {t.surveyDontAsk}
              </button>
            </div>

            <button
              type="submit"
              disabled={!rating || isSubmitting}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg theme-btn-primary text-[11px] font-semibold disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Send className="w-3 h-3" />
              <span>{isSubmitting ? t.surveySending : t.surveySend}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
