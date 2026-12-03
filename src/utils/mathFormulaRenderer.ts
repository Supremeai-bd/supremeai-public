/**
 * Zero-cost client-side LaTeX math formula to native W3C MathML renderer (#430 / supremeai#1313).
 *
 * Converts `$$...$$` / `\[...\]` (display math) and `$...$` / `\(...\)` (inline math) outside
 * fenced/inline code blocks into semantic `<math>` markup while leaving currency amounts (`$100`)
 * untouched.
 */

const CODE_SEGMENT_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g;

const LATEX_SYMBOLS: Record<string, string> = {
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ϵ',
  theta: 'θ',
  lambda: 'λ',
  mu: 'μ',
  pi: 'π',
  sigma: 'σ',
  tau: 'τ',
  phi: 'ϕ',
  omega: 'ω',
  Delta: 'Δ',
  Gamma: 'Γ',
  Lambda: 'Λ',
  Omega: 'Ω',
  Pi: 'Π',
  Sigma: 'Σ',
  Theta: 'Θ',
  infty: '∞',
  pm: '±',
  mp: '∓',
  times: '×',
  div: '÷',
  cdot: '⋅',
  leq: '≤',
  le: '≤',
  geq: '≥',
  ge: '≥',
  neq: '≠',
  ne: '≠',
  approx: '≈',
  equiv: '≡',
  sum: '∑',
  prod: '∏',
  int: '∫',
  partial: '∂',
  nabla: '∇',
  forall: '∀',
  exists: '∃',
  in: '∈',
  notin: '∉',
  subset: '⊂',
  subseteq: '⊆',
  cup: '∪',
  cap: '∩',
  rightarrow: '→',
  to: '→',
  leftarrow: '←',
  Rightarrow: '⇒',
  Leftarrow: '⇐',
  leftrightarrow: '↔',
};

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function readBracedGroup(
  tex: string,
  startIdx: number
): { content: string; nextIdx: number } | null {
  let i = startIdx;
  while (i < tex.length && /\s/.test(tex[i])) i += 1;
  if (i >= tex.length) return null;

  if (tex[i] !== '{') {
    if (tex[i] === '\\') {
      const cmdMatch = tex.slice(i + 1).match(/^[A-Za-z]+/);
      if (cmdMatch) {
        return { content: `\\${cmdMatch[0]}`, nextIdx: i + 1 + cmdMatch[0].length };
      }
    }
    return { content: tex[i], nextIdx: i + 1 };
  }

  let depth = 0;
  let cursor = i;
  while (cursor < tex.length) {
    if (tex[cursor] === '{') depth += 1;
    else if (tex[cursor] === '}') {
      depth -= 1;
      if (depth === 0) {
        return { content: tex.slice(i + 1, cursor), nextIdx: cursor + 1 };
      }
    }
    cursor += 1;
  }
  return { content: tex.slice(i + 1), nextIdx: tex.length };
}

