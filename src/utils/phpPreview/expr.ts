import type { ExecState, PhpVal, ReturnSignal, StatementExecutor } from './values';
import {
  escapeHtml,
  isPhpArray,
  isReturnSignal,
  jsJsonToPhp,
  makePhpArray,
  phpLooseEqual,
  phpToJsJson,
  toPhpBool,
  toPhpNumber,
  toPhpString,
  unescapeHtml,
} from './values';

let registeredStatementExecutor: StatementExecutor | null = null;

export function registerStatementExecutor(executor: StatementExecutor): void {
  registeredStatementExecutor = executor;
}

function executePhpStatements(
  code: string,
  state: ExecState,
  scope: Record<string, PhpVal>,
  currentFile: string
): void | ReturnSignal {
  if (!registeredStatementExecutor) {
    throw new Error('PHP statement executor is not initialized.');
  }
  return registeredStatementExecutor(code, state, scope, currentFile);
}

function stripOuterParens(expr: string): string {
  let s = expr.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0;
    let inStr: string | null = null;
    let matchesOuter = true;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inStr) {
        if (ch === '\\') {
          i++;
          continue;
        }
        if (ch === inStr) inStr = null;
      } else {
        if (ch === '"' || ch === "'") inStr = ch;
        else if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0 && i < s.length - 1) {
            matchesOuter = false;
            break;
          }
        }
      }
    }
    if (matchesOuter) {
      s = s.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return s;
}

export function splitTopLevel(input: string, sepChar: string): string[] {
  const out: string[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let inStr: string | null = null;
  let start = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inStr) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
    } else if (ch === '(') depthParen++;
    else if (ch === ')') depthParen--;
    else if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket--;
    else if (ch === '{') depthBrace++;
    else if (ch === '}') depthBrace--;
    else if (
      depthParen === 0 &&
      depthBracket === 0 &&
      depthBrace === 0 &&
      input.slice(i, i + sepChar.length) === sepChar
    ) {
      out.push(input.slice(start, i));
      start = i + sepChar.length;
      i += sepChar.length - 1;
    }
  }
  out.push(input.slice(start));
  return out;
}

function findTopLevelBinary(
  expr: string,
  operators: string[],
  rightToLeft = false
): { idx: number; op: string } | null {
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let inStr: string | null = null;
  let lastFound: { idx: number; op: string } | null = null;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (inStr) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      continue;
    }
    if (ch === '(') depthParen++;
    else if (ch === ')') depthParen--;
    else if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket--;
    else if (ch === '{') depthBrace++;
    else if (ch === '}') depthBrace--;
    else if (depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      for (const op of operators) {
        if (expr.slice(i, i + op.length) === op) {
          // Ensure '.' doesn't match decimal numbers like 3.14
          if (op === '.' && /\d/.test(expr[i - 1] || '') && /\d/.test(expr[i + 1] || '')) {
            continue;
          }
          // Ensure word operators don't split identifiers
          if (/^[a-z]+$/i.test(op)) {
            const before = expr[i - 1] || ' ';
            const after = expr[i + op.length] || ' ';
            if (/[a-z0-9_]/i.test(before) || /[a-z0-9_]/i.test(after)) continue;
          }
          // Avoid matching '==' as '=' or '===' or '=>'
          if (
            op === '=' &&
            (expr[i + 1] === '=' ||
              expr[i + 1] === '>' ||
              expr[i - 1] === '=' ||
              expr[i - 1] === '!' ||
              expr[i - 1] === '<' ||
              expr[i - 1] === '>' ||
              expr[i - 1] === '.' ||
              expr[i - 1] === '+')
          ) {
            continue;
          }
          if (op === '<' && (expr[i + 1] === '=' || expr[i + 1] === '?')) continue;
          if (op === '>' && (expr[i + 1] === '=' || expr[i - 1] === '=' || expr[i - 1] === '-'))
            continue;
          if (op === '==' && expr[i + 2] === '=') continue;
          if (op === '!=' && expr[i + 2] === '=') continue;

          if (!rightToLeft) {
            lastFound = { idx: i, op };
          } else {
            return { idx: i, op };
          }
          i += op.length - 1;
          break;
        }
      }
    }
  }
  return lastFound;
}

