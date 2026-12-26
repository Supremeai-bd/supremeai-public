import type { KnowledgeDoc } from '../types';
import {
  detectDirectDashboardActionWithPayload,
  detectPromptLanguage,
  orchestrateUserIntent,
  type DashboardActionMatch,
  type IntentOrchestrationResult,
} from '../services/intentOrchestrator';
import { parseSmartIntent } from './chatAutoIntent';
import { shouldRouteToAutonomousAgent } from '../shared/agentTypes';
import {
  analyzeVoiceCommand,
  cleanVoiceTranscript,
  detectSpeechControlCommand,
  stripVoiceWakePrefix,
} from '../shared/voiceIntent';

/**
 * বাংলা মন্তব্য: JARVIS বাটন ও ভয়েস-কমান্ড রাউটিংয়ের একক ও বিশুদ্ধ লজিক (Pure Module)।
 *
 * এখানে দুইটি মূল সমস্যার স্থায়ী সমাধান করা হয়েছে:
 *   ১. JARVIS অন/অফ বাটন ডিসিঙ্ক বাগ: আগে `jarvisEnabled` (localStorage) এবং
 *      `isLiveVoiceOpen` (RAM) আলাদা ছিল। ফলে পেজ রিলোডের পর `jarvisEnabled=true`
 *      থাকলেও `isLiveVoiceOpen=false` থাকায় অফ ক্লিকেও লাইভ ভয়েস অন হয়ে যেত!
 *      এখন দুটোই একটিমাত্র state machine (`computeJarvisToggleState`) দিয়ে চলে।
 *   ২. মুখে বললে টাস্ক এক্সিকিউশন: শুধু চ্যাট নয় — ব্যবহারকারী মুখে কোনো ড্যাশবোর্ড
 *      কমান্ড বা কাজ ("অ্যাপ বানাও", "সার্চ করো", "ডার্ক মোড দাও", "শিডিউল করো") বললে
 *      স্বয়ংক্রিয়ভাবে আসল টাস্ক এক্সিকিউশন পাইপলাইনে রাউট হয়।
 */

export interface JarvisToggleTransition {
  nextJarvisEnabled: boolean;
  nextLiveVoiceOpen: boolean;
  action: 'enable' | 'disable';
}

export function computeJarvisToggleState(
  currentJarvisEnabled: boolean,
  currentLiveVoiceOpen: boolean
): JarvisToggleTransition {
  // বাংলা মন্তব্য: যেকোনো একটি চালু থাকলেই ক্লিক করলে সম্পূর্ণ বন্ধ (OFF) হবে;
  // সম্পূর্ণ বন্ধ থাকলে ক্লিক করলে উভয়ই একসাথে চালু (ON) হবে।
  const isAnyActive = Boolean(currentJarvisEnabled || currentLiveVoiceOpen);
  const next = !isAnyActive;
  return {
    nextJarvisEnabled: next,
    nextLiveVoiceOpen: next,
    action: next ? 'enable' : 'disable',
  };
}

export type SpokenCommandKind = 'dashboard_action' | 'autonomous_task' | 'live_chat';

export interface SpokenCommandClassification {
  kind: SpokenCommandKind;
  cleanedTranscript: string;
  language: 'en' | 'bn' | 'banglish';
  dashboardMatch: DashboardActionMatch;
  /**
   * বাংলা মন্তব্য: "একটু আস্তে বলো", "আবার বলো" জাতীয় কথা-বলার নিয়ন্ত্রণ — এটি ড্যাশবোর্ড
   * অ্যাকশন নয়, তাই প্রেসেট থিম/ভাষা বদলের সাথে মিশে যায় না (আলাদা ধরা হয়)।
   */
  spokenControl?: 'slower' | 'faster' | 'louder' | 'quieter' | 'repeat';
  primaryGoal:
    | 'chat'
    | 'build_app'
    | 'deep_research'
    | 'live_web'
    | 'file_analysis'
    | 'schedule_task'
    | 'dashboard_action'
    | 'generate_image';
  autoOpenDockTab: 'none' | 'preview' | 'code' | 'browser' | 'schedule';
  shouldInterruptLiveReply: boolean;
  /**
   * বাংলা মন্তব্য: semantic analyzer-এর পূর্ণ intent — শুধু analyzer উত্তর
   * দিলেই (source==='gemini') সেট হয়। App.tsx autonomous task-এ এটা reuse
   * করে দ্বিতীয় analyzer call এড়ায়; keyword fallback path-এ undefined।
   */
  intent?: IntentOrchestrationResult;
}

