import { describe, expect, it } from 'vitest';
import {
  buildProxyAssetUrl,
  decodeBasicEntities,
  isSafeNavigableHref,
  processProxiedHtml,
  rewriteCssUrlTokens,
  rewriteProxiedSubresources,
  stripHtmlTags,
} from './browserProxyHtml';

describe('browserProxyHtml sanitising helpers', () => {
  it('decodes entities in a single pass (no double-unescape)', () => {
    expect(decodeBasicEntities('&amp;lt;script&amp;gt;')).toBe('&lt;script&gt;');
    expect(decodeBasicEntities(' Tom &amp; Jerry &quot;x&quot; &#39;y&#39;&nbsp;')).toBe(
      `Tom & Jerry "x" 'y'`
    );
    expect(decodeBasicEntities('&unknown; &lt;b&gt;')).toBe('&unknown; <b>');
  });

  it('strips nested tag fragments until nothing can reassemble', () => {
    // The inner tags go first, the reassembled <script> pair is then removed too.
    expect(stripHtmlTags('<<b>script>alert(1)<</b>/script>')).toBe('alert(1)');
    expect(stripHtmlTags('a<b>b</b>c')).toBe('abc');
    expect(stripHtmlTags('x < y', ' ')).toBe('x   y');
    expect(stripHtmlTags('a > b')).toBe('a  b');
  });

  it('only allows http(s) navigation targets', () => {
    expect(isSafeNavigableHref('https://example.com/a')).toBe(true);
    expect(isSafeNavigableHref('http://example.com')).toBe(true);
    for (const bad of [
      'javascript:alert(1)',
      ' JavaScript:alert(1)',
      'data:text/html,<script>alert(1)<\/script>',
      'vbscript:msgbox(1)',
      'not a url',
    ]) {
      expect(isSafeNavigableHref(bad)).toBe(false);
    }
  });
});

describe('processProxiedHtml', () => {
  const base = 'https://example.com/page';
  const html = `<!doctype html><html><head><title>T</title></head><body>
    <a href="/ok">Go <b>here</b></a>
    <a href="javascript:alert(1)">js</a>
    <a href="data:text/html,hi">data</a>
    <a href="VBScript:x">vb</a>
    <p>Visible</p>
    <script>secret()<\/script >
    <style>.x{}</style foo>
  </body></html>`;

  it('drops unsafe links and keeps resolved http(s) ones', () => {
    const out = processProxiedHtml(html, base, 'https://studio.example');
    expect(out.extractedLinks).toEqual([{ href: 'https://example.com/ok', text: 'Go here' }]);
  });

  it('removes script/style bodies even with spaced or attributed end tags', () => {
    const out = processProxiedHtml(html, base, 'https://studio.example');
    expect(out.textPreview).toContain('Visible');
    expect(out.textPreview).not.toContain('secret()');
    expect(out.textPreview).not.toContain('.x{}');
    expect(out.textPreview).not.toMatch(/[<>]/);
  });
});

describe('subresource proxy rewriting (root-cause fix: CORP-blocked assets)', () => {
  const base = 'https://site.example/dir/page.html';
  const q = '&at=tok123';

  it('builds asset proxy URLs with the auth query', () => {
    expect(buildProxyAssetUrl('https://cdn.example/a b.css', q)).toBe(
      `/api/workspace/browser-proxy?mode=asset&url=${encodeURIComponent('https://cdn.example/a b.css')}${q}`
    );
  });

  it('rewrites css url()/@import but keeps data:, #hash and already-proxied URLs', () => {
    const css = `@import "base.css"; .x{background:url('/img/bg.png')} .y{mask:url(data:image/png;base64,xx)} .z{background:url(#frag)}`;
    const out = rewriteCssUrlTokens(css, base, q);
    expect(out).toContain(buildProxyAssetUrl('https://site.example/img/bg.png', q));
    expect(out).toContain(buildProxyAssetUrl('https://site.example/dir/base.css', q));
    expect(out).toContain('url(data:image/png;base64,xx)');
    expect(out).toContain('url(#frag)');
    const again = rewriteCssUrlTokens(out, base, q);
    expect(again).toBe(out); // idempotent — দ্বিতীয়বার প্রক্সি হয় না
  });

  it('rewrites subresource tags but leaves <a href>, <iframe src> and <link rel=canonical> alone', () => {
    const html = [
      '<img src="/hero.png" srcset="/h1.png 1x, /h2.png 2x" data-src="/lazy.png">',
      '<script src="https://cdn.example/app.js"><\/script>',
      '<link rel="stylesheet" href="/style.css">',
      '<link rel="canonical" href="https://site.example/page">',
      '<a href="/next">go</a>',
      '<iframe src="https://frames.example/x"></iframe>',
      '<video poster="/p.jpg"><source src="/v.mp4"></video>',
    ].join('');
    const out = rewriteProxiedSubresources(html, base, q);
    expect(out).toContain(buildProxyAssetUrl('https://site.example/hero.png', q));
    expect(out).toContain(buildProxyAssetUrl('https://site.example/h1.png', q));
    expect(out).toContain(buildProxyAssetUrl('https://site.example/h2.png', q));
    expect(out).toContain(buildProxyAssetUrl('https://site.example/lazy.png', q));
    expect(out).toContain(buildProxyAssetUrl('https://cdn.example/app.js', q));
    expect(out).toContain(buildProxyAssetUrl('https://site.example/style.css', q));
    expect(out).toContain(buildProxyAssetUrl('https://site.example/p.jpg', q));
    expect(out).toContain(buildProxyAssetUrl('https://site.example/v.mp4', q));
    expect(out).toContain('<a href="/next">');
    expect(out).toContain('<iframe src="https://frames.example/x">');
    expect(out).toContain('<link rel="canonical" href="https://site.example/page">');
  });

  it('rewrites inline style url() and <style> blocks', () => {
    const html = `<div style="background:url('bg.png')"></div><style>.a{background:url(../img/a.png)}</style>`;
    const out = rewriteProxiedSubresources(html, base, q);
    expect(out).toContain(buildProxyAssetUrl('https://site.example/dir/bg.png', q));
    expect(out).toContain(buildProxyAssetUrl('https://site.example/img/a.png', q));
  });

  it('processProxiedHtml embeds rewritten assets, no-referrer meta and keeps base href', () => {
    const html = `<!doctype html><html><head><title>T</title></head><body><img src="/x.png"></body></html>`;
    const out = processProxiedHtml(html, base, 'site.example', 'https://studio.example', q);
    expect(out.html).toContain(buildProxyAssetUrl('https://site.example/x.png', q));
    expect(out.html).toContain('<meta name="referrer" content="no-referrer" />');
    expect(out.html).toContain(`<base href="${base}" />`);
  });
});
