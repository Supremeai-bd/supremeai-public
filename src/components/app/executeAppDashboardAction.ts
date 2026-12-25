// বাংলা মন্তব্য: ভয়েস, সিমান্টিক ইনটেন্ট ও ড্যাশবোর্ড কমান্ড অ্যাকশন ডিসপ্যাচার।

import { useAppPreferencesStore } from '../../stores/useAppPreferencesStore';
import { useChatStore } from '../../stores/useChatStore';
import { LIVE_THEMES, type LiveThemeId, useThemeStore } from '../../stores/useThemeStore';
import { toast } from '../../stores/useToastStore';
import type { DashboardActionType } from '../../services/intentOrchestrator';
import { FOCUS_CHAT_SEARCH_EVENT } from '../../utils/chatSearch';
import {
  isAiLabSectionId,
  useAiLabSeedStore,
  type AiLabSectionId,
  type AiLabSeedImage,
} from '../../stores/useAiLabSeedStore';
import { runLatestCodeFromMessages } from '../../utils/runLatestCode';
import {
  isVideoSeedAspectRatio,
  useVideoStudioSeedStore,
  type VideoSeedAspectRatio,
} from '../../stores/useVideoStudioSeedStore';
import { isBanglaAppLanguage } from '../../utils/appLanguage';

export interface DashboardActionContext {
  effectiveRole: 'admin' | 'user';
  createNewSession: () => void;
  setActiveTab: (tab: string) => void;
  handleSelectTab: (tab: string) => void;
  setDockOpen: (open: boolean) => void;
  setSidebarOpen: (open: boolean) => void;
  handleToggleJarvis: (forceNext?: boolean) => void;
}

