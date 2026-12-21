/**
 * বাংলা মন্তব্য: VS Code Ghost-Text ইনলাইন অটোকমপ্লিটের বিশুদ্ধ (pure) FIM প্রম্পট বিল্ডার ও LRU ক্যাশ।
 * কোনো `'vscode'` রানটাইম ডিপেনডেন্সি ছাড়া লেখা যাতে Node টেস্টে ১০০% যাচাই করা যায়।
 */

export interface FimPromptContext {
  languageId: string;
  relativePath: string;
  prefix: string;
  suffix: string;
}

const MAX_PREFIX_CHARS = 1800;
const MAX_SUFFIX_CHARS = 600;

export function shouldTriggerInlineCompletion(linePrefix: string): boolean {
  const trimmed = linePrefix.trim();
  if (trimmed.length < 2) return false;
  // Avoid firing on pure closing braces or empty comment slashes
  if (/^[}\]);,]+$/.test(trimmed)) return false;
  return true;
}

export function buildFimCompletionMessages(ctx: FimPromptContext): Array<{
  role: 'system' | 'user';
  content: string;
}> {
  const clippedPrefix = ctx.prefix.slice(-MAX_PREFIX_CHARS);
  const clippedSuffix = ctx.suffix.slice(0, MAX_SUFFIX_CHARS);

  return [
    {
      role: 'system',
      content:
        'You are SupremeAI Spark Inline Code Completion Engine. Output ONLY the exact code insertion that belongs at <CURSOR> between <PREFIX> and <SUFFIX>. Do NOT output markdown fences, explanations, or repeat surrounding code.',
    },
    {
      role: 'user',
      content: `File: ${ctx.relativePath} (${ctx.languageId})\n<PREFIX>\n${clippedPrefix}<CURSOR>${clippedSuffix}\n</SUFFIX>`,
    },
  ];
}

export function sanitizeInlineCompletionOutput(raw: string, currentLineSuffix = ''): string {
  let cleaned = String(raw || '');
  if (!cleaned.trim()) return '';

  // Strip accidental markdown code fences
  const fenced = cleaned.match(/^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n?```$/);
  if (fenced) {
    cleaned = fenced[1];
  } else {
    cleaned = cleaned.replace(/^```[a-zA-Z0-9_-]*\r?\n?/, '').replace(/\r?\n?```$/, '');
  }

  cleaned = cleaned.replace(/<CURSOR>/g, '').replace(/\r\n/g, '\n');

  // Trim duplicate overlap with existing suffix on the same line
  const trimmedSuffix = currentLineSuffix.trim();
  if (trimmedSuffix && cleaned.endsWith(trimmedSuffix)) {
    cleaned = cleaned.slice(0, cleaned.length - trimmedSuffix.length);
  }

  // Cap completion length so ghost text stays crisp
  const lines = cleaned.split('\n').slice(0, 14);
  return lines.join('\n').trimEnd();
}

export class InlineCompletionLruCache {
  private readonly map = new Map<string, string>();
  constructor(private readonly maxEntries = 32) {}

  get(key: string): string | undefined {
    const val = this.map.get(key);
    if (val !== undefined) {
      this.map.delete(key);
      this.map.set(key, val);
    }
    return val;
  }

  set(key: string, value: string): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, value);
  }
}
