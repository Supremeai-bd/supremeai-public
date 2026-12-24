import { classifyCodeLanguage } from '../../../utils/artifactStreamParser';
import { applyRuntimeCspNonceToHtml, transpileForPreview } from '../../../utils/cspPreviewCompiler';
import { transformCodeForBrowserPreview } from '../../../utils/previewCodeTransform';
import { EXTERNAL_URLS } from '../../../config/externalUrls';
import { buildPyodideSandboxHtml } from '../../../utils/pyodideRunner';

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeScriptClose(code: string): string {
  return code.replace(/<\/script>/gi, '<\\/script>');
}

const PREVIEW_ERROR_BRIDGE_SCRIPT = `<script>
(function(){
  var __hasError = false;
  var __inspectorEnabled = false;
  var __highlightBox = null;

  function reportPreviewError(msg) {
    __hasError = true;
    try {
      window.parent.postMessage({ channel: 'supremeai-preview', type: 'error', message: String(msg || 'Runtime error') }, '*');
    } catch (_) { /* cross-origin frame may be torn down; nothing actionable */ }
  }

  window.__supremeAiReportVerified = function() {
    if (__hasError) return;
    try {
      window.parent.postMessage({ channel: 'supremeai-preview', type: 'verified' }, '*');
    } catch (_) { /* cross-origin frame may be torn down; nothing actionable */ }
  };

  window.addEventListener('error', function(ev) {
    reportPreviewError(ev && (ev.message || (ev.error && ev.error.message)) || 'Uncaught script error');
  });
  window.addEventListener('unhandledrejection', function(ev) {
    var reason = ev && ev.reason;
    reportPreviewError(reason && reason.message ? reason.message : String(reason || 'Unhandled promise rejection'));
  });

  function ensureHighlightBox() {
    if (__highlightBox && __highlightBox.parentNode) return __highlightBox;
    var box = document.createElement('div');
    box.id = '__supremeai_inspector_box__';
    box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #06b6d4;background:rgba(6,182,212,0.14);border-radius:4px;display:none;transition:all 60ms ease-out;box-shadow:0 0 0 1px rgba(8,145,178,0.45);';
    if (document.body) {
      document.body.appendChild(box);
      __highlightBox = box;
    }
    return __highlightBox;
  }

  function hideHighlight() {
    if (__highlightBox) __highlightBox.style.display = 'none';
  }

  window.addEventListener('message', function(ev) {
    // বাংলা মন্তব্য: sandboxed (opaque-origin) iframe-এ targetOrigin '*' unavoidable,
    // তাই প্রতিরক্ষা হলো source যাচাই — শুধু প্রকৃত parent-এর বার্তা গ্রহণ করো,
    // যেকোনো embedder-এর পাঠানো একই channel বার্তা নয়।
    if (!ev || ev.source !== window.parent) return;
    var data = ev.data;
    if (!data || data.channel !== 'supremeai-preview-host') return;
    if (data.type === 'set-inspector') {
      __inspectorEnabled = Boolean(data.enabled);
      if (document.documentElement) {
        document.documentElement.style.cursor = __inspectorEnabled ? 'crosshair' : '';
      }
      if (!__inspectorEnabled) hideHighlight();
    }
  });

  document.addEventListener('mousemove', function(ev) {
    if (!__inspectorEnabled) return;
    var target = ev.target;
    if (!target || target === document.documentElement || target === document.body || target === __highlightBox) {
      hideHighlight();
      return;
    }
    var box = ensureHighlightBox();
    if (!box) return;
    var rect = target.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = rect.left + 'px';
    box.style.top = rect.top + 'px';
    box.style.width = rect.width + 'px';
    box.style.height = rect.height + 'px';
  }, true);

  document.addEventListener('click', function(ev) {
    if (!__inspectorEnabled) return;
    var target = ev.target;
    if (!target || target === __highlightBox) return;
    ev.preventDefault();
    ev.stopPropagation();
    var tag = (target.tagName || 'div').toLowerCase();
    var id = target.id ? '#' + target.id : '';
    var rawCls = typeof target.className === 'string' ? target.className.trim().split(/\\s+/).slice(0, 4).join('.') : '';
    var cls = rawCls ? '.' + rawCls : '';
    var txt = (target.innerText || target.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    hideHighlight();
    try {
      window.parent.postMessage({
        channel: 'supremeai-preview',
        type: 'element-selected',
        tag: tag,
        id: id,
        className: cls,
        text: txt
      }, '*');
    } catch (_) { /* cross-origin frame may be torn down; nothing actionable */ }
  }, true);
})();
</script>`;

