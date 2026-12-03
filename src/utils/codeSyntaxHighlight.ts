/**
 * Lightweight, zero-dependency syntax highlighter for chat code blocks (#430 / supremeai#1313).
 *
 * Produces XSS-safe HTML spans using standard Tailwind color utility classes so DOMPurify
 * preserves highlighting without loading external grammars or mutating package.json.
 */

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

const KEYWORDS = new Set([
  // JS / TS
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'from',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'of',
  'private',
  'protected',
  'public',
  'readonly',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'var',
  'void',
  'while',
  'yield',
  // Python / Rust / Go / SQL
  'and',
  'as',
  'assert',
  'crate',
  'def',
  'del',
  'elif',
  'except',
  'fn',
  'global',
  'impl',
  'is',
  'lambda',
  'loop',
  'match',
  'mod',
  'mut',
  'nonlocal',
  'not',
  'None',
  'or',
  'pass',
  'pub',
  'raise',
  'ref',
  'select',
  'self',
  'Self',
  'struct',
  'trait',
  'True',
  'False',
  'use',
  'where',
  'with',
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT',
  'UPDATE',
  'DELETE',
  'JOIN',
  'LEFT',
  'INNER',
  'GROUP',
  'ORDER',
  'BY',
  'LIMIT',
  'CREATE',
  'TABLE',
  'ALTER',
  'DROP',
  'INTO',
  'VALUES',
  'AND',
  'OR',
  'NOT',
  'NULL',
]);

const TOKEN_RE =
  /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|--[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\b(0x[0-9a-fA-F]+|\d+(?:\.\d+)?)\b|\b([A-Za-z_][A-Za-z0-9_]*)\b/g;

export function highlightCodeBlockHtml(code: string, lang = ''): string {
  if (!code) return '';
  const cleanLang = lang.trim().toLowerCase();
  if (cleanLang === 'text' || cleanLang === 'plain' || cleanLang === 'plaintext') {
    return escapeHtml(code);
  }

  let out = '';
  let lastIndex = 0;
  TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(code)) !== null) {
    if (match.index > lastIndex) {
      out += escapeHtml(code.slice(lastIndex, match.index));
    }

    const [full, commentTok, stringTok, numberTok, identTok] = match;
    if (commentTok !== undefined) {
      // Avoid treating CSS hex colors like `#06b6d4` as comments in CSS/HTML
      if (
        commentTok.startsWith('#') &&
        (cleanLang === 'css' || cleanLang === 'html' || cleanLang === 'svg') &&
        /^#[0-9a-fA-F]{3,8}\b/.test(commentTok)
      ) {
        out += `<span class="text-amber-300">${escapeHtml(full)}</span>`;
      } else {
        out += `<span class="text-slate-500 italic">${escapeHtml(full)}</span>`;
      }
    } else if (stringTok !== undefined) {
      out += `<span class="text-emerald-300">${escapeHtml(full)}</span>`;
    } else if (numberTok !== undefined) {
      out += `<span class="text-amber-300">${escapeHtml(full)}</span>`;
    } else if (identTok !== undefined) {
      if (KEYWORDS.has(identTok)) {
        out += `<span class="text-purple-400 font-medium">${escapeHtml(full)}</span>`;
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(identTok)) {
        out += `<span class="text-cyan-300">${escapeHtml(full)}</span>`;
      } else {
        out += escapeHtml(full);
      }
    } else {
      out += escapeHtml(full);
    }

    lastIndex = match.index + full.length;
  }

  if (lastIndex < code.length) {
    out += escapeHtml(code.slice(lastIndex));
  }

  return out;
}
