/**
 * Normalizes malformed LLM citation link-markdown in Studio assistant responses (#353 / supremeai#970).
 *
 * Live trace regressions showed models occasionally emitting broken link tokens such as:
 *   - `[++https://example.com/news++The Daily Star]`
 *   - `[++The Daily Star++https://example.com/news]`
 *   - `[++https://example.com/news++]`
 *   - `(The Daily Star)[https://example.com/news]`
 *
 * Fenced code blocks and inline code spans are preserved verbatim; only `http://` and `https://`
 * URLs are converted into standard Markdown `[label](url)` links.
 */

const CODE_SEGMENT_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;

const SAFE_HTTP_URL_RE = /^https?:\/\/[^\s)\]]+$/i;

function repairProseChunk(chunk: string): string {
  // 1. `[++url++label]` or `[++label++url]` or `[++url++]`
  let out = chunk.replace(/\[\+\+([^\n\]]+?)\]/g, (full, inner: string) => {
    const cleaned = inner.replace(/\+\+$/, '');
    const sepIdx = cleaned.indexOf('++');
    if (sepIdx === -1) {
      const urlOnly = cleaned.trim();
      if (SAFE_HTTP_URL_RE.test(urlOnly)) {
        return `[${urlOnly}](${urlOnly})`;
      }
      return full;
    }

    const left = cleaned.slice(0, sepIdx).trim();
    const right = cleaned.slice(sepIdx + 2).trim();
    if (SAFE_HTTP_URL_RE.test(left)) {
      const label = right || left;
      return `[${label}](${left})`;
    }
    if (SAFE_HTTP_URL_RE.test(right)) {
      const label = left || right;
      return `[${label}](${right})`;
    }
    return full;
  });

  // 2. Swapped brackets `(Label)[https://example.com/...]` (not preceded by `!` or `]`)
  out = out.replace(
    /(?<![!\]])\(([^()\n]{1,160})\)\[(https?:\/\/[^\s[\]]+)\]/gi,
    (_full, label: string, url: string) => {
      const trimmedLabel = label.trim();
      const trimmedUrl = url.trim();
      if (!trimmedLabel || !SAFE_HTTP_URL_RE.test(trimmedUrl)) {
        return _full;
      }
      return `[${trimmedLabel}](${trimmedUrl})`;
    }
  );

  return out;
}

export function normalizeAssistantMarkdownLinks(markdown: string): string {
  if (!markdown || (!markdown.includes('[++') && !markdown.includes(')[http'))) {
    return markdown;
  }

  return markdown
    .split(CODE_SEGMENT_RE)
    .map((part, idx) => (idx % 2 === 1 ? part : repairProseChunk(part)))
    .join('');
}
