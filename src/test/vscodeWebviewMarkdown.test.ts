import { describe, expect, it } from 'vitest';
import { renderSafeMarkdown } from '../../packages/vscode-extension/src/webview_markdown';

const render = (text: string) => {
  const host = document.createElement('div');
  renderSafeMarkdown(document, host, text);
  return host;
};
const T = '`';

// বাংলা মন্তব্য (#512): VS Code WebView-এর markdown — পাঠযোগ্য কাঠামো, কিন্তু কখনও HTML injection নয়।
describe('VS Code WebView safe markdown', () => {
  it('renders headings, paragraphs, inline code, bold, lists and fenced code', () => {
    const host = render(
      [
        '# Plan',
        'Run **now** with ' + T + 'npm ci' + T + '.',
        '',
        T + T + T + 'ts',
        'const a = 1;',
        T + T + T,
        '- one',
        '- two',
        '1. first',
      ].join('\n')
    );
    expect(host.querySelector('h3')?.textContent).toBe('Plan');
    expect(host.querySelector('p strong')?.textContent).toBe('now');
    expect(host.querySelector('p code')?.textContent).toBe('npm ci');
    expect(host.querySelector('pre')?.getAttribute('data-lang')).toBe('ts');
    expect(host.querySelector('pre code')?.textContent).toBe('const a = 1;');
    expect([...host.querySelectorAll('ul li')].map((li) => li.textContent)).toEqual(['one', 'two']);
    expect(host.querySelector('ol li')?.textContent).toBe('first');
  });

  it('never turns model output into live HTML', () => {
    const host = render(
      [
        '<img src=x onerror="alert(1)">',
        '**<script>alert(2)</script>**',
        T + '<iframe src=javascript:alert(3)>' + T,
        T + T + T + '"><svg onload=alert(4)>',
        '<b>x</b>',
        T + T + T,
      ].join('\n')
    );
    expect(host.querySelector('img, script, iframe, svg, b')).toBeNull();
    expect(host.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(host.textContent).toContain('<script>alert(2)</script>');
    // fence-এর language attribute-ও sanitized
    expect(host.querySelector('pre')?.getAttribute('data-lang')).not.toMatch(/[<>"=]/);
  });

  it('keeps an unterminated fence (streaming) as code and supports Bangla text', () => {
    const host = render(['বাংলা উত্তর', T + T + T, 'partial('].join('\n'));
    expect(host.querySelector('p')?.textContent).toBe('বাংলা উত্তর');
    expect(host.querySelector('pre code')?.textContent).toBe('partial(');
  });

  it('is self-contained so it can be injected into the WebView via toString()', () => {
    // বাংলা মন্তব্য: বাইরের binding থাকলে WebView-এ ReferenceError হত — নতুন scope-এ চালিয়ে যাচাই।
    const isolated = new Function(
      'return ' + renderSafeMarkdown.toString()
    )() as typeof renderSafeMarkdown;
    const host = document.createElement('div');
    isolated(document, host, '## Hi');
    expect(host.querySelector('h4')?.textContent).toBe('Hi');
  });
});
