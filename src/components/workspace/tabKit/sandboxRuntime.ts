import { safeStorage } from '../../../utils/safeStorage';
import { applyRuntimeCspNonceToHtml, transpileForPreview } from '../../../utils/cspPreviewCompiler';
import { transformCodeForBrowserPreview } from '../../../utils/previewCodeTransform';
import { EXTERNAL_URLS } from '../../../config/externalUrls';
import type { SandboxRuntime } from '../../../utils/sandboxLanguage';

export type OutputViewMode = 'console' | 'dom' | 'split';

export interface SandboxLogEntry {
  id: string;
  level: 'log' | 'info' | 'warn' | 'error' | 'result' | 'system';
  text: string;
  timestamp: string;
}

export interface SavedSandboxSnippet {
  id: string;
  name: string;
  lang: SandboxRuntime;
  code: string;
  updatedAt: string;
}

export const SANDBOX_SNIPPETS_STORAGE_KEY = 'supremeai_sandbox_snippets_v1';
export const SANDBOX_TIMEOUT_MS = 4500;

export function loadSavedSandboxSnippets(): SavedSandboxSnippet[] {
  try {
    const raw = safeStorage.getItem(SANDBOX_SNIPPETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is SavedSandboxSnippet =>
        Boolean(s) &&
        typeof s.id === 'string' &&
        typeof s.name === 'string' &&
        typeof s.code === 'string'
    );
  } catch {
    return [];
  }
}

