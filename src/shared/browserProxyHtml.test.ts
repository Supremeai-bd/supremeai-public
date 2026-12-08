import { describe, expect, it } from 'vitest';
import {
  buildEventSourceShimJs,
  buildIndexedDbShimJs,
  buildProxyAssetUrl,
  buildSrcdocRuntimeShims,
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
      'data:text/html,<script>alert(1)</script>',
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
    <script>secret()</script >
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
      '<script src="https://cdn.example/app.js"></script>',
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

// বাংলা মন্তব্য (#1841): srcdoc runtime shim-গুলোর ফাংশনাল টেস্ট — builder স্ট্রিং
// eval করে আসল shim আচরণ (SSE পার্সিং/reconnect, IDB subset) সরাসরি যাচাই হয়
describe('#1841 runtime shims (headInject wiring)', () => {
  const { headInject } = buildSrcdocRuntimeShims(
    'https://site.example/page',
    'https://studio.example'
  );

  it('installs every realtime fallback shim in the head inject', () => {
    expect(headInject).toContain('window.EventSource=ProxyEventSource');
    expect(headInject).toContain('_supremeAiMemoryFallback');
    expect(headInject).toContain('__sai_idb_probe__');
    expect(headInject).toContain("'sendBeacon'");
    expect(headInject).toContain("type:'worker-unsupported'");
    expect(headInject).toContain('IP-leak guard');
    expect(headInject).toContain("'WebSocket'");
  });
});

describe('#1841 EventSource shim (SSE over host proxy-stream)', () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

  function makeFakeWindow() {
    const listeners: Record<string, Array<(ev: unknown) => void>> = {};
    const win = {
      console: { warn: () => {} },
      addEventListener: (type: string, cb: (ev: unknown) => void) => {
        (listeners[type] = listeners[type] || []).push(cb);
      },
      removeEventListener: (type: string, cb: (ev: unknown) => void) => {
        listeners[type] = (listeners[type] || []).filter((f) => f !== cb);
      },
    };
    const emit = (data: unknown) => {
      for (const cb of listeners['message'] || []) cb({ data });
    };
    return { win, emit };
  }

  const factory = eval(`(${buildEventSourceShimJs()})`) as (
    w: unknown,
    post: (m: Record<string, unknown>) => void
  ) => void;

  it('opens via proxy-stream, parses named/default events, id+retry fields', async () => {
    const { win, emit } = makeFakeWindow();
    const posted: Array<Record<string, unknown>> = [];
    factory(win, (m) => posted.push(m));
    expect(typeof win.EventSource).toBe('function');

    const es = new win.EventSource('https://up.example/sse');
    expect(es.readyState).toBe(0);
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('proxy-stream');
    expect(posted[0].url).toBe('https://up.example/sse');

    const events: Array<{ type: string; data: unknown; lastEventId?: string }> = [];
    es.onmessage = (ev: { data: unknown; lastEventId: string }) =>
      events.push({ type: 'message', data: ev.data, lastEventId: ev.lastEventId });
    es.addEventListener('ping', (ev: { data: unknown; lastEventId: string }) =>
      events.push({ type: 'ping', data: ev.data, lastEventId: ev.lastEventId })
    );

    const reqId = posted[0].requestId as string;
    emit({
      channel: 'supremeai-browser-host',
      type: 'proxy-stream-chunk',
      requestId: reqId,
      chunk: 'retry: 0\nid: 41\nevent: ping\ndata: hello\n\n',
    });
    expect(es.readyState).toBe(1); // প্রথম chunk-এ open ফায়ার
    expect(events.some((e) => e.type === 'ping' && e.data === 'hello')).toBe(true);
    // বাংলা: named event শুধু নিজের listener-এ — onmessage-এ ফায়ার নয় (spec)
    expect(events.some((e) => e.type === 'message')).toBe(false);

    emit({
      channel: 'supremeai-browser-host',
      type: 'proxy-stream-chunk',
      requestId: reqId,
      chunk: 'data: line1\ndata: line2\n\n',
    });
    expect(events.some((e) => e.type === 'message' && e.data === 'line1\nline2')).toBe(true);

    // স্ট্রিম শেষ → spec reconnect; reconnect-এ Last-Event-ID হেডার
    emit({ channel: 'supremeai-browser-host', type: 'proxy-stream-end', requestId: reqId });
    await flush();
    expect(posted).toHaveLength(2);
    expect(posted[1].type).toBe('proxy-stream');
    expect((posted[1].headers as Record<string, string>)['Last-Event-ID']).toBe('41');

    es.close();
    expect(es.readyState).toBe(2);
    const before = posted.length;
    emit({
      channel: 'supremeai-browser-host',
      type: 'proxy-stream-chunk',
      requestId: posted[1].requestId as string,
      chunk: 'data: x\n\n',
    });
    await flush();
    expect(posted.length).toBe(before); // closed → কোনো reconnect নয়
  });

  it('stream error → fail-closed (no blind reconnect, error event fired)', async () => {
    const { win, emit } = makeFakeWindow();
    const posted: Array<Record<string, unknown>> = [];
    factory(win, (m) => posted.push(m));
    const es = new win.EventSource('https://up.example/sse');
    let errored = false;
    es.onerror = () => {
      errored = true;
    };
    emit({
      channel: 'supremeai-browser-host',
      type: 'proxy-stream-error',
      requestId: posted[0].requestId as string,
      error: 'SSE upstream failed (403)',
    });
    expect(errored).toBe(true);
    expect(es.readyState).toBe(2);
    await flush();
    expect(posted).toHaveLength(1); // SSRF/403-এ অন্ধ reconnect নয়
  });
});

