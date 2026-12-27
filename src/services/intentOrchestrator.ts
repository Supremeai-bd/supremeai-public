import type { ChatAttachment, ChatMessage, KnowledgeDoc, WorkbenchThinkingLevel } from '../types';
import { resolveApiUrl } from '../config/env';
import {
  analyzeVoiceCommand,
  cleanVoiceTranscript,
  resolveSttLanguageHint,
  SPOKEN_DARK_MODE_RE,
  SPOKEN_LANG_BN_RE,
  SPOKEN_LANG_EN_RE,
  SPOKEN_LIGHT_MODE_RE,
} from '../shared/voiceIntent';
import { isBanglaAppLanguage } from '../utils/appLanguage';
import { detectBengaliOrBanglish } from '../shared/speechText';
import { parseSmartIntent, type SmartIntentResult } from '../utils/chatAutoIntent';
import { sanitizeAnswerSources, type AnswerSourceId } from './answerSources';
import type { AiLabSectionId, AiLabSeedImage } from '../stores/useAiLabSeedStore';
import type { VideoSeedAspectRatio } from '../stores/useVideoStudioSeedStore';
import { getWorkspaceAuthHeaders } from '../utils/workspaceAuth';
import { safeStorage } from '../utils/safeStorage';

export type IntentPrimaryGoal =
  | 'chat'
  | 'build_app'
  | 'deep_research'
  | 'live_web'
  | 'file_analysis'
  | 'schedule_task'
  | 'dashboard_action'
  | 'generate_image';

export type AutoDockTab = 'none' | 'preview' | 'code' | 'browser' | 'schedule';

export type DashboardActionType =
  | 'none'
  | 'toggle_dark_mode'
  | 'toggle_light_mode'
  | 'switch_lang_bn'
  | 'switch_lang_en'
  | 'set_live_theme'
  | 'toggle_theme_motion'
  | 'new_chat'
  | 'open_projects'
  | 'open_workspace_dock'
  | 'run_last_code'
  | 'disable_jarvis'
  | 'open_usage'
  | 'open_settings'
  | 'open_knowledge'
  | 'open_history'
  | 'open_admin_health'
  | 'open_admin_ai'
  | 'open_admin_security'
  | 'open_admin_releases'
  | 'toggle_voice'
  | 'open_ai_lab'
  | 'open_video_studio';

export interface DashboardActionMatch {
  action: DashboardActionType;
  payload?: string;
}

export interface PendingClarification {
  id: string;
  originalPrompt: string;
  question: string;
  options: string[];
  language: 'en' | 'bn' | 'banglish';
  attachment?: ChatAttachment;
  attachments?: ChatAttachment[];
}

export interface IntentOrchestrationResult extends SmartIntentResult {
  primaryGoal: IntentPrimaryGoal;
  autoOpenDockTab: AutoDockTab;
  dashboardAction: DashboardActionType;
  actionPayload?: string;
  needsClarification: boolean;
  clarificationQuestion?: string;
  clarificationOptions?: string[];
  planSummary: string;
  inferredLanguage: 'en' | 'bn' | 'banglish';
  inferredTopic?: string;
  source: 'gemini' | 'heuristic';
  /** বাংলা মন্তব্য: semantic planner (analyzer) বা signals fallback — কোন কোন
   *  in-app knowledge store থেকে উত্তর collect করতে হবে। */
  answerSources: AnswerSourceId[];
  /** Semantic contract v2 (Tiny Brain): meaning-only advisory fields from the
   *  analyzer. Present only when the analyzer supplied them; local heuristic
   *  detectors remain the fallback and structural validators still own URLs,
   *  cron expressions, counts and other payload details. */
  brainGoal?: string;
  confidence?: number;
  abstain?: boolean;
  semanticFeatures?: SemanticFeatureId[];
  preferredCapabilities?: string[];
  /** Analyzer-decided answer-length preference (meaning, any language).
   *  Present only when the semantic analyzer supplied it; the memory
   *  regex signals remain fallback-only when it is absent. */
  preferredResponseStyle?: 'concise' | 'detailed';
}

/**
 * Structural feature registry (dispatch surface, NOT intent vocabulary).
 * The analyzer picks IDs by meaning; unknown IDs are dropped client-side so
 * a hallucinated feature can never dispatch. Mirrors SEMANTIC_FEATURE_IDS in
 * src/api/routes/media.ts — keep the two in sync.
 */
export const SEMANTIC_FEATURE_IDS = [
  'generate_image',
  'edit_image',
  'animate_image',
  'deep_research',
  'smart_search',
  'create_video',
  'open_browser',
  'create_schedule',
  'dashboard_control',
  'theme_style',
  'run_last_code',
  'citation_search',
] as const;
export type SemanticFeatureId = (typeof SEMANTIC_FEATURE_IDS)[number];

const SEMANTIC_FEATURE_SET = new Set<string>(SEMANTIC_FEATURE_IDS);
const BRAIN_GOAL_RE = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,63}$/;
const CAPABILITY_NAME_RE = /^[A-Za-z0-9_-]{1,96}$/;

export function sanitizePreferredResponseStyle(value: unknown): 'concise' | 'detailed' | undefined {
  return value === 'concise' || value === 'detailed' ? value : undefined;
}

export function sanitizeBrainGoal(value: unknown): string | undefined {
  return typeof value === 'string' && BRAIN_GOAL_RE.test(value.trim()) ? value.trim() : undefined;
}

export function sanitizeConfidence(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : undefined;
}

export function sanitizeSemanticFeatures(value: unknown): SemanticFeatureId[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const features: SemanticFeatureId[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (SEMANTIC_FEATURE_SET.has(clean) && !seen.has(clean)) {
      seen.add(clean);
      features.push(clean as SemanticFeatureId);
      if (features.length >= 8) break;
    }
  }
  return features;
}

export function sanitizePreferredCapabilities(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const names: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (CAPABILITY_NAME_RE.test(clean) && !seen.has(clean)) {
      seen.add(clean);
      names.push(clean);
      if (names.length >= 12) break;
    }
  }
  return names;
}

/** Confidence below this (or explicit abstain) means: do not guess a feature. */
export const SEMANTIC_ABSTAIN_CONFIDENCE = 0.35;

/**
 * Build the bounded SemanticIntentHint the core Tiny Brain accepts
 * (POST /v1/brain/route `semantic_intent`). Returns null when the analyzer
 * supplied no v2 meaning at all — callers then use the legacy path. The hint
 * is advisory only: the brain may raise risk/complexity from it but never
 * lowers catalog-risk boundaries, and execution stays in Gateway/MCP policy.
 */
export function toBrainSemanticIntentHint(
  result: Pick<
    IntentOrchestrationResult,
    | 'primaryGoal'
    | 'brainGoal'
    | 'confidence'
    | 'abstain'
    | 'semanticFeatures'
    | 'preferredCapabilities'
    | 'enableSearchGrounding'
    | 'needsClarification'
    | 'recommendedThinkingLevel'
  >
): Record<string, unknown> | null {
  const goal = sanitizeBrainGoal(result.brainGoal) ?? result.primaryGoal;
  const confidence = sanitizeConfidence(result.confidence);
  const semanticFeatures = sanitizeSemanticFeatures(result.semanticFeatures) ?? [];
  const preferredCapabilities = sanitizePreferredCapabilities(result.preferredCapabilities) ?? [];
  if (
    !result.brainGoal &&
    confidence === undefined &&
    semanticFeatures.length === 0 &&
    preferredCapabilities.length === 0
  ) {
    return null;
  }
  const thinking = result.recommendedThinkingLevel;
  const complexity = thinking === 'LOW' ? 'simple' : thinking === 'MEDIUM' ? 'medium' : 'complex';
  return {
    goal,
    ...(confidence !== undefined ? { confidence } : {}),
    abstain:
      result.abstain === true ||
      (confidence !== undefined && confidence < SEMANTIC_ABSTAIN_CONFIDENCE),
    needs_web: Boolean(result.enableSearchGrounding),
    complexity,
    requires_confirmation: Boolean(result.needsClarification),
    preferred_capabilities: preferredCapabilities.length ? preferredCapabilities : semanticFeatures,
  };
}