function interpolatePhpString(
  raw: string,
  state: ExecState,
  scope: Record<string, PhpVal>
): string {
  const unescaped = raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');

  return unescaped.replace(
    /\{\$([a-zA-Z_][a-zA-Z0-9_]*)(?:\[['"]?([^'"\]]+)['"]?\])?\}|\$([a-zA-Z_][a-zA-Z0-9_]*)/g,
    (_m, v1, k1, v2) => {
      const varName = v1 || v2;
      const val = varName in scope ? scope[varName] : state.vars[varName];
      if (k1 !== undefined && isPhpArray(val)) {
        const idxKey = /^\d+$/.test(k1) ? Number(k1) : k1;
        return toPhpString(val.entries.get(idxKey) ?? null);
      }
      return toPhpString(val ?? null);
    }
  );
}

function callBuiltinFunction(
  fnName: string,
  args: PhpVal[],
  state: ExecState
): { handled: boolean; value: PhpVal } {
  const name = fnName.toLowerCase();
  const s0 = toPhpString(args[0] ?? null);
  const s1 = toPhpString(args[1] ?? null);
  const s2 = toPhpString(args[2] ?? null);

  switch (name) {
    case '__raw_chunk': {
      const idx = Math.trunc(toPhpNumber(args[0] ?? 0));
      state.output += state.htmlChunks[idx] || '';
      return { handled: true, value: null };
    }
    case 'strlen':
      return { handled: true, value: s0.length };
    case 'trim':
      return { handled: true, value: s0.trim() };
    case 'ltrim':
      return { handled: true, value: s0.replace(/^\s+/, '') };
    case 'rtrim':
      return { handled: true, value: s0.replace(/\s+$/, '') };
    case 'strtolower':
      return { handled: true, value: s0.toLowerCase() };
    case 'strtoupper':
      return { handled: true, value: s0.toUpperCase() };
    case 'ucfirst':
      return { handled: true, value: s0 ? s0[0].toUpperCase() + s0.slice(1) : '' };
    case 'ucwords':
      return { handled: true, value: s0.replace(/\b\w/g, (c) => c.toUpperCase()) };
    case 'htmlspecialchars':
    case 'htmlentities':
      return { handled: true, value: escapeHtml(s0) };
    case 'htmlspecialchars_decode':
      return { handled: true, value: unescapeHtml(s0) };
    case 'nl2br':
      return { handled: true, value: s0.replace(/\r?\n/g, '<br />\n') };
    case 'str_replace':
      return { handled: true, value: s0 ? s2.split(s0).join(s1) : s2 };
    case 'str_contains':
      return { handled: true, value: s0.includes(s1) };
    case 'str_starts_with':
      return { handled: true, value: s0.startsWith(s1) };
    case 'str_ends_with':
      return { handled: true, value: s0.endsWith(s1) };
    case 'strpos': {
      const idx = s0.indexOf(s1);
      return { handled: true, value: idx >= 0 ? idx : false };
    }
    case 'substr': {
      const start = toPhpNumber(args[1] ?? 0);
      const len = args[2] !== undefined ? toPhpNumber(args[2]) : undefined;
      return { handled: true, value: len !== undefined ? s0.substr(start, len) : s0.slice(start) };
    }
    case 'explode': {
      const parts = s0 ? s1.split(s0) : [s1];
      return { handled: true, value: makePhpArray(parts.map((p, i) => [i, p])) };
    }
    case 'implode':
    case 'join': {
      const arr = isPhpArray(args[1]) ? args[1] : isPhpArray(args[0]) ? args[0] : null;
      const glue = isPhpArray(args[1]) ? s0 : isPhpArray(args[0]) ? '' : s0;
      if (!arr) return { handled: true, value: '' };
      return {
        handled: true,
        value: Array.from(arr.entries.values()).map(toPhpString).join(glue),
      };
    }
    case 'count':
    case 'sizeof':
      return {
        handled: true,
        value: isPhpArray(args[0]) ? args[0].entries.size : args[0] === null ? 0 : 1,
      };
    case 'empty':
      return { handled: true, value: !toPhpBool(args[0] ?? null) };
    case 'isset':
      return { handled: true, value: args.every((a) => a !== null && a !== undefined) };
    case 'is_array':
      return { handled: true, value: isPhpArray(args[0]) };
    case 'is_string':
      return { handled: true, value: typeof args[0] === 'string' };
    case 'is_numeric':
    case 'is_int':
      return {
        handled: true,
        value:
          typeof args[0] === 'number' ||
          (typeof args[0] === 'string' && /^-?\d+(\.\d+)?$/.test(args[0])),
      };
    case 'in_array': {
      const hay = isPhpArray(args[1]) ? args[1] : null;
      if (!hay) return { handled: true, value: false };
      const strict = toPhpBool(args[2] ?? false);
      for (const val of hay.entries.values()) {
        if (strict ? val === args[0] : phpLooseEqual(val, args[0] ?? null)) {
          return { handled: true, value: true };
        }
      }
      return { handled: true, value: false };
    }
    case 'array_keys':
      return {
        handled: true,
        value: isPhpArray(args[0])
          ? makePhpArray(Array.from(args[0].entries.keys()).map((k, i) => [i, k]))
          : makePhpArray(),
      };
    case 'array_values':
      return {
        handled: true,
        value: isPhpArray(args[0])
          ? makePhpArray(Array.from(args[0].entries.values()).map((v, i) => [i, v]))
          : makePhpArray(),
      };
    case 'array_merge': {
      const merged = makePhpArray();
      let seqIdx = 0;
      for (const a of args) {
        if (!isPhpArray(a)) continue;
        for (const [k, v] of a.entries.entries()) {
          if (typeof k === 'number') merged.entries.set(seqIdx++, v);
          else merged.entries.set(k, v);
        }
      }
      return { handled: true, value: merged };
    }
    case 'json_encode':
      return {
        handled: true,
        value: JSON.stringify(phpToJsJson(args[0] ?? null), null, 2) || 'null',
      };
    case 'json_decode': {
      try {
        return { handled: true, value: jsJsonToPhp(JSON.parse(s0)) };
      } catch {
        return { handled: true, value: null };
      }
    }
    case 'sprintf': {
      let i = 1;
      const formatted = s0.replace(/%[sdfo]/g, (spec) => {
        const val = args[i++] ?? '';
        if (spec === '%d') return String(Math.trunc(toPhpNumber(val)));
        if (spec === '%f') return String(toPhpNumber(val));
        return toPhpString(val);
      });
      return { handled: true, value: formatted };
    }
    case 'printf': {
      const res = callBuiltinFunction('sprintf', args, state);
      state.output += toPhpString(res.value);
      return { handled: true, value: toPhpString(res.value).length };
    }
    case 'number_format': {
      const num = toPhpNumber(args[0] ?? 0);
      const dec = args[1] !== undefined ? Math.max(0, Math.trunc(toPhpNumber(args[1]))) : 0;
      return {
        handled: true,
        value: num.toLocaleString('en-US', {
          minimumFractionDigits: dec,
          maximumFractionDigits: dec,
        }),
      };
    }
    case 'round': {
      const num = toPhpNumber(args[0] ?? 0);
      const p = args[1] !== undefined ? Math.trunc(toPhpNumber(args[1])) : 0;
      const mult = Math.pow(10, p);
      return { handled: true, value: Math.round(num * mult) / mult };
    }
    case 'intval':
      return { handled: true, value: Math.trunc(toPhpNumber(args[0] ?? 0)) };
    case 'floatval':
      return { handled: true, value: toPhpNumber(args[0] ?? 0) };
    case 'strval':
      return { handled: true, value: s0 };
    case 'date': {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const out = s0
        .replace(/Y/g, String(now.getFullYear()))
        .replace(/m/g, pad(now.getMonth() + 1))
        .replace(/d/g, pad(now.getDate()))
        .replace(/H/g, pad(now.getHours()))
        .replace(/i/g, pad(now.getMinutes()))
        .replace(/s/g, pad(now.getSeconds()))
        .replace(/M/g, now.toLocaleString('en-US', { month: 'short' }))
        .replace(/F/g, now.toLocaleString('en-US', { month: 'long' }));
      return { handled: true, value: out };
    }
    case 'time':
      return { handled: true, value: Math.floor(Date.now() / 1000) };
    case 'http_response_code':
      if (args[0] !== undefined) state.statusCode = toPhpNumber(args[0]) || 200;
      return { handled: true, value: state.statusCode };
    case 'header':
      return { handled: true, value: null };
    case 'define':
      if (s0) state.constants[s0] = args[1] ?? null;
      return { handled: true, value: true };
    case 'defined':
      return { handled: true, value: s0 in state.constants };
    case 'urlencode':
      return { handled: true, value: encodeURIComponent(s0) };
    case 'urldecode':
      return { handled: true, value: decodeURIComponent(s0) };
    case 'parse_url': {
      try {
        const u = new URL(s0, 'https://preview.local');
        const component = args[1] !== undefined ? toPhpNumber(args[1]) : -1;
        if (component === 5) return { handled: true, value: u.pathname };
        return {
          handled: true,
          value: makePhpArray([
            ['scheme', u.protocol.replace(':', '')],
            ['host', u.hostname],
            ['path', u.pathname],
            ['query', u.search.replace(/^\?/, '')],
          ]),
        };
      } catch {
        return { handled: true, value: false };
      }
    }
    case 'var_dump':
    case 'print_r': {
      const dumped = JSON.stringify(phpToJsJson(args[0] ?? null), null, 2);
      if (args[1] === true) return { handled: true, value: dumped };
      state.output += dumped + '\n';
      return { handled: true, value: true };
    }
    default:
      return { handled: false, value: null };
  }
}

