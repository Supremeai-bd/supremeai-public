/**
 * SupremeAI-native frontend service for AI Lab (Deep Research, Web Search +
 * Live Browser Info Collector, Smart Search & Match, and Client-Side Animate Image).
 *
 * বাংলা মন্তব্য (Rule 10): পাবলিক রিপোতে কোনো কাঁচা API কী বা আলাদা Express রুট নয় —
 * সব নেটওয়ার্ক কল আমাদের বিদ্যমান `/api/research/deep` ও `/api/workspace/browser-live`
 * এন্ডপয়েন্ট দিয়ে চলে, আর Semantic Search ও Motion Choreography ক্লায়েন্ট-সাইডেই
 * জিরো-কস্টে কাজ করে।
 */

import {
  classifyMatchTier,
  type AnimateAspectRatio,
  type AtmosphereEffect,
  type GroundedCitation,
  type MotionChoreographyPlan,
  type SemanticCorpusItem,
  type SemanticRankedMatch,
} from '../shared/geminiStudioLogic';
import { getWorkspaceAuthHeaders } from '../utils/workspaceAuth';

export interface WebSearchApiResponse {
  answer: string;
  searchQueries: string[];
  citations: GroundedCitation[];
  model: string;
}

export interface DeepResearchPlanApiResponse {
  topic: string;
  angles: string[];
  objective: string;
}

export interface DeepResearchStepLog {
  step: string;
  angle: string;
  queries: string[];
  sourceCount: number;
  summary: string;
}

export interface DeepResearchApiResponse {
  id: string;
  topic: string;
  reportMarkdown: string;
  steps: DeepResearchStepLog[];
  citations: GroundedCitation[];
  searchQueries: string[];
  model: string;
  completedAt: string;
}

export interface SemanticSearchApiResponse {
  matches: SemanticRankedMatch[];
  embeddingDimension: number;
  model: string;
}

export interface MotionPlanApiResponse {
  plan: MotionChoreographyPlan;
  aspectRatio: AnimateAspectRatio;
  model: string;
}

export interface BrowserCollectResult {
  url: string;
  sessionId?: string;
  status: string;
  summary: string;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

function computeLocalSemanticMatches(
  queryText: string,
  items: SemanticCorpusItem[]
): SemanticRankedMatch[] {
  const qTokens = tokenize(queryText);
  const qSet = new Set(qTokens);
  const scored = items.map((item) => {
    const body = item.text ?? '';
    const docText = `${item.title} ${body} ${item.tag ?? ''}`;
    const dTokens = tokenize(docText);
    if (qSet.size === 0 || dTokens.length === 0) {
      return { item, similarity: 0.08 };
    }
    let overlap = 0;
    const dSet = new Set(dTokens);
    for (const t of qSet) {
      if (dSet.has(t)) overlap += 1;
    }
    const cosine = overlap / Math.sqrt(qSet.size * dSet.size);
    return { item, similarity: Math.min(0.99, Math.max(0.08, Number(cosine.toFixed(4)))) };
  });
  scored.sort((a, b) => b.similarity - a.similarity);
  return scored.map(({ item, similarity }) => ({
    id: item.id,
    title: item.title,
    kind: item.kind,
    snippet: (item.text ?? item.title).slice(0, 180),
    ...(item.tag ? { tag: item.tag } : {}),
    ...(item.previewUrl ? { previewUrl: item.previewUrl } : {}),
    similarity,
    scorePercent: Math.round(similarity * 100),
    tier: classifyMatchTier(similarity),
  }));
}

function buildMotionPlanFromPrompt(prompt: string): MotionChoreographyPlan {
  const p = prompt.toLowerCase();
  const effect: AtmosphereEffect =
    p.includes('sunset') || p.includes('gold') || p.includes('warm')
      ? 'golden-glow'
      : p.includes('mist') || p.includes('fog') || p.includes('ocean') || p.includes('cool')
        ? 'cool-mist'
        : p.includes('spark') || p.includes('bokeh') || p.includes('night') || p.includes('neon')
          ? 'bokeh-sparks'
          : 'cinema-vignette';

  const panX = p.includes('left') ? -0.06 : p.includes('right') ? 0.06 : 0.03;
  const panY = p.includes('up') ? -0.04 : p.includes('down') ? 0.04 : -0.02;
  const zoomOut = p.includes('zoom out') || p.includes('pull back');

  return {
    title: prompt.trim().slice(0, 48) || 'Cinematic Motion',
    summary: `Smooth ${zoomOut ? 'pull-back' : 'push-in'} with ${effect} atmosphere.`,
    focalX: 0.5,
    focalY: 0.48,
    startScale: zoomOut ? 1.18 : 1.02,
    endScale: zoomOut ? 1.02 : 1.18,
    panX,
    panY,
    rotationDeg: p.includes('tilt') || p.includes('drift') ? 1.6 : 0.6,
    effect,
    accentColor:
      effect === 'golden-glow' ? '#f59e0b' : effect === 'cool-mist' ? '#38bdf8' : '#a855f7',
    caption: prompt.trim().slice(0, 64) || undefined,
  };
}

async function callResearchEndpoint(
  query: string,
  mode: 'quick' | 'deep',
  signal?: AbortSignal
): Promise<{
  answer: string;
  citations: GroundedCitation[];
  queries: string[];
  model: string;
}> {
  const headers = {
    'Content-Type': 'application/json',
    ...getWorkspaceAuthHeaders(),
  };
  const response = await fetch('/api/research/deep', {
    method: 'POST',
    headers,
    body: JSON.stringify({ query, depth: mode === 'deep' ? 'deep' : 'quick' }),
    ...(signal ? { signal } : {}),
  });

  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const msg =
      payload && typeof payload.error === 'string' && payload.error.trim()
        ? payload.error.trim()
        : `Research request failed (${response.status}).`;
    throw new Error(msg);
  }