export interface UserMemoryProfile {
  preferredLanguage: 'en' | 'bn' | 'banglish';
  recentTopics: string[];
  interactionCount: number;
  // বাংলা মন্তব্য: ব্যবহারকারীর কাজের ধরন ও কমান্ড থেকে স্বয়ংক্রিয়ভাবে শেখা প্রবণতা
  developerAffinityScore: number;
  preferredThemeId?: string;
  preferredResponseStyle?: 'concise' | 'detailed';
  updatedAt: number;
}

const USER_MEMORY_STORAGE_KEY = 'supremeai_user_memory_v1';

const BENGALI_SCRIPT_REGEX = /[\u0980-\u09FF]/;

export function detectPromptLanguage(text: string): 'en' | 'bn' | 'banglish' {
  if (BENGALI_SCRIPT_REGEX.test(text)) return 'bn';
  // Single shared Banglish marker list (speechText) — this file previously
  // kept a smaller duplicate, so the same text could classify differently
  // in chat intent vs TTS reply-language paths.
  if (detectBengaliOrBanglish(text)) return 'banglish';
  return 'en';
}

export function loadUserMemory(): UserMemoryProfile {
  const empty: UserMemoryProfile = {
    preferredLanguage: 'en',
    recentTopics: [],
    interactionCount: 0,
    developerAffinityScore: 0,
    updatedAt: Date.now(),
  };

  try {
    const raw = safeStorage.getItem(USER_MEMORY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserMemoryProfile>;
      // বাংলা মন্তব্য: আঞ্চলিক বাংলা ডায়ালেক্ট কোডগুলোও বাংলা প্রিফারেন্স হিসেবে স্বীকৃত হবে (Issue #307)।
      return {
        preferredLanguage: isBanglaAppLanguage(parsed.preferredLanguage)
          ? 'bn'
          : parsed.preferredLanguage === 'banglish'
            ? 'banglish'
            : 'en',
        recentTopics: Array.isArray(parsed.recentTopics)
          ? parsed.recentTopics.filter((t): t is string => typeof t === 'string').slice(0, 6)
          : [],
        interactionCount: typeof parsed.interactionCount === 'number' ? parsed.interactionCount : 0,
        developerAffinityScore:
          typeof parsed.developerAffinityScore === 'number' ? parsed.developerAffinityScore : 0,
        preferredThemeId:
          typeof parsed.preferredThemeId === 'string' ? parsed.preferredThemeId : undefined,
        preferredResponseStyle:
          parsed.preferredResponseStyle === 'concise' ||
          parsed.preferredResponseStyle === 'detailed'
            ? parsed.preferredResponseStyle
            : undefined,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      };
    }
  } catch {
    // Ignore storage read issues
  }
  return empty;
}

export const USER_MEMORY_UPDATED_EVENT = 'supremeai-user-memory-updated';

export function recordUserMemory(update: {
  language?: 'en' | 'bn' | 'banglish';
  topic?: string;
  promptText?: string;
  preferredThemeId?: string;
  preferredResponseStyle?: 'concise' | 'detailed';
}): UserMemoryProfile {
  const current = loadUserMemory();
  const nextTopics = [...current.recentTopics];
  const cleanTopic = update.topic?.trim().slice(0, 48);
  if (cleanTopic && cleanTopic.length >= 3) {
    const filtered = nextTopics.filter((t) => t.toLowerCase() !== cleanTopic.toLowerCase());
    filtered.unshift(cleanTopic);
    nextTopics.splice(0, nextTopics.length, ...filtered.slice(0, 6));
  }

  const promptSignal = update.promptText || '';
  const conciseSignal = /\b(short|brief|concise|tldr|সংক্ষেপে|ছোট\s*করে)\b/i.test(promptSignal);
  const detailedSignal = /\b(detailed|step[\s-]+by[\s-]+step|deep\s+dive|বিস্তারিত)\b/i.test(
    promptSignal
  );

  const next: UserMemoryProfile = {
    preferredLanguage: update.language || current.preferredLanguage,
    recentTopics: nextTopics,
    interactionCount: current.interactionCount + 1,
    developerAffinityScore: current.developerAffinityScore,
    preferredThemeId: update.preferredThemeId || current.preferredThemeId,
    // Analyzer-decided style wins; prompt-text regexes are fallback-only
    // so paraphrases in any language ("in a nutshell", "সংক্ষেপে বলো")
    // are learned from the analyzer instead of a word list.
    preferredResponseStyle:
      update.preferredResponseStyle ??
      (conciseSignal ? 'concise' : detailedSignal ? 'detailed' : current.preferredResponseStyle),
    updatedAt: Date.now(),
  };

  try {
    safeStorage.setItem(USER_MEMORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota issues
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(USER_MEMORY_UPDATED_EVENT, { detail: next }));
  }
  return next;
}

/** Remove one remembered topic (case-insensitive). বাংলা: একটা বিষয় ভুলে যাও। */
export function forgetUserMemoryTopic(topic: string): UserMemoryProfile {
  const current = loadUserMemory();
  const needle = topic.trim().toLowerCase();
  const next: UserMemoryProfile = {
    ...current,
    recentTopics: current.recentTopics.filter((t) => t.toLowerCase() !== needle),
    updatedAt: Date.now(),
  };

  try {
    safeStorage.setItem(USER_MEMORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota issues
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(USER_MEMORY_UPDATED_EVENT, { detail: next }));
  }
  return next;
}

export function clearUserMemory(): void {
  try {
    safeStorage.removeItem(USER_MEMORY_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(USER_MEMORY_UPDATED_EVENT));
  }
}

export function buildMemoryContextPrompt(memory: UserMemoryProfile): string {
  if (memory.interactionCount === 0 && memory.recentTopics.length === 0) return '';
  const langNote = isBanglaAppLanguage(memory.preferredLanguage)
    ? 'User frequently communicates in Bengali (বাংলা); mirror their language naturally.'
    : memory.preferredLanguage === 'banglish'
      ? 'User often writes in Banglish (Bengali in Latin script); respond clearly in natural Bengali or Banglish matching their tone.'
      : 'User prefers clear, concise English responses.';
  const styleNote =
    memory.preferredResponseStyle === 'concise'
      ? 'User favors brief, direct answers without unnecessary technical clutter.'
      : memory.preferredResponseStyle === 'detailed'
        ? 'User appreciates thorough explanations with clear structure.'
        : '';
  const topicsNote =
    memory.recentTopics.length > 0
      ? `Recent user focus areas: ${memory.recentTopics.join(', ')}.`
      : '';
  return `\n[USER MEMORY CONTEXT]\n${langNote}${styleNote ? `\n${styleNote}` : ''}${topicsNote ? `\n${topicsNote}` : ''}`;
}

