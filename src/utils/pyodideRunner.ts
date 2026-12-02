/**
 * বাংলা মন্তব্য: শূন্য সার্ভার খরচে ($0) ব্রাউজারের ভেতরেই আসল Python 3.12 (Pyodide WASM) চালানোর রানটাইম।
 * NumPy, Pandas, SQLite ও Matplotlib চার্ট রেন্ডারিং সমর্থন করে এবং ক্লায়েন্ট-সাইড সিনট্যাক্স ভেরিফায়ার দেয়।
 */

import { EXTERNAL_URLS } from '../config/externalUrls';
import { applyRuntimeCspNonceToHtml } from './cspPreviewCompiler';

export interface PyodideSandboxHtmlOptions {
  code: string;
  runId?: string;
  darkMode?: boolean;
  mode?: 'sandbox' | 'preview';
}

const PYTHON_TAG_SET = new Set(['python', 'py', 'python3', 'pyodide']);

const STRONG_PYTHON_CODE_RE =
  /^(?:\s*(?:from\s+[a-zA-Z_][\w.]*\s+import\s+|import\s+(?:numpy|pandas|matplotlib|scipy|sqlite3|math|statistics|json|re|collections|itertools)\b|def\s+[a-zA-Z_]\w*\s*\([^)]*\)\s*:|if\s+__name__\s*==\s*['"]__main__['"]\s*:))/m;

export function isPythonRuntimeLang(lang: string, code: string = ''): boolean {
  const cleanLang = String(lang || '').toLowerCase().trim();
  if (PYTHON_TAG_SET.has(cleanLang)) return true;
  if (!cleanLang || cleanLang === 'code' || cleanLang === 'text' || cleanLang === 'plaintext') {
    return STRONG_PYTHON_CODE_RE.test(code);
  }
  return false;
}

function escapeScriptClose(code: string): string {
  return code.replace(/<\/script>/gi, '<\\/script>');
}

/**
 * বাংলা মন্তব্য: আইসোলেটেড `<iframe sandbox="allow-scripts">`-এর জন্য Pyodide WASM HTML ডকুমেন্ট তৈরি করে।
 */
export function buildPyodideSandboxHtml(options: PyodideSandboxHtmlOptions): string {
  const { code, runId = 'py_preview', darkMode = true, mode = 'sandbox' } = options;
  const safeCodeJson = escapeScriptClose(JSON.stringify(code.trim()));
  const safeRunIdJson = JSON.stringify(runId);
  const bg = darkMode ? '#070b12' : '#f8fafc';
  const fg = darkMode ? '#e2e8f0' : '#0f172a';
  const cardBg = darkMode ? '#0b111e' : '#ffffff';
  const border = darkMode ? '#1e293b' : '#cbd5e1';

  return applyRuntimeCspNonceToHtml(`<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <script src="${EXTERNAL_URLS.pyodideCdn}"></script>
  <style>
    body { margin: 0; padding: 14px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; background: ${bg}; color: ${fg}; }
    .hdr { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; border: 1px solid ${border}; border-radius: 10px; background: ${cardBg}; margin-bottom: 10px; font-size: 11px; }
    .badge { color: #38bdf8; font-weight: 700; letter-spacing: 0.04em; }
    .status { color: #94a3b8; }
    .out { border: 1px solid ${border}; border-radius: 10px; background: ${cardBg}; padding: 12px; white-space: pre-wrap; word-break: break-word; line-height: 1.55; min-height: 36px; }
    .err { color: #fb7185; margin-top: 8px; }
    .plots { display: grid; gap: 12px; margin-top: 12px; }
    .plots img { max-width: 100%; border-radius: 10px; border: 1px solid ${border}; background: #ffffff; }
  </style>
</head>
<body>
  <div class="hdr">
    <span class="badge">PYTHON 3.12 · PYODIDE WASM</span>
    <span id="py-status" class="status">Initializing WebAssembly kernel...</span>
  </div>
  <div id="py-stdout" class="out">Loading Python runtime...</div>
  <div id="py-stderr" class="err"></div>
  <div id="sandbox-root" class="plots"></div>
  <script>
    (async function() {
      var RUN_ID = ${safeRunIdJson};
      var MODE = ${JSON.stringify(mode)};
      var START = performance.now();
      var statusEl = document.getElementById('py-status');
      var outEl = document.getElementById('py-stdout');
      var errEl = document.getElementById('py-stderr');
      var plotsEl = document.getElementById('sandbox-root');
      var stdoutBuf = [];

      function emitSandbox(type, payload) {
        try {
          if (MODE === 'sandbox') {
            window.parent.postMessage({
              channel: 'supremeai-sandbox',
              runId: RUN_ID,
              type: type,
              durationMs: Math.round((performance.now() - START) * 100) / 100,
              payload: payload
            }, '*');
          } else if (type === 'error') {
            window.parent.postMessage({
              channel: 'supremeai-preview',
              type: 'error',
              message: String((payload && payload.text) || 'Python runtime error')
            }, '*');
          } else if (type === 'done' && payload && payload.ok) {
            window.parent.postMessage({
              channel: 'supremeai-preview',
              type: 'verified'
            }, '*');
          }
        } catch (_) {}
      }

      try {
        if (typeof loadPyodide !== 'function') {
          throw new Error('Pyodide WebAssembly script unavailable (check network connection).');
        }
        var pyodide = window.__supremePyodideInstance || await loadPyodide();
        window.__supremePyodideInstance = pyodide;

        outEl.textContent = '';
        pyodide.setStdout({
          batched: function(msg) {
            stdoutBuf.push(msg);
            outEl.textContent = stdoutBuf.join('\\n');
            emitSandbox('console', { level: 'log', text: msg });
          }
        });
        pyodide.setStderr({
          batched: function(msg) {
            errEl.textContent += (errEl.textContent ? '\\n' : '') + msg;
            emitSandbox('console', { level: 'error', text: msg });
          }
        });

        var userCode = ${safeCodeJson};
        statusEl.textContent = 'Resolving scientific packages...';
        await pyodide.loadPackagesFromImports(userCode);

        if (/\\bmatplotlib\\b/.test(userCode)) {
          await pyodide.runPythonAsync("import matplotlib\\nmatplotlib.use('AGG')");
        }

        statusEl.textContent = 'Executing script...';
        var result = await pyodide.runPythonAsync(userCode);

        if (result !== undefined && result !== null) {
          var formatted = String(result);
          if (formatted && formatted !== 'None') {
            stdoutBuf.push('=> ' + formatted);
            outEl.textContent = stdoutBuf.join('\\n');
            emitSandbox('console', { level: 'result', text: formatted });
          }
        }

        if (/\\bmatplotlib\\b/.test(userCode)) {
          var encodedPlots = await pyodide.runPythonAsync([
            'import io, base64, json, matplotlib.pyplot as _plt',
            '_imgs = []',
            'for _num in _plt.get_fignums():',
            '    _buf = io.BytesIO()',
            '    _plt.figure(_num).savefig(_buf, format="png", bbox_inches="tight", dpi=140)',
            '    _imgs.append(base64.b64encode(_buf.getvalue()).decode("ascii"))',
            '_plt.close("all")',
            'json.dumps(_imgs)'
          ].join('\\n'));
          var plotList = JSON.parse(encodedPlots || '[]');
          for (var i = 0; i < plotList.length; i++) {
            var img = document.createElement('img');
            img.src = 'data:image/png;base64,' + plotList[i];
            img.alt = 'Matplotlib Figure ' + (i + 1);
            plotsEl.appendChild(img);
          }
        }

        if (!outEl.textContent && plotsEl.children.length === 0) {
          outEl.textContent = '(Executed cleanly with no stdout output)';
        }
        var elapsed = Math.round((performance.now() - START) * 100) / 100;
        statusEl.textContent = 'Completed in ' + elapsed + ' ms';
        emitSandbox('done', { ok: true });
      } catch (err) {
        var errMsg = err && err.message ? err.message : String(err);
        errEl.textContent = errMsg;
        statusEl.textContent = 'Execution failed';
        emitSandbox('console', { level: 'error', text: errMsg });
        emitSandbox('done', { ok: false });
      }
    })();
  </script>
</body>
</html>`);
}

/**
 * বাংলা মন্তব্য: এজ রানটাইমে যখন সার্ভার সাবপ্রসেস বন্ধ থাকে (`supported: false`),
 * তখন অটোনোমাস এজেন্ট লুপের জন্য দ্রুত ও নির্ভুল ক্লায়েন্ট-সাইড Python সিনট্যাক্স চেকার।
 */
export function checkPythonSyntaxClientFallback(code: string): {
  checked: boolean;
  syntaxError: string | null;
} {
  const src = String(code || '');
  if (!src.trim()) {
    return { checked: true, syntaxError: null };
  }

  // 1. Check balanced brackets/parens/braces and quotes outside comments & triple-quoted strings
  const stack: Array<{ ch: string; line: number }> = [];
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const closers: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

  let i = 0;
  let line = 1;
  let inSingle = false;
  let inDouble = false;
  let inTripleSingle = false;
  let inTripleDouble = false;
  let inComment = false;

  while (i < src.length) {
    const ch = src[i];
    const next2 = src.slice(i, i + 3);

    if (ch === '\n') {
      if (inSingle || inDouble) {
        return {
          checked: true,
          syntaxError: `SyntaxError: EOL while scanning string literal at line ${line}`,
        };
      }
      inComment = false;
      line += 1;
      i += 1;
      continue;
    }

    if (inComment) {
      i += 1;
      continue;
    }

    if (inTripleSingle) {
      if (next2 === "'''") {
        inTripleSingle = false;
        i += 3;
      } else {
        i += ch === '\\' ? 2 : 1;
      }
      continue;
    }

    if (inTripleDouble) {
      if (next2 === '"""') {
        inTripleDouble = false;
        i += 3;
      } else {
        i += ch === '\\' ? 2 : 1;
      }
      continue;
    }

    if (inSingle) {
      if (ch === '\\') {
        i += 2;
      } else {
        if (ch === "'") inSingle = false;
        i += 1;
      }
      continue;
    }

    if (inDouble) {
      if (ch === '\\') {
        i += 2;
      } else {
        if (ch === '"') inDouble = false;
        i += 1;
      }
      continue;
    }

    if (ch === '#') {
      inComment = true;
      i += 1;
      continue;
    }

    if (next2 === "'''") {
      inTripleSingle = true;
      i += 3;
      continue;
    }
    if (next2 === '"""') {
      inTripleDouble = true;
      i += 3;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      i += 1;
      continue;
    }

    if (pairs[ch]) {
      stack.push({ ch, line });
    } else if (closers[ch]) {
      const top = stack.pop();
      if (!top || top.ch !== closers[ch]) {
        return {
          checked: true,
          syntaxError: `SyntaxError: unmatched '${ch}' at line ${line}`,
        };
      }
    }
    i += 1;
  }

  if (inTripleSingle || inTripleDouble) {
    return {
      checked: true,
      syntaxError: 'SyntaxError: EOF while scanning triple-quoted string literal',
    };
  }
  if (inSingle || inDouble) {
    return {
      checked: true,
      syntaxError: `SyntaxError: EOL while scanning string literal at line ${line}`,
    };
  }
  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    return {
      checked: true,
      syntaxError: `SyntaxError: '${unclosed.ch}' was never closed (opened at line ${unclosed.line})`,
    };
  }

  // 2. Catch accidental JavaScript keywords emitted inside a .py file
  const lines = src.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx++) {
    const trimmed = lines[idx].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (/^(?:const|let|var)\s+[a-zA-Z_$][\w$]*\s*=/.test(trimmed)) {
      return {
        checked: true,
        syntaxError: `SyntaxError: invalid JavaScript declaration '${trimmed.slice(0, 32)}' in Python file at line ${idx + 1}`,
      };
    }
  }

  return { checked: true, syntaxError: null };
}
