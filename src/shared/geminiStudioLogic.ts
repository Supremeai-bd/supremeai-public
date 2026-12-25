/**
 * Pure shared logic for SupremeAI Research & Media Lab (Gemini-powered features):
 * - Cosine similarity & multimodal embedding ranking (`gemini-embedding-2`)
 * - Interactions API output text, search query, and `url_citation` extraction
 * - Aspect ratio presets (`16:9` / `9:16`) & motion choreography normalization
 */

export type MatchTier = 'exact' | 'strong' | 'related' | 'weak';

export interface SemanticCorpusItem {
  id: string;
  title: string;
  kind: 'text' | 'image' | 'audio' | 'chat';
  text?: string;
  mimeType?: string;
  /** Base64 payload without data URL prefix when kind is image or audio. */
  dataBase64?: string;
  previewUrl?: string;
  tag?: string;
}

export interface SemanticRankedMatch {
  id: string;
  title: string;
  kind: SemanticCorpusItem['kind'];
  snippet: string;
  tag?: string;
  previewUrl?: string;
  similarity: number;
  scorePercent: number;
  tier: MatchTier;
}

export interface GroundedCitation {
  title: string;
  url: string;
  domain: string;
  citedText?: string;
}

export type AnimateAspectRatio = '16:9' | '9:16';

export type AtmosphereEffect = 'golden-glow' | 'cool-mist' | 'bokeh-sparks' | 'cinema-vignette';

export interface MotionChoreographyPlan {
  title: string;
  summary: string;
  focalX: number;
  focalY: number;
  startScale: number;
  endScale: number;
  panX: number;
  panY: number;
  rotationDeg: number;
  effect: AtmosphereEffect;
  accentColor: string;
  caption?: string;
}

export interface VideoFrameDimensions {
  width: number;
  height: number;
  label: string;
}

export const ANIMATE_ASPECT_DIMENSIONS: Record<AnimateAspectRatio, VideoFrameDimensions> = {
  '16:9': { width: 1280, height: 720, label: 'Landscape (16:9)' },
  '9:16': { width: 720, height: 1280, label: 'Portrait (9:16)' },
};

/** Computes cosine similarity in [-1, 1] between two numeric embedding vectors. */
export function computeCosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return Math.max(-1, Math.min(1, dot / denom));
}

export function classifyMatchTier(similarity: number): MatchTier {
  if (similarity >= 0.78) return 'exact';
  if (similarity >= 0.58) return 'strong';
  if (similarity >= 0.38) return 'related';
  return 'weak';
}

export function similarityToPercent(similarity: number): number {
  const clamped = Math.max(0, Math.min(1, similarity));
  return Math.round(clamped * 100);
}

/** Ranks corpus items against a query embedding vector in descending similarity order. */
export function rankByCosineSimilarity(
  queryVector: readonly number[],
  items: ReadonlyArray<SemanticCorpusItem & { vector: readonly number[] }>
): SemanticRankedMatch[] {
  return items
    .map((item) => {
      const similarity = computeCosineSimilarity(queryVector, item.vector);
      const snippet = (item.text || '').trim().slice(0, 220);
      return {
        id: item.id,
        title: item.title,
        kind: item.kind,
        snippet:
          snippet ||
          (item.kind === 'image'
            ? 'Visual image embedding'
            : item.kind === 'audio'
              ? 'Audio clip embedding'
              : 'Workspace item'),
        ...(item.tag ? { tag: item.tag } : {}),
        ...(item.previewUrl ? { previewUrl: item.previewUrl } : {}),
        similarity: Number(similarity.toFixed(4)),
        scorePercent: similarityToPercent(similarity),
        tier: classifyMatchTier(similarity),
      };
    })
    .sort((a, b) => b.similarity - a.similarity);
}

interface RawAnnotation {
  type?: string;
  url?: string;
  title?: string;
  cited_text?: string;
}

interface RawContentBlock {
  type?: string;
  text?: string;
  annotations?: RawAnnotation[];
}

interface RawSearchResult {
  url?: string;
  title?: string;
}

interface RawInteractionStep {
  type?: string;
  content?: RawContentBlock[];
  arguments?: { queries?: unknown };
  result?: RawSearchResult[];
}

export interface RawInteractionShape {
  output_text?: string;
  steps?: RawInteractionStep[];
  outputs?: RawContentBlock[];
}

export function extractDomainFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return rawUrl;
  }
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/** Extracts concatenated text from all `model_output` steps (falling back to `output_text` / `outputs`). */
export function extractInteractionText(interaction: RawInteractionShape | null | undefined): string {
  if (!interaction) return '';
  const chunks: string[] = [];
  if (Array.isArray(interaction.steps)) {
    for (const step of interaction.steps) {
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        for (const block of step.content) {
          if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
            chunks.push(block.text.trim());
          }
        }
      }
    }
  }
  if (chunks.length > 0) return chunks.join('\n\n');
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  if (Array.isArray(interaction.outputs)) {
    return interaction.outputs
      .filter((b) => b?.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text!.trim())
      .filter(Boolean)
      .join('\n\n');
  }
  return '';
}