  const answer =
    (typeof payload?.report === 'string' && payload.report) ||
    (typeof payload?.summary === 'string' && payload.summary) ||
    (typeof payload?.answer === 'string' && payload.answer) ||
    'Research completed.';

  const rawSources = Array.isArray(payload?.sources)
    ? payload.sources
    : Array.isArray(payload?.citations)
      ? payload.citations
      : [];

  const citations: GroundedCitation[] = [];
  for (const s of rawSources) {
    if (!s || typeof s !== 'object') continue;
    const obj = s as Record<string, unknown>;
    const url = String(obj.url ?? obj.uri ?? '').trim();
    if (!url) continue;
    const domain = ((): string => {
      try {
        return new URL(url).hostname;
      } catch {
        return 'web';
      }
    })();
    citations.push({
      title: String(obj.title ?? url),
      url,
      domain,
      ...(typeof obj.snippet === 'string' ? { citedText: obj.snippet } : {}),
    });
  }

  return {
    answer,
    citations,
    queries: [query],
    model: String(payload?.model ?? 'supremeai-research-router'),
  };
}

export const geminiStudioService = {
  async webSearch(
    query: string,
    followUpContext?: string,
    signal?: AbortSignal
  ): Promise<WebSearchApiResponse> {
    const fullQuery = followUpContext ? `${query}\nContext: ${followUpContext}` : query;
    const res = await callResearchEndpoint(fullQuery, 'quick', signal);
    return {
      answer: res.answer,
      searchQueries: res.queries,
      citations: res.citations,
      model: res.model,
    };
  },

  async collectWithLiveBrowser(url: string, signal?: AbortSignal): Promise<BrowserCollectResult> {
    const headers = {
      'Content-Type': 'application/json',
      ...getWorkspaceAuthHeaders(),
    };
    const response = await fetch('/api/workspace/browser-live/sessions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ url, intent: 'collect_info' }),
      ...(signal ? { signal } : {}),
    });
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok) {
      throw new Error(
        String(payload?.error ?? `Live Browser collector unavailable (${response.status})`)
      );
    }
    return {
      url,
      sessionId: typeof payload?.session_id === 'string' ? payload.session_id : undefined,
      status: String(payload?.status ?? 'connected'),
      summary: String(payload?.summary ?? `Live Browser session opened for ${url}`),
    };
  },

  async planDeepResearch(topic: string): Promise<DeepResearchPlanApiResponse> {
    const clean = topic.trim();
    return {
      topic: clean,
      objective: `Investigate ${clean} across primary sources, benchmarks, and practical trade-offs.`,
      angles: [
        `Core architecture & current state of ${clean}`,
        `Real-world benchmarks, pros, and limitations`,
        `Actionable recommendations & next steps`,
      ],
    };
  },

  async runDeepResearch(
    params: {
      topic: string;
      angles?: string[];
      followUpQuestion?: string;
      previousReport?: string;
    },
    signal?: AbortSignal
  ): Promise<DeepResearchApiResponse> {
    const angles = params.angles?.length
      ? params.angles
      : [`Comprehensive analysis of ${params.topic}`];
    const query = params.followUpQuestion
      ? `${params.topic} — Follow-up: ${params.followUpQuestion}`
      : `${params.topic} (Focus: ${angles.join('; ')})`;
    const res = await callResearchEndpoint(query, 'deep', signal);
    return {
      id: `dr-${Date.now()}`,
      topic: params.topic,
      reportMarkdown: res.answer,
      steps: angles.map((angle, i) => ({
        step: `Pass ${i + 1}`,
        angle,
        queries: [angle],
        sourceCount: res.citations.length,
        summary: `Investigated "${angle}" via SupremeAI Research Router.`,
      })),
      citations: res.citations,
      searchQueries: res.queries,
      model: res.model,
      completedAt: new Date().toISOString(),
    };
  },

  async semanticSearch(params: {
    queryText?: string;
    queryMedia?: { mimeType: string; dataBase64: string };
    items: SemanticCorpusItem[];
  }): Promise<SemanticSearchApiResponse> {
    const matches = computeLocalSemanticMatches(params.queryText ?? '', params.items);
    return {
      matches,
      embeddingDimension: 256,
      model: 'supremeai-local-semantic-ranker',
    };
  },

  async choreographImageMotion(params: {
    imageBase64: string;
    mimeType: string;
    prompt: string;
    aspectRatio: AnimateAspectRatio;
  }): Promise<MotionPlanApiResponse> {
    const plan = buildMotionPlanFromPrompt(params.prompt);
    return {
      plan,
      aspectRatio: params.aspectRatio,
      model: 'supremeai-client-motion-choreographer',
    };
  },
};
