import { describe, expect, it } from 'vitest';
import {
  generateLocalPromptSvg,
  sanitizeSvgCode,
  SVG_STARTER_TEMPLATES,
} from './codeToImageRenderer';

describe('codeToImageRenderer', () => {
  it('strips script tags, inline event handlers, and javascript URIs from SVG', () => {
    const dirty =
      'Here is your SVG:\n<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect onclick="evil()" width="10"/><a href="javascript:alert(2)">x</a></svg>';
    const clean = sanitizeSvgCode(dirty);
    expect(clean).toContain('<svg');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
  });

  it('escapes angle brackets in local prompt SVG generation', () => {
    const svg = generateLocalPromptSvg('<script>boom</script> Launch');
    expect(svg).toContain('<svg');
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('Launch');
  });

  it('provides valid starter SVG templates', () => {
    expect(SVG_STARTER_TEMPLATES.length).toBeGreaterThanOrEqual(3);
    for (const tpl of SVG_STARTER_TEMPLATES) {
      expect(tpl.code).toContain('<svg');
      expect(tpl.code).toContain('</svg>');
    }
  });
});
