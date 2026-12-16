import type { VirtualProjectFile } from '../artifactStreamParser';

import { normalizePosixPath } from '../projectBundler';

export interface PhpExecutionOptions {
  files: VirtualProjectFile[];
  entryPath: string;
  routeUrl?: string;
  method?: 'GET' | 'POST';
  formData?: Record<string, string>;
  darkMode?: boolean;
}

export interface PhpExecutionResult {
  html: string;
  rawOutput: string;
  statusCode: number;
  routes: string[];
  error?: string;
}

export type PhpVal = string | number | boolean | null | PhpArray | PhpCallable;
export interface PhpArray {
  __isPhpArray: true;
  entries: Map<string | number, PhpVal>;
}
export interface PhpCallable {
  __isPhpCallable: true;
  params: string[];
  body: string;
}

export function makePhpArray(init?: Array<[string | number, PhpVal]>): PhpArray {
  return { __isPhpArray: true, entries: new Map(init || []) };
}

export function isPhpArray(v: unknown): v is PhpArray {
  return Boolean(v && typeof v === 'object' && '__isPhpArray' in (v as object));
}

export function isPhpCallable(v: unknown): v is PhpCallable {
  return Boolean(v && typeof v === 'object' && '__isPhpCallable' in (v as object));
}

export function toPhpBool(v: PhpVal): boolean {
  if (v === null || v === false || v === 0 || v === '' || v === '0') return false;
  if (isPhpArray(v)) return v.entries.size > 0;
  return Boolean(v);
}

export function toPhpString(v: PhpVal): string {
  if (v === null || v === false) return '';
  if (v === true) return '1';
  if (isPhpArray(v)) return 'Array';
  if (isPhpCallable(v)) return 'Closure';
  return String(v);
}

export function toPhpNumber(v: PhpVal): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const parsed = parseFloat(v);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function isPhpNumericString(v: string): boolean {
  return /^\s*[+-]?(\d+(\.\d+)?|\.\d+)\s*$/.test(v);
}

export function phpLooseEqual(a: PhpVal, b: PhpVal): boolean {
  if (a === b) return true;
  if (typeof a === 'boolean' || typeof b === 'boolean') {
    return toPhpBool(a) === toPhpBool(b);
  }
  if (a === null) {
    return b === '' || (isPhpArray(b) && b.entries.size === 0);
  }
  if (b === null) {
    return a === '' || (isPhpArray(a) && a.entries.size === 0);
  }
  if (typeof a === 'number' && typeof b === 'string' && isPhpNumericString(b)) {
    return a === Number(b);
  }
  if (typeof b === 'number' && typeof a === 'string' && isPhpNumericString(a)) {
    return Number(a) === b;
  }
  if (
    typeof a === 'string' &&
    typeof b === 'string' &&
    isPhpNumericString(a) &&
    isPhpNumericString(b)
  ) {
    return Number(a) === Number(b);
  }
  return false;
}

export function phpToJsJson(v: PhpVal): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (isPhpArray(v)) {
    const keys = Array.from(v.entries.keys());
    const isSeq = keys.every((k, idx) => k === idx);
    if (isSeq) {
      return Array.from(v.entries.values()).map(phpToJsJson);
    }
    const obj: Record<string, unknown> = {};
    for (const [k, val] of v.entries.entries()) {
      obj[String(k)] = phpToJsJson(val);
    }
    return obj;
  }
  return null;
}

export function jsJsonToPhp(v: unknown): PhpVal {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) {
    return makePhpArray(v.map((item, idx) => [idx, jsJsonToPhp(item)]));
  }
  if (typeof v === 'object') {
    return makePhpArray(
      Object.entries(v as Record<string, unknown>).map(([k, val]) => [k, jsJsonToPhp(val)])
    );
  }
  return String(v);
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function unescapeHtml(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export const normalizePath = normalizePosixPath;

export function findMatchingDelim(
  str: string,
  openIdx: number,
  openCh: string,
  closeCh: string
): number {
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
    } else if (ch === '"' || ch === "'") {
      inStr = ch;
    } else if (ch === openCh) {
      depth++;
    } else if (ch === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export interface TopLevelScanState {
  depthParen: number;
  depthBracket: number;
  depthBrace: number;
  inStr: string | null;
}

/**
 * Advances string-literal and bracket-depth tracking by one character.
 * Returns the next loop index offset (1 to skip an escaped char, 0 otherwise)
 * and whether the caller is currently at top level outside strings/brackets.
 */
export function advanceTopLevelScan(
  scan: TopLevelScanState,
  input: string,
  i: number
): { skip: number; isTopLevel: boolean } {
  const ch = input[i];
  if (scan.inStr) {
    if (ch === '\\') return { skip: 1, isTopLevel: false };
    if (ch === scan.inStr) scan.inStr = null;
    return { skip: 0, isTopLevel: false };
  }
  if (ch === '"' || ch === "'") {
    scan.inStr = ch;
    return { skip: 0, isTopLevel: false };
  }
  if (ch === '(') scan.depthParen++;
  else if (ch === ')') scan.depthParen--;
  else if (ch === '[') scan.depthBracket++;
  else if (ch === ']') scan.depthBracket--;
  else if (ch === '{') scan.depthBrace++;
  else if (ch === '}') scan.depthBrace--;
  else if (scan.depthParen === 0 && scan.depthBracket === 0 && scan.depthBrace === 0) {
    return { skip: 0, isTopLevel: true };
  }
  return { skip: 0, isTopLevel: false };
}

export function resolveRelativeFilePath(baseFile: string, target: string): string {
  const cleanTarget = target.trim().replace(/^['"]|['"]$/g, '');
  if (!cleanTarget) return '';
  if (cleanTarget.startsWith('/')) return normalizePath(cleanTarget);
  const dir = baseFile.includes('/') ? baseFile.slice(0, baseFile.lastIndexOf('/')) : '';
  return normalizePath(dir ? `${dir}/${cleanTarget}` : cleanTarget);
}

export interface ExecState {
  vars: Record<string, PhpVal>;
  constants: Record<string, PhpVal>;
  functions: Record<string, PhpCallable>;
  output: string;
  statusCode: number;
  includedFiles: Set<string>;
  fileMap: Map<string, VirtualProjectFile>;
  steps: number;
  htmlChunks: string[];
}

export const MAX_EXEC_STEPS = 4000;

export interface ReturnSignal {
  __return: true;
  value: PhpVal;
}
export function isReturnSignal(x: unknown): x is ReturnSignal {
  return Boolean(x && typeof x === 'object' && '__return' in (x as object));
}

export type StatementExecutor = (
  code: string,
  state: ExecState,
  scope: Record<string, PhpVal>,
  currentFile: string
) => void | ReturnSignal;
