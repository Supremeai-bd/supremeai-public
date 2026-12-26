import { useMemo } from 'react';

export type AvatarExpression = 'joyful' | 'analytical' | 'happy' | 'thinking' | 'neutral';

export interface UseAvatarExpressionOptions {
  streamingContent?: string;
  isStreaming?: boolean;
  voiceText?: string;
  latestAssistantContent?: string;
  isConnecting?: boolean;
}

export interface AvatarExpressionResult {
  expression: AvatarExpression;
  expressionClass: string;
  intensity: number;
  matchedKeywords: string[];
}

export interface AvatarExpressionSignals {
  isStreaming?: boolean;
  isConnecting?: boolean;
}

// Code/markup syntax structure — deterministic syntax patterns by design
// (same class as syntax highlighters): fences, operators, JSON, tables.
const CODE_SYNTAX_PATTERNS: Array<{ label: string; regex: RegExp; weight: number }> = [
  { label: 'code-fence', regex: /```[\s\S]*?/, weight: 5 },
  { label: 'inline-code', regex: /`[^`\n]{2,}`/, weight: 2 },
  {
    label: 'code-keywords',
    regex:
      /\b(const|let|var|function|async|await|import|export|interface|type|class|def|return|SELECT|FROM|WHERE)\b/,
    weight: 3,
  },
  { label: 'arrow-or-strict-op', regex: /=>|===|!==|\b0x[0-9a-f]+\b/i, weight: 2 },
  { label: 'api-path', regex: /\/api\/[a-z0-9/_-]+/i, weight: 2 },
  { label: 'json-structure', regex: /\{\s*"[a-z0-9_-]+"\s*:/i, weight: 3 },
  { label: 'markdown-table', regex: /\|[\s:-]{3,}\|/, weight: 3 },
  { label: 'big-o', regex: /O\((1|n|log n|n log n|n\^2)\)/i, weight: 3 },
];

// Tier-2 note: the joyful/analytical/thinking sentiment & topic word
// lists were removed. The avatar now reacts to structural cues that
// work in every language (EN/BN/Banglish): emoji presence, exclamation
// energy, code/markdown structure, identifier & acronym density,
// numeric telemetry, question marks, ellipsis, and the streaming
// mid-sentence state.
const IDENTIFIER_PATTERNS: RegExp[] = [
  /\b[a-z]+[A-Z][A-Za-z0-9]*\b/g, // camelCase
  /\b[A-Z][a-z]+(?:[A-Z][a-z0-9]+)+\b/g, // PascalCase
  /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g, // snake_case
  /\b[\w-]+(?:\/[\w.-]+)+/g, // paths
  /\b[\w.-]+\.(?:ts|tsx|js|jsx|py|json|sql|md|css|html|yml|yaml)\b/gi, // files
  /https?:\/\/[^\s)"']+/g, // urls
];

function collectIdentifierTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const pattern of IDENTIFIER_PATTERNS) {
    for (const match of text.match(pattern) || []) tokens.add(match.toLowerCase());
  }
  return tokens;
}

/**
 * Pure scoring core of the avatar expression hook: maps the active AI
 * response text (streaming, live voice transcript, or latest assistant
 * reply) to expressive states ('joyful', 'analytical', 'thinking',
 * 'neutral') using structural signals only — no keyword inventories.
 */
