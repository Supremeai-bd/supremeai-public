import {
  ChatAttachment,
  KnowledgeDoc,
  ModelDetail,
  PlatformConfig,
  PlanTier,
  UserRole,
  WorkbenchThinkingLevel,
} from '../types';
import { fallbackAnswerSourcePlan, type AnswerSourceId } from '../services/answerSources';
import type { ProjectRuntime } from './artifactStreamParser';

const TIER_RANK: Record<PlanTier, number> = {
  Free: 0,
  Pro: 1,
  Enterprise: 2,
};


















export interface SmartIntentResult {
  /** বাংলা মন্তব্য: answer-source পরিকল্পনা — signals fallback; semantic
   *  analyzer (precomputedIntent) এলে orchestrator সেটা override করে। */
  answerSources: AnswerSourceId[];
  enableRag: boolean;
  matchedDocs: KnowledgeDoc[];
  ragReason: 'explicit-active' | 'title-match' | 'topic-match' | 'knowledge-query' | 'none';
  enableDeepResearch: boolean;
  enableLiveArtifactSync: boolean;
  enableProjectBuilder: boolean;
  projectRuntimeHint: Exclude<ProjectRuntime, 'static'> | null;
  recommendedModelId: string;
  recommendedThinkingLevel: WorkbenchThinkingLevel;
  enableSearchGrounding: boolean;
  enableJsonOutput: boolean;
}

function isModelAllowed(
  model: ModelDetail,
  config: PlatformConfig | undefined,
  userTier: PlanTier,
  currentRole: UserRole
): boolean {
  if (currentRole === 'admin') return true;
  const policy = config?.modelPolicies?.[model.id];
  if (!policy) return true;
  if (!policy.enabled) return false;
  return TIER_RANK[userTier] >= TIER_RANK[policy.minTier];
}

export function detectProjectRuntimeHint(
  promptText: string
): Exclude<ProjectRuntime, 'static'> | null {
  const t = promptText.toLowerCase();
  if (/\b(php|laravel|symfony|composer|wordpress)\b/.test(t)) return 'php';
  if (/\b(python|flask|fastapi|django|streamlit|pandas)\b/.test(t)) return 'python';
  if (/\b(node\.?js|express|nestjs|fastify)\b/.test(t)) return 'node';
  if (/\b(react|tsx|jsx|vite|next\.?js|tailwind\s*react)\b/.test(t)) return 'react';
  if (
    /\b(html|css|website|landing\s*page|web\s*app|dashboard|portfolio|ecommerce|e-commerce|todo|calculator|game|project)\b/.test(
      t
    )
  ) {
    return 'web';
  }
  return null;
}

export function resolveAutoModel(params: {
  promptText: string;
  attachment?: ChatAttachment;
  models: ModelDetail[];
  platformConfig?: PlatformConfig;
  userTier?: PlanTier;
  currentRole?: UserRole;
  fallbackModel: ModelDetail;
}): ModelDetail {
  const {
    promptText,
    attachment,
    models,
    platformConfig,
    userTier = 'Pro',
    currentRole = 'user',
    fallbackModel,
  } = params;

  const allowed = models.filter((m) => isModelAllowed(m, platformConfig, userTier, currentRole));
  const pool = allowed.length > 0 ? allowed : models;
  const findFirstAvailable = (preferredIds: string[]): ModelDetail => {
    for (const id of preferredIds) {
      const match = pool.find((m) => m.id === id);
      if (match) return match;
    }
    return pool[0] || fallbackModel;
  };

  const trimmed = promptText.trim();

  // Deterministic sizing only. Semantic intent (deep reasoning, live web,
  // project build, ...) is decided by the upstream intent analyzer; this
  // fallback must not guess it from keyword templates.
  if (attachment) {
    return findFirstAvailable(['supreme-reason', 'supreme-deep', 'supreme-core', 'supreme-spark']);
  }
  if (trimmed.length > 260) {
    return findFirstAvailable(['supreme-core', 'supreme-spark', 'supreme-deep']);
  }
  return findFirstAvailable(['supreme-spark', 'supreme-core']);
}


const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'about',
  'what',
  'when',
  'where',
  'which',
  'have',
  'will',
  'your',
  'our',
  'how',
  'can',
  'please',
  'create',
  'build',
  'make',
  'write',
  'explain',
  'check',
]);

function extractTopicTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9\u0980-\u09ff]+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
}