describe('#1841 IndexedDB memory fallback shim', () => {
  const factory = eval(`(${buildIndexedDbShimJs()})`) as (w: unknown) => void;

  function installOnBrokenWindow() {
    // বাংলা: opaque origin প্রোব — নেটিভ open() SecurityError ছুড়লে shim বসে
    const win: { indexedDB?: unknown } = {
      indexedDB: {
        open: () => {
          throw new Error('SecurityError: denied in this context');
        },
      },
    };
    factory(win);
    return win;
  }

  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
  const asPromise = <T>(req: { onsuccess: ((ev: unknown) => void) | null; result: T }) =>
    new Promise<T>((resolve) => {
      req.onsuccess = () => resolve(req.result);
    });

  it('installs only when the native factory probe fails', () => {
    const broken = installOnBrokenWindow() as {
      indexedDB?: { _supremeAiMemoryFallback?: boolean };
    };
    expect(broken.indexedDB?._supremeAiMemoryFallback).toBe(true);
    const healthy = { indexedDB: { open: () => ({ onsuccess: () => {}, onerror: () => {} }) } };
    factory(healthy);
    // বাংলা: নেটিভ কাজ করলে shim বসে না — নেটিভ অবজেক্ট অক্ষত
    expect(
      (healthy.indexedDB as { _supremeAiMemoryFallback?: boolean })._supremeAiMemoryFallback
    ).toBeUndefined();
  });

  it('open/upgrade → put/get/getAll/index/delete/count roundtrip', async () => {
    const win = installOnBrokenWindow() as unknown as {
      indexedDB: {
        open: (
          name: string,
          version?: number
        ) => {
          onupgradeneeded: ((ev: unknown) => void) | null;
          onsuccess: ((ev: unknown) => void) | null;
          result: unknown;
          transaction: unknown;
        };
      };
    };
    const upgrades: Array<{ oldVersion: number; newVersion: number }> = [];
    const req = win.indexedDB.open('app', 1);
    req.onupgradeneeded = (ev: unknown) => {
      const e = ev as {
        oldVersion: number;
        newVersion: number;
        target: { result: { createObjectStore: (n: string, o?: object) => void } };
      };
      upgrades.push({ oldVersion: e.oldVersion, newVersion: e.newVersion });
      e.target.result.createObjectStore('kv', { keyPath: 'id' });
    };
    await asPromise(
      req as unknown as { onsuccess: ((ev: unknown) => void) | null; result: unknown }
    );
    expect(upgrades).toEqual([{ oldVersion: 0, newVersion: 1 }]);

    const db = req.result as {
      version: number;
      objectStoreNames: { contains: (n: string) => boolean };
      transaction: (
        names: string,
        mode: string
      ) => {
        objectStore: (n: string) => Record<
          string,
          (...args: unknown[]) => {
            onsuccess: ((ev: unknown) => void) | null;
            result: unknown;
            error: Error | null;
          }
        >;
        oncomplete: (() => void) | null;
      };
    };
    expect(db.version).toBe(1);
    expect(db.objectStoreNames.contains('kv')).toBe(true);

    const tx = db.transaction('kv', 'readwrite');
    const store = tx.objectStore('kv');
    expect(await asPromise(store.put({ id: 'a', v: 1 }) as never)).toBe('a');
    expect(await asPromise(store.get('a') as never)).toEqual({ id: 'a', v: 1 });

    const dupErr = await new Promise<string>((resolve) => {
      const r = store.add({ id: 'a', v: 2 }) as unknown as {
        onerror: ((ev: unknown) => void) | null;
        error: Error | null;
      };
      r.onerror = () => resolve(String(r.error));
    });
    expect(dupErr).toContain('ConstraintError');

    const idx = store.createIndex('byV', 'v') as unknown as {
      getAll: () => { onsuccess: ((ev: unknown) => void) | null; result: unknown[] };
    };
    expect(await asPromise(store.put({ id: 'b', v: 5 }) as never)).toBe('b');
    expect(await asPromise(idx.getAll() as never)).toEqual([
      { id: 'a', v: 1 },
      { id: 'b', v: 5 },
    ]);

    await asPromise(store.delete('a') as never);
    expect(await asPromise(store.count() as never)).toBe(1);
    // বাংলা নোট: memory-subset-এ tx.oncomplete একটি best-effort timer — আদর্শ IDB-র
    // মতো সব op-এর পরে সিঙ্ক হয় না; তাই এখানে await করা হয় না (সীমা ডকুমেন্টেড)
  });
});