export function analyzeAvatarExpression(
  content: string,
  signals: AvatarExpressionSignals = {}
): AvatarExpressionResult {
  const isStreaming = Boolean(signals.isStreaming);
  const isConnecting = Boolean(signals.isConnecting);
  const trimmed = (content || '').trim();

  if (isConnecting) {
    return {
      expression: 'thinking',
      expressionClass: 'avatar-expression-thinking',
      intensity: 0.65,
      matchedKeywords: ['connecting'],
    };
  }

  if (!trimmed) {
    if (isStreaming) {
      return {
        expression: 'thinking',
        expressionClass: 'avatar-expression-thinking',
        intensity: 0.6,
        matchedKeywords: ['streaming-init'],
      };
    }
    return {
      expression: 'neutral',
      expressionClass: 'avatar-expression-neutral',
      intensity: 0,
      matchedKeywords: [],
    };
  }

  // Evaluate both the overall response structure (code blocks/tables) and recent clause
  const recentTail = trimmed.slice(-420);
  const fullCheckWindow = trimmed.slice(-1800);

  // Warmth/celebration structure: emoji presence + exclamation energy.
  let joyfulScore = 0;
  const joyfulSignals: string[] = [];
  // ASCII digits/#/* carry Extended_Pictographic for keycap sequences —
  // exclude them so numeric text never reads as emoji.
  const emojiCount = (recentTail.match(/\p{Extended_Pictographic}/gu) || []).filter(
    (ch) => (ch.codePointAt(0) ?? 0) > 0x7f
  ).length;
  if (emojiCount > 0) {
    joyfulScore += Math.min(3, emojiCount) * 2;
    joyfulSignals.push('emoji');
  }
  const exclamations = (recentTail.match(/!/g) || []).length;
  if (exclamations >= 1) {
    joyfulScore += 1;
    joyfulSignals.push('exclamations');
  }
  if (exclamations >= 2) joyfulScore += 1;
  if (/[!?]*![?!]+|[?!]+!/.test(recentTail)) {
    joyfulScore += 1;
    joyfulSignals.push('excited-punctuation');
  }

  // Analytical structure: code syntax, identifiers, markdown, metrics.
  const codePatternMatches: string[] = [];
  let codeScore = 0;
  for (const pattern of CODE_SYNTAX_PATTERNS) {
    if (pattern.regex.test(fullCheckWindow)) {
      codePatternMatches.push(pattern.label);
      codeScore += pattern.weight;
    }
  }
  let analyticalScore = codeScore;

  const identifierTokens = collectIdentifierTokens(fullCheckWindow);
  if (identifierTokens.size >= 2) {
    analyticalScore += Math.min(4, identifierTokens.size);
    codePatternMatches.push('identifier-dense');
  }

  const headingCount = (fullCheckWindow.match(/^#{1,6}\s+\S/gm) || []).length;
  const listItemCount = (fullCheckWindow.match(/^\s*(?:[-*•]|\d+[.)])\s+\S/gm) || []).length;
  if (headingCount >= 1 || listItemCount >= 2) {
    analyticalScore += 2;
    codePatternMatches.push('markdown-structure');
  }

  const acronyms = new Set(fullCheckWindow.match(/\b[A-Z]{2,8}\b/g) || []);
  if (acronyms.size >= 3) {
    analyticalScore += acronyms.size >= 5 ? 2 : 1;
    codePatternMatches.push('acronym-dense');
  }

  // Quantitative / numeric telemetry density boosts analytical recognition
  const numericTokens = recentTail.match(/\b\d+(\.\d+)?\s*(ms|s|%|kb|mb|gb|hz|fps|rows|ops)\b/gi);
  if (numericTokens && numericTokens.length > 0) {
    analyticalScore += Math.min(4, numericTokens.length * 2);
    codePatternMatches.push('numeric-metrics');
  }

  const bareNumbers = fullCheckWindow.match(/\b\d+(?:\.\d+)?/g) || [];
  if (bareNumbers.length >= 4) {
    analyticalScore += 1;
    codePatternMatches.push('numeric-density');
  }

  // Thinking structure: questions, ellipsis, unfinished streaming tail.
  let thinkingScore = 0;
  const thinkingSignals: string[] = [];
  const questions = (recentTail.match(/\?/g) || []).length;
  if (questions >= 1) {
    thinkingScore += 1;
    thinkingSignals.push('question-marks');
  }
  if (questions >= 2) thinkingScore += 1;
  if (/\.\.\.|…/.test(recentTail)) {
    thinkingScore += 1;
    thinkingSignals.push('ellipsis');
  }
  if (isStreaming && !/[.!?।…]["'”’)\]]*\s*$/.test(trimmed)) {
    thinkingScore += 1;
    thinkingSignals.push('streaming-mid-sentence');
  }
  if (isStreaming && trimmed.length < 36 && codeScore === 0) {
    thinkingScore += 1;
    thinkingSignals.push('streaming-short');
  }

  // Prioritize analytical when code or substantial technical data is generated
  if (analyticalScore >= 3 && analyticalScore >= joyfulScore) {
    const intensity = Math.min(1, 0.45 + analyticalScore * 0.08);
    return {
      expression: 'analytical',
      expressionClass: 'avatar-expression-analytical',
      intensity,
      matchedKeywords: [...codePatternMatches],
    };
  }

  if (joyfulScore > 0 && joyfulScore >= thinkingScore) {
    const intensity = Math.min(1, 0.45 + joyfulScore * 0.1);
    return {
      expression: 'joyful',
      expressionClass: 'avatar-expression-joyful',
      intensity,
      matchedKeywords: [...joyfulSignals],
    };
  }

  if (analyticalScore > 0 && analyticalScore >= thinkingScore) {
    const intensity = Math.min(1, 0.4 + analyticalScore * 0.1);
    return {
      expression: 'analytical',
      expressionClass: 'avatar-expression-analytical',
      intensity,
      matchedKeywords: [...codePatternMatches],
    };
  }

  if (thinkingScore > 0) {
    const intensity = Math.min(1, 0.4 + thinkingScore * 0.1);
    return {
      expression: 'thinking',
      expressionClass: 'avatar-expression-thinking',
      intensity,
      matchedKeywords: thinkingSignals,
    };
  }

  return {
    expression: 'neutral',
    expressionClass: 'avatar-expression-neutral',
    intensity: 0,
    matchedKeywords: [],
  };
}

export function useAvatarExpression(
  streamingContentOrOptions?: string | UseAvatarExpressionOptions,
  isStreamingArg = false
): AvatarExpressionResult {
  const options: UseAvatarExpressionOptions =
    typeof streamingContentOrOptions === 'string'
      ? { streamingContent: streamingContentOrOptions, isStreaming: isStreamingArg }
      : streamingContentOrOptions || {};

  const primaryStream = (options.streamingContent || '').trim();
  const voiceTranscript = (options.voiceText || '').trim();
  const latestReply = (options.latestAssistantContent || '').trim();
  const content = primaryStream || voiceTranscript || latestReply;
  const isStreaming = Boolean(options.isStreaming);
  const isConnecting = Boolean(options.isConnecting);

  return useMemo(
    () => analyzeAvatarExpression(content, { isStreaming, isConnecting }),
    [content, isStreaming, isConnecting]
  );
}