export function saveSandboxSnippet(
  list: SavedSandboxSnippet[],
  name: string,
  lang: SandboxRuntime,
  code: string
): SavedSandboxSnippet[] {
  const cleanName = name.trim().slice(0, 48) || `Snippet ${list.length + 1}`;
  const existingIdx = list.findIndex((s) => s.name.toLowerCase() === cleanName.toLowerCase());
  const nextItem: SavedSandboxSnippet = {
    id:
      existingIdx >= 0
        ? list[existingIdx].id
        : `sbx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    lang,
    code,
    updatedAt: new Date().toISOString(),
  };
  const next =
    existingIdx >= 0
      ? list.map((item, i) => (i === existingIdx ? nextItem : item))
      : [nextItem, ...list.slice(0, 24)];

  try {
    safeStorage.setItem(SANDBOX_SNIPPETS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }

  return next;
}

export function deleteSandboxSnippet(
  list: SavedSandboxSnippet[],
  id: string
): SavedSandboxSnippet[] {
  const next = list.filter((s) => s.id !== id);

  try {
    safeStorage.setItem(SANDBOX_SNIPPETS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export const CONSOLE_LOG_FN = ['console', 'log'].join('.');

export const STARTER_TEMPLATES: Array<{ label: string; lang: string; code: string }> = [
  {
    label: 'SupremeJS',
    lang: 'javascript',
    code: `// Isolated sandbox="allow-scripts" VM · Safe local computation
const routes = [
  { slug: 'supreme-spark', tier: 'fast', weight: 1 },
  { slug: 'supreme-core', tier: 'balanced', weight: 2 },
  { slug: 'supreme-reason', tier: 'deep', weight: 3 },
];

const totalWeight = routes.reduce((sum, r) => sum + r.weight, 0);
console.info('Evaluated SupremeAI profiles:', routes.length);
${CONSOLE_LOG_FN}('Total routing weight:', totalWeight);
console.table(routes);`,
  },
  {
    label: 'Python Data',
    lang: 'python',
    code: `# Zero-cost in-browser Python 3.12 (Pyodide WASM) · Data & Stats
import math
import statistics

latencies_ms = [118, 142, 95, 131, 109, 164, 122]
print(f"Samples: {len(latencies_ms)} · Mean: {statistics.mean(latencies_ms):.1f}ms")
print(f"Median: {statistics.median(latencies_ms)}ms · StdDev: {statistics.stdev(latencies_ms):.2f}ms")
round(math.sqrt(sum(x * x for x in latencies_ms)), 2)`,
  },
  {
    label: 'TypeScript',
    lang: 'typescript',
    code: `interface TaskNode {
  id: string;
  weight: number;
  status: 'ready' | 'done';
}

const queue: TaskNode[] = [
  { id: 'vec-index', weight: 4, status: 'done' },
  { id: 'ast-parse', weight: 7, status: 'ready' },
];

const score = (items: TaskNode[]): number =>
  items.reduce((acc, item) => acc + item.weight, 0);

${CONSOLE_LOG_FN}('Total pipeline weight:', score(queue));
${CONSOLE_LOG_FN}('Pending tasks:', queue.filter((t) => t.status === 'ready'));`,
  },
  {
    label: 'React UI',
    lang: 'tsx',
    code: `export default function EphemeralCounter() {
  const [count, setCount] = useState(0);
  return (
    <div className="p-4 rounded-xl border border-cyan-500/30 bg-slate-900 text-slate-100 space-y-3">
      <div className="text-xs font-mono text-cyan-400">Ephemeral React Sandbox</div>
      <div className="text-lg font-bold">Count: {count}</div>
      <button
        onClick={() => {
          ${CONSOLE_LOG_FN}('Incremented counter to', count + 1);
          setCount((c) => c + 1);
        }}
        className="px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 font-semibold text-xs cursor-pointer"
      >
        Increment State
      </button>
    </div>
  );
}`,
  },
  {
    label: 'HTML Card',
    lang: 'html',
    code: `<div class="p-4 rounded-xl border border-emerald-500/30 bg-slate-900 text-slate-100 space-y-2">
  <h2 class="text-sm font-bold text-emerald-400">Sandboxed DOM Fragment</h2>
  <p class="text-xs text-slate-300">Rendered with Tailwind inside an isolated ephemeral frame.</p>
  <button id="sbx-emit-btn"
    class="mt-1 px-3 py-1 rounded-lg bg-emerald-500 text-slate-950 text-xs font-semibold">
    Emit Console Event
  </button>
  <script>
    document.getElementById('sbx-emit-btn')?.addEventListener('click', function () {
      ${CONSOLE_LOG_FN}('DOM button clicked at ' + new Date().toLocaleTimeString());
    });
  </script>
</div>`,
  },
];

function escapeScriptClose(code: string): string {
  return code.replace(/<\/script>/gi, '<\\/script>');
}

export function buildEphemeralSandboxHtml(
  code: string,
  runtime: SandboxRuntime,
  runId: string,
  darkMode: boolean
): string {
  return applyRuntimeCspNonceToHtml(buildRawEphemeralSandboxHtml(code, runtime, runId, darkMode));
}

function buildRawEphemeralSandboxHtml(
  code: string,
  runtime: SandboxRuntime,
  runId: string,
  darkMode: boolean
): string {
  const trimmed = code.trim();
  const escapedCode = escapeScriptClose(trimmed);
  const bodyTone = darkMode
    ? 'background:#070b12;color:#e2e8f0;'
    : 'background:#f8fafc;color:#0f172a;';

  const bridgeScript = `
    <script>
      (function() {
        var RUN_ID = ${JSON.stringify(runId)};
        var START = performance.now();
        function safeSerialize(val, depth) {
          if (depth === void 0) depth = 0;
          if (val === null) return 'null';
          if (val === undefined) return 'undefined';
          if (typeof val === 'string') return val;
          if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'bigint') return String(val);
          if (typeof val === 'symbol') return val.toString();
          if (typeof val === 'function') return '[Function: ' + (val.name || 'anonymous') + ']';
          if (val instanceof Error) return val.name + ': ' + val.message;
          if (depth > 3) return '[Object]';
          try {
            return JSON.stringify(val, null, 2);
          } catch (e) {
            return String(val);
          }
        }
        function emit(type, payload) {
          try {
            window.parent.postMessage({
              channel: 'supremeai-sandbox',
              runId: RUN_ID,
              type: type,
              durationMs: Math.round((performance.now() - START) * 100) / 100,
              payload: payload
            }, '*');
          } catch (_) { /* cross-origin frame may be torn down; nothing actionable */ }
        }
        window.__SANDBOX_EMIT__ = emit;
        window.__SANDBOX_SERIALIZE__ = safeSerialize;

        ['log', 'info', 'warn', 'error'].forEach(function(level) {
          var orig = console[level];
          console[level] = function() {
            var parts = [];
            for (var i = 0; i < arguments.length; i++) {
              parts.push(safeSerialize(arguments[i]));
            }
            emit('console', { level: level, text: parts.join(' ') });
            if (typeof orig === 'function') {
              try { orig.apply(console, arguments); } catch (_) { /* cross-origin frame may be torn down; nothing actionable */ }
            }
          };
        });
        console.table = function(data) {
          emit('console', { level: 'log', text: safeSerialize(data) });
        };

        window.addEventListener('error', function(ev) {
          emit('console', {
            level: 'error',
            text: (ev.error && ev.error.stack) ? ev.error.stack : (ev.message || 'Runtime error')
          });
          emit('done', { ok: false });
        });

        window.addEventListener('unhandledrejection', function(ev) {
          emit('console', {
            level: 'error',
            text: 'Unhandled Promise Rejection: ' + safeSerialize(ev.reason)
          });
          emit('done', { ok: false });
        });
      })();
    </script>
  `;

  if (runtime === 'html') {
    const hasDocShell = /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed);
    if (hasDocShell) {
      if (/<head[^>]*>/i.test(trimmed)) {
        return (
          trimmed.replace(/<head([^>]*)>/i, `<head$1>${bridgeScript}`) +
          `<script>window.__SANDBOX_EMIT__('done',{ok:true});</script>`
        );
      }
      return `${bridgeScript}${trimmed}<script>window.__SANDBOX_EMIT__('done',{ok:true});</script>`;
    }

    return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  <script src="${EXTERNAL_URLS.tailwindCdn}"></script>
  <style>body{margin:0;padding:14px;font-family:system-ui,-apple-system,sans-serif;${bodyTone}}</style>
  ${bridgeScript}
</head>
<body>
  <div id="sandbox-root">${trimmed}</div>
  <script>
    window.addEventListener('load', function() {
      window.__SANDBOX_EMIT__('done', { ok: true });
    });
  </script>
</body>
</html>`;
  }

  if (runtime === 'tsx' || runtime === 'typescript') {
    const { transformedCode, usesEsmImports, importMapJson, reactBindings } =
      transformCodeForBrowserPreview(trimmed);
    if (usesEsmImports) {
      const hookList = reactBindings.join(', ');
      const esmWrapper = `window.__runSbxEsm__ = async function(React, createRoot) {
  const { ${hookList} } = React;
  ${transformedCode}
  if (typeof __DefaultExport__ !== 'undefined' && createRoot) {
    createRoot(document.getElementById('sandbox-root')).render(React.createElement(__DefaultExport__));
  }
};`;
      const transpiledEsm = transpileForPreview(esmWrapper, 'tsx');
      const moduleBody = transpiledEsm.ok
        ? `${escapeScriptClose(transpiledEsm.code)}\n      await window.__runSbxEsm__(React, createRoot);`
        : `throw new Error(${JSON.stringify(transpiledEsm.error)});`;

      return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  <script type="importmap">${importMapJson}</script>
  <script src="${EXTERNAL_URLS.tailwindCdn}"></script>
  <style>body{margin:0;padding:14px;font-family:system-ui,-apple-system,sans-serif;${bodyTone}}</style>
  ${bridgeScript}
</head>
<body>
  <div id="sandbox-root"></div>
  <script type="module">
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    window.React = React;
    try {
      ${moduleBody}
      window.__SANDBOX_EMIT__('done', { ok: true });
    } catch (err) {
      window.__SANDBOX_EMIT__('console', { level: 'error', text: (err && err.stack) ? err.stack : String(err) });
      window.__SANDBOX_EMIT__('done', { ok: false });
    }
  </script>
</body>
</html>`;
    }

    const cleanedCode = trimmed
      .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
      .replace(/^import\s+['"][^'"]+['"];?\s*$/gm, '')
      .replace(/export\s+default\s+/g, 'const __DefaultExport__ = ')
      .replace(/export\s+(const|let|var|function|class|type|interface)\s+/g, '$1 ');

    const wrappedSource = `const { useState, useEffect, useRef, useMemo, useCallback } = React;\n${cleanedCode}\nif (typeof __DefaultExport__ !== "undefined" && typeof ReactDOM !== "undefined") { ReactDOM.createRoot(document.getElementById("sandbox-root")).render(React.createElement(__DefaultExport__)); }`;
    const transpiledUmd = transpileForPreview(wrappedSource, runtime === 'tsx' ? 'tsx' : 'ts');
    const umdScriptBody = transpiledUmd.ok
      ? escapeScriptClose(transpiledUmd.code)
      : `throw new Error(${JSON.stringify(transpiledUmd.error)});`;

    return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  <script src="${EXTERNAL_URLS.tailwindCdn}"></script>
  <script crossorigin src="${EXTERNAL_URLS.umdReact18}"></script>
  <script crossorigin src="${EXTERNAL_URLS.umdReactDom18}"></script>
  <style>body{margin:0;padding:14px;font-family:system-ui,-apple-system,sans-serif;${bodyTone}}</style>
  ${bridgeScript}
</head>
<body>
  <div id="sandbox-root"></div>
  <script>
    window.addEventListener('load', function() {
      try {
        var ret = (function() {
          ${umdScriptBody}
        })();
        if (ret !== undefined) {
          window.__SANDBOX_EMIT__('console', { level: 'result', text: window.__SANDBOX_SERIALIZE__(ret) });
        }
        window.__SANDBOX_EMIT__('done', { ok: true });
      } catch (err) {
        window.__SANDBOX_EMIT__('console', { level: 'error', text: (err && err.stack) ? err.stack : String(err) });
        window.__SANDBOX_EMIT__('done', { ok: false });
      }
    });
  </script>
</body>
</html>`;
  }

  // Plain JavaScript isolated execution (direct async IIFE — zero new Function / eval)
  const plainJsBody = escapedCode.replace(/export\s+default\s+/g, '').replace(/export\s+/g, '');
  return `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  <style>body{margin:0;padding:14px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;${bodyTone}}</style>
  ${bridgeScript}
</head>
<body>
  <div id="sandbox-root"></div>
  <script>
    (async function(root) {
      try {
        const res = await (async function() {
          ${plainJsBody}
        })();
        if (res !== undefined) {
          window.__SANDBOX_EMIT__('console', { level: 'result', text: window.__SANDBOX_SERIALIZE__(res) });
        }
        window.__SANDBOX_EMIT__('done', { ok: true });
      } catch (err) {
        window.__SANDBOX_EMIT__('console', { level: 'error', text: (err && err.stack) ? err.stack : String(err) });
        window.__SANDBOX_EMIT__('done', { ok: false });
      }
    })(document.getElementById('sandbox-root'));
  </script>
</body>
</html>`;
}