export function latexToMathMlInner(tex: string): string {
  const nodes: string[] = [];
  let i = 0;

  while (i < tex.length) {
    const ch = tex[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === '{') {
      const grp = readBracedGroup(tex, i);
      if (grp) {
        nodes.push(`<mrow>${latexToMathMlInner(grp.content)}</mrow>`);
        i = grp.nextIdx;
        continue;
      }
    }

    if (ch === '\\') {
      const cmdMatch = tex.slice(i + 1).match(/^[A-Za-z]+/);
      if (cmdMatch) {
        const cmd = cmdMatch[0];
        i += 1 + cmd.length;
        if (cmd === 'frac') {
          const num = readBracedGroup(tex, i);
          const den = num ? readBracedGroup(tex, num.nextIdx) : null;
          if (num && den) {
            nodes.push(
              `<mfrac><mrow>${latexToMathMlInner(num.content)}</mrow><mrow>${latexToMathMlInner(den.content)}</mrow></mfrac>`
            );
            i = den.nextIdx;
            continue;
          }
        }
        if (cmd === 'sqrt') {
          const arg = readBracedGroup(tex, i);
          if (arg) {
            nodes.push(`<msqrt><mrow>${latexToMathMlInner(arg.content)}</mrow></msqrt>`);
            i = arg.nextIdx;
            continue;
          }
        }
        if (cmd === 'text' || cmd === 'mathrm') {
          const arg = readBracedGroup(tex, i);
          if (arg) {
            nodes.push(`<mtext>${escapeXml(arg.content)}</mtext>`);
            i = arg.nextIdx;
            continue;
          }
        }
        if (cmd in LATEX_SYMBOLS) {
          const sym = LATEX_SYMBOLS[cmd];
          const tag = /[α-ωΑ-Ωπ∞∂∇]/.test(sym) ? 'mi' : 'mo';
          nodes.push(`<${tag}>${sym}</${tag}>`);
          continue;
        }
        nodes.push(`<mi>${escapeXml(cmd)}</mi>`);
        continue;
      }
      if (i + 1 < tex.length) {
        nodes.push(`<mo>${escapeXml(tex[i + 1])}</mo>`);
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    if ((ch === '^' || ch === '_') && nodes.length > 0) {
      const base = nodes.pop()!;
      const scriptGrp = readBracedGroup(tex, i + 1);
      if (scriptGrp) {
        const tag = ch === '^' ? 'msup' : 'msub';
        nodes.push(`<${tag}>${base}<mrow>${latexToMathMlInner(scriptGrp.content)}</mrow></${tag}>`);
        i = scriptGrp.nextIdx;
        continue;
      }
      nodes.push(base);
      i += 1;
      continue;
    }

    const numMatch = tex.slice(i).match(/^\d+(?:\.\d+)?/);
    if (numMatch) {
      nodes.push(`<mn>${numMatch[0]}</mn>`);
      i += numMatch[0].length;
      continue;
    }

    if (/[A-Za-z]/.test(ch)) {
      nodes.push(`<mi>${ch}</mi>`);
      i += 1;
      continue;
    }

    nodes.push(`<mo>${escapeXml(ch)}</mo>`);
    i += 1;
  }

  return nodes.join('');
}

function renderProseMath(chunk: string): string {
  // 1. Display math: $$...$$ or \[...\]
  let out = chunk.replace(
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g,
    (_full, d1?: string, d2?: string) => {
      const expr = (d1 ?? d2 ?? '').trim();
      if (!expr) return _full;
      return `<math display="block" class="my-2 overflow-x-auto"><mrow>${latexToMathMlInner(expr)}</mrow></math>`;
    }
  );

  // 2. Explicit inline math \( ... \)
  out = out.replace(/\\\(([^\n]+?)\\\)/g, (_full, expr: string) => {
    const trimmed = expr.trim();
    if (!trimmed) return _full;
    return `<math display="inline"><mrow>${latexToMathMlInner(trimmed)}</mrow></math>`;
  });

  // 3. Single-dollar inline math `$...$` (ignores currency like `$100` followed by space/punctuation or `$10 to $20`)
  out = out.replace(
    /(?<![\\$\w])\$(?!\s)([^$\n]{1,160}?)(?<!\s)\$(?!\d)/g,
    (full, expr: string) => {
      // Pure digits/commas like `$100` (if somehow closed) are currency, not math
      if (/^\d[\d,.]*$/.test(expr)) {
        return full;
      }
      return `<math display="inline"><mrow>${latexToMathMlInner(expr)}</mrow></math>`;
    }
  );

  return out;
}

export function renderMathFormulasInMarkdown(markdown: string): string {
  if (
    !markdown ||
    (!markdown.includes('$') && !markdown.includes('\\(') && !markdown.includes('\\['))
  ) {
    return markdown;
  }

  return markdown
    .split(CODE_SEGMENT_RE)
    .map((part, idx) => (idx % 2 === 1 ? part : renderProseMath(part)))
    .join('');
}