export function evalExpr(
  rawExpr: string,
  state: ExecState,
  scope: Record<string, PhpVal>,
  currentFile: string
): PhpVal {
  const expr = stripOuterParens(rawExpr);
  if (!expr) return null;

  if (expr === 'true' || expr === 'TRUE') return true;
  if (expr === 'false' || expr === 'FALSE') return false;
  if (expr === 'null' || expr === 'NULL') return null;
  if (/^-?\d+(\.\d+)?$/.test(expr)) return Number(expr);

  // Single-quoted string
  if (expr.startsWith("'") && expr.endsWith("'") && expr.length >= 2) {
    const inner = expr.slice(1, -1);
    if (!inner.includes("'") || /\\'/.test(inner)) {
      return inner.replace(/\\'/g, "'").replace(/\\\\/g, '\\');
    }
  }
  // Double-quoted string
  if (expr.startsWith('"') && expr.endsWith('"') && expr.length >= 2) {
    let closedEarly = false;
    for (let i = 1; i < expr.length - 1; i++) {
      if (expr[i] === '\\') {
        i++;
        continue;
      }
      if (expr[i] === '"') {
        closedEarly = true;
        break;
      }
    }
    if (!closedEarly) {
      return interpolatePhpString(expr.slice(1, -1), state, scope);
    }
  }

  // Assignment: $a = expr, $a .= expr, $a += expr, $arr[] = expr, $arr['k'] = expr
  const assignCompoundMatch = expr.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)\s*(\.=|\+=|-=)\s*([\s\S]+)$/);
  if (assignCompoundMatch) {
    const [, varName, op, rhsRaw] = assignCompoundMatch;
    const rhs = evalExpr(rhsRaw, state, scope, currentFile);
    const cur = varName in scope ? scope[varName] : (state.vars[varName] ?? null);
    const next =
      op === '.='
        ? toPhpString(cur) + toPhpString(rhs)
        : op === '+='
          ? toPhpNumber(cur) + toPhpNumber(rhs)
          : toPhpNumber(cur) - toPhpNumber(rhs);
    if (varName in scope) scope[varName] = next;
    else state.vars[varName] = next;
    return next;
  }

  const eqSplit = findTopLevelBinary(expr, ['='], true);
  if (eqSplit) {
    const lhs = expr.slice(0, eqSplit.idx).trim();
    const rhs = evalExpr(expr.slice(eqSplit.idx + 1), state, scope, currentFile);
    const simpleVar = lhs.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)$/);
    if (simpleVar) {
      const name = simpleVar[1];
      if (scope !== state.vars && name in scope) scope[name] = rhs;
      else if (scope !== state.vars) scope[name] = rhs;
      else state.vars[name] = rhs;
      return rhs;
    }
    const pushArr = lhs.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)\[\s*\]$/);
    if (pushArr) {
      const name = pushArr[1];
      const existing = name in scope ? scope[name] : state.vars[name];
      const arr = isPhpArray(existing) ? existing : makePhpArray();
      let maxNum = -1;
      for (const k of arr.entries.keys()) {
        if (typeof k === 'number' && k > maxNum) maxNum = k;
      }
      arr.entries.set(maxNum + 1, rhs);
      if (scope !== state.vars) scope[name] = arr;
      else state.vars[name] = arr;
      return rhs;
    }
    const keyArr = lhs.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)\[([^\]]+)\]$/);
    if (keyArr) {
      const [, name, rawKey] = keyArr;
      const existing = name in scope ? scope[name] : state.vars[name];
      const arr = isPhpArray(existing) ? existing : makePhpArray();
      const kVal = evalExpr(rawKey, state, scope, currentFile);
      const mapKey = typeof kVal === 'number' ? kVal : toPhpString(kVal);
      arr.entries.set(mapKey, rhs);
      if (scope !== state.vars) scope[name] = arr;
      else state.vars[name] = arr;
      return rhs;
    }
  }

  // Null coalescing ??
  const coalSplit = findTopLevelBinary(expr, ['??'], false);
  if (coalSplit) {
    const left = evalExpr(expr.slice(0, coalSplit.idx), state, scope, currentFile);
    return left !== null && left !== undefined
      ? left
      : evalExpr(expr.slice(coalSplit.idx + 2), state, scope, currentFile);
  }

  // Ternary ? :
  const qSplit = findTopLevelBinary(expr, ['?'], false);
  if (qSplit) {
    const cond = evalExpr(expr.slice(0, qSplit.idx), state, scope, currentFile);
    const rest = expr.slice(qSplit.idx + 1);
    const colonSplit = findTopLevelBinary(rest, [':'], true);
    if (colonSplit) {
      return toPhpBool(cond)
        ? evalExpr(rest.slice(0, colonSplit.idx), state, scope, currentFile)
        : evalExpr(rest.slice(colonSplit.idx + 1), state, scope, currentFile);
    }
  }

  // Logical OR / AND
  const orSplit = findTopLevelBinary(expr, ['||', 'or'], false);
  if (orSplit) {
    const left = evalExpr(expr.slice(0, orSplit.idx), state, scope, currentFile);
    if (toPhpBool(left)) return true;
    return toPhpBool(
      evalExpr(expr.slice(orSplit.idx + orSplit.op.length), state, scope, currentFile)
    );
  }
  const andSplit = findTopLevelBinary(expr, ['&&', 'and'], false);
  if (andSplit) {
    const left = evalExpr(expr.slice(0, andSplit.idx), state, scope, currentFile);
    if (!toPhpBool(left)) return false;
    return toPhpBool(
      evalExpr(expr.slice(andSplit.idx + andSplit.op.length), state, scope, currentFile)
    );
  }

  // Comparisons
  const cmpSplit = findTopLevelBinary(
    expr,
    ['===', '!==', '==', '!=', '<=', '>=', '<', '>'],
    false
  );
  if (cmpSplit) {
    const l = evalExpr(expr.slice(0, cmpSplit.idx), state, scope, currentFile);
    const r = evalExpr(expr.slice(cmpSplit.idx + cmpSplit.op.length), state, scope, currentFile);
    switch (cmpSplit.op) {
      case '===':
        return l === r;
      case '!==':
        return l !== r;
      case '==':
        return phpLooseEqual(l, r);
      case '!=':
        return !phpLooseEqual(l, r);
      case '<=':
        return toPhpNumber(l) <= toPhpNumber(r);
      case '>=':
        return toPhpNumber(l) >= toPhpNumber(r);
      case '<':
        return toPhpNumber(l) < toPhpNumber(r);
      case '>':
        return toPhpNumber(l) > toPhpNumber(r);
    }
  }

  // Concatenation & Addition/Subtraction
  const addConcatSplit = findTopLevelBinary(expr, ['.', '+', '-'], false);
  if (addConcatSplit && addConcatSplit.idx > 0) {
    const l = evalExpr(expr.slice(0, addConcatSplit.idx), state, scope, currentFile);
    const r = evalExpr(expr.slice(addConcatSplit.idx + 1), state, scope, currentFile);
    if (addConcatSplit.op === '.') return toPhpString(l) + toPhpString(r);
    if (addConcatSplit.op === '+') return toPhpNumber(l) + toPhpNumber(r);
    return toPhpNumber(l) - toPhpNumber(r);
  }

  // Multiplication / Division / Modulo
  const mulSplit = findTopLevelBinary(expr, ['*', '/', '%'], false);
  if (mulSplit) {
    const l = toPhpNumber(evalExpr(expr.slice(0, mulSplit.idx), state, scope, currentFile));
    const r = toPhpNumber(evalExpr(expr.slice(mulSplit.idx + 1), state, scope, currentFile));
    if (mulSplit.op === '*') return l * r;
    if (mulSplit.op === '/') return r === 0 ? 0 : l / r;
    return r === 0 ? 0 : l % r;
  }

  // Unary negation !
  if (expr.startsWith('!')) {
    return !toPhpBool(evalExpr(expr.slice(1), state, scope, currentFile));
  }

  // PHP Array literal [...] or array(...)
  if (
    (expr.startsWith('[') && expr.endsWith(']')) ||
    (/^array\s*\(/i.test(expr) && expr.endsWith(')'))
  ) {
    const inner = expr.startsWith('[')
      ? expr.slice(1, -1).trim()
      : expr.slice(expr.indexOf('(') + 1, -1).trim();
    const arr = makePhpArray();
    if (!inner) return arr;
    let nextSeq = 0;
    for (const itemRaw of splitTopLevel(inner, ',')) {
      const item = itemRaw.trim();
      if (!item) continue;
      const arrowSplit = findTopLevelBinary(item, ['=>'], true);
      if (arrowSplit) {
        const k = evalExpr(item.slice(0, arrowSplit.idx), state, scope, currentFile);
        const v = evalExpr(item.slice(arrowSplit.idx + 2), state, scope, currentFile);
        const keyNormalized = typeof k === 'number' ? k : toPhpString(k);
        arr.entries.set(keyNormalized, v);
      } else {
        arr.entries.set(nextSeq++, evalExpr(item, state, scope, currentFile));
      }
    }
    return arr;
  }

  // Variable & chained array indexing: $var['a']['b']
  if (expr.startsWith('$')) {
    const varMatch = expr.match(/^\$([a-zA-Z_][a-zA-Z0-9_]*)([\s\S]*)$/);
    if (varMatch) {
      const [, name, rest] = varMatch;
      let val: PhpVal = name in scope ? scope[name] : name in state.vars ? state.vars[name] : null;
      let cursor = rest.trim();
      while (cursor.startsWith('[')) {
        let depth = 0;
        let endIdx = -1;
        let inStr: string | null = null;
        for (let i = 0; i < cursor.length; i++) {
          const ch = cursor[i];
          if (inStr) {
            if (ch === '\\') {
              i++;
              continue;
            }
            if (ch === inStr) inStr = null;
          } else {
            if (ch === '"' || ch === "'") inStr = ch;
            else if (ch === '[') depth++;
            else if (ch === ']') {
              depth--;
              if (depth === 0) {
                endIdx = i;
                break;
              }
            }
          }
        }
        if (endIdx < 0) break;
        const keyExpr = cursor.slice(1, endIdx);
        const keyVal = evalExpr(keyExpr, state, scope, currentFile);
        if (isPhpArray(val)) {
          const k = typeof keyVal === 'number' ? keyVal : toPhpString(keyVal);
          val = val.entries.get(k) ?? null;
        } else if (typeof val === 'string') {
          val = val[toPhpNumber(keyVal)] ?? '';
        } else {
          val = null;
        }
        cursor = cursor.slice(endIdx + 1).trim();
      }
      if (!cursor) return val;
    }
  }

  // Function calls: fn(arg1, arg2) and special constructs empty($x), isset($x)
  const callMatch = expr.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([\s\S]*)\)$/);
  if (callMatch) {
    const [, fnName, argsRaw] = callMatch;
    const rawArgs = argsRaw.trim() ? splitTopLevel(argsRaw, ',') : [];
    const evalArgs = rawArgs.map((a) => evalExpr(a, state, scope, currentFile));

    const userFn = state.functions[fnName.toLowerCase()];
    if (userFn) {
      const localScope: Record<string, PhpVal> = {};
      userFn.params.forEach((paramName, idx) => {
        localScope[paramName] = evalArgs[idx] ?? null;
      });
      const res = executePhpStatements(userFn.body, state, localScope, currentFile);
      return isReturnSignal(res) ? res.value : null;
    }

    const builtin = callBuiltinFunction(fnName, evalArgs, state);
    if (builtin.handled) return builtin.value;
  }

  // Defined constant
  if (/^[A-Z_][A-Z0-9_]*$/.test(expr) && expr in state.constants) {
    return state.constants[expr];
  }

  return null;
}