export function buildSandboxSrcDoc(code: string, lang: string, darkMode: boolean): string {
  return applyRuntimeCspNonceToHtml(buildRawSandboxSrcDoc(code, lang, darkMode));
}

function buildRawSandboxSrcDoc(code: string, lang: string, darkMode: boolean): string {
  const trimmed = code.trim();
  const normalizedLang = (lang || 'html').toLowerCase();
  const themeClass = darkMode ? 'dark bg-[#080b11] text-slate-100' : 'bg-slate-50 text-slate-900';

  const autoVerifyLoadScript = `<script>
window.addEventListener('load', function() {
  setTimeout(function() {
    if (window.__supremeAiReportVerified) window.__supremeAiReportVerified();
  }, 150);
});
</script>`;

  // Full HTML document — inject lightweight error/inspector/verified bridge cleanly
  if (/^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    const bridge = `${PREVIEW_ERROR_BRIDGE_SCRIPT}${autoVerifyLoadScript}`;
    if (/<head[\s>]/i.test(trimmed)) {
      return trimmed.replace(/<head([\s>])/i, `<head$1${bridge}`);
    }
    if (/<\/body>/i.test(trimmed)) {
      return trimmed.replace(/<\/body>/i, `${bridge}</body>`);
    }
    return `${bridge}${trimmed}`;
  }

  // Mermaid Diagram
  if (normalizedLang === 'mermaid') {
    const escaped = trimmed.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  ${PREVIEW_ERROR_BRIDGE_SCRIPT}
  <script src="${EXTERNAL_URLS.mermaidUmdCdn}"></script>
  <style>
    body { margin: 0; padding: 24px; display: flex; justify-content: center; align-items: center; min-height: 100vh; font-family: system-ui, sans-serif; background: ${
      darkMode ? '#080b11' : '#f8fafc'
    }; color: ${darkMode ? '#f1f5f9' : '#0f172a'}; }
  </style>
</head>
<body>
  <div class="mermaid">${escaped}</div>
  <script>
    if (typeof mermaid !== 'undefined') {
      try {
        mermaid.initialize({ startOnLoad: true, theme: '${darkMode ? 'dark' : 'default'}' });
        setTimeout(function() { if (window.__supremeAiReportVerified) window.__supremeAiReportVerified(); }, 180);
      } catch (e) {
        window.parent.postMessage({ channel: 'supremeai-preview', type: 'error', message: e && e.message ? e.message : String(e) }, '*');
      }
    }
  </script>
</body>
</html>`;
  }

  // React / JSX / TSX live runner (pre-transpiled locally via Sucrase — zero Babel CDN / unsafe-eval)
  const looksLikeJsx =
    normalizedLang === 'tsx' ||
    normalizedLang === 'jsx' ||
    normalizedLang === 'react' ||
    (/export\s+default\s+function|function\s+[A-Z]|const\s+[A-Z]\w*\s*=/.test(trimmed) &&
      /return\s*\(?\s*</.test(trimmed));

  if (looksLikeJsx) {
    const { transformedCode, usesEsmImports, importMapJson, reactBindings } =
      transformCodeForBrowserPreview(trimmed);
    const hookDestructure = reactBindings.join(', ');
    const mountSource = `window.__mountSupremeApp__ = async function(React, createRoot) {
  const { ${hookDestructure} } = React;
  ${transformedCode}

  const RootComponent = typeof __DefaultExport__ !== 'undefined'
    ? __DefaultExport__
    : (typeof App !== 'undefined' ? App : null);

  if (RootComponent) {
    createRoot(document.getElementById('root')).render(<RootComponent />);
    if (window.__supremeAiReportVerified) window.__supremeAiReportVerified();
  } else {
    document.getElementById('root').innerHTML = '<div class="text-xs font-mono text-cyan-400 p-4 border border-cyan-500/30 rounded-xl">Component compiled cleanly. Export a default React component to mount it visually.</div>';
    if (window.__supremeAiReportVerified) window.__supremeAiReportVerified();
  }
};`;
    const transpiled = transpileForPreview(mountSource, 'tsx');

    if (usesEsmImports) {
      const moduleBody = transpiled.ok
        ? `${escapeScriptClose(transpiled.code)}\n      await window.__mountSupremeApp__(React, createRoot);`
        : `throw new Error(${JSON.stringify(transpiled.error)});`;
      return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${PREVIEW_ERROR_BRIDGE_SCRIPT}
  <script type="importmap">${importMapJson}</script>
  <script src="${EXTERNAL_URLS.tailwindCdn}"></script>
  <script>if (typeof tailwind !== 'undefined') { tailwind.config = { darkMode: 'class' }; }</script>
</head>
<body class="${themeClass} min-h-screen p-6 antialiased">
  <div id="root"><div class="text-xs font-mono text-cyan-400/80 animate-pulse">Loading ESM modules...</div></div>
  <div id="error-box" style="display:none;color:#fb7185;background:#1e1b2e;border:1px solid #f43f5e55;padding:14px;border-radius:12px;font-family:monospace;font-size:12px;white-space:pre-wrap;"></div>
  <script type="module">
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    window.React = React;
    try {
      ${moduleBody}
    } catch (err) {
      const box = document.getElementById('error-box');
      if (box) {
        box.style.display = 'block';
        box.textContent = 'Preview Runtime Error:\\n' + (err && err.message ? err.message : String(err));
      }
      try { window.parent.postMessage({ channel: 'supremeai-preview', type: 'error', message: err && err.message ? err.message : String(err) }, '*'); } catch (_) { /* cross-origin frame may be torn down; nothing actionable */ }
    }
  </script>
</body>
</html>`;
    }

    const umdBody = transpiled.ok
      ? `${escapeScriptClose(transpiled.code)}\n      window.__mountSupremeApp__(React, function(el) { return ReactDOM.createRoot(el); });`
      : `throw new Error(${JSON.stringify(transpiled.error)});`;

    return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${PREVIEW_ERROR_BRIDGE_SCRIPT}
  <script src="${EXTERNAL_URLS.tailwindCdn}"></script>
  <script crossorigin src="${EXTERNAL_URLS.umdReact18}"></script>
  <script crossorigin src="${EXTERNAL_URLS.umdReactDom18}"></script>
  <script>if (typeof tailwind !== 'undefined') { tailwind.config = { darkMode: 'class' }; }</script>
</head>
<body class="${themeClass} min-h-screen p-6 antialiased">
  <div id="root"></div>
  <div id="error-box" style="display:none;color:#fb7185;background:#1e1b2e;border:1px solid #f43f5e55;padding:14px;border-radius:12px;font-family:monospace;font-size:12px;white-space:pre-wrap;"></div>
  <script>
    (async function() {
      try {
        ${umdBody}
      } catch (err) {
        const box = document.getElementById('error-box');
        box.style.display = 'block';
        const msg = err && err.message ? err.message : String(err);
        box.textContent = 'Preview Runtime Error:\\n' + msg;
        try { window.parent.postMessage({ channel: 'supremeai-preview', type: 'error', message: msg }, '*'); } catch (_) { /* cross-origin frame may be torn down; nothing actionable */ }
      }
    })();
  </script>
</body>
</html>`;
  }

  const codeCategory = classifyCodeLanguage(normalizedLang);

  // Plain HTML / SVG snippet wrapped with Tailwind CDN
  if (
    normalizedLang === 'html' ||
    normalizedLang === 'htm' ||
    normalizedLang === 'svg' ||
    (trimmed.startsWith('<') && codeCategory !== 'non-browser')
  ) {
    return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${PREVIEW_ERROR_BRIDGE_SCRIPT}
  ${autoVerifyLoadScript}
  <script src="${EXTERNAL_URLS.tailwindCdn}"></script>
  <script>if (typeof tailwind !== 'undefined') { tailwind.config = { darkMode: 'class' }; }</script>
</head>
<body class="${themeClass} min-h-screen p-6 antialiased">
  ${trimmed}
</body>
</html>`;
  }

  // JSON safe inspector view (never executed as raw JavaScript statement)
  if (normalizedLang === 'json') {
    let formattedJson = trimmed;
    let jsonMeta = '';
    let jsonInvalidMsg = '';
    try {
      const parsed = JSON.parse(trimmed);
      formattedJson = JSON.stringify(parsed, null, 2);
      if (Array.isArray(parsed)) {
        jsonMeta = `Valid JSON · ${parsed.length} items`;
      } else if (parsed && typeof parsed === 'object') {
        jsonMeta = `Valid JSON · ${Object.keys(parsed).length} keys`;
      } else {
        jsonMeta = `Valid JSON (${typeof parsed})`;
      }
    } catch (err) {
      jsonInvalidMsg = err instanceof Error ? err.message : 'Invalid JSON format';
    }

    return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  ${PREVIEW_ERROR_BRIDGE_SCRIPT}
  ${!jsonInvalidMsg ? autoVerifyLoadScript : ''}
  <style>
    body { margin: 0; padding: 20px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; background: ${
      darkMode ? '#080b11' : '#f8fafc'
    }; color: ${darkMode ? '#e2e8f0' : '#0f172a'}; }
    .card { border: 1px solid ${darkMode ? '#1e293b' : '#cbd5e1'}; border-radius: 12px; overflow: hidden; background: ${
      darkMode ? '#0b101b' : '#ffffff'
    }; }
    .hdr { padding: 10px 14px; border-bottom: 1px solid ${darkMode ? '#1e293b' : '#e2e8f0'}; display: flex; justify-content: space-between; align-items: center; font-size: 11px; }
    .ok { color: #10b981; font-weight: 600; }
    .warn { color: #f59e0b; font-weight: 600; }
    pre { margin: 0; padding: 14px; overflow: auto; line-height: 1.55; white-space: pre-wrap; word-break: break-word; }
  </style>
</head>
<body>
  <div class="card">
    <div class="hdr">
      <span>JSON INSPECTOR</span>
      <span class="${jsonInvalidMsg ? 'warn' : 'ok'}">${escapeHtmlText(jsonInvalidMsg || jsonMeta)}</span>
    </div>
    <pre>${escapeHtmlText(formattedJson)}</pre>
  </div>
</body>
</html>`;
  }

  // CSS live sample preview (safe stylesheet preview without script eval)
  if (normalizedLang === 'css' || normalizedLang === 'scss') {
    const safeCss = trimmed.replace(/<\/style>/gi, '<\\/style>');
    return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  ${PREVIEW_ERROR_BRIDGE_SCRIPT}
  ${autoVerifyLoadScript}
  <style>
    body { margin: 0; padding: 20px; font-family: system-ui, -apple-system, sans-serif; background: ${
      darkMode ? '#080b11' : '#f8fafc'
    }; color: ${darkMode ? '#e2e8f0' : '#0f172a'}; }
    .meta { font-family: ui-monospace, monospace; font-size: 11px; color: #06b6d4; margin-bottom: 12px; text-transform: uppercase; letter-spacing: 0.06em; }
    .code { font-family: ui-monospace, monospace; font-size: 12px; line-height: 1.55; padding: 14px; border-radius: 12px; border: 1px solid ${
      darkMode ? '#1e293b' : '#cbd5e1'
    }; background: ${darkMode ? '#0b101b' : '#ffffff'}; white-space: pre-wrap; overflow: auto; }
  </style>
  <style>${safeCss}</style>
</head>
<body>
  <div class="meta">CSS Stylesheet Preview</div>
  <pre class="code">${escapeHtmlText(trimmed)}</pre>
</body>
</html>`;
  }

  // Markdown clean document preview (never executed as JS)
  if (normalizedLang === 'markdown' || normalizedLang === 'md') {
    return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  ${PREVIEW_ERROR_BRIDGE_SCRIPT}
  ${autoVerifyLoadScript}
  <style>
    body { margin: 0; padding: 24px; font-family: system-ui, -apple-system, sans-serif; line-height: 1.65; background: ${
      darkMode ? '#080b11' : '#f8fafc'
    }; color: ${darkMode ? '#e2e8f0' : '#0f172a'}; }
    .doc { max-width: 760px; margin: 0 auto; padding: 20px; border-radius: 12px; border: 1px solid ${
      darkMode ? '#1e293b' : '#cbd5e1'
    }; background: ${darkMode ? '#0b101b' : '#ffffff'}; white-space: pre-wrap; font-size: 13px; }
  </style>
</head>
<body>
  <div class="doc">${escapeHtmlText(trimmed)}</div>
</body>
</html>`;
  }

  // Python 3.12 WebAssembly live runner via Pyodide (NumPy, Pandas, Matplotlib plots)
  if (normalizedLang === 'python' || normalizedLang === 'py') {
    return buildPyodideSandboxHtml({
      code: trimmed,
      runId: 'py_preview',
      darkMode,
      mode: 'preview',
    });
  }

  // Non-browser languages (bash, java, go, cpp, rust, sql, yaml, etc.):
  // NEVER execute inside a JS <script> tag — render clean safe source card instead.
  if (codeCategory === 'non-browser') {
    const langDisplay = escapeHtmlText((normalizedLang || 'code').toUpperCase());
    return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  ${PREVIEW_ERROR_BRIDGE_SCRIPT}
  ${autoVerifyLoadScript}
  <style>
    body { margin: 0; padding: 20px; font-family: system-ui, -apple-system, sans-serif; background: ${
      darkMode ? '#080b11' : '#f8fafc'
    }; color: ${darkMode ? '#e2e8f0' : '#0f172a'}; }
    .card { border-radius: 12px; border: 1px solid ${darkMode ? '#1e293b' : '#cbd5e1'}; background: ${
      darkMode ? '#0b101b' : '#ffffff'
    }; overflow: hidden; }
    .bar { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid ${
      darkMode ? '#1e293b' : '#e2e8f0'
    }; background: ${darkMode ? '#0f172a' : '#f1f5f9'}; font-family: ui-monospace, monospace; font-size: 11px; }
    .lang { color: #06b6d4; font-weight: 700; letter-spacing: 0.05em; }
    .badge { color: ${darkMode ? '#94a3b8' : '#475569'}; font-size: 11px; }
    pre { margin: 0; padding: 16px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 1.6; overflow-x: auto; white-space: pre-wrap; word-break: break-word; }
  </style>
</head>
<body>
  <div class="card">
    <div class="bar">
      <span class="lang">${langDisplay}</span>
      <span class="badge">CLI / Server Runtime · Safe Source View</span>
    </div>
    <pre><code>${escapeHtmlText(trimmed)}</code></pre>
  </div>
</body>
</html>`;
  }

  // Executable JavaScript / TypeScript console + DOM sandbox runner (pre-transpiled via Sucrase, zero eval)
  const isTypeScript =
    normalizedLang === 'typescript' || normalizedLang === 'ts' || normalizedLang === 'mts';

  const cleanedScript = trimmed
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^import\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/export\s+default\s+/g, '')
    .replace(/export\s+(const|let|var|function|class|type|interface)\s+/g, '$1 ');

  const scriptCompilation = isTypeScript
    ? transpileForPreview(cleanedScript, 'ts')
    : { ok: true as const, code: cleanedScript };

  const executableBody = scriptCompilation.ok
    ? escapeScriptClose(scriptCompilation.code)
    : `throw new Error(${JSON.stringify(scriptCompilation.error)});`;

  return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  ${PREVIEW_ERROR_BRIDGE_SCRIPT}
  <script src="${EXTERNAL_URLS.tailwindCdn}"></script>
</head>
<body class="${themeClass} min-h-screen p-6 font-mono text-xs antialiased space-y-4">
  <div id="app"></div>
  <div class="rounded-xl border border-cyan-500/30 bg-slate-900/90 text-slate-100 p-4">
    <div class="text-cyan-400 font-semibold mb-2 uppercase tracking-wider text-[11px]">${
      isTypeScript ? 'TS' : 'JS'
    } Console Output</div>
    <pre id="console-out" class="whitespace-pre-wrap text-emerald-300 leading-relaxed"></pre>
  </div>
  <script>
    (function() {
      const out = document.getElementById('console-out');
      const formatArg = (a) => {
        if (a instanceof Error) return a.name + ': ' + a.message;
        if (typeof a === 'object' && a !== null) {
          try { return JSON.stringify(a, null, 2); } catch (_) { return String(a); }
        }
        return String(a);
      };
      ['log', 'info', 'warn', 'error'].forEach((level) => {
        const orig = console[level];
        console[level] = (...args) => {
          const prefix = level === 'warn' ? '[WARN] ' : level === 'error' ? '[ERROR] ' : '';
          out.textContent += prefix + args.map(formatArg).join(' ') + '\\n';
          if (typeof orig === 'function') orig.apply(console, args);
        };
      });
      console.table = (data) => {
        out.textContent += formatArg(data) + '\\n';
      };

      try {
        ${executableBody}
        if (!out.textContent) out.textContent = '✓ Script evaluated with 0 errors.';
        if (window.__supremeAiReportVerified) window.__supremeAiReportVerified();
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        out.className = 'whitespace-pre-wrap text-rose-400';
        out.textContent = 'Error: ' + msg;
        try { window.parent.postMessage({ channel: 'supremeai-preview', type: 'error', message: msg }, '*'); } catch (_) { /* cross-origin frame may be torn down; nothing actionable */ }
      }
    })();
  </script>
</body>
</html>`;
}
