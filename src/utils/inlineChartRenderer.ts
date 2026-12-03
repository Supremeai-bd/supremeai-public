/**
 * বাংলা মন্তব্য: চ্যাটের ভেতরে `chart` / `supreme-chart` JSON কোড-ব্লক এবং `mermaid` ডায়াগ্রাম শনাক্ত করে
 * ইন্টারেক্টিভ বার/লাইন/পাই চার্ট ও গ্রাফ কার্ড রেন্ডারের জন্য বিশুদ্ধ (pure) ডেটা পার্সার।
 */

export interface InlineChartPoint {
  label: string;
  value: number;
  color?: string;
}

export interface ParsedInlineChart {
  type: 'bar' | 'line' | 'pie';
  title: string;
  unit?: string;
  points: InlineChartPoint[];
}

const DEFAULT_PALETTE = [
  '#06b6d4',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#f43f5e',
  '#3b82f6',
  '#ec4899',
  '#14b8a6',
];

export function parseInlineChartSpec(rawJson: string): ParsedInlineChart | null {
  try {
    const obj = JSON.parse(rawJson.trim()) as Record<string, unknown>;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

    const rawType = String(obj.type || 'bar').toLowerCase();
    const type: 'bar' | 'line' | 'pie' =
      rawType === 'line'
        ? 'line'
        : rawType === 'pie' || rawType === 'donut' || rawType === 'doughnut'
          ? 'pie'
          : 'bar';
    const title =
      typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : 'Data Chart';
    const unit = typeof obj.unit === 'string' ? obj.unit.trim() : undefined;

    const points: InlineChartPoint[] = [];

    if (Array.isArray(obj.data)) {
      for (let i = 0; i < obj.data.length && points.length < 16; i++) {
        const item = obj.data[i];
        if (typeof item === 'number' && Number.isFinite(item)) {
          const labelsArr = Array.isArray(obj.labels) ? obj.labels : [];
          points.push({
            label: String(labelsArr[i] ?? `#${i + 1}`).slice(0, 32),
            value: item,
            color: DEFAULT_PALETTE[points.length % DEFAULT_PALETTE.length],
          });
        } else if (item && typeof item === 'object' && !Array.isArray(item)) {
          const rec = item as Record<string, unknown>;
          const val = Number(rec.value ?? rec.y ?? rec.count);
          if (!Number.isFinite(val)) continue;
          points.push({
            label: String(rec.label ?? rec.name ?? rec.x ?? `#${i + 1}`).slice(0, 32),
            value: val,
            color:
              typeof rec.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(rec.color)
                ? rec.color
                : DEFAULT_PALETTE[points.length % DEFAULT_PALETTE.length],
          });
        }
      }
    } else if (Array.isArray(obj.labels) && Array.isArray(obj.values)) {
      for (let i = 0; i < obj.values.length && points.length < 16; i++) {
        const val = Number(obj.values[i]);
        if (!Number.isFinite(val)) continue;
        points.push({
          label: String(obj.labels[i] ?? `#${i + 1}`).slice(0, 32),
          value: val,
          color: DEFAULT_PALETTE[points.length % DEFAULT_PALETTE.length],
        });
      }
    }

    if (points.length === 0) return null;
    return { type, title, ...(unit ? { unit } : {}), points };
  } catch {
    return null;
  }
}

export function extractInlineChartsFromMarkdown(markdown: string): ParsedInlineChart[] {
  if (!markdown) return [];
  const charts: ParsedInlineChart[] = [];
  const blockRegex = /```(?:supreme-chart|chart|json\s+chart)\s*\r?\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(markdown)) !== null && charts.length < 4) {
    const parsed = parseInlineChartSpec(match[1]);
    if (parsed) charts.push(parsed);
  }
  return charts;
}

export function extractMermaidBlocksFromMarkdown(markdown: string): string[] {
  if (!markdown) return [];
  const blocks: string[] = [];
  const regex = /```(?:mermaid|mmd)\s*\r?\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null && blocks.length < 4) {
    const trimmed = match[1].trim();
    if (trimmed) blocks.push(trimmed);
  }
  return blocks;
}