const LIVE_THEME_VOICE_ALIASES: Array<{ id: string; pattern: RegExp }> = [
  { id: 'alpine-dunes', pattern: /\b(alpine|dunes|snow)\b/i },
  { id: 'misty-fjords', pattern: /\b(fjord|misty|lake)\b/i },
  { id: 'emerald-highlands', pattern: /\b(emerald|highlands|forest)\b/i },
  { id: 'amber-canyon', pattern: /\b(amber|canyon|desert)\b/i },
  { id: 'midnight-peaks', pattern: /\b(midnight|peaks|starlight|obsidian)\b/i },
  { id: 'nebula', pattern: /\b(nebula|cosmos|space)\b/i },
  { id: 'cyberpunk', pattern: /\b(cyberpunk|matrix|neon)\b/i },
  { id: 'aurora-borealis', pattern: /\b(aurora|northern\s*lights|borealis)\b/i },
  { id: 'oceanic-horizon', pattern: /\b(ocean|oceanic|sea|waves)\b/i },
  { id: 'solar-meadow', pattern: /\b(solar|meadow|sunrise|dawn)\b/i },
  { id: 'cyber-studio', pattern: /\b(cyber\s*studio|neural\s*mesh|studio\s*grid)\b/i },
];

const RUN_LAST_CODE_EN =
  /^(?:(?:please|pls|now|ok(?:ay)?|hey\s+\w+)[,\s]+)?(?:(?:run|execute|preview|test)(?:\s+(?:it|this|that|again|the\s+(?:code|app|project|site|website|page|script)|my\s+(?:code|app|project)|code|app|project))?|(?:open|show|launch|start)(?:\s+me)?\s+(?:it|this|that|the\s+(?:preview|app|project|site|website|result|output)|(?:the\s+)?preview))(?:\s+(?:again|now|please|pls))?[.!?]*$/i;
const RUN_LAST_CODE_BN =
  /^(?:(?:এটা|এটি|ওটা|কোডটা|কোডটি|অ্যাপটা|অ্যাপটি|প্রজেক্টটা|সাইটটা)\s*)?(?:চালাও|চালিয়ে\s*দেখাও|চালু\s*করো|রান\s*করো?|প্রিভিউ\s*(?:দেখাও|খোলো|দাও|করো)|আউটপুট\s*দেখাও)(?:\s*(?:তো|এখন|আবার|প্লিজ))?[।.!?]*$/;
const RUN_LAST_CODE_BANGLISH =
  /^(?:(?:eta|eita|code\s*ta|app\s*ta|project\s*ta|site\s*ta)\s+)?(?:chalao|chalaw|chaliye\s*dekhao|run\s*(?:koro|kor|dao)|preview\s*(?:dekhao|koro|kor|dao|kholo)|output\s*dekhao)(?:\s+(?:to|ekhon|abar|plz|please))?[.!?]*$/i;

/** বাংলা মন্তব্য: ছোট, সরাসরি "চালাও/run it" কমান্ড কিনা — নতুন কোড লেখার অনুরোধ নয়। */
export function isRunLastCodeCommand(promptText: string): boolean {
  const text = promptText.trim();
  if (!text || text.split(/\s+/).length > 6) return false;
  return (
    RUN_LAST_CODE_EN.test(text) || RUN_LAST_CODE_BN.test(text) || RUN_LAST_CODE_BANGLISH.test(text)
  );
}

// বাংলা মন্তব্য (AI Lab chat-trigger): Lab-এর ৫ feature-এর deterministic EN/BN/
// Banglish ট্রিগার — ইউজার chat-এ বললেই Lab panel খোলে ও seed নিয়ে নিজে থেকে
// চলে। Deep Research / Web Search-এর inline chat পথ আগেই auto আছে, তাই সেগুলো
// Lab intent হিসেবে কেবল lab উল্লেখ থাকলেই ধরা হয়; Animate / Smart Search /
// Code-to-Image-এর কোনো inline বিকল্প নেই বলে সবসময় ধরা হয়।
export interface AiLabIntentMatch {
  section: AiLabSectionId;
  seed: string;
  image?: AiLabSeedImage;
}

const AI_LAB_SEED_STRIP_PATTERNS: RegExp[] = [
  /\bai\s*lab\b/gi,
  /\bmedia\s*lab\b/gi,
  /এআই\s*ল্যাব(ে|এ)?/g,
  /\banimate\s+(this|the|a|an)?\s*(image|photo|picture|pic)?/gi,
  /\b(image|photo|picture|pic)\s*(animate|video)\b/gi,
  /\bimage[- ]to[- ]video\b/gi,
  /\bphoto[- ]to[- ]video\b/gi,
  /\bcode[- ]to[- ]image\b/gi,
  /\bsmart\s*search\b/gi,
  /\bsemantic\s*search\b/gi,
  /\bmultimodal\s*search\b/gi,
  /\bgoogle\s*search\b/gi,
  /\bweb\s*search\b/gi,
  /\blive\s*search\b/gi,
  /\bdeep\s*research\b/gi,
  /\bsimilar\s+(images?|photos?|pictures?|files?)\b/gi,
  /অ্যানিমেট\s*(করো|কর|দাও|করে)?/g,
  /(স্মার্ট|সিম্যান্টিক)\s*সার্চ/g,
  /গভীর\s*রিসার্চ/g,
  /\b(koro|kor|dao|করো|দাও)\b/gi,
];

