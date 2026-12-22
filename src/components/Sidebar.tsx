import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  FolderGit2,
  Settings,
  Trash2,
  Edit2,
  Check,
  Zap,
  LogOut,
  PanelLeft,
  Pin,
  Search,
  Lock,
  LogIn,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  X,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  Globe,
  Film,
  Gamepad2,
} from 'lucide-react';
import { AppLanguage, ChatSession, AuthUser } from '../types';
import { ThemeControlPopover } from './theme/ThemeControlPopover';
import { PlatformDownloadsCard } from './common/PlatformDownloadsCard';
import { useI18n } from '../utils/i18n';
import { useAuthStore } from '../stores/useAuthStore';
import { useCustomerStore } from '../stores/useCustomerStore';
import { useAppPreferencesStore } from '../stores/useAppPreferencesStore';
import { isAuthorizedAdminEmail } from '../services/authService';
import { ttsService } from '../services/ttsService';
import {
  applyBanglaVariant,
  banglaVariantOf,
  banglaVariantOptions,
  isBanglaLanguage,
  primaryLanguageOf,
  primaryLanguageOptions,
  type BanglaVariantId,
} from '../config/languageVoiceOptions';
import { AiMemoryPanel } from './user/AiMemoryPanel';
import { FOCUS_CHAT_SEARCH_EVENT, searchChatSessions } from '../utils/chatSearch';
import { safeStorage } from '../utils/safeStorage';
import { fetchTurnstileSiteKey } from '../utils/turnstile';
import { DangerConfirmModal } from './common/DangerConfirmModal';

// বাংলা মন্তব্য: সাইডবার পরিচ্ছন্ন রাখতে প্রথমে ৬টি সাম্প্রতিক চ্যাট; বাকিগুলো "Show all" অথবা Hide/Unhide করা যায়
const RECENT_CHATS_INITIAL = 6;
const RECENT_HIDDEN_KEY = 'supremeai_sidebar_recent_hidden';
// বাংলা মন্তব্য (#512): chat-row action বাটনের SSOT ক্লাস — fine pointer 24px, touch 32px।
const ROW_ACTION_BUTTON_CLASS =
  'inline-flex items-center justify-center size-6 pointer-coarse:size-8 rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-cyan-500';

