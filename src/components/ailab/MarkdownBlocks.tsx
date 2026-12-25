import React from 'react';
import { isSafeHttpUrl } from '../../shared/geminiStudioLogic';

interface MarkdownBlocksProps {
  markdown: string;
}

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[0.9em] font-mono text-cyan-700 dark:text-cyan-300"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
    if (linkMatch) {
      const [, label, href] = linkMatch;
      if (isSafeHttpUrl(href)) {
        return (
          <a
            key={idx}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-cyan-600 dark:text-cyan-400 underline underline-offset-2 hover:text-cyan-500"
          >
            {label}
          </a>
        );
      }
      return <span key={idx}>{label}</span>;
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

/** Safe React Markdown renderer for grounded research reports and web search answers. */
export const MarkdownBlocks: React.FC<MarkdownBlocksProps> = ({ markdown }) => {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const elements: React.ReactNode[] = [];
  let listItems: string[] = [];
  let orderedList = false;

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    const items = listItems;
    listItems = [];
    if (orderedList) {
      elements.push(
        <ol
          key={`${keyPrefix}-ol`}
          className="list-decimal pl-5 space-y-1.5 text-sm leading-relaxed"
        >
          {items.map((item, i) => (
            <li key={i}>{renderInline(item)}</li>
          ))}
        </ol>
      );
    } else {
      elements.push(
        <ul key={`${keyPrefix}-ul`} className="list-disc pl-5 space-y-1.5 text-sm leading-relaxed">
          {items.map((item, i) => (
            <li key={i}>{renderInline(item)}</li>
          ))}
        </ul>
      );
    }
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`empty-${idx}`);
      return;
    }

    const h3 = /^###\s+(.+)$/.exec(line);
    if (h3) {
      flushList(`h3-${idx}`);
      elements.push(
        <h4 key={`h3-${idx}`} className="text-sm font-semibold text-slate-900 dark:text-white pt-2">
          {renderInline(h3[1])}
        </h4>
      );
      return;
    }

    const h2 = /^##\s+(.+)$/.exec(line);
    if (h2) {
      flushList(`h2-${idx}`);
      elements.push(
        <h3
          key={`h2-${idx}`}
          className="text-base font-semibold text-slate-900 dark:text-white pt-3 border-b border-slate-200/70 dark:border-slate-800 pb-1"
        >
          {renderInline(h2[1])}
        </h3>
      );
      return;
    }

    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1) {
      flushList(`h1-${idx}`);
      elements.push(
        <h2 key={`h1-${idx}`} className="text-lg font-bold text-slate-900 dark:text-white pt-2">
          {renderInline(h1[1])}
        </h2>
      );
      return;
    }

    const ulMatch = /^[-*•]\s+(.+)$/.exec(line);
    if (ulMatch) {
      if (listItems.length > 0 && orderedList) flushList(`switch-ul-${idx}`);
      orderedList = false;
      listItems.push(ulMatch[1]);
      return;
    }

    const olMatch = /^\d+\.\s+(.+)$/.exec(line);
    if (olMatch) {
      if (listItems.length > 0 && !orderedList) flushList(`switch-ol-${idx}`);
      orderedList = true;
      listItems.push(olMatch[1]);
      return;
    }

    flushList(`p-${idx}`);
    elements.push(
      <p key={`p-${idx}`} className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
        {renderInline(line)}
      </p>
    );
  });

  flushList('end');

  return <div className="space-y-2.5">{elements}</div>;
};