// বাংলা মন্তব্য: seed পরিষ্কার shared — pattern তালিকা আলাদা, গোছানো একই।
function stripSeedText(text: string, patterns: RegExp[], maxLength: number): string {
  let seed = text;
  for (const pattern of patterns) {
    seed = seed.replace(pattern, ' ');
  }
  return seed
    .replace(/\s+/g, ' ')
    .replace(/^[\s:\-–—।.,?'"“”]+/, '')
    .replace(/[\s:\-–—।.,?'"“”]+$/, '')
    .trim()
    .slice(0, maxLength);
}

function cleanAiLabSeed(text: string): string {
  return stripSeedText(text, AI_LAB_SEED_STRIP_PATTERNS, 400);
}

export function detectAiLabIntent(
  promptText: string,
  attachment?: ChatAttachment
): AiLabIntentMatch | null {
  const trimmed = promptText.trim();
  if (!trimmed || trimmed.length > 500) return null;

  const hasImage = Boolean(attachment && attachment.mimeType.startsWith('image/'));
  const image: AiLabSeedImage | undefined =
    hasImage && attachment
      ? { name: attachment.name, mimeType: attachment.mimeType, data: attachment.data }
      : undefined;
  const mentionsLab = /\bai\s*lab\b|\bmedia\s*lab\b|এআই\s*ল্যাব/i.test(trimmed);

  const animateHit =
    /\banimat\w*\b[^.]{0,40}\b(image|photo|picture|pic)\b/i.test(trimmed) ||
    /\b(image|photo|picture|pic)\b[^.]{0,30}\b(video|animat\w*)\b/i.test(trimmed) ||
    /\bimage[- ]to[- ]video\b|\bphoto[- ]to[- ]video\b/i.test(trimmed) ||
    /(ছবি|ফটো|ইমেজ)[^.]{0,30}(অ্যানিমেট|ভিডিও|চলমান|মুভি)/.test(trimmed) ||
    (hasImage &&
      /(animate|অ্যানিমেট|ভিডিও\s*বানাও|চলমান\s*করো|video\s*banao|animate\s*koro)/i.test(trimmed));
  if (animateHit) {
    return { section: 'animate-image', seed: cleanAiLabSeed(trimmed), image };
  }

  const codeToImageHit =
    /\bcode[- ]to[- ]image\b/i.test(trimmed) ||
    /\bsvg\b[^.]{0,30}\b(png|image)\b/i.test(trimmed) ||
    /\brender\b[^.]{0,30}\b(code|svg)\b[^.]{0,30}\b(image|png)\b/i.test(trimmed) ||
    /(কোড|svg)[^.]{0,30}(ছবি|ইমেজ|png)/i.test(trimmed);
  if (codeToImageHit) {
    const extracted = attachment?.extractedText?.trim();
    return {
      section: 'code-to-image',
      seed: extracted ? extracted.slice(0, 4000) : cleanAiLabSeed(trimmed),
    };
  }

  const smartSearchHit =
    /\bsmart\s*search\b|\bsemantic\s*search\b|\bmultimodal\s*search\b/i.test(trimmed) ||
    /\bsimilar\s+(images?|photos?|pictures?|files?)\b/i.test(trimmed) ||
    /(স্মার্ট|সিম্যান্টিক)\s*সার্চ/.test(trimmed) ||
    /(একই\s*রকম|মিলতি)\s*(ছবি|ফটো|ইমেজ)/.test(trimmed);
  if (smartSearchHit) {
    return { section: 'smart-search', seed: cleanAiLabSeed(trimmed) };
  }

  if (mentionsLab) {
    if (/\bgoogle\s*search\b|\bweb\s*search\b|\blive\s*search\b/i.test(trimmed)) {
      return { section: 'web-search', seed: cleanAiLabSeed(trimmed) };
    }
    return { section: 'deep-research', seed: cleanAiLabSeed(trimmed) };
  }

  return null;
}

// বাংলা মন্তব্য (Video Studio chat-trigger): "ভিডিও বানাও…"-জাতীয় EN/BN/Banglish
// নির্দেশ chat থেকেই Video Studio খোলে ও idea seed নিয়ে storyboard নিজে থেকে
// তৈরি করে — আলাদা tab খুঁজতে হয় না। Animate-image আগে ধরা পড়ায় (AiLab step)
// এটা শুধু নতুন ভিডিও বানানোর নির্দেশে চলে; প্রশ্ন ("how to make a video") চলে না।
export interface VideoStudioIntentMatch {
  idea: string;
  aspectRatio?: VideoSeedAspectRatio;
}

const VIDEO_SEED_STRIP_PATTERNS: RegExp[] = [
  /\bvideo\s*studio\b/gi,
  /ভিডিও\s*স্টুডিও/g,
  /\b(banao|banaw|baniye\s*daw|baniye|make|create|generate|build|koro|kor)\b/gi,
  /(বানাও|বানিয়ে\s*দাও|বানিয়ে|তৈরি\s*করো|করো)/g,
];

function cleanVideoSeed(text: string): string {
  return stripSeedText(text, VIDEO_SEED_STRIP_PATTERNS, 600);
}

export function detectVideoStudioIntent(promptText: string): VideoStudioIntentMatch | null {
  const trimmed = promptText.trim();
  if (!trimmed || trimmed.length > 800) return null;
  // প্রশ্ন-ধাঁচের বাক্য ("how to make a video") নির্দেশ নয় — chat-ই উত্তর দেবে।
  if (/^(how|what|কীভাবে|কিভাবে|কেন)\b/i.test(trimmed)) return null;

  const mentionsStudio = /\bvideo\s*studio\b|ভিডিও\s*স্টুডিও/i.test(trimmed);
  const creationHit =
    /(make|create|generate|build)\b[^.]{0,50}\b(video|reel|promo|commercial|storyboard)\b/i.test(
      trimmed
    ) ||
    /\b(video|reel|promo video|commercial)\b[^.]{0,30}\b(banao|banaw|make|create|generate)\b/i.test(
      trimmed
    ) ||
    /\bvideo\s*(banao|banaw|baniye\s*daw)\b|\breels?\s*(banao|banaw)\b/i.test(trimmed) ||
    /(ভিডিও|রিলস|রিল|বিজ্ঞাপন|প্রোমো)[^.]{0,40}(বানাও|বানিয়ে|তৈরি)/.test(trimmed) ||
    /(বানাও|বানিয়ে|তৈরি\s*করো)[^.]{0,40}(ভিডিও|রিলস|রিল)/.test(trimmed);
  if (!creationHit && !mentionsStudio) return null;

  const aspectRatio: VideoSeedAspectRatio | undefined = /\byoutube\b/i.test(trimmed)
    ? '16:9'
    : /\b(reels?|shorts?|tiktok|vertical)\b/i.test(trimmed) || /(রিলস|শর্টস)/.test(trimmed)
      ? '9:16'
      : /\bsquare\b/i.test(trimmed)
        ? '1:1'
        : undefined;
  const match: VideoStudioIntentMatch = { idea: cleanVideoSeed(trimmed) };
  if (aspectRatio) match.aspectRatio = aspectRatio;
  return match;
}

// বাংলা মন্তব্য (Chat image generation): "ছবি বানাও…" EN/BN/Banglish নির্দেশে
// LLM-এর clarification-এর বদলে আসল ছবি তৈরি হয়ে chat-এই deliver হয় (chat store
// branch)। Animate / Code-to-Image আলাদা Lab পথে যায় বলে এখানে বাদ; ছবি attach
// থাকলে (edit/animate ধরনের) স্বাভাবিক vision chat-ই সামলায়; প্রশ্ন বাক্য নয়।
export interface ChatImageIntentMatch {
  prompt: string;
  aspectRatio?: '1:1' | '16:9' | '9:16';
}

const CHAT_IMAGE_STRIP_PATTERNS: RegExp[] = [
  /^(create|generate|make|draw|design|produce)\s+(a|an|one)?\s*/i,
  /\b(create|generate|make|draw|design|produce)\s+(a|an|one)?\s*(image|picture|photo|illustration|drawing|artwork)?\s*(of\s+)?/gi,
  /\b(banao|banaw|baniye\s*daw|baniye)\b/gi,
  /(একটা|একটি)?\s*(ছবি|ইমেজ|ফটো)\s*(বানাও|বানিয়ে\s*দাও|বানিয়ে|তৈরি\s*করো|আঁকো|এঁকে\s*দাও)?/g,
  /(বানাও|বানিয়ে\s*দাও|বানিয়ে|তৈরি\s*করো|আঁকো|এঁকে\s*দাও)/g,
];

export function detectChatImageIntent(
  promptText: string,
  attachment?: ChatAttachment
): ChatImageIntentMatch | null {
  const trimmed = promptText.trim();
  if (!trimmed || trimmed.length > 800) return null;
  if (/^(how|what|why|কীভাবে|কিভাবে|কেন)\b/i.test(trimmed)) return null;
  if (attachment && attachment.mimeType.startsWith('image/')) return null;
  if (/\banimat/i.test(trimmed) || /code[- ]to[- ]image/i.test(trimmed)) return null;

  const creationHit =
    /\b(create|generate|make|draw|design|produce)\b[^.]{0,40}\b(image|picture|photo|illustration|drawing|artwork|painting|wallpaper)\b/i.test(
      trimmed
    ) ||
    /\b(image|picture|photo|illustration)\b[^.]{0,30}\b(banao|banaw|make|create|generate|draw)\b/i.test(
      trimmed
    ) ||
    /\b(image|chhobi|photo|pic)\b[^.]{0,20}\b(banao|banaw|baniye)\b/i.test(trimmed) ||
    /(ছবি|ইমেজ|ফটো)[^.]{0,30}(বানাও|বানিয়ে|তৈরি|আঁকো|এঁকে)/.test(trimmed) ||
    /(বানাও|আঁকো|তৈরি\s*করো|এঁকে\s*দাও)[^.]{0,30}(ছবি|ইমেজ|ফটো)/.test(trimmed);
  if (!creationHit) return null;

  const aspectRatio: ChatImageIntentMatch['aspectRatio'] =
    /16:9|landscape|desktop wallpaper|youtube thumbnail/i.test(trimmed)
      ? '16:9'
      : /9:16|portrait|vertical|phone wallpaper|mobile wallpaper/i.test(trimmed)
        ? '9:16'
        : /square|স্বয়ার|profile picture|profile pic/i.test(trimmed)
          ? '1:1'
          : undefined;
  const cleaned = stripSeedText(trimmed, CHAT_IMAGE_STRIP_PATTERNS, 600);
  const match: ChatImageIntentMatch = { prompt: cleaned.length >= 2 ? cleaned : trimmed };
  if (aspectRatio) match.aspectRatio = aspectRatio;
  return match;
}

export function detectDirectDashboardActionWithPayload(
  promptText: string,
  isAdmin: boolean
): DashboardActionMatch {
  const t = promptText.trim().toLowerCase();
  if (!t || t.length > 120) return { action: 'none' };

  // Language switches via command or speech
  if (
    /\b(speak|reply|talk|switch|change|use)\s+(to\s+|in\s+)?(bangla|bengali)\b/i.test(t) ||
    /(বাংলায়\s*(কথা\s*বলো|বলো|চালু|দাও|করো)|বাংলা\s*(মোড|ভাষা|করো|দাও)|bangla\s*(koro|bolo|te\s*kotha))/i.test(
      promptText
    ) ||
    SPOKEN_LANG_BN_RE.test(promptText)
  ) {
    return { action: 'switch_lang_bn' };
  }
  if (
    /\b(speak|reply|talk|switch|change|use)\s+(to\s+|in\s+)?english\b/i.test(t) ||
    /(ইংরেজিতে\s*(বলো|কথা\s*বলো|দাও)|ইংরেজি\s*(করো|চালু)|english\s*(koro|bolo))/i.test(promptText) ||
    SPOKEN_LANG_EN_RE.test(promptText)
  ) {
    return { action: 'switch_lang_en' };
  }

  // Theme switches (Dark / Light + Live Screen backdrops + Motion)
  if (
    /\b(dark\s*mode|dark\s*theme)\b/i.test(t) ||
    /(ডার্ক\s*(মোড|থিম)|dark\s*(koro|kor|on|enable))/i.test(promptText) ||
    SPOKEN_DARK_MODE_RE.test(promptText)
  ) {
    if (!/\b(build|create|code|css|tailwind|component|app)\b/i.test(t)) {
      return { action: 'toggle_dark_mode' };
    }
  }
  if (
    /\b(light\s*mode|light\s*theme)\b/i.test(t) ||
    /(লাইট\s*(মোড|থিম)|light\s*(koro|kor|on|enable))/i.test(promptText) ||
    SPOKEN_LIGHT_MODE_RE.test(promptText)
  ) {
    if (!/\b(build|create|code|css|tailwind|component|app)\b/i.test(t)) {
      return { action: 'toggle_light_mode' };
    }
  }
  if (
    /\b(still\s*background|pause\s*(backdrop|theme|motion|animation)|stop\s*(backdrop|theme)\s*animation|motion\s*(on|off))\b/i.test(
      t
    ) ||
    /(ব্যাকগ্রাউন্ড\s*(স্থির|বন্ধ|চালু)|অ্যানিমেশন\s*(বন্ধ|চালু))/i.test(promptText)
  ) {
    return { action: 'toggle_theme_motion' };
  }
  if (/\b(theme|backdrop|screen|wallpaper|থিম|ব্যাকগ্রাউন্ড)\b/i.test(promptText)) {
    for (const candidate of LIVE_THEME_VOICE_ALIASES) {
      if (candidate.pattern.test(t) && !/\b(build|create|code|css)\b/i.test(t)) {
        return { action: 'set_live_theme', payload: candidate.id };
      }
    }
  } else {
    // Allow concise speech like "Switch to Aurora"
    for (const candidate of LIVE_THEME_VOICE_ALIASES) {
      if (
        new RegExp(
          `^(?:switch|change|use|set|apply)\\s+(?:to\\s+)?${candidate.pattern.source}`,
          'i'
        ).test(t)
      ) {
        return { action: 'set_live_theme', payload: candidate.id };
      }
    }
  }

  // JARVIS / Voice explicit stop vs start
  if (
    /\b(stop|turn\s*off|disable|close|exit|quit)\s+(jarvis|(?:live\s+)?voice(?:\s+mode)?)\b/i.test(
      t
    ) ||
    /^(?:jarvis\s+)?(?:stop|off|bye|goodbye)$/i.test(t) ||
    /(জার্ভিস\s*(বন্ধ|অফ|থামাও)|ভয়েস\s*(মোড\s*)?(বন্ধ|অফ)|jarvis\s*(bandho|bondho|off))/i.test(
      promptText
    )
  ) {
    return { action: 'disable_jarvis' };
  }
  if (
    /\b(open|start|enable|turn\s*on|toggle)\s+(jarvis|(?:live\s+)?voice(?:\s+mode)?)\b/i.test(t) ||
    /(জার্ভিস\s*(চালু|অন)|ভয়েস\s*(মোড\s*)?(চালু|অন)|voice\s*(mode\s*)?(on|chalu))/i.test(promptText)
  ) {
    return { action: 'toggle_voice' };
  }

  // বাংলা মন্তব্য: আর কোনো Developer Mode নেই — সব টুল সবার জন্য খোলা। "developer tools খোলো"
  // বললে শুধু ওয়ার্কস্পেস ডক খুলে যায় (Sandbox/Terminal/Graph সেখানেই আছে)।
  if (
    /\b(enable|turn\s*on|show|open)\s+(dev|developer)\s*(mode|tools?)\b/i.test(t) ||
    /(ডেভেলপার\s*(মোড|টুলস?)\s*(চালু|অন|দেখাও|খোলো))/i.test(promptText)
  ) {
    return { action: 'open_workspace_dock' };
  }

  // বাংলা মন্তব্য: "চালাও / run it / preview dekhao" — কোড-ব্লকের নিচে আর কোনো Run/Preview
  // বাটন নেই; ইউজার মুখে বা চ্যাটে বললেই শেষ উত্তরের কোড/প্রজেক্ট ওয়ার্কস্পেসে চলে।
  if (isRunLastCodeCommand(promptText)) {
    return { action: 'run_last_code' };
  }

  // Quick Workspace actions
  if (
    /\b(start|open|create)\s+(a\s+)?new\s+chat\b/i.test(t) ||
    /(নতুন\s*চ্যাট\s*(খোলো|শুরু)|new\s*chat\s*koro)/i.test(promptText)
  ) {
    return { action: 'new_chat' };
  }
  if (
    /\b(open|show|check|view)\s+(my\s+)?projects?\b/i.test(t) ||
    /(আমার\s*প্রজেক্ট|প্রজেক্ট\s*(দেখাও|খোলো))/i.test(promptText)
  ) {
    return { action: 'open_projects' };
  }
  if (
    /\b(open|show)\s+(live\s+)?(preview|workspace)\s+dock\b/i.test(t) ||
    /(প্রিভিউ\s*ডক\s*খোলো)/i.test(promptText)
  ) {
    return { action: 'open_workspace_dock' };
  }

  // User workspace navigation
  if (
    /\b(show|open|check|view)\s+(my\s+)?(usage|billing|plan|tokens?|quota)\b/i.test(t) ||
    /(ইউসেজ|বিলিং|প্ল্যান|usage\s*dekhao)/i.test(promptText)
  ) {
    return { action: 'open_usage' };
  }
  if (
    /\b(open|show|go\s+to)\s+(my\s+)?settings\b/i.test(t) ||
    /(সেটিংস\s*(খোলো|দেখাও)|settings\s*(open|dekhao))/i.test(promptText)
  ) {
    return { action: 'open_settings' };
  }
  if (
    /\b(open|show|manage)\s+(my\s+)?(knowledge\s*base|uploaded\s*files?|rag\s*docs?)\b/i.test(t) ||
    /(নলেজ\s*বেস|আমার\s*ফাইল\s*দেখাও)/i.test(promptText)
  ) {
    return { action: 'open_knowledge' };
  }
  if (
    /\b(open|show)\s+(all\s+)?(chat\s+)?history\b/i.test(t) ||
    /(সব\s*চ্যাট|চ্যাট\s*হিস্ট্রি\s*দেখাও)/i.test(promptText)
  ) {
    return { action: 'open_history' };
  }

  // Admin Ops navigation via natural language
  if (isAdmin) {
    if (
      /\b(check|show|open)\s+(server|system|live|cpu|latency)?\s*(health|status|ops|nodes|alerts?)\b/i.test(
        t
      ) ||
      /(সার্ভার\s*(হেলথ|স্ট্যাটাস)|health\s*(check|dekhao))/i.test(promptText)
    ) {
      return { action: 'open_admin_health' };
    }
    if (
      /\b(open|show|check)\s+(llm\s*gateway|gpu\s*fleet|ai\s*compute|models?\s*matrix)\b/i.test(t)
    ) {
      return { action: 'open_admin_ai' };
    }
    if (/\b(open|show|check)\s+(customers?|security|audit\s*log|hitl)\b/i.test(t)) {
      return { action: 'open_admin_security' };
    }
    if (
      /\b(open|show|check)\s+(github\s*pipeline|release\s*gate|releases?|ci\/cd|schema\s*parity)\b/i.test(
        t
      )
    ) {
      return { action: 'open_admin_releases' };
    }
  }

  return { action: 'none' };
}

function buildPlanSummary(params: {
  primaryGoal: IntentPrimaryGoal;
  enableSearchGrounding: boolean;
  enableRag: boolean;
  thinkingLevel: WorkbenchThinkingLevel;
  autoOpenDockTab: AutoDockTab;
  lang: 'en' | 'bn' | 'banglish' | string;
}): string {
  const parts: string[] = [];
  const bn = isBanglaAppLanguage(params.lang);

  if (params.primaryGoal === 'build_app') {
    parts.push(bn ? 'অ্যাপ ও কোড বিল্ডার' : 'App & Code Builder');
  } else if (params.primaryGoal === 'deep_research') {
    parts.push(bn ? 'গভীর রিসার্চ' : 'Deep Research');
  } else if (params.primaryGoal === 'live_web' || params.enableSearchGrounding) {
    parts.push(bn ? 'লাইভ ওয়েব সার্চ' : 'Live Web Search');
  } else if (params.primaryGoal === 'generate_image') {
    parts.push(bn ? 'ছবি তৈরি' : 'Image Generation');
  } else if (params.primaryGoal === 'file_analysis') {
    parts.push(bn ? 'ফাইল ও ইমেজ বিশ্লেষণ' : 'File & Vision Analysis');
  } else if (params.primaryGoal === 'schedule_task') {
    parts.push(bn ? 'অটো শিডিউলার' : 'Smart Scheduler');
  } else {
    parts.push(bn ? 'স্মার্ট অ্যাসিস্ট্যান্ট' : 'Smart Assistant');
  }

  if (params.enableRag) {
    parts.push(bn ? 'নলেজ বেস যুক্ত' : 'Knowledge Grounded');
  }
  if (params.autoOpenDockTab === 'preview') {
    parts.push(bn ? 'লাইভ প্রিভিউ' : 'Live Preview');
  } else if (params.autoOpenDockTab === 'browser') {
    parts.push(bn ? 'লাইভ ব্রাউজার' : 'Live Browser');
  }
  if (params.thinkingLevel === 'XHIGH' || params.thinkingLevel === 'HIGH') {
    parts.push(bn ? 'গভীর বিশ্লেষণ' : 'Deep Reasoning');
  } else if (params.thinkingLevel === 'LOW') {
    parts.push(bn ? 'দ্রুত উত্তর' : 'Fast Response');
  }

  return parts.slice(0, 3).join(' · ');
}

/** Analyzer actionPayload sanitize: short JSON object string (or plain theme-id token) only. */
function sanitizeActionPayload(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2000) return undefined;
  if (/^[a-z0-9][a-z0-9-_]*$/i.test(trimmed)) return trimmed;
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

// বাংলা মন্তব্য (#1129 A): content-creation prompt (গল্প/story/poem...) code-artifact
// noun ছাড়া এলে dock খোলা যাবে না — analyzer create-verb দেখে build_app বললেও
// orchestrator-এর শেষ deterministic guard এটা chat-এ নামিয়ে আনে।
const CONTENT_CREATION_NOUN =
  /\b(blog|blogs|caption|captions|golpo|story|stories|kahini|poem|poems|poetry|kobita|essay|novel|uponyas|article|letter|chithi)\b|গল্প|কাহিনি|কাহিনী|কবিতা|উপন্যাস|প্রবন্ধ|চিঠি|ব্লগ|ক্যাপশন/i;
const CODE_ARTIFACT_NOUN =
  /\b(app|apps|website|webpage|web\s*page|page|script|code|coding|component|project|bot|game|dashboard|landing\s*page|portfolio|calculator|library|plugin|extension)\b|অ্যাপ|ওয়েবসাইট|ওয়েবপেজ|পেজ|স্ক্রিপ্ট|কোড|কম্পোনেন্ট|প্রজেক্ট|গেম|ড্যাশবোর্ড/i;

/** True when the prompt asks to create content (story/poem/essay…) with no code-artifact noun. */
export function isContentCreationPrompt(promptText: string): boolean {
  return CONTENT_CREATION_NOUN.test(promptText) && !CODE_ARTIFACT_NOUN.test(promptText);
}

export async function orchestrateUserIntent(params: {
  promptText: string;
  attachment?: ChatAttachment;
  knowledgeDocs?: KnowledgeDoc[];
  recentMessages?: ChatMessage[];
  isAdmin?: boolean;
  skipClarification?: boolean;
  /**
   * বাংলা মন্তব্য: ইনপুটটি ভয়েস/STT থেকে এলে true। সার্ভার তখন একই cleaner চালায়,
   * intent-হিন্ট পাঠায় এবং খালি/হ্যালুসিনেটেড ট্রান্সক্রিপ্টে `noSpeech` ফেরত দেয়।
   */
  voice?: boolean;
  /** অ্যাপের নির্বাচিত ভাষা (ডায়ালেক্ট কোডসহ) — STT/ইনটেন্ট ভাষা-হিন্ট নরমালাইজে ব্যবহৃত। */
  language?: string;
}): Promise<IntentOrchestrationResult> {
  const {
    promptText,
    attachment,
    knowledgeDocs = [],
    recentMessages = [],
    isAdmin = false,
    skipClarification = false,
    voice = false,
    language,
  } = params;

  // বাংলা মন্তব্য: ভয়েস ইনপুট আগে shared cleaner দিয়ে যায় (STT filler/স্টটার/হ্যালুসিনেশন
  // বাদ); টেক্সট-চ্যাট অপরিবর্তিত থাকে — যাতে ব্যবহারকারীর হুবহু লেখা বদলে না যায়।
  const trimmed = (voice ? cleanVoiceTranscript(promptText) : promptText).trim();
  const inferredLanguage = detectPromptLanguage(trimmed);
  const base = parseSmartIntent({
    promptText: trimmed,
    attachment,
    knowledgeDocs,
    enableKnowledgeGroundingPref: true,
  });

  // 0. AI Lab / Video Studio chat-triggers are computed now but do NOT
  //    pre-empt the semantic analyzer (step 3 owns routing): the analyzer
  //    can already return open_ai_lab / open_video_studio, and only it can
  //    supply answerSources/model/thinking for these turns. Detector
  //    matches are applied after the semantic result (payload extraction
  //    plus offline fallback) — see applyStudioMatch + arbitration below.
  const aiLabMatch = detectAiLabIntent(trimmed, attachment);
  const videoMatch = !aiLabMatch ? detectVideoStudioIntent(trimmed) : null;

  const applyStudioMatch = (
    current: IntentOrchestrationResult,
    kind: 'lab' | 'video'
  ): IntentOrchestrationResult => {
    if (kind === 'lab' && aiLabMatch) {
      const labPayload: { section: AiLabSectionId; seed: string; image?: AiLabSeedImage } = {
        section: aiLabMatch.section,
        seed: aiLabMatch.seed,
      };
      if (aiLabMatch.image) labPayload.image = aiLabMatch.image;
      return {
        ...current,
        primaryGoal: 'dashboard_action',
        autoOpenDockTab: 'none',
        dashboardAction: 'open_ai_lab',
        actionPayload: JSON.stringify(labPayload),
        needsClarification: false,
        inferredTopic: aiLabMatch.seed || undefined,
        planSummary: `AI Lab · ${aiLabMatch.section}`,
      };
    }
    if (kind === 'video' && videoMatch) {
      return {
        ...current,
        primaryGoal: 'dashboard_action',
        autoOpenDockTab: 'none',
        dashboardAction: 'open_video_studio',
        actionPayload: JSON.stringify({
          idea: videoMatch.idea,
          ...(videoMatch.aspectRatio ? { aspectRatio: videoMatch.aspectRatio } : {}),
        }),
        needsClarification: false,
        inferredTopic: videoMatch.idea || undefined,
        planSummary: videoMatch.aspectRatio
          ? `Video Studio · ${videoMatch.aspectRatio}`
          : 'Video Studio',
      };
    }
    return current;
  };

  // 1. Direct instant checkctions (0ms latency)
  //    বাংলা মন্তব্য: ভয়েসে ইংরেজি ম্যাচার মিস করা বাংলা/বাংলিশ প্রত্যয়-রূপ
  //    ("ডার্ক মোড করেন", "ভয়েস বন্ধ", "আস্তে বলো") shared spoken-matcher ধরে।
  const directMatch = !attachment
    ? detectDirectDashboardActionWithPayload(trimmed, isAdmin)
    : { action: 'none' as DashboardActionType };
  if (directMatch.action !== 'none' || (voice && !attachment)) {
    const spoken = voice
      ? analyzeVoiceCommand({ transcript: trimmed, isAdmin, directMatch })
      : null;
    const voiceAction = spoken?.kind === 'dashboard_action' ? spoken : null;
    if (voiceAction) {
      recordUserMemory({
        language: inferredLanguage,
        preferredThemeId:
          voiceAction.dashboardAction === 'set_live_theme'
            ? voiceAction.dashboardPayload
            : undefined,
        promptText: trimmed,
      });
      return {
        ...base,
        primaryGoal: 'dashboard_action',
        autoOpenDockTab: voiceAction.dashboardAction === 'open_workspace_dock' ? 'preview' : 'none',
        dashboardAction: voiceAction.dashboardAction,
        actionPayload: voiceAction.dashboardPayload,
        needsClarification: false,
        planSummary: isBanglaAppLanguage(inferredLanguage) ? 'ড্যাশবোর্ড অ্যাকশন' : 'Workspace Action',
        inferredLanguage,
        source: 'heuristic',
      };
    }
  }

  // 2. Local base intent. The semantic analyzer below owns intent
  // decisions; no keyword overlays here (they duplicated analyzer calls
  // and misfired on paraphrases).
  const enableProjectBuilder = base.enableProjectBuilder;
  const enableLiveArtifactSync = base.enableLiveArtifactSync;
  const enableSearchGrounding =
    base.enableSearchGrounding && !base.enableJsonOutput && !base.enableDeepResearch;

  let primaryGoal: IntentPrimaryGoal = 'chat';
  let autoOpenDockTab: AutoDockTab = 'none';
  if (attachment) {
    primaryGoal = enableProjectBuilder ? 'build_app' : 'file_analysis';
    if (enableProjectBuilder) autoOpenDockTab = 'preview';
  } else if (base.enableDeepResearch) {
    primaryGoal = 'deep_research';
  } else if (enableProjectBuilder) {
    primaryGoal = 'build_app';
    autoOpenDockTab = 'preview';
  } else if (enableSearchGrounding) {
    primaryGoal = 'live_web';
  } else if (base.enableLiveArtifactSync) {
    primaryGoal = 'build_app';
    autoOpenDockTab = 'code';
  }

  let result: IntentOrchestrationResult = {
    ...base,
    enableProjectBuilder,
    enableLiveArtifactSync,
    enableSearchGrounding,
    recommendedModelId: base.recommendedModelId,
    recommendedThinkingLevel: base.recommendedThinkingLevel,
    primaryGoal,
    autoOpenDockTab,
    dashboardAction: 'none',
    needsClarification: false,
    planSummary: buildPlanSummary({
      primaryGoal,
      enableSearchGrounding,
      enableRag: base.enableRag,
      thinkingLevel: base.recommendedThinkingLevel,
      autoOpenDockTab,
      lang: inferredLanguage,
    }),
    inferredLanguage,
    source: 'heuristic',
  };

  // 3. Fast server-side Semantic Intent Orchestrator call (2.2s timeout, never blocks chat)
  if (typeof fetch !== 'undefined' && trimmed.length >= 6) {
    try {
      const memory = loadUserMemory();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2200);
      // বাংলা মন্তব্য: ইনটেন্ট অ্যানালাইজারে বিদ্যমান টোকেন পাঠালে এজ ফাংশনে নতুন গেস্ট টোকেন মিন্ট করতে হয় না।
      const res = await fetch(resolveApiUrl('/api/intent/analyze'), {
        method: 'POST',
        headers: getWorkspaceAuthHeaders({ 'Content-Type': 'application/json' }),
        signal: controller.signal,
        body: JSON.stringify({
          prompt: trimmed,
          hasAttachment: Boolean(attachment),
          isAdmin,
          // বাংলা মন্তব্য: ভয়েস-উৎস ও ভাষা-হিন্ট সার্ভারকে দেওয়া হয় — একই cleaner/intent-হিন্ট
          // দুই রানটাইমে, তাই ভয়েসে "হাফ-বাক্য" বা বাংলিশ-প্রত্যয়ও ঠিকভাবে বোঝা যায়।
          ...(voice ? { voice: true } : {}),
          ...(language ? { language: resolveSttLanguageHint(language) } : {}),
          memorySummary: buildMemoryContextPrompt(memory),
          recentTurns: recentMessages.slice(-4).map((m) => ({
            role: m.role,
            content: m.content.slice(0, 200),
          })),
        }),
      });
      clearTimeout(timeout);

      if (res.ok) {
        const data = (await res.json()) as {
          source?: 'gemini' | 'heuristic';
          noSpeech?: boolean;
          intent?: Partial<{
            primaryGoal: IntentPrimaryGoal;
            recommendedModelId: string;
            recommendedThinkingLevel: WorkbenchThinkingLevel;
            enableSearchGrounding: boolean;
            enableDeepResearch: boolean;
            enableProjectBuilder: boolean;
            autoOpenDockTab: AutoDockTab;
            dashboardAction: DashboardActionType;
            needsClarification: boolean;
            clarificationQuestion: string;
            clarificationOptions: string[];
            planSummary: string;
            inferredLanguage: 'en' | 'bn' | 'banglish';
            inferredTopic: string;
            actionPayload?: string;
            answerSources?: unknown;
            brainGoal?: unknown;
            confidence?: unknown;
            abstain?: unknown;
            semanticFeatures?: unknown;
            preferredCapabilities?: unknown;
            preferredResponseStyle?: unknown;
          }>;
        };

        if (data.source === 'gemini' && data.intent) {
          const ai = data.intent;
          const allowClarify =
            !skipClarification &&
            !attachment &&
            recentMessages.length === 0 &&
            Boolean(ai.needsClarification) &&
            Boolean(ai.clarificationQuestion?.trim()) &&
            Array.isArray(ai.clarificationOptions) &&
            ai.clarificationOptions.length >= 2;

          result = {
            ...result,
            primaryGoal: ai.primaryGoal || result.primaryGoal,
            recommendedModelId: ai.recommendedModelId || result.recommendedModelId,
            recommendedThinkingLevel:
              ai.recommendedThinkingLevel || result.recommendedThinkingLevel,
            enableSearchGrounding:
              typeof ai.enableSearchGrounding === 'boolean'
                ? ai.enableSearchGrounding
                : result.enableSearchGrounding,
            enableDeepResearch:
              typeof ai.enableDeepResearch === 'boolean'
                ? ai.enableDeepResearch
                : result.enableDeepResearch,
            enableProjectBuilder:
              typeof ai.enableProjectBuilder === 'boolean'
                ? ai.enableProjectBuilder
                : result.enableProjectBuilder,
            enableLiveArtifactSync:
              result.enableLiveArtifactSync || Boolean(ai.enableProjectBuilder),
            autoOpenDockTab: ai.autoOpenDockTab || result.autoOpenDockTab,
            dashboardAction: ai.dashboardAction || 'none',
            needsClarification: allowClarify,
            clarificationQuestion: allowClarify ? ai.clarificationQuestion?.trim() : undefined,
            clarificationOptions: allowClarify ? ai.clarificationOptions?.slice(0, 4) : undefined,
            planSummary: ai.planSummary?.trim() || result.planSummary,
            inferredLanguage: ai.inferredLanguage || result.inferredLanguage,
            inferredTopic: ai.inferredTopic?.trim(),
            actionPayload: sanitizeActionPayload(ai.actionPayload) ?? result.actionPayload,
            source: 'gemini',
            // বাংলা মন্তব্য: analyzer-এর semantic পরিকল্পনা থাকলে সেটাই; field না
            // থাকলে signals fallback-ই থাকবে (sanitize null = absent)।
            answerSources: sanitizeAnswerSources(ai.answerSources) ?? result.answerSources,
            // Semantic contract v2: sanitize-then-keep. Low confidence becomes
            // an explicit abstain instead of a guessed feature dispatch.
            brainGoal: sanitizeBrainGoal(ai.brainGoal),
            confidence: sanitizeConfidence(ai.confidence),
            abstain:
              ai.abstain === true ||
              (sanitizeConfidence(ai.confidence) !== undefined &&
                (sanitizeConfidence(ai.confidence) as number) < SEMANTIC_ABSTAIN_CONFIDENCE)
                ? true
                : undefined,
            semanticFeatures: sanitizeSemanticFeatures(ai.semanticFeatures),
            preferredCapabilities: sanitizePreferredCapabilities(ai.preferredCapabilities),
            preferredResponseStyle: sanitizePreferredResponseStyle(ai.preferredResponseStyle),
          };

          // Studio arbitration: analyzer routing wins; the detector
          // payload enriches its own action, and the detector may still
          // decide when the analyzer returned a plain chat goal.
          if (result.dashboardAction === 'open_ai_lab') {
            result = applyStudioMatch(result, 'lab');
          } else if (result.dashboardAction === 'open_video_studio') {
            result = applyStudioMatch(result, 'video');
          } else if (result.dashboardAction === 'none' && result.primaryGoal === 'chat') {
            result = applyStudioMatch(result, aiLabMatch ? 'lab' : 'video');
          }
        }
      }
    } catch {
      // Fall back cleanly to instant bilingual heuristics
    }
  }

  // Semantic analyzer unavailable/failed: keyword studio detectors are
  // the fallback deciders (same precedence as before: Lab before Video).
  if (result.source === 'heuristic') {
    result = applyStudioMatch(result, aiLabMatch ? 'lab' : 'video');
  }

  // বাংলা মন্তব্য (#1129 A): গল্প/কবিতা-জাতীয় content prompt-এ code dock খুলবে না —
  // analyzer build_app/code বললেও শেষ সিদ্ধান্ত chat/none; attachment থাকলে প্রযোজ্য নয়
  // (file_analysis বৈধ intent)।
  if (!attachment && isContentCreationPrompt(trimmed)) {
    result = {
      ...result,
      primaryGoal: 'chat',
      autoOpenDockTab: 'none',
      enableProjectBuilder: false,
      enableLiveArtifactSync: false,
      brainGoal: undefined,
      dashboardAction:
        result.dashboardAction === 'open_workspace_dock' ? 'none' : result.dashboardAction,
      planSummary: buildPlanSummary({
        primaryGoal: 'chat',
        enableSearchGrounding: result.enableSearchGrounding,
        enableRag: result.enableRag,
        thinkingLevel: result.recommendedThinkingLevel,
        autoOpenDockTab: 'none',
        lang: result.inferredLanguage,
      }),
    };
  }

  recordUserMemory({
    language: result.inferredLanguage,
    topic: result.inferredTopic,
    promptText: trimmed,
    preferredResponseStyle: result.preferredResponseStyle,
  });

  return result;
}
