import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AudioLines, Code2 } from 'lucide-react';
import { useI18n } from '../../utils/i18n';
import { selectThemeMotionEnabled, useThemeStore } from '../../stores/useThemeStore';

interface GuestOnboardingCardProps {
  visible: boolean;
  onTryVoice: () => void;
  onTryCode: () => void;
}

export const GuestOnboardingCard: React.FC<GuestOnboardingCardProps> = ({
  visible,
  onTryVoice,
  onTryCode,
}) => {
  const { t } = useI18n();
  const [dismissed, setDismissed] = useState(false);
  const motionEnabled = useThemeStore(selectThemeMotionEnabled);

  useEffect(() => {
    if (!visible || dismissed) return;
    // বাংলা মন্তব্য: search-এ typing নয়; composer-এর paste/IME input-ও dismissal ঘটাবে।
    const handleInput = (event: Event) => {
      const target = event.target;
      if (
        target instanceof HTMLTextAreaElement &&
        target.id === 'supremeai-chat-input' &&
        target.value.trim()
      ) {
        setDismissed(true);
      }
    };
    window.addEventListener('input', handleInput);
    return () => window.removeEventListener('input', handleInput);
  }, [visible, dismissed]);

  return (
    <AnimatePresence>
      {visible && !dismissed && (
        <motion.div
          initial={motionEnabled ? { opacity: 0, y: 6 } : false}
          animate={{ opacity: 1, y: 0 }}
          exit={motionEnabled ? { opacity: 0, y: -4 } : { opacity: 1 }}
          transition={{ duration: motionEnabled ? 0.18 : 0 }}
          data-testid="guest-onboarding-card"
          className="w-full max-w-xl mx-auto text-center"
        >
          {/* বাংলা মন্তব্য: composer-ই primary surface; starters আলাদা বড় glass card নয়। */}
          <p className="text-xs leading-relaxed chat-theme-text-muted mb-1.5">
            {t.onboardingNewHere}
          </p>
          <p className="sr-only">{t.onboardingHint}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={onTryVoice}
              className="inline-flex items-center justify-center gap-2 min-h-11 px-3 py-2 rounded-xl border chat-starter-action text-xs leading-relaxed font-medium chat-theme-text transition-colors hover:brightness-105 cursor-pointer"
            >
              <AudioLines className="w-4 h-4 theme-accent-text shrink-0" aria-hidden="true" />
              <span>{t.onboardingVoiceCta}</span>
            </button>
            <button
              type="button"
              onClick={onTryCode}
              className="inline-flex items-center justify-center gap-2 min-h-11 px-3 py-2 rounded-xl border chat-starter-action text-xs leading-relaxed font-medium chat-theme-text transition-colors hover:brightness-105 cursor-pointer"
            >
              <Code2 className="w-4 h-4 theme-accent-text shrink-0" aria-hidden="true" />
              <span>{t.onboardingCodeCta}</span>
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