export function resolveAutoGroundingDocs(
  promptText: string,
  docs: KnowledgeDoc[],
  enableKnowledgeGrounding = true
): KnowledgeDoc[] {
  if (!Array.isArray(docs) || docs.length === 0) return [];
  const explicitlyActive = docs.filter((d) => d.isGroundingActive);
  if (explicitlyActive.length > 0) {
    return explicitlyActive;
  }

  const trimmed = promptText.trim().toLowerCase();
  if (!trimmed) return [];

  const titleMatches = docs.filter((d) => {
    const cleanTitle = d.title.trim().toLowerCase();
    return cleanTitle.length >= 4 && trimmed.includes(cleanTitle);
  });
  if (titleMatches.length > 0) {
    return titleMatches;
  }

  // Generic reference to the user's own document store (not intent
  // classification): attach indexed docs when the prompt refers to
  // "my docs/files/notes" without naming a specific title.
  const DOC_STORE_REFERENCE = /\b(docs?|documents?|knowledge\s*base|files?|notes?)\b|ডকুমেন্ট|নথি|ফাইল/i;
  if (enableKnowledgeGrounding && DOC_STORE_REFERENCE.test(promptText)) {
    return docs.slice(0, 4);
  }

  // Semantic keyword overlap against document title + preview so RAG engages automatically on topic match
  if (enableKnowledgeGrounding) {
    const promptTokens = new Set(extractTopicTokens(trimmed));
    if (promptTokens.size > 0) {
      const scored = docs
        .map((doc) => {
          const docTokens = extractTopicTokens(`${doc.title} ${doc.contentPreview || ''}`);
          let overlap = 0;
          for (const tok of docTokens) {
            if (promptTokens.has(tok)) overlap++;
          }
          return { doc, overlap };
        })
        .filter((x) => x.overlap >= 2)
        .sort((a, b) => b.overlap - a.overlap);

      if (scored.length > 0) {
        return scored.slice(0, 3).map((s) => s.doc);
      }
    }
  }

  return [];
}

/**
 * Local fallback intent parser: deterministic doc grounding and runtime
 * hints only. Intent-bearing decisions belong to the semantic analyzer.
 */
export function parseSmartIntent(params: {
  promptText: string;
  attachment?: ChatAttachment;
  knowledgeDocs?: KnowledgeDoc[];
  enableKnowledgeGroundingPref?: boolean;
}): SmartIntentResult {
  const {
    promptText,
    attachment,
    knowledgeDocs = [],
    enableKnowledgeGroundingPref = true,
  } = params;

  const trimmed = promptText.trim();

  // 1. RAG matching
  const matchedDocs = resolveAutoGroundingDocs(
    trimmed,
    knowledgeDocs,
    enableKnowledgeGroundingPref
  );
  let ragReason: SmartIntentResult['ragReason'] = 'none';
  if (matchedDocs.length > 0) {
    if (matchedDocs.some((d) => d.isGroundingActive)) {
      ragReason = 'explicit-active';
    } else if (
      matchedDocs.some((d) => trimmed.toLowerCase().includes(d.title.trim().toLowerCase()))
    ) {
      ragReason = 'title-match';
    } else {
      ragReason = 'topic-match';
    }
  }

  // 2. Project runtime hint (deterministic: an explicitly named language
  // or framework in the prompt, used when the builder flow is active).
  const projectRuntimeHint = detectProjectRuntimeHint(trimmed);

  // 3. Intent-bearing flags stay neutral in this local fallback. The
  // semantic intent analyzer (orchestrateUserIntent) owns builder, deep
  // research, live search, JSON mode, thinking level, and model choice;
  // keyword templates here duplicated those decisions and misfired on
  // paraphrases the analyzer handles correctly.
  const enableDeepResearch = false;
  const enableProjectBuilder = false;
  const enableLiveArtifactSync = false;
  const enableSearchGrounding = false;
  const enableJsonOutput = false;
  const recommendedThinkingLevel: WorkbenchThinkingLevel =
    attachment || trimmed.length > 140 ? 'MEDIUM' : 'LOW';
  const recommendedModelId = 'supreme-spark';

  return {
    answerSources: fallbackAnswerSourcePlan(trimmed),
    enableRag: matchedDocs.length > 0,
    matchedDocs,
    ragReason,
    enableDeepResearch,
    enableLiveArtifactSync,
    enableProjectBuilder,
    projectRuntimeHint,
    recommendedModelId,
    recommendedThinkingLevel,
    enableSearchGrounding,
    enableJsonOutput,
  };
}

export interface ResolvedThinkingParams {
  thinkingLevel: WorkbenchThinkingLevel;
  reasoningEffort: 'low' | 'medium' | 'high';
  defaultThinkingBudget: number;
  highThinkingEnabled: boolean;
}

export function resolveThinkingParams(level: WorkbenchThinkingLevel): ResolvedThinkingParams {
  switch (level) {
    case 'XHIGH':
      return {
        thinkingLevel: 'XHIGH',
        reasoningEffort: 'high',
        defaultThinkingBudget: 16384,
        highThinkingEnabled: true,
      };
    case 'HIGH':
      return {
        thinkingLevel: 'HIGH',
        reasoningEffort: 'high',
        defaultThinkingBudget: 8192,
        highThinkingEnabled: true,
      };
    case 'MEDIUM':
      return {
        thinkingLevel: 'MEDIUM',
        reasoningEffort: 'medium',
        defaultThinkingBudget: 2048,
        highThinkingEnabled: false,
      };
    case 'LOW':
    default:
      return {
        thinkingLevel: 'LOW',
        reasoningEffort: 'low',
        defaultThinkingBudget: 0,
        highThinkingEnabled: false,
      };
  }
}
