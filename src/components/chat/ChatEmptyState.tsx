import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Code2, Lightbulb, Search, Wand2 } from 'lucide-react';
import { RolePersona, ModelDetail } from '../../types';
import { useThemeStore, selectThemeMotionEnabled } from '../../stores/useThemeStore';
import { useCustomerStore } from '../../stores/useCustomerStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { isAutoModelRoutingActive } from '../../utils/modelRouting';
import { useI18n } from '../../utils/i18n';

interface ChatEmptyStateProps {
  activeRole: RolePersona;
  activeModel: ModelDetail;
  userName?: string;
}

export const ChatEmptyState: React.FC<ChatEmptyStateProps> = ({
  activeRole,
  activeModel,
  userName = 'Guest',
}) => {
  const [isKeyPulse, setIsKeyPulse] = useState(false);
  // বাংলা মন্তব্য: থিমের pause/OS preference hero ও typing pulse-এও প্রযোজ্য।
  const motionEnabled = useThemeStore(selectThemeMotionEnabled);
  const liveTheme = useThemeStore((s) => s.liveTheme);
  const savedAutoRouting = useCustomerStore((s) => s.userSettings.autoModelRouting);
  const currentRole = useAuthStore((s) => s.currentRole);
  const autoModelRouting = isAutoModelRoutingActive(savedAutoRouting, currentRole);
  const isScenic = liveTheme !== 'cyber-studio';
  const { t } = useI18n();

  const sanitizedName = userName.split(' ')[0].replace(/[^a-zA-Z0-9\u0980-\u09FF_-]/g, '');
  const isGuestName = !sanitizedName || sanitizedName.toLowerCase() === 'guest';

  // বাংলা মন্তব্য (role quick-prompt cards): contract-এর quickPrompts থেকে সরাসরি —
  // কোনো নতুন i18n key নেই (role name-এর মতোই canonical data)। ক্লিক করলে composer-এ বসে
  // focus যায় — একই `supremeai-insert-chat-prompt` event যেটা GuestOnboarding ব্যবহার করে।
  const quickPrompts = (activeRole.quickPrompts ?? []).slice(0, 4);
  const hasSuggestions = quickPrompts.length > 0 || Boolean(activeRole.tagline);
  const suggestionIcons = [Wand2, Search, Lightbulb, Code2];

  // React subtly when user types on keyboard
  useEffect(() => {
    if (!motionEnabled) return;
    let timeout: ReturnType<typeof setTimeout>;
    const handleKey = (e: KeyboardEvent) => {
      if (typeof e.key === 'string' && (e.key.length === 1 || e.key === 'Backspace')) {
        setIsKeyPulse(true);
        clearTimeout(timeout);
        timeout = setTimeout(() => setIsKeyPulse(false), 260);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      clearTimeout(timeout);
      setIsKeyPulse(false);
    };
  }, [motionEnabled]);

  return (
    <div
      className={`relative z-10 flex flex-col items-center justify-center text-center px-3 @[480px]/chat:px-6 py-3 @[480px]/chat:py-4 select-none w-full max-w-3xl mx-auto ${
        isScenic ? 'rounded-3xl' : ''
      }`}
    >
      {/* SupremeAI Cognitive Emblem */}
      <motion.div
        animate={{
          scale: !motionEnabled ? 1 : isKeyPulse ? 1.14 : [1, 1.04, 1],
        }}
        transition={
          !motionEnabled
            ? { duration: 0 }
            : isKeyPulse
              ? { duration: 0.18 }
              : { duration: 4, repeat: Infinity, ease: 'easeInOut' }
        }
        className="mb-3 @[520px]/chat:mb-4 w-9 h-9 @[440px]/chat:w-11 @[440px]/chat:h-11 @[560px]/chat:w-12 @[560px]/chat:h-12 rounded-xl @[520px]/chat:rounded-2xl bg-white/80 dark:bg-slate-900/80 backdrop-blur-xl border border-white/60 dark:border-cyan-500/30 flex items-center justify-center shadow-[0_8px_28px_rgba(15,23,42,0.12)] dark:shadow-[0_0_28px_rgba(0,240,255,0.2)]"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          className="w-5 h-5 @[520px]/chat:w-6 @[520px]/chat:h-6"
        >
          <path
            d="M12 2C12 7.52285 16.4772 12 22 12C16.4772 12 12 16.4772 12 22C12 16.4772 7.52285 12 2 12C7.52285 12 12 7.52285 12 2Z"
            fill="url(#ambient-star-grad)"
          />
          <defs>
            <linearGradient
              id="ambient-star-grad"
              x1="2"
              y1="2"
              x2="22"
              y2="22"
              gradientUnits="userSpaceOnUse"
            >
              <stop stopColor="#06B6D4" />
              <stop offset="0.5" stopColor="#3B82F6" />
              <stop offset="1" stopColor="#8B5CF6" />
            </linearGradient>
          </defs>
        </svg>
      </motion.div>

      {/* SupremeAI Personal Workspace Greeting */}
      <motion.h1
        initial={motionEnabled ? { opacity: 0, y: 10 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: motionEnabled ? 0.45 : 0, ease: 'easeOut' }}
        className="text-2xl @[400px]/chat:text-3xl @[540px]/chat:text-4xl @[680px]/chat:text-5xl font-semibold tracking-tight leading-tight text-balance chat-theme-text"
      >
        {isGuestName ? (
          t.emptyGuestGreeting
        ) : (
          <>
            {t.emptyGreetingPrefix}{' '}
            <span className="theme-accent-gradient-text">{sanitizedName}?</span>
          </>
        )}
      </motion.h1>

      {/* Clean unboxed typographic metadata */}
      <motion.div
        initial={motionEnabled ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={{ delay: motionEnabled ? 0.15 : 0, duration: motionEnabled ? 0.45 : 0 }}
        className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs leading-relaxed mt-2 @[520px]/chat:mt-2.5 font-sans max-w-full chat-theme-text-muted"
      >
        <span>{autoModelRouting ? t.autoModelTitle : activeModel.name}</span>
        <span aria-hidden="true">·</span>
        <span>{activeRole.name}</span>
        <span aria-hidden="true">·</span>
        <span className="theme-accent-text font-medium">SupremeAI Studio</span>
      </motion.div>

      {/* Role tagline + quick-prompt suggestion cards (screenshot-style options) */}
      {hasSuggestions && (
        <motion.div
          initial={motionEnabled ? { opacity: 0, y: 8 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            delay: motionEnabled ? 0.25 : 0,
            duration: motionEnabled ? 0.4 : 0,
            ease: 'easeOut',
          }}
          data-testid="chat-empty-suggestions"
          className="w-full max-w-xl mx-auto mt-3 @[520px]/chat:mt-4 flex flex-col items-center gap-3"
        >
          {activeRole.tagline && (
            <p className="text-xs @[520px]/chat:text-sm leading-relaxed chat-theme-text-muted text-balance">
              {activeRole.tagline}
            </p>
          )}
          {quickPrompts.length > 0 && (
            <div className="grid grid-cols-1 @[460px]/chat:grid-cols-2 gap-2 w-full">
              {quickPrompts.map((prompt, index) => {
                const Icon = suggestionIcons[index] ?? Wand2;
                return (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent('supremeai-insert-chat-prompt', {
                          detail: { text: prompt, focus: true },
                        })
                      )
                    }
                    className="chat-starter-action border rounded-xl px-3.5 py-3 min-h-11 text-left text-sm leading-snug chat-theme-text transition-[filter,transform] hover:brightness-105 active:scale-[0.99] cursor-pointer flex items-start gap-2.5"
                  >
                    <Icon
                      className="w-4 h-4 mt-0.5 shrink-0 theme-accent-text"
                      aria-hidden="true"
                    />
                    <span className="min-w-0">{prompt}</span>
                  </button>
                );
              })}
            </div>
          )}
        </motion.div>
      )}
    </div>
  );
};