interface SidebarProps {
  sessions: ChatSession[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onRenameSession: (id: string, newTitle: string) => void;
  onTogglePinSession?: (id: string) => void;
  onNewSession: () => void;
  isOpen: boolean;
  onToggleOpen: () => void;
  onSelectTab: (tab: string) => void;
  activeTab: string;
  projectsCount?: number;
  authUser?: AuthUser | null;
  onSignOut?: () => void;
  tokensUsed?: number;
  tokensLimit?: number;
  isGuest?: boolean;
  onRequestAuth?: (reason?: string) => void;
  generatingTitleIds?: string[];
}

export const Sidebar: React.FC<SidebarProps> = ({
  sessions,
  activeSessionId,
  onSelectSession,
  onDeleteSession,
  onRenameSession,
  onTogglePinSession,
  onNewSession,
  isOpen,
  onToggleOpen,
  onSelectTab,
  activeTab,
  projectsCount = 2,
  authUser,
  onSignOut,
  tokensUsed = 0,
  tokensLimit = 1000000,
  isGuest = false,
  onRequestAuth,
  generatingTitleIds = [],
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  // বাংলা মন্তব্য (#512): মুছে ফেলার আগে নিশ্চিতকরণ dialog-এর জন্য অপেক্ষমাণ সেশন।
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);
  const [inlineLoginOpen, setInlineLoginOpen] = useState(false);
  // বাংলা মন্তব্য (#714): এজ Turnstile চালু থাকলে টোকেনহীন login প্রত্যাখ্যান করে, আর ইনলাইন ফর্মে
  // widget নেই — তাই captcha চালু হলে CTA পূর্ণ AuthPage ডায়ালগ খোলে (যেখানে widget আছে)।
  const [captchaRequired, setCaptchaRequired] = useState(false);
  useEffect(() => {
    if (!isGuest) return;
    let active = true;
    void fetchTurnstileSiteKey().then((key) => {
      if (active) setCaptchaRequired(Boolean(key));
    });
    return () => {
      active = false;
    };
  }, [isGuest]);
  const openSignIn = () => {
    if (captchaRequired && onRequestAuth) onRequestAuth();
    else setInlineLoginOpen(true);
  };
  const [inlineEmail, setInlineEmail] = useState('');
  const [inlinePassword, setInlinePassword] = useState('');
  const [showInlinePassword, setShowInlinePassword] = useState(false);
  const [inlineError, setInlineError] = useState('');
  const [showMoreWorkspace, setShowMoreWorkspace] = useState(false);
  // বাংলা মন্তব্য: "All Conversations" ট্যাবের বদলে সাইডবারেই চ্যাট সার্চ (শিরোনাম + মেসেজ)
  const [chatQuery, setChatQuery] = useState('');
  const [showAllRecent, setShowAllRecent] = useState(false);
  // বাংলা মন্তব্য: সাম্প্রতিক চ্যাটগুলো Hide/Unhide করে সাইডবার আরও পরিচ্ছন্ন রাখা যায়
  const [recentChatsHidden, setRecentChatsHidden] = useState<boolean>(() => {
    try {
      return safeStorage.getItem(RECENT_HIDDEN_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const chatSearchRef = useRef<HTMLInputElement | null>(null);
  const authLogin = useAuthStore((s) => s.login);
  const authLoading = useAuthStore((s) => s.isLoading);
  const settingsUserName = useCustomerStore((s) => s.userSettings.name);
  const appLanguage = useAppPreferencesStore((s) => s.language);
  const setAppLanguage = useAppPreferencesStore((s) => s.setLanguage);
  const [ttsCfg, setTtsCfg] = useState(() => ttsService.getConfig());

  useEffect(() => ttsService.subscribe(setTtsCfg), []);

  const primaryLanguage = primaryLanguageOf(appLanguage);
  const isBanglaActive = isBanglaLanguage(appLanguage);
  const activeBanglaVariant = banglaVariantOf(appLanguage, ttsCfg.banglaAccent);

  const [languageEditing, setLanguageEditing] = useState(false);
  const [draftPrimaryLanguage, setDraftPrimaryLanguage] = useState<AppLanguage>(primaryLanguage);
  const [draftBanglaVariant, setDraftBanglaVariant] =
    useState<BanglaVariantId>(activeBanglaVariant);

  useEffect(() => {
    if (!languageEditing) {
      setDraftPrimaryLanguage(primaryLanguage);
      setDraftBanglaVariant(activeBanglaVariant);
    }
  }, [languageEditing, primaryLanguage, activeBanglaVariant]);

  useEffect(() => {
    if (!profileMenuOpen) {
      setLanguageEditing(false);
    }
  }, [profileMenuOpen]);

  const savedLanguageSummary = useMemo(() => {
    const primaryOpt = primaryLanguageOptions().find((opt) => opt.value === primaryLanguage);
    const primaryLabel = primaryOpt?.label || String(primaryLanguage);
    if (!isBanglaActive) return primaryLabel;
    const variantOpt = banglaVariantOptions().find((opt) => opt.value === activeBanglaVariant);
    return variantOpt ? `${primaryLabel} > ${variantOpt.label}` : primaryLabel;
  }, [primaryLanguage, isBanglaActive, activeBanglaVariant]);

  const handleSaveLanguageSelection = () => {
    // বাংলা মন্তব্য: কঠোর === 'bn' তুলনা সরিয়ে isBanglaLanguage হেল্পার ব্যবহার (Issue #307)।
    if (isBanglaLanguage(draftPrimaryLanguage)) {
      const next = applyBanglaVariant(draftBanglaVariant);
      if (next.accent !== ttsCfg.banglaAccent) {
        setTtsCfg(ttsService.setBanglaAccent(next.accent));
      }
      if (next.language !== appLanguage) {
        setAppLanguage(next.language);
      }
    } else if (draftPrimaryLanguage !== appLanguage) {
      setAppLanguage(draftPrimaryLanguage);
    }
    setLanguageEditing(false);
  };

  const toggleRecentChatsHidden = () => {
    setRecentChatsHidden((prev) => {
      const next = !prev;
      try {
        safeStorage.setItem(RECENT_HIDDEN_KEY, String(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  // বাংলা মন্তব্য: সেটিংস থেকে নাম বদলালে সাইডবারে সাথে সাথে প্রতিফলিত হয়
  const resolvedUserName =
    (!isGuest && settingsUserName?.trim()) || authUser?.name?.trim() || 'User';
  const resolvedAvatar =
    authUser?.avatar && authUser.avatar.length > 2
      ? authUser.avatar
      : resolvedUserName.charAt(0).toUpperCase();
  const isAdminAccount = Boolean(
    authUser &&
    (isAuthorizedAdminEmail(authUser.email) ||
      authUser.isAdminEligible ||
      authUser.role === 'admin')
  );

  useEffect(() => {
    if (!profileMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      // বাংলা মন্তব্য: ThemeControlPopover পোর্টালে ক্লিক করলে প্রোফাইল পপআপ বন্ধ হবে না
      if (target?.closest('[data-theme-popover-portal="true"]')) return;
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [profileMenuOpen]);

  const handleInlineGuestLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setInlineError('');
    if (!inlineEmail.trim() || !inlinePassword) {
      setInlineError('Enter both email and password.');
      return;
    }
    // prefetch শেষ হওয়ার আগে ক্লিক হলেও টোকেনহীন অনুরোধ না পাঠিয়ে ডায়ালগে পাঠানো
    if (onRequestAuth && (await fetchTurnstileSiteKey())) {
      setInlineLoginOpen(false);
      onRequestAuth();
      return;
    }
    const ok = await authLogin(inlineEmail.trim(), inlinePassword);
    if (ok) {
      setInlineLoginOpen(false);
      setInlineEmail('');
      setInlinePassword('');
      setShowInlinePassword(false);
    } else {
      const storeErr = useAuthStore.getState().authError;
      setInlineError(storeErr || 'Invalid credentials. Please check and try again.');
    }
  };

  const { t } = useI18n();

  const pinnedSessions = sessions.filter((s) => s.isPinned);
  const allRecentSessions = [...sessions]
    .filter((s) => !s.isPinned)
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  const recentSessions = showAllRecent
    ? allRecentSessions
    : allRecentSessions.slice(0, RECENT_CHATS_INITIAL);
  const searchResults = useMemo(
    () => searchChatSessions(sessions, chatQuery),
    [sessions, chatQuery]
  );
  const isSearching = chatQuery.trim().length > 0;

  // ভয়েস/চ্যাটে "পুরনো চ্যাট খোঁজো" বললে App এই ইভেন্ট পাঠায় — সার্চ বক্সে ফোকাস
  useEffect(() => {
    const focus = () => window.setTimeout(() => chatSearchRef.current?.focus(), 0);
    window.addEventListener(FOCUS_CHAT_SEARCH_EVENT, focus);
    return () => window.removeEventListener(FOCUS_CHAT_SEARCH_EVENT, focus);
  }, []);

  const usagePercent = Math.min(100, Math.round((tokensUsed / Math.max(1, tokensLimit)) * 100));

  const startEditing = (session: ChatSession, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(session.id);
    setEditingTitle(session.title);
  };

  const saveEditing = (id: string, e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (editingTitle.trim()) {
      onRenameSession(id, editingTitle.trim());
    }
    setEditingId(null);
  };

  if (!isOpen) return null;

  const renderSessionRow = (session: ChatSession, snippet?: string | null) => {
    const isActive = session.id === activeSessionId && activeTab === 'chat';

    return (
      <div
        key={session.id}
        onClick={() => {
          onSelectSession(session.id);
          onSelectTab('chat');
        }}
        className={`group relative flex items-center justify-between px-3 py-2 rounded-lg text-xs cursor-pointer transition-colors ${
          isActive
            ? 'bg-slate-200/70 dark:bg-slate-800 text-slate-900 dark:text-white font-medium'
            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1 pr-1">
          <div
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              isActive ? 'bg-blue-500' : session.isPinned ? 'bg-amber-400' : 'bg-transparent'
            }`}
          />

          {editingId === session.id ? (
            <form
              onSubmit={(e) => saveEditing(session.id, e)}
              onClick={(e) => e.stopPropagation()}
              className="flex-1 flex items-center gap-1"
            >
              <input
                type="text"
                autoFocus
                value={editingTitle}
                onChange={(e) => setEditingTitle(e.target.value)}
                onBlur={() => saveEditing(session.id)}
                className="w-full px-1.5 py-0.5 bg-white dark:bg-slate-700 rounded text-xs text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-600 focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Save"
                className="p-0.5 text-slate-600 dark:text-slate-300 hover:text-slate-900"
              >
                <Check className="w-3 h-3" />
              </button>
            </form>
          ) : (
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <span className="min-w-0 flex-1">
                <span title={session.title} className="block truncate text-xs">
                  {session.title}
                </span>
                {snippet && (
                  <span
                    data-testid="sidebar-search-snippet"
                    className="block truncate text-[10px] font-normal text-slate-400"
                  >
                    {snippet}
                  </span>
                )}
              </span>
              {generatingTitleIds.includes(session.id) && (
                <Sparkles
                  aria-label="Generating concise title"
                  className="w-3 h-3 text-cyan-500 animate-pulse shrink-0"
                />
              )}
            </div>
          )}
        </div>

        {/* Action buttons: always visible on active session and touch viewports, hover-revealed on desktop */}
        {/* বাংলা মন্তব্য (#512): আগে প্রতিটি বাটন 20×20px ছিল — WCAG 2.2 target-size (24px)
            এর নিচে। এখন fine pointer-এ 24px, touch (coarse pointer)-এ 32px; আইকন সামান্য বড়। */}
        {editingId !== session.id && (
          <div
            role="group"
            aria-label={t.sidebarChatActions}
            className={`flex items-center gap-0.5 pointer-coarse:gap-1 transition-opacity shrink-0 ${
              isActive
                ? 'opacity-100'
                : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100'
            }`}
          >
            {onTogglePinSession && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePinSession(session.id);
                }}
                aria-label={session.isPinned ? t.sidebarUnpinChat : t.sidebarPinChat}
                aria-pressed={!!session.isPinned}
                title={session.isPinned ? t.sidebarUnpinChat : t.sidebarPinChat}
                className={`${ROW_ACTION_BUTTON_CLASS} ${
                  session.isPinned
                    ? 'text-amber-500 hover:text-amber-600'
                    : 'text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Pin className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => startEditing(session, e)}
              aria-label={t.sidebarRenameChat}
              title={t.sidebarRenameChat}
              className={`${ROW_ACTION_BUTTON_CLASS} hover:text-slate-900 dark:hover:text-slate-100 text-slate-400`}
            >
              <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                // বাংলা মন্তব্য (#512): সরাসরি মুছে ফেলার বদলে accessible confirmation।
                setPendingDelete({ id: session.id, title: session.title });
              }}
              aria-label={t.sidebarDeleteChat}
              aria-haspopup="dialog"
              title={t.sidebarDeleteChat}
              className={`${ROW_ACTION_BUTTON_CLASS} hover:text-rose-600 dark:hover:text-rose-400 text-slate-400`}
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Mobile/narrow-preview drawer backdrop */}
      <div
        onClick={onToggleOpen}
        aria-hidden="true"
        className="md:hidden fixed inset-0 z-30 bg-slate-950/45 backdrop-blur-[1px]"
      />
      <aside className="fixed md:static inset-y-0 left-0 z-40 md:z-auto w-64 max-w-[82vw] h-full min-h-0 border-r theme-sidebar-surface theme-ink-scope flex flex-col shrink-0 transition-all select-none overflow-hidden shadow-2xl md:shadow-none">
        {/* Top Studio Brand Header */}
        <div className="px-3.5 pt-3.5 pb-1 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelectTab('chat')}
            className="flex items-center gap-2 cursor-pointer group min-w-0"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              className="w-5 h-5 shrink-0 transition-transform group-hover:scale-105"
            >
              <path
                d="M12 2C12 7.52285 16.4772 12 22 12C16.4772 12 12 16.4772 12 22C12 16.4772 7.52285 12 2 12C7.52285 12 12 7.52285 12 2Z"
                fill="url(#sidebar-supreme-gradient)"
              />
              <defs>
                <linearGradient
                  id="sidebar-supreme-gradient"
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
            <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
              SupremeAI Studio
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleOpen}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            className="p-1.5 text-slate-500 hover:bg-[var(--theme-accent-soft)] rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
        </div>

        {/* Top Action: "+ New chat" */}
        <div className="p-3 pb-2">
          <button
            type="button"
            onClick={() => {
              onNewSession();
              onSelectTab('chat');
            }}
            className="sidebar-new-chat w-full flex items-center gap-2.5 px-3.5 py-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4 theme-accent-text" />
            <span>{t.newChat}</span>
          </button>
        </div>

        {/* Streamlined Navigation: 3 Core Items + Collapsible More Workspace */}
        <div className="px-2 space-y-0.5 text-xs text-slate-600 dark:text-slate-400 overflow-y-auto max-h-[44vh]">
          {/* বাংলা মন্তব্য: চ্যাট সার্চ — আগের "All Conversations" ট্যাবের কাজ এখানেই */}
          <div className="relative px-1 pb-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 -mt-0.5 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
            <input
              ref={chatSearchRef}
              type="search"
              data-testid="sidebar-chat-search"
              value={chatQuery}
              onChange={(e) => setChatQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setChatQuery('');
              }}
              placeholder={t.sidebarSearchChats}
              aria-label={t.sidebarSearchChats}
              className="w-full pl-8 pr-7 py-2 text-xs rounded-lg border theme-admin-subtle focus:border-[var(--theme-accent)] placeholder:opacity-65 focus:outline-none transition-colors"
            />
            {isSearching && (
              <button
                type="button"
                onClick={() => {
                  setChatQuery('');
                  chatSearchRef.current?.focus();
                }}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 -mt-0.5 p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            data-testid="sidebar-universal-inbox-btn"
            onClick={() => onSelectTab('universal-inbox')}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors cursor-pointer ${
              activeTab === 'universal-inbox'
                ? 'bg-slate-200/60 dark:bg-slate-800 text-slate-900 dark:text-white font-medium'
                : 'hover:bg-slate-100 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <div className="flex items-center gap-3">
              <MessageSquare className="w-4 h-4 text-cyan-500" />
              <span>Universal Inbox</span>
            </div>
            {isGuest && <Lock className="w-3 h-3 text-slate-400" />}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('user-projects')}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
              activeTab === 'user-projects'
                ? 'bg-slate-200/60 dark:bg-slate-800 text-slate-900 dark:text-white font-medium'
                : 'hover:bg-slate-100 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <FolderGit2 className="w-3.5 h-3.5 text-slate-500" />
              <span>{t.myProjects}</span>
            </div>
            <span className="text-[10px] font-mono tabular-nums text-slate-400">
              {projectsCount}
            </span>
          </button>

          {/* Collapsible secondary workspace tools to prevent option overload */}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => {
                setShowMoreWorkspace((v) => !v);
              }}
              aria-expanded={showMoreWorkspace}
              className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/40 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
            >
              <span>Workspace</span>
              {showMoreWorkspace ? (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>

            {showMoreWorkspace && (
              <div className="mt-0.5 space-y-0.5 pl-2">
                {/* বাংলা মন্তব্য: Plan & Usage ও Team & Members সাইডবার থেকে সরানো হয়েছে —
                    পেজ দুটো কোটা-বার, Boost limit ও Ctrl+K থেকে খোলা যায়। */}
                {/* বাংলা মন্তব্য: নিজের Gmail দিয়ে বানানো ফ্রি AI কী যোগ করে দৈনিক লিমিট বাড়ানোর ট্যাব (#65-এর ফিচার, নতুন ডিজাইনে ফেরত) */}
                <button
                  type="button"
                  onClick={() => onSelectTab('boost-limit')}
                  data-testid="sidebar-boost-limit"
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors cursor-pointer ${
                    activeTab === 'boost-limit' || activeTab === 'user-api-keys'
                      ? 'bg-slate-200/60 dark:bg-slate-800 text-slate-900 dark:text-white font-medium'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Zap className="w-4 h-4 text-amber-500" />
                    <span>{t.boostLimit}</span>
                  </div>
                  {isGuest && <Lock className="w-3 h-3 text-slate-400" />}
                </button>

                {/* বাংলা মন্তব্য: টেক্সট/কোড থেকে ভিডিও — আগে কোনো রুট ছিল না, তাই স্টুডিওতে পৌঁছানো যেত না। */}
                <button
                  type="button"
                  onClick={() => onSelectTab('video-studio')}
                  data-testid="sidebar-video-studio"
                  className={`w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                    activeTab === 'video-studio'
                      ? 'bg-slate-200/60 dark:bg-slate-800 text-slate-900 dark:text-white font-medium'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Film className="w-3.5 h-3.5 text-fuchsia-500" />
                  <span>{t.subviewVideoStudio}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onSelectTab('games')}
                  data-testid="sidebar-games"
                  className={`w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                    activeTab === 'games'
                      ? 'bg-slate-200/60 dark:bg-slate-800 text-slate-900 dark:text-white font-medium'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Gamepad2 className="w-3.5 h-3.5 text-cyan-500" />
                  <span>{t.subviewGames}</span>
                </button>

                <AiMemoryPanel
                  onOpen={() => onSelectTab('ai-memory')}
                  active={activeTab === 'ai-memory'}
                />
              </div>
            )}
          </div>
        </div>

        {/* Divider */}
        <div className="my-2 mx-3 border-t border-slate-200/70 dark:border-slate-800/70" />

        {/* Pinned & Recent Chats Lists (or search results) */}
        <div className="flex-1 min-h-0 overflow-y-auto px-2 space-y-3 pb-2">
          {isSearching ? (
            <div className="space-y-0.5" data-testid="sidebar-search-results">
              <div className="px-2 py-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Search className="w-3 h-3 text-cyan-500" />
                  <span>{t.sidebarSearchResults}</span>
                </span>
                <span className="font-mono tabular-nums">{searchResults.length}</span>
              </div>
              {searchResults.length === 0 ? (
                <div className="mx-1 px-3 py-2.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {t.sidebarSearchNoResults}
                </div>
              ) : (
                searchResults.map((r) => renderSessionRow(r.session, r.snippet))
              )}
            </div>
          ) : (
            <>
              {pinnedSessions.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 py-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <Pin className="w-3 h-3 text-amber-500" />
                      <span>{t.pinnedChats}</span>
                    </span>
                    <span className="font-mono tabular-nums">{pinnedSessions.length}</span>
                  </div>
                  {pinnedSessions.map((s) => renderSessionRow(s))}
                </div>
              )}

              <div className="space-y-0.5">
                <button
                  type="button"
                  data-testid="sidebar-recent-chats-toggle"
                  aria-expanded={!recentChatsHidden}
                  onClick={toggleRecentChatsHidden}
                  className="w-full px-2 py-1 rounded-md flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {recentChatsHidden ? (
                      <ChevronRight className="w-3 h-3 shrink-0" />
                    ) : (
                      <ChevronDown className="w-3 h-3 shrink-0" />
                    )}
                    <MessageSquare className="w-3 h-3 text-cyan-500 shrink-0" />
                    <span>{t.recentChats}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 shrink-0">
                    <span className="font-mono tabular-nums">{allRecentSessions.length}</span>
                    <span className="text-[9px] font-medium normal-case text-slate-400">
                      {recentChatsHidden ? 'Show' : 'Hide'}
                    </span>
                  </span>
                </button>

                {!recentChatsHidden && (
                  <div data-testid="sidebar-recent-chats-list" className="space-y-0.5">
                    {allRecentSessions.length === 0 ? (
                      <div className="mx-1 px-3 py-2.5 rounded-xl border border-dashed border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 text-[11px] text-slate-500 dark:text-slate-400">
                        <p className="leading-relaxed">{t.emptySidebarHint}</p>
                      </div>
                    ) : (
                      recentSessions.map((s) => renderSessionRow(s))
                    )}
                    {allRecentSessions.length > RECENT_CHATS_INITIAL && (
                      <button
                        type="button"
                        data-testid="sidebar-show-all-chats"
                        onClick={() => setShowAllRecent((v) => !v)}
                        className="w-full px-3 py-1.5 text-left text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showAllRecent
                          ? t.sidebarShowFewerChats
                          : `${t.sidebarShowAllChats} (${allRecentSessions.length})`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Streamlined Profile Popup, Theme & Account Footer */}
        <div
          ref={profileMenuRef}
          className="relative p-2.5 border-t border-[var(--theme-admin-border)] bg-transparent space-y-2"
        >
          {/* User / Guest Profile Popup Menu (Language, Theme, Settings, Get Apps & IDE) */}
          {profileMenuOpen && (
            <div
              data-testid="sidebar-user-menu-popover"
              role="menu"
              aria-label="Account and quick controls"
              className="absolute bottom-full left-2 right-2 mb-2 z-50 rounded-xl border theme-surface-strong shadow-xl p-2.5 space-y-2.5"
            >
              {/* Identity header */}
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--theme-admin-border)]">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-full theme-btn-primary flex items-center justify-center text-xs font-semibold shrink-0">
                    {isGuest ? 'G' : resolvedAvatar}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {isGuest ? t.guestPreview : resolvedUserName}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {isGuest ? 'Guest session' : authUser?.email || authUser?.plan || 'Pro'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen(false)}
                  aria-label="Close profile menu"
                  className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Language & Local Language Hierarchy + Theme Switcher */}
              <div className="space-y-2">
                <div className="rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 p-2 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={languageEditing ? 'sidebar-profile-language-select' : undefined}
                      className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                    >
                      <Globe className="w-3 h-3 theme-accent-text shrink-0" />
                      <span>{t.languageSelectLabel}</span>
                    </label>
                    {!languageEditing && (
                      <button
                        type="button"
                        data-testid="profile-menu-language-edit"
                        onClick={() => {
                          setDraftPrimaryLanguage(primaryLanguage);
                          setDraftBanglaVariant(activeBanglaVariant);
                          setLanguageEditing(true);
                        }}
                        className="text-[10px] font-semibold theme-accent-text hover:underline cursor-pointer"
                      >
                        {isBanglaActive ? 'পরিবর্তন' : 'Change'}
                      </button>
                    )}
                  </div>

                  {!languageEditing ? (
                    <div
                      data-testid="profile-menu-language-summary"
                      className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-100"
                    >
                      <span className="truncate">{savedLanguageSummary}</span>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <select
                        id="sidebar-profile-language-select"
                        data-testid="profile-menu-language-select"
                        aria-label={t.languageSelectLabel}
                        value={draftPrimaryLanguage}
                        onChange={(e) => setDraftPrimaryLanguage(e.target.value as AppLanguage)}
                        className="w-full px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[var(--theme-accent)] cursor-pointer"
                      >
                        {primaryLanguageOptions().map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                            {opt.description && opt.description !== opt.label
                              ? ` · ${opt.description}`
                              : ''}
                          </option>
                        ))}
                      </select>

                      {isBanglaLanguage(draftPrimaryLanguage) && (
                        <div className="pt-1 border-t border-slate-200/70 dark:border-slate-800/80 space-y-1">
                          <label
                            htmlFor="sidebar-profile-local-language-select"
                            className="block text-[10px] font-medium text-slate-500 dark:text-slate-400"
                          >
                            ↳ {t.banglaVariantLabel}
                          </label>
                          <select
                            id="sidebar-profile-local-language-select"
                            data-testid="profile-menu-local-language-select"
                            aria-label={t.banglaVariantLabel}
                            value={draftBanglaVariant}
                            onChange={(e) =>
                              setDraftBanglaVariant(e.target.value as BanglaVariantId)
                            }
                            className="w-full px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[var(--theme-accent)] cursor-pointer"
                          >
                            {banglaVariantOptions().map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-1.5 pt-1">
                        <button
                          type="button"
                          data-testid="profile-menu-language-cancel"
                          onClick={() => setLanguageEditing(false)}
                          className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {isBanglaActive ? 'বাতিল' : 'Cancel'}
                        </button>
                        <button
                          type="button"
                          data-testid="profile-menu-language-save"
                          onClick={handleSaveLanguageSelection}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md theme-btn-primary text-[11px] font-semibold cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          <span>{isBanglaLanguage(draftPrimaryLanguage) ? 'সেভ' : 'Save'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Theme Picker moved cleanly inside profile popup */}
                <div data-testid="profile-menu-theme-row">
                  <ThemeControlPopover
                    fullWidth
                    align="left"
                    placement="top"
                    triggerLabel={t.themeShort}
                    onOpenSettings={() => {
                      setProfileMenuOpen(false);
                      onSelectTab('user-settings');
                    }}
                  />
                </div>
              </div>

              {/* Settings action */}
              <div className="space-y-1">
                <button
                  type="button"
                  role="menuitem"
                  data-testid="profile-menu-settings-btn"
                  onClick={() => {
                    setProfileMenuOpen(false);
                    onSelectTab('user-settings');
                  }}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                    activeTab === 'user-settings'
                      ? 'bg-slate-200/70 dark:bg-slate-800 text-slate-900 dark:text-white font-semibold'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 font-medium'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Settings className="w-4 h-4 text-slate-500 shrink-0" />
                    <span>{t.settings}</span>
                  </span>
                  {isGuest && <Lock className="w-3 h-3 text-slate-400" />}
                </button>
              </div>

              {/* Get Apps & IDE Card inside popup */}
              <div className="pt-1 border-t border-slate-100 dark:border-slate-800">
                <PlatformDownloadsCard variant="compact" />
              </div>
            </div>
          )}
          {isGuest ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-1.5">
                {/* বাংলা মন্তব্য (#512): এটি শুধু status — নিচের বোতামই একমাত্র primary sign-in CTA। */}
                <div
                  data-testid="sidebar-guest-status"
                  className="flex items-center gap-1.5 text-left min-w-0"
                >
                  <span
                    aria-hidden="true"
                    className="w-6 h-6 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center text-[11px] font-semibold shrink-0"
                  >
                    G
                  </span>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {t.guestPreview}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {t.guestSessionLimited}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    data-testid="sidebar-guest-menu-trigger"
                    aria-expanded={profileMenuOpen}
                    aria-label="Open quick menu"
                    title="Theme, Language & Apps"
                    onClick={() => setProfileMenuOpen((v) => !v)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  {inlineLoginOpen && (
                    <button
                      type="button"
                      onClick={() => setInlineLoginOpen(false)}
                      aria-label="Close direct sign-in"
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {inlineLoginOpen ? (
                <form
                  onSubmit={(e) => void handleInlineGuestLogin(e)}
                  aria-label="Sign in"
                  className="p-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white/85 dark:bg-slate-950/80 space-y-1.5"
                >
                  <input
                    type="email"
                    required
                    autoFocus
                    autoComplete="username"
                    aria-label="Email address"
                    value={inlineEmail}
                    onChange={(e) => setInlineEmail(e.target.value)}
                    placeholder="Email address"
                    className="w-full px-2.5 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-[var(--theme-accent)]"
                  />
                  <div className="relative">
                    <input
                      type={showInlinePassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      aria-label="Password"
                      value={inlinePassword}
                      onChange={(e) => setInlinePassword(e.target.value)}
                      placeholder="Password"
                      className="w-full pl-2.5 pr-8 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-[var(--theme-accent)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowInlinePassword((v) => !v)}
                      aria-label={showInlinePassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showInlinePassword ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  {inlineError && (
                    <p role="alert" className="text-[10px] text-rose-500 dark:text-rose-400 px-0.5">
                      {inlineError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="w-full py-1.5 px-3 rounded-lg theme-btn-primary text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>{authLoading ? 'Signing in…' : 'Sign In'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestAuth?.('Create an Account')}
                    className="w-full text-center text-[10px] text-slate-500 dark:text-slate-400 hover:text-[var(--theme-accent)] pt-0.5 cursor-pointer"
                  >
                    Need an account? Sign Up →
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={openSignIn}
                  className="w-full py-1.5 px-3 rounded-xl theme-btn-primary text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>{t.signInSignUp}</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Direct Admin Console bar alongside Monthly Credits (outside popup) */}
              {isAdminAccount && (
                <button
                  type="button"
                  data-testid="sidebar-admin-console-btn"
                  onClick={() => {
                    useAuthStore.setState({ currentRole: 'admin' });
                    safeStorage.setItem('supremeai_studio_user_role', 'admin');
                    onSelectTab('admin-overview');
                  }}
                  title={t.cpGroupAdmin}
                  className={`w-full text-left px-1 py-1 rounded-md transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                    activeTab.startsWith('admin-') || activeTab === 'admin-overview'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0 text-[10px] font-medium">
                    <ShieldCheck className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="truncate">{t.cpGroupAdmin}</span>
                  </span>
                  <span className="text-[10px] font-mono tabular-nums text-amber-600 dark:text-amber-400 shrink-0">
                    Admin
                  </span>
                </button>
              )}

              {/* Slim Monthly Quota Mini-Bar — redirects to Boost your limit (Free + Paid options) */}
              <button
                type="button"
                data-testid="sidebar-monthly-credits-btn"
                onClick={() => onSelectTab('boost-limit')}
                className="w-full text-left px-1 py-0.5 rounded-md hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors cursor-pointer space-y-1"
                title={t.boostLimit}
              >
                <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                  <span>{t.monthlyCredits}</span>
                  <span className="font-mono tabular-nums">
                    {usagePercent}% {t.usedSuffix}
                  </span>
                </div>
                <div className="w-full h-1 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      usagePercent > 85 ? 'bg-amber-500' : 'bg-[var(--theme-accent)]'
                    }`}
                    style={{ width: `${usagePercent}%` }}
                  />
                </div>
              </button>

              {/* Clean Profile Trigger (opens Popup Menu with Theme, Language & Settings) + Sign Out */}
              <div className="flex items-center justify-between gap-1.5 pt-0.5">
                <button
                  type="button"
                  data-testid="sidebar-user-menu-trigger"
                  aria-haspopup="menu"
                  aria-expanded={profileMenuOpen}
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left px-1.5 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800/70 cursor-pointer group transition-colors"
                  title="Account menu, theme, language & settings"
                >
                  <div className="w-7 h-7 rounded-full theme-btn-primary flex items-center justify-center text-xs font-semibold shrink-0">
                    {resolvedAvatar}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div
                      data-testid="sidebar-user-name"
                      className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate group-hover:text-[var(--theme-accent)] transition-colors"
                    >
                      {resolvedUserName}
                    </div>
                    <div className="text-[10px] theme-accent-text font-medium truncate">
                      {isAdminAccount ? 'Admin · Enterprise' : authUser?.plan || 'Pro'}
                    </div>
                  </div>
                  <ChevronUp
                    className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                      profileMenuOpen ? 'rotate-180 text-slate-700 dark:text-slate-200' : ''
                    }`}
                  />
                </button>

                {onSignOut && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={onSignOut}
                      title={t.signOutBtn}
                      aria-label="Sign out of account"
                      className="p-1.5 text-slate-400 hover:text-rose-500 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </aside>
      <DangerConfirmModal
        dangerConfirm={
          pendingDelete
            ? {
                action: 'delete_session',
                title: t.sidebarDeleteChatTitle,
                description: t.sidebarDeleteChatDescription.replace(
                  '{title}',
                  pendingDelete.title || t.newChat
                ),
                confirmLabel: t.sidebarDeleteChatConfirm,
              }
            : null
        }
        isRunning={false}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target) onDeleteSession(target.id);
        }}
      />
    </>
  );
};