const SPOKEN_BUILD_REGEX =
  /\b(build|create|make|design|develop|generate)\s+(?:me\s+)?(?:a|an|the)?\s*(?:\w+\s+){0,3}(?:app|website|site|web\s*app|dashboard|page|tool|calculator|game|portal|store|shop|form|bot|component)\b|\b(?:app|website|site|dashboard|hisab|dokan|store|portfolio|software|calculator)\b.*\b(banao|banabo|banai|create|build|make|dao|chai|lagbe)\b|(?:অ্যাপ|ওয়েবসাইট|সাইট|ড্যাশবোর্ড|সফটওয়্যার|টুল|ফর্ম|ক্যালকুলেটর).*(?:বানাও|তৈরি|দাও|করো)/i;

const SPOKEN_SEARCH_OR_NEWS_REGEX =
  /\b(search|look\s*up|find\s+out|google|weather|forecast|latest\s+(?:news|version|release|updates?)|today'?s?\s+(?:news|weather|price|score)|news\s+about|stock\s+price|gold\s+price|live\s+score|browse|open\s+https?:\/\/)\b|\b(ajker|ekhonkar|khobor|abohawa|dam|price|search\s*koro|khuje\s*dao)\b|(?:আজকের|এখনকার|সর্বশেষ|খবর|আবহাওয়া|দাম|সার্চ\s*করো|খুঁজে\s*দাও)/i;

const SPOKEN_DEEP_RESEARCH_REGEX =
  /\b(deep\s*research|comprehensive\s+research|detailed\s+report|market\s+analysis|in[\s-]depth\s+study)\b|(?:ডিপ\s*রিসার্চ|বিস্তারিত\s*রিপোর্ট|গবেষণা\s*করো)/i;

const CASUAL_CONVERSATION_REGEX =
  /^(?:how\s+are\s+you(?:\s+doing)?|what'?s\s+up|good\s+(?:morning|afternoon|evening|night)|hello|hi|hey|thank\s*you|thanks|কেমন\s*আছো|ভালো\s*আছো|ধন্যবাদ)\b/i;

/**
 * বাংলা মন্তব্য: ভয়েস থেকে আসা ট্রান্সক্রিপ্ট বিশ্লেষণ করে সিদ্ধান্ত নেয় এটি কি:
 *   - 'dashboard_action' (সাথে সাথে UI/সেটিংস/থিম পরিবর্তন)
 *   - 'autonomous_task' (অ্যাপ বিল্ড, ওয়েব সার্চ, শিডিউল বা অটোনমাস এজেন্ট টাস্ক)
 *   - 'live_chat' (সাধারণ কথোপকথন — Gemini Live নিজ থেকেই কথা বলে উত্তর দেবে)
 */
export async function classifySpokenJarvisCommand(params: {
  transcript: string;
  isAdmin?: boolean;
  workspaceFileCount?: number;
  knowledgeDocs?: KnowledgeDoc[];
}): Promise<SpokenCommandClassification> {
  // বাংলা মন্তব্য: STT কাঁচা টেক্সট → shared cleaner → wake-word strip। আগে `ধন্যবাদ.`,
  // `Thank you for watching!`, স্টটার ("আমি আমি") বা ভাঙা যুক্তাক্ষর সরাসরি ইনটেন্টে যেত।
  const raw = cleanVoiceTranscript(params.transcript || '');
  const language = detectPromptLanguage(stripVoiceWakePrefix(raw));
  const isAdmin = Boolean(params.isAdmin);

  // বাংলা মন্তব্য (root-fix): wake-word স্ট্রিপ করা টেক্সটই ইংরেজি ম্যাচারে যায়, কিন্তু
  // spoken-matcher-কে **raw** দিতে হয় — নইলে "জার্ভিস বন্ধ" strip হয়ে "বন্ধ" থাকত এবং
  // disable_jarvis মিস হতো। `analyzeVoiceCommand` নিজেই ভেতরে prefix স্ট্রিপ করে।
  const directMatch = detectDirectDashboardActionWithPayload(stripVoiceWakePrefix(raw), isAdmin);
  const voiceCommand = analyzeVoiceCommand({ transcript: raw, isAdmin, directMatch });
  const cleanedTranscript = voiceCommand.cleanedTranscript;
  const dashboardMatch: DashboardActionMatch =
    voiceCommand.kind === 'dashboard_action'
      ? { action: voiceCommand.dashboardAction, payload: voiceCommand.dashboardPayload }
      : directMatch;
  if (dashboardMatch.action !== 'none') {
    return {
      kind: 'dashboard_action',
      cleanedTranscript,
      language,
      dashboardMatch,
      primaryGoal: 'dashboard_action',
      autoOpenDockTab: dashboardMatch.action === 'open_workspace_dock' ? 'preview' : 'none',
      shouldInterruptLiveReply: true,
    };
  }

  // বাংলা মন্তব্য: কথা-বলার পেস/ভলিউম নিয়ন্ত্রণ — conversational, তাই চ্যাট টাস্ক নয়।
  const spokenControl = detectSpeechControlCommand(cleanedTranscript);
  if (spokenControl) {
    return {
      kind: 'live_chat',
      cleanedTranscript,
      language,
      dashboardMatch,
      spokenControl,
      primaryGoal: 'chat',
      autoOpenDockTab: 'none',
      shouldInterruptLiveReply: false,
    };
  }

  if (CASUAL_CONVERSATION_REGEX.test(cleanedTranscript)) {
    return {
      kind: 'live_chat',
      cleanedTranscript,
      language,
      dashboardMatch,
      primaryGoal: 'chat',
      autoOpenDockTab: 'none',
      shouldInterruptLiveReply: false,
    };
  }

  // Analyzer-first task routing: the same semantic intent analyzer typed
  // chat uses now decides autonomous_task vs live_chat from meaning, not
  // spoken keyword templates. Instant paths above (dashboard actions,
  // speech control, casual openers) stay local for zero-latency voice UX;
  // the analyzer result is attached as `intent` so App.tsx reuses it
  // instead of analyzing the same transcript a second time. When the
  // analyzer is unreachable its result is heuristic and we fall through
  // to the keyword fallback below.
  try {
    const analyzed = await orchestrateUserIntent({
      promptText: cleanedTranscript,
      knowledgeDocs: params.knowledgeDocs || [],
      isAdmin,
      voice: true,
    });
    if (analyzed.source === 'gemini') {
      const analyzedLanguage = analyzed.inferredLanguage || language;
      if (analyzed.dashboardAction && analyzed.dashboardAction !== 'none') {
        return {
          kind: 'dashboard_action',
          cleanedTranscript,
          language: analyzedLanguage,
          dashboardMatch: { action: analyzed.dashboardAction, payload: analyzed.actionPayload },
          intent: analyzed,
          primaryGoal: 'dashboard_action',
          autoOpenDockTab: analyzed.dashboardAction === 'open_workspace_dock' ? 'preview' : 'none',
          shouldInterruptLiveReply: true,
        };
      }
      const taskGoal: SpokenCommandClassification['primaryGoal'] | null =
        analyzed.primaryGoal === 'build_app' ||
        analyzed.primaryGoal === 'deep_research' ||
        analyzed.primaryGoal === 'live_web' ||
        analyzed.primaryGoal === 'schedule_task' ||
        analyzed.primaryGoal === 'generate_image'
          ? analyzed.primaryGoal
          : analyzed.enableProjectBuilder
            ? 'build_app'
            : analyzed.enableDeepResearch
              ? 'deep_research'
              : analyzed.autoOpenDockTab === 'schedule'
                ? 'schedule_task'
                : analyzed.enableSearchGrounding
                  ? 'live_web'
                  : null;
      const isMultiStep = shouldRouteToAutonomousAgent({
        promptText: cleanedTranscript,
        intent: analyzed,
        hasAttachments: false,
        deepResearch: Boolean(analyzed.enableDeepResearch),
        workspaceFileCount: params.workspaceFileCount || 0,
      });
      if (taskGoal || isMultiStep) {
        return {
          kind: 'autonomous_task',
          cleanedTranscript,
          language: analyzedLanguage,
          dashboardMatch,
          intent: analyzed,
          primaryGoal: taskGoal ?? 'chat',
          autoOpenDockTab: analyzed.autoOpenDockTab,
          shouldInterruptLiveReply: true,
        };
      }
      return {
        kind: 'live_chat',
        cleanedTranscript,
        language: analyzedLanguage,
        dashboardMatch,
        intent: analyzed,
        primaryGoal: 'chat',
        autoOpenDockTab: 'none',
        shouldInterruptLiveReply: false,
      };
    }
  } catch {
    // Analyzer threw unexpectedly — keyword fallback below still classifies.
  }

  // Keyword fallback (only when the semantic analyzer was unavailable):
  // spoken build/search/research/schedule templates from before the
  // analyzer-first routing. Kept so voice classification still works
  // fully offline with the same decisions as before.
  const smartIntent = parseSmartIntent({
    promptText: cleanedTranscript,
    knowledgeDocs: params.knowledgeDocs || [],
    enableKnowledgeGroundingPref: true,
  });

  const isBuild = smartIntent.enableProjectBuilder || SPOKEN_BUILD_REGEX.test(cleanedTranscript);
  const isResearch =
    smartIntent.enableDeepResearch || SPOKEN_DEEP_RESEARCH_REGEX.test(cleanedTranscript);
  const isSearch = SPOKEN_SEARCH_OR_NEWS_REGEX.test(cleanedTranscript);
  const isMultiStep = shouldRouteToAutonomousAgent({
    promptText: cleanedTranscript,
    hasAttachments: false,
    deepResearch: isResearch,
    workspaceFileCount: params.workspaceFileCount || 0,
  });
  const isSchedule =
    /\b(schedule|remind\s*me|every\s*day|daily|weekly|cron|protidin|প্রতিদিন|শিডিউল|রিমাইন্ডার)\b/i.test(
      cleanedTranscript
    );

  if (isSchedule || isMultiStep || isBuild || isResearch || isSearch) {
    const primaryGoal = isSchedule
      ? 'schedule_task'
      : isResearch
        ? 'deep_research'
        : isBuild
          ? 'build_app'
          : isSearch
            ? 'live_web'
            : 'chat';

    const autoOpenDockTab = isSchedule
      ? 'schedule'
      : isBuild
        ? 'preview'
        : smartIntent.enableLiveArtifactSync
          ? 'code'
          : 'none';

    return {
      kind: 'autonomous_task',
      cleanedTranscript,
      language,
      dashboardMatch,
      primaryGoal,
      autoOpenDockTab,
      shouldInterruptLiveReply: true,
    };
  }

  return {
    kind: 'live_chat',
    cleanedTranscript,
    language,
    dashboardMatch,
    primaryGoal: 'chat',
    autoOpenDockTab: 'none',
    shouldInterruptLiveReply: false,
  };
}
