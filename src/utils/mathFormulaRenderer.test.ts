import { describe, expect, it } from 'vitest';
import { renderMathFormulasInMarkdown } from './mathFormulaRenderer';

describe('renderMathFormulasInMarkdown (#430)', () => {
  it('renders inline and display LaTeX formulas into native MathML', () => {
    const md = 'Energy $E = mc^2$ and quadratic:\n$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$';
    const out = renderMathFormulasInMarkdown(md);

    expect(out).toContain('<math display="inline">');
    expect(out).toContain('<msup><mi>c</mi><mrow><mn>2</mn></mrow></msup>');
    expect(out).toContain('<math display="block"');
    expect(out).toContain('<mfrac>');
    expect(out).toContain('<msqrt>');
    expect(out).toContain('<mo>±</mo>');
  });

  it('leaves currency amounts and code spans untouched', () => {
    const md = 'Budget is $100 to $250, and `$E = mc^2$` is literal.';
    expect(renderMathFormulasInMarkdown(md)).toBe(md);
  });
});
