import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { tags } from '@lezer/highlight';

/**
 * বাংলা মন্তব্য (#512 code editor): আগে editor সবসময় hardcoded dark ছিল, focus outline বন্ধ (`outline: none`)
 * এবং basicSetup-এর `defaultHighlightStyle` (light-background palette) dark পটভূমিতে কম contrast দিত।
 * এখন light/dark দুই palette — সব token রং background-এর বিপরীতে ≥ 4.5:1 (test-এ যাচাই) — এবং
 * keyboard focus দৃশ্যমান ring। Editor পুনর্নির্মাণ নয়; একই CodeMirror, শুধু theme extension।
 */
export type EditorScheme = 'light' | 'dark';

export interface EditorPalette {
  background: string;
  text: string;
  gutterBackground: string;
  gutterText: string;
  gutterBorder: string;
  activeLine: string;
  selection: string;
  caret: string;
  focusRing: string;
  panelBackground: string;
  tokens: {
    keyword: string;
    string: string;
    number: string;
    comment: string;
    function: string;
    type: string;
    property: string;
    tag: string;
    attribute: string;
    atom: string;
    regexp: string;
    invalid: string;
  };
}

export const EDITOR_PALETTES: Record<EditorScheme, EditorPalette> = {
  dark: {
    background: '#0b1120',
    text: '#e2e8f0',
    gutterBackground: '#0b1120',
    gutterText: '#94a3b8',
    gutterBorder: '#1e293b',
    activeLine: 'rgba(56, 189, 248, 0.08)',
    selection: 'rgba(56, 189, 248, 0.3)',
    caret: '#67e8f9',
    focusRing: '#22d3ee',
    panelBackground: '#111827',
    tokens: {
      keyword: '#c4b5fd',
      string: '#86efac',
      number: '#fcd34d',
      comment: '#94a3b8',
      function: '#7dd3fc',
      type: '#f9a8d4',
      property: '#a5f3fc',
      tag: '#fda4af',
      attribute: '#fde68a',
      atom: '#fdba74',
      regexp: '#f0abfc',
      invalid: '#fca5a5',
    },
  },
  light: {
    background: '#ffffff',
    text: '#0f172a',
    gutterBackground: '#f8fafc',
    gutterText: '#475569',
    gutterBorder: '#e2e8f0',
    activeLine: '#f1f5f9',
    selection: '#bae6fd',
    caret: '#0369a1',
    focusRing: '#0284c7',
    panelBackground: '#f1f5f9',
    tokens: {
      keyword: '#6d28d9',
      string: '#15803d',
      number: '#b45309',
      comment: '#475569',
      function: '#0369a1',
      type: '#be185d',
      property: '#0e7490',
      tag: '#be123c',
      attribute: '#a16207',
      atom: '#c2410c',
      regexp: '#a21caf',
      invalid: '#b91c1c',
    },
  },
};

const buildTheme = (scheme: EditorScheme): Extension => {
  const p = EDITOR_PALETTES[scheme];
  return EditorView.theme(
    {
      '&': {
        height: '100%',
        backgroundColor: p.background,
        color: p.text,
        // বাংলা মন্তব্য: 12px → 13px, line-height 1.6 — দীর্ঘ কোড পড়া ও মোবাইল zoom-এ সহজ।
        fontSize: '13px',
      },
      '.cm-scroller': {
        overflow: 'auto',
        fontFamily: 'var(--font-mono, ui-monospace, monospace)',
        lineHeight: '1.6',
      },
      '.cm-content': { padding: '12px 0', caretColor: p.caret },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: p.caret },
      '.cm-gutters': {
        backgroundColor: p.gutterBackground,
        color: p.gutterText,
        borderColor: p.gutterBorder,
      },
      // বাংলা মন্তব্য: keyboard user-এর জন্য focus দৃশ্যমান (WCAG 2.4.7) — inset, তাই layout বদলায় না।
      '&.cm-focused': { outline: `2px solid ${p.focusRing}`, outlineOffset: '-2px' },
      '.cm-activeLine': { backgroundColor: p.activeLine },
      '.cm-activeLineGutter': { backgroundColor: p.activeLine, color: p.text },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection':
        { backgroundColor: p.selection },
      '.cm-panels': { backgroundColor: p.panelBackground, color: p.text },
      '.cm-placeholder': { color: p.gutterText },
    },
    { dark: scheme === 'dark' }
  );
};

const buildHighlight = (scheme: EditorScheme): Extension => {
  const c = EDITOR_PALETTES[scheme].tokens;
  return syntaxHighlighting(
    HighlightStyle.define([
      {
        tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword],
        color: c.keyword,
      },
      { tag: [tags.string, tags.special(tags.string), tags.character], color: c.string },
      { tag: [tags.number, tags.integer, tags.float], color: c.number },
      {
        tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
        color: c.comment,
        fontStyle: 'italic',
      },
      {
        tag: [
          tags.function(tags.variableName),
          tags.function(tags.propertyName),
          tags.definition(tags.function(tags.variableName)),
        ],
        color: c.function,
      },
      { tag: [tags.typeName, tags.className, tags.namespace], color: c.type },
      { tag: [tags.propertyName, tags.definition(tags.propertyName)], color: c.property },
      { tag: [tags.tagName, tags.angleBracket], color: c.tag },
      { tag: tags.attributeName, color: c.attribute },
      { tag: [tags.bool, tags.null, tags.atom, tags.self], color: c.atom },
      { tag: [tags.regexp, tags.escape], color: c.regexp },
      { tag: tags.invalid, color: c.invalid },
      { tag: tags.heading, fontWeight: '700' },
      { tag: tags.strong, fontWeight: '700' },
      { tag: tags.emphasis, fontStyle: 'italic' },
      { tag: tags.link, textDecoration: 'underline', color: c.function },
    ])
  );
  // বাংলা মন্তব্য: basicSetup-এর defaultHighlightStyle `fallback: true` — অন্য highlighter থাকলে নিষ্ক্রিয়।
};

const cache = new Map<EditorScheme, Extension>();

/** Scheme-অনুযায়ী editor theme + syntax highlight (memoized, যেন reconfigure সস্তা হয়)। */
export const workspaceEditorTheme = (scheme: EditorScheme): Extension => {
  let ext = cache.get(scheme);
  if (!ext) {
    ext = [buildTheme(scheme), buildHighlight(scheme)];
    cache.set(scheme, ext);
  }
  return ext;
};