export function executeAppDashboardAction(
  action: DashboardActionType,
  lang: 'en' | 'bn' | 'banglish',
  payload: string | undefined,
  ctx: DashboardActionContext
): boolean {
  // বাংলা মন্তব্য (root-fix): ডায়ালেক্ট কোড (bn-raj…) বাংলা-শাখায় পড়বে — শেয়ার্ড হেল্পার।
  const bn = isBanglaAppLanguage(lang);
  switch (action) {
    case 'toggle_dark_mode':
      useThemeStore.getState().setThemeMode('dark');
      toast.success(
        bn ? 'ডার্ক মোড চালু' : 'Dark Mode Active',
        bn ? 'থিম ডার্ক মোডে পরিবর্তন করা হয়েছে।' : 'Switched workspace theme to dark mode.'
      );
      return true;
    case 'toggle_light_mode':
      useThemeStore.getState().setThemeMode('light');
      toast.success(
        bn ? 'লাইট মোড চালু' : 'Light Mode Active',
        bn ? 'থিম লাইট মোডে পরিবর্তন করা হয়েছে।' : 'Switched workspace theme to light mode.'
      );
      return true;
    case 'switch_lang_bn':
      useAppPreferencesStore.getState().setLanguage('bn');
      toast.success('ভাষা পরিবর্তন', 'এখন থেকে বাংলা ভাষা সক্রিয় থাকবে।');
      return true;
    case 'switch_lang_en':
      useAppPreferencesStore.getState().setLanguage('en');
      toast.success('Language Switched', 'Interface & replies switched to English.');
      return true;
    case 'set_live_theme': {
      const matchedTheme = payload && LIVE_THEMES.find((th) => th.id === payload);
      if (matchedTheme) {
        useThemeStore.getState().setLiveTheme(matchedTheme.id as LiveThemeId);
        toast.success(
          bn ? 'থিম পরিবর্তন' : 'Theme Updated',
          bn
            ? `${matchedTheme.name} চালু করা হয়েছে।`
            : `Switched scenic theme to ${matchedTheme.name}.`
        );
        return true;
      }
      return false;
    }
    case 'toggle_theme_motion': {
      const nextMotion = !useThemeStore.getState().liveMotion;
      useThemeStore.getState().setLiveMotion(nextMotion);
      toast.info(
        nextMotion ? 'Live Screen Active' : 'Still Background',
        nextMotion ? 'Background motion resumed.' : 'Switched to distraction-free still background.'
      );
      return true;
    }
    case 'new_chat':
      ctx.createNewSession();
      ctx.setActiveTab('chat');
      return true;
    case 'open_projects':
      ctx.handleSelectTab('user-projects');
      return true;
    case 'open_workspace_dock':
      ctx.setActiveTab('chat');
      ctx.setDockOpen(true);
      return true;
    case 'run_last_code': {
      const chatState = useChatStore.getState();
      const session =
        chatState.sessions.find((s) => s.id === chatState.activeSessionId) || chatState.sessions[0];
      const ran = runLatestCodeFromMessages(session?.messages);
      if (ran === 'none') return false;
      ctx.setActiveTab('chat');
      return true;
    }
    case 'disable_jarvis':
      ctx.handleToggleJarvis(false);
      return true;
    case 'toggle_voice':
      ctx.handleToggleJarvis();
      toast.info(
        bn ? 'ভয়েস মোড' : 'Voice Mode',
        bn ? 'লাইভ ভয়েস ও জার্ভিস পরিবর্তন করা হয়েছে।' : 'Toggled JARVIS & Live Voice companion.'
      );
      return true;
    case 'open_usage':
      ctx.handleSelectTab('user-billing');
      return true;
    case 'open_knowledge':
      ctx.handleSelectTab('ai-memory');
      return true;
    case 'open_settings':
      ctx.handleSelectTab('user-settings');
      return true;
    case 'open_history':
      ctx.handleSelectTab('chat');
      ctx.setSidebarOpen(true);
      window.dispatchEvent(new Event(FOCUS_CHAT_SEARCH_EVENT));
      return true;
    case 'open_admin_health':
      if (ctx.effectiveRole === 'admin') {
        ctx.handleSelectTab('health-monitor');
        return true;
      }
      return false;
    case 'open_admin_ai':
      if (ctx.effectiveRole === 'admin') {
        ctx.handleSelectTab('llm-gateway');
        return true;
      }
      return false;
    case 'open_admin_security':
      if (ctx.effectiveRole === 'admin') {
        ctx.handleSelectTab('security');
        return true;
      }
      return false;
    case 'open_ai_lab': {
      // বাংলা মন্তব্য: chat থেকে Lab feature চালু — payload JSON {section, seed, image?}।
      // খারাপ payload হলে সৎভাবে Lab খুলে দিই (seed ছাড়া), চালু হওয়া আটকায় না।
      let section: AiLabSectionId = 'deep-research';
      let seed = '';
      let image: AiLabSeedImage | undefined;
      try {
        const parsed = payload ? (JSON.parse(payload) as Record<string, unknown>) : null;
        if (parsed && isAiLabSectionId(parsed.section)) {
          section = parsed.section;
          seed = typeof parsed.seed === 'string' ? parsed.seed : '';
          const rawImage = parsed.image as
            { name?: unknown; mimeType?: unknown; data?: unknown } | undefined;
          if (
            rawImage &&
            typeof rawImage.name === 'string' &&
            typeof rawImage.mimeType === 'string' &&
            typeof rawImage.data === 'string' &&
            rawImage.data
          ) {
            image = { name: rawImage.name, mimeType: rawImage.mimeType, data: rawImage.data };
          }
        }
      } catch {
        // খারাপ payload: default section-এ Lab খুলবে, seed খালি।
      }
      useAiLabSeedStore.getState().setSeed({ section, query: seed, image });
      ctx.handleSelectTab('ai-lab');
      toast.info(
        bn ? 'AI Lab' : 'AI Lab',
        bn ? 'Chat থেকে AI Lab feature চালু করা হয়েছে।' : 'AI Lab feature launched from chat.'
      );
      return true;
    }
    case 'open_video_studio': {
      // বাংলা মন্তব্য: chat থেকে ভিডিও নির্দেশ — payload JSON {idea, aspectRatio?}।
      // idea থাকলে studio storyboard auto-generate করে; খালি/খারাপ payload-এ
      // শুধু studio খোলে (draft আগেরটাই থাকে)।
      let idea = '';
      let aspectRatio: VideoSeedAspectRatio | undefined;
      try {
        const parsed = payload ? (JSON.parse(payload) as Record<string, unknown>) : null;
        if (parsed && typeof parsed.idea === 'string') idea = parsed.idea.trim();
        if (parsed && isVideoSeedAspectRatio(parsed.aspectRatio)) {
          aspectRatio = parsed.aspectRatio;
        }
      } catch {
        // খারাপ payload: seed ছাড়াই studio খুলবে।
      }
      useVideoStudioSeedStore.getState().setSeed({ idea, aspectRatio });
      ctx.handleSelectTab('video-studio');
      toast.info(
        bn ? 'ভিডিও স্টুডিও' : 'Video Studio',
        idea
          ? bn
            ? 'Chat থেকে idea নিয়ে ভিডিও তৈরি করা হচ্ছে…'
            : 'Creating your video from the chat idea…'
          : bn
            ? 'Video Studio খোলা হয়েছে।'
            : 'Video Studio opened.'
      );
      return true;
    }
    case 'open_admin_releases':
      if (ctx.effectiveRole === 'admin') {
        ctx.handleSelectTab('github-pipeline');
        return true;
      }
      return false;
    default:
      return false;
  }
}
