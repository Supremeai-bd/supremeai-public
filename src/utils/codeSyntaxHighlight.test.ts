import { describe, expect, it } from 'vitest';
import { highlightCodeBlockHtml } from './codeSyntaxHighlight';

describe('highlightCodeBlockHtml (#430)', () => {
  it('highlights keywords, strings, numbers, types, and comments while escaping HTML', () => {
    const src = `// <script>alert(1)</script>\nconst count: Number = 42;\nconst label = "<b>ok</b>";`;
    const html = highlightCodeBlockHtml(src, 'ts');

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<span class="text-purple-400 font-medium">const</span>');
    expect(html).toContain('<span class="text-cyan-300">Number</span>');
    expect(html).toContain('<span class="text-amber-300">42</span>');
    expect(html).toContain('&lt;b&gt;ok&lt;/b&gt;');
  });

  it('leaves plaintext blocks unstyled while escaping entities', () => {
    expect(highlightCodeBlockHtml('const x = <y>;', 'text')).toBe('const x = &lt;y&gt;;');
  });
});
