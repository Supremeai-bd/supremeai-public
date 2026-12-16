import type { VirtualProjectFile } from '../artifactStreamParser';
import { replaceExternalScriptTags } from '../projectBundler';
import type { ExecState, PhpVal, ReturnSignal } from './values';
import {
  isPhpArray,
  isReturnSignal,
  MAX_EXEC_STEPS,
  normalizePath,
  resolveRelativeFilePath,
  toPhpBool,
  toPhpNumber,
  toPhpString,
} from './values';
import { evalExpr, registerStatementExecutor, splitTopLevel } from './expr';

function splitPhpStatements(code: string): string[] {
  const stmts: string[] = [];
  let buf = '';
  let depthParen = 0;
  let depthBrace = 0;
  let inStr: string | null = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1] || '';

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      buf += ch;
      if (ch === '\\' && next) {
        buf += next;
        i++;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }

    if ((ch === '/' && next === '/') || ch === '#') {
      inLineComment = true;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inStr = ch;
      buf += ch;
      continue;
    }
    if (ch === '(') depthParen++;
    else if (ch === ')') depthParen--;
    else if (ch === '{') {
      depthBrace++;
      buf += ch;
      continue;
    } else if (ch === '}') {
      depthBrace--;
      buf += ch;
      if (depthBrace === 0 && depthParen === 0) {
        // Keep trailing elseif / else attached to same compound statement
        const lookahead = code.slice(i + 1).trimStart();
        if (/^(?:elseif|else)\b/i.test(lookahead)) {
          continue;
        }
        stmts.push(buf.trim());
        buf = '';
      }
      continue;
    } else if (ch === ';' && depthParen === 0 && depthBrace === 0) {
      if (buf.trim()) stmts.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }

  if (buf.trim()) stmts.push(buf.trim());
  return stmts.filter(Boolean);
}

function findMatchingDelim(str: string, openIdx: number, openCh: string, closeCh: string): number {
  let depth = 0;
  let inStr: string | null = null;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];
    if (inStr) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inStr) inStr = null;
    } else {
      if (ch === '"' || ch === "'") inStr = ch;
      else if (ch === openCh) depth++;
      else if (ch === closeCh) {
        depth--;
        if (depth === 0) return i;
      }
    }
  }
  return -1;
}