/** Extracts unique Google Search queries executed during an Interactions API call. */
export function extractSearchQueries(interaction: RawInteractionShape | null | undefined): string[] {
  if (!interaction?.steps) return [];
  const seen = new Set<string>();
  const queries: string[] = [];
  for (const step of interaction.steps) {
    if (step?.type === 'google_search_call' && Array.isArray(step.arguments?.queries)) {
      for (const q of step.arguments.queries) {
        if (typeof q === 'string') {
          const clean = q.trim();
          if (clean && !seen.has(clean.toLowerCase())) {
            seen.add(clean.toLowerCase());
            queries.push(clean);
          }
        }
      }
    }
  }
  return queries;
}

/** Extracts deduplicated HTTP/HTTPS citations from `url_citation` annotations and `google_search_result` steps. */
export function extractInteractionCitations(
  interaction: RawInteractionShape | null | undefined
): GroundedCitation[] {
  if (!interaction) return [];
  const byUrl = new Map<string, GroundedCitation>();

  const register = (url: unknown, title: unknown, citedText?: unknown) => {
    if (typeof url !== 'string') return;
    const trimmedUrl = url.trim();
    if (!isSafeHttpUrl(trimmedUrl)) return;
    const existing = byUrl.get(trimmedUrl);
    const domain = extractDomainFromUrl(trimmedUrl);
    const cleanTitle =
      typeof title === 'string' && title.trim() ? title.trim() : existing?.title || domain;
    const cleanCited =
      typeof citedText === 'string' && citedText.trim()
        ? citedText.trim().slice(0, 200)
        : existing?.citedText;
    byUrl.set(trimmedUrl, {
      title: cleanTitle,
      url: trimmedUrl,
      domain,
      ...(cleanCited ? { citedText: cleanCited } : {}),
    });
  };

  for (const step of interaction.steps ?? []) {
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content) {
        if (Array.isArray(block?.annotations)) {
          for (const ann of block.annotations) {
            if (ann?.type === 'url_citation') {
              register(ann.url, ann.title, ann.cited_text);
            }
          }
        }
      }
    }
    if (step?.type === 'google_search_result' && Array.isArray(step.result)) {
      for (const r of step.result) {
        register(r?.url, r?.title);
      }
    }
  }

  for (const block of interaction.outputs ?? []) {
    if (Array.isArray(block?.annotations)) {
      for (const ann of block.annotations) {
        if (ann?.type === 'url_citation') {
          register(ann.url, ann.title, ann.cited_text);
        }
      }
    }
  }

  return [...byUrl.values()];
}

export function isValidAspectRatio(value: unknown): value is AnimateAspectRatio {
  return value === '16:9' || value === '9:16';
}

const VALID_EFFECTS: ReadonlySet<AtmosphereEffect> = new Set([
  'golden-glow',
  'cool-mist',
  'bokeh-sparks',
  'cinema-vignette',
]);

function clamp(n: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/** Normalizes and bounds a raw AI-returned camera/motion plan for safe rendering. */
export function normalizeMotionPlan(
  raw: Record<string, unknown> | null | undefined,
  fallbackPrompt = ''
): MotionChoreographyPlan {
  const input = raw && typeof raw === 'object' ? raw : {};
  const effectCandidate = typeof input.effect === 'string' ? input.effect.trim() : '';
  const effect: AtmosphereEffect = VALID_EFFECTS.has(effectCandidate as AtmosphereEffect)
    ? (effectCandidate as AtmosphereEffect)
    : 'cinema-vignette';
  const accentRaw = typeof input.accentColor === 'string' ? input.accentColor.trim() : '';
  const accentColor = /^#[0-9a-fA-F]{6}$/.test(accentRaw) ? accentRaw : '#38bdf8';

  return {
    title:
      typeof input.title === 'string' && input.title.trim()
        ? input.title.trim().slice(0, 80)
        : 'Cinematic Motion Shot',
    summary:
      typeof input.summary === 'string' && input.summary.trim()
        ? input.summary.trim().slice(0, 260)
        : fallbackPrompt.trim().slice(0, 260) || 'Smooth camera push-in with atmospheric lighting.',
    focalX: clamp(Number(input.focalX), 0.15, 0.85, 0.5),
    focalY: clamp(Number(input.focalY), 0.15, 0.85, 0.5),
    startScale: clamp(Number(input.startScale), 1.0, 1.35, 1.04),
    endScale: clamp(Number(input.endScale), 1.0, 1.45, 1.2),
    panX: clamp(Number(input.panX), -0.18, 0.18, 0.05),
    panY: clamp(Number(input.panY), -0.18, 0.18, -0.02),
    rotationDeg: clamp(Number(input.rotationDeg), -4, 4, 0.6),
    effect,
    accentColor,
    ...(typeof input.caption === 'string' && input.caption.trim()
      ? { caption: input.caption.trim().slice(0, 90) }
      : {}),
  };
}

/** Strips optional markdown code fences and parses a JSON object safely. */
export function parseLooseJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  if (!cleaned) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        const sliced: unknown = JSON.parse(cleaned.slice(start, end + 1));
        if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
          return sliced as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}