export function executePhpStatements(
  code: string,
  state: ExecState,
  scope: Record<string, PhpVal>,
  currentFile: string
): ReturnSignal | void {
  const stmts = splitPhpStatements(code);

  for (const stmt of stmts) {
    if (++state.steps > MAX_EXEC_STEPS) return;
    const s = stmt.trim();
    if (!s) continue;

    // return statement
    const returnMatch = s.match(/^return(?:\s+([\s\S]+))?$/i);
    if (returnMatch) {
      return {
        __return: true,
        value: returnMatch[1] ? evalExpr(returnMatch[1], state, scope, currentFile) : null,
      };
    }

    // echo / print
    const echoMatch = s.match(/^(?:echo|print)\s+([\s\S]+)$/i);
    if (echoMatch) {
      const parts = splitTopLevel(echoMatch[1], ',');
      for (const p of parts) {
        state.output += toPhpString(evalExpr(p, state, scope, currentFile));
      }
      continue;
    }

    // require / require_once / include / include_once
    const incMatch = s.match(
      /^(require_once|require|include_once|include)\s*\(?\s*([\s\S]+?)\s*\)?$/i
    );
    if (incMatch) {
      const kind = incMatch[1].toLowerCase();
      const targetVal = toPhpString(evalExpr(incMatch[2], state, scope, currentFile));
      const resolved = resolveRelativeFilePath(currentFile, targetVal);
      if (resolved) {
        const isOnce = kind.endsWith('_once');
        if (!isOnce || !state.includedFiles.has(resolved)) {
          state.includedFiles.add(resolved);
          const targetFile =
            state.fileMap.get(resolved) || state.fileMap.get(resolved.replace(/^public\//, ''));
          if (targetFile) {
            executePhpFile(targetFile.content, targetFile.path, state, scope);
          }
        }
      }
      continue;
    }

    // function definition
    const fnDefMatch = s.match(
      /^function\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)\s*\{([\s\S]*)\}$/i
    );
    if (fnDefMatch) {
      const [, fnName, paramsRaw, body] = fnDefMatch;
      const params = paramsRaw
        .split(',')
        .map((p) => p.trim().replace(/^&?\$/, '').split('=')[0].trim())
        .filter(Boolean);
      state.functions[fnName.toLowerCase()] = {
        __isPhpCallable: true,
        params,
        body,
      };
      continue;
    }

    // foreach ($arr as $val) or foreach ($arr as $key => $val)
    if (/^foreach\s*\(/i.test(s)) {
      const pOpen = s.indexOf('(');
      const pClose = findMatchingDelim(s, pOpen, '(', ')');
      const bOpen = s.indexOf('{', pClose);
      const bClose = findMatchingDelim(s, bOpen, '{', '}');
      if (pOpen >= 0 && pClose > pOpen && bOpen > pClose && bClose > bOpen) {
        const header = s.slice(pOpen + 1, pClose);
        const body = s.slice(bOpen + 1, bClose);
        const asMatch = header.match(
          /^([\s\S]+?)\s+as\s+(?:\$([a-zA-Z_][a-zA-Z0-9_]*)\s*=>\s*)?\$([a-zA-Z_][a-zA-Z0-9_]*)$/i
        );
        if (asMatch) {
          const [, arrExpr, keyVar, valVar] = asMatch;
          const arrVal = evalExpr(arrExpr, state, scope, currentFile);
          if (isPhpArray(arrVal)) {
            for (const [k, v] of arrVal.entries.entries()) {
              if (++state.steps > MAX_EXEC_STEPS) break;
              if (keyVar) scope[keyVar] = k;
              scope[valVar] = v;
              const ret = executePhpStatements(body, state, scope, currentFile);
              if (isReturnSignal(ret)) return ret;
            }
          }
        }
      }
      continue;
    }

    // for ($i = 0; $i < n; $i++)
    if (/^for\s*\(/i.test(s)) {
      const pOpen = s.indexOf('(');
      const pClose = findMatchingDelim(s, pOpen, '(', ')');
      const bOpen = s.indexOf('{', pClose);
      const bClose = findMatchingDelim(s, bOpen, '{', '}');
      if (pOpen >= 0 && pClose > pOpen && bOpen > pClose && bClose > bOpen) {
        const [init, cond, step] = splitTopLevel(s.slice(pOpen + 1, pClose), ';');
        const body = s.slice(bOpen + 1, bClose);
        if (init?.trim()) evalExpr(init, state, scope, currentFile);
        let guard = 0;
        while (
          guard++ < 250 &&
          (!cond?.trim() || toPhpBool(evalExpr(cond, state, scope, currentFile)))
        ) {
          const ret = executePhpStatements(body, state, scope, currentFile);
          if (isReturnSignal(ret)) return ret;
          if (step?.trim()) {
            const incMatch = step.trim().match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)(\+\+|--)$/);
            if (incMatch) {
              const cur = toPhpNumber(scope[incMatch[1]] ?? state.vars[incMatch[1]] ?? 0);
              scope[incMatch[1]] = incMatch[2] === '++' ? cur + 1 : cur - 1;
            } else {
              evalExpr(step, state, scope, currentFile);
            }
          }
        }
      }
      continue;
    }

    // if / elseif / else
    if (/^if\s*\(/i.test(s)) {
      let cursor = s;
      while (cursor) {
        const isElseOnly = /^else\s*\{/i.test(cursor);
        if (isElseOnly) {
          const bOpen = cursor.indexOf('{');
          const bClose = findMatchingDelim(cursor, bOpen, '{', '}');
          if (bOpen >= 0 && bClose > bOpen) {
            const ret = executePhpStatements(
              cursor.slice(bOpen + 1, bClose),
              state,
              scope,
              currentFile
            );
            if (isReturnSignal(ret)) return ret;
          }
          break;
        }
        const condMatch = cursor.match(/^(?:if|elseif)\s*\(/i);
        if (!condMatch) break;
        const pOpen = cursor.indexOf('(');
        const pClose = findMatchingDelim(cursor, pOpen, '(', ')');
        const bOpen = cursor.indexOf('{', pClose);
        const bClose = findMatchingDelim(cursor, bOpen, '{', '}');
        if (pOpen < 0 || pClose < 0 || bOpen < 0 || bClose < 0) break;

        const condExpr = cursor.slice(pOpen + 1, pClose);
        const body = cursor.slice(bOpen + 1, bClose);
        if (toPhpBool(evalExpr(condExpr, state, scope, currentFile))) {
          const ret = executePhpStatements(body, state, scope, currentFile);
          if (isReturnSignal(ret)) return ret;
          break;
        }
        cursor = cursor.slice(bClose + 1).trimStart();
      }
      continue;
    }

    // $i++ / $i--
    const incDec = s.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)(\+\+|--)$/);
    if (incDec) {
      const cur = toPhpNumber(scope[incDec[1]] ?? state.vars[incDec[1]] ?? 0);
      const next = incDec[2] === '++' ? cur + 1 : cur - 1;
      if (scope !== state.vars) scope[incDec[1]] = next;
      else state.vars[incDec[1]] = next;
      continue;
    }

    evalExpr(s, state, scope, currentFile);
  }
}

function normalizePhpAltSyntax(body: string): string {
  let out = '';
  let i = 0;
  let inStr: string | null = null;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < body.length) {
    const ch = body[i];
    const next = body[i + 1] || '';

    if (inLineComment) {
      out += ch;
      if (ch === '\n') inLineComment = false;
      i++;
      continue;
    }
    if (inBlockComment) {
      out += ch;
      if (ch === '*' && next === '/') {
        out += '/';
        inBlockComment = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (inStr) {
      out += ch;
      if (ch === '\\' && next) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === inStr) inStr = null;
      i++;
      continue;
    }

    if ((ch === '/' && next === '/') || ch === '#') {
      inLineComment = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      out += '/*';
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      out += ch;
      i++;
      continue;
    }

    // Check word boundary keywords
    const prev = i > 0 ? body[i - 1] : ' ';
    if (!/[a-zA-Z0-9_$]/.test(prev)) {
      const rest = body.slice(i);
      const endMatch = rest.match(/^(endif|endforeach|endfor|endwhile)\b\s*;?/i);
      if (endMatch) {
        out += '}';
        i += endMatch[0].length;
        continue;
      }
      const elseColon = rest.match(/^else\s*:/i);
      if (elseColon) {
        out += '} else {';
        i += elseColon[0].length;
        continue;
      }
      const hdrMatch = rest.match(/^(elseif|if|foreach|for|while)\s*\(/i);
      if (hdrMatch) {
        const kw = hdrMatch[1].toLowerCase();
        const parenOpen = i + hdrMatch[0].length - 1;
        const parenClose = findMatchingDelim(body, parenOpen, '(', ')');
        if (parenClose > parenOpen) {
          let after = parenClose + 1;
          while (after < body.length && /\s/.test(body[after])) after++;
          if (body[after] === ':') {
            const prefix = kw === 'elseif' ? '} ' : '';
            out += prefix + body.slice(i, parenClose + 1) + ' {';
            i = after + 1;
            continue;
          }
        }
      }
    }

    out += ch;
    i++;
  }

  return out;
}

export function executePhpFile(
  rawSource: string,
  filePath: string,
  state: ExecState,
  scope: Record<string, PhpVal>
): void {
  // Compile mixed HTML + <?php ... ?> + <?= ... ?> template into a unified PHP stream
  // so foreach/if/else blocks spanning multiple HTML chunks execute seamlessly.
  const tokenRegex = /<\?(?:php\b|=)([\s\S]*?)(?:\?>|$)/gi;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let compiledPhp = '';

  while ((match = tokenRegex.exec(rawSource)) !== null) {
    const htmlChunk = rawSource.slice(lastIdx, match.index);
    if (htmlChunk) {
      const idx = state.htmlChunks.push(htmlChunk) - 1;
      compiledPhp += `__raw_chunk(${idx});\n`;
    }

    const fullTag = match[0];
    const body = match[1] || '';
    if (fullTag.startsWith('<?=')) {
      const expr = body.trim().replace(/;$/, '');
      if (expr) {
        compiledPhp += `echo (${expr});\n`;
      }
    } else {
      const normalized = normalizePhpAltSyntax(body).trim();
      if (normalized) {
        compiledPhp += `${normalized}\n`;
      }
    }
    lastIdx = tokenRegex.lastIndex;
  }

  const tail = rawSource.slice(lastIdx);
  if (tail) {
    const idx = state.htmlChunks.push(tail) - 1;
    compiledPhp += `__raw_chunk(${idx});\n`;
  }

  if (compiledPhp.trim()) {
    executePhpStatements(compiledPhp, state, scope, filePath);
  }
}

export function discoverPhpRoutes(files: VirtualProjectFile[]): string[] {
  const routes = new Set<string>(['/']);
  for (const f of files) {
    const content = f.content;
    const hrefMatches = content.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi);
    for (const m of hrefMatches) {
      const href = (m[1] || '').trim();
      if (!href || /^https?:|^mailto:|^tel:|^\?/i.test(href)) {
        if (href.startsWith('?')) routes.add(`/${href}`);
        continue;
      }
      if (!/\.(?:css|js|png|jpg|jpeg|svg|webp|ico)$/i.test(href)) {
        routes.add(href.startsWith('/') ? href : `/${href}`);
      }
    }
  }
  return Array.from(routes).slice(0, 8);
}

export function inlineLocalAssets(html: string, files: VirtualProjectFile[]): string {
  const byPath = new Map<string, VirtualProjectFile>();
  for (const f of files) {
    byPath.set(normalizePath(f.path).toLowerCase(), f);
  }

  let processed = html.replace(
    /<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*href\s*=\s*["']([^"']+)["'][^>]*\/?>/gi,
    (full, href: string) => {
      if (/^https?:|^\/\//i.test(href)) return full;
      const key = normalizePath(href.split('?')[0]).toLowerCase();
      const matched = byPath.get(key) || byPath.get(`public/${key}`);
      return matched ? `<style>\n${matched.content}\n</style>` : full;
    }
  );

  processed = replaceExternalScriptTags(processed, (full, src: string) => {
    if (/^https?:|^\/\//i.test(src)) return full;
    const key = normalizePath(src.split('?')[0]).toLowerCase();
    const matched = byPath.get(key) || byPath.get(`public/${key}`);
    return matched
      ? `<script>\n${matched.content.replace(/<\/script\b/gi, '<\\/script')}\n</script>`
      : full;
  });

  return processed;
}

export const PHP_INTERACTION_BRIDGE_SCRIPT = `<script>
(function(){
  document.addEventListener('click', function(ev) {
    var link = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!link) return;
    var href = link.getAttribute('href') || '';
    if (!href || href.startsWith('#') || /^https?:\\/\\//i.test(href) || /^mailto:|^tel:|^javascript:/i.test(href)) return;
    ev.preventDefault();
    try {
      window.parent.postMessage({ channel: 'supremeai-preview', type: 'php-navigate', route: href, method: 'GET' }, '*');
    } catch (_) { /* cross-origin frame may be torn down; nothing actionable */ }
  }, true);

  document.addEventListener('submit', function(ev) {
    var form = ev.target;
    if (!form || form.tagName !== 'FORM') return;
    ev.preventDefault();
    var action = form.getAttribute('action') || '';
    var method = (form.getAttribute('method') || 'GET').toUpperCase();
    var fd = new FormData(form);
    var payload = {};
    fd.forEach(function(v, k) { payload[k] = String(v); });
    try {
      window.parent.postMessage({
        channel: 'supremeai-preview',
        type: 'php-navigate',
        route: action || '/',
        method: method === 'POST' ? 'POST' : 'GET',
        formData: payload
      }, '*');
    } catch (_) { /* cross-origin frame may be torn down; nothing actionable */ }
  }, true);
})();
</script>`;

registerStatementExecutor(executePhpStatements);
