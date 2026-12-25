import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, Globe, Loader2, RotateCcw, Search, Send } from 'lucide-react';
import { geminiStudioService, type WebSearchApiResponse } from '../../services/geminiStudioService';
import { MarkdownBlocks } from './MarkdownBlocks';

const QUICK_SEARCHES = [
  'What are the latest breakthroughs in fusion energy in 2026?',
  'Compare current global interest rate decisions from the Fed and ECB',
  'Latest James Webb Space Telescope discoveries this year',
  'Current TypeScript and Node.js LTS release versions and key features',
];

export const WebSearchPanel: React.FC<{
  seedQuery?: string;
  seedNonce?: number;
}> = ({ seedQuery, seedNonce }) => {
  const [query, setQuery] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [history, setHistory] = useState<Array<{ query: string; response: WebSearchApiResponse }>>(
    []
  );
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runQuery = async (targetQuery: string, isFollowUp = false) => {
    const clean = targetQuery.trim();
    if (!clean) {
      setError('Enter a question to search the live web.');
      return;
    }
    setError(null);
    setIsSearching(true);
    try {
      const lastTurn = history[history.length - 1];
      const context =
        isFollowUp && lastTurn ? `Q: ${lastTurn.query}\nA: ${lastTurn.response.answer}` : undefined;
      const response = await geminiStudioService.webSearch(clean, context);
      setHistory((prev) =>
        isFollowUp ? [...prev, { query: clean, response }] : [{ query: clean, response }]
      );
      if (isFollowUp) setFollowUp('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Search grounding request failed.');
    } finally {
      setIsSearching(false);
    }
  };

  // বাংলা মন্তব্য: chat থেকে seed এলে query বসে search নিজে থেকে চলে।
  const lastSeedNonceRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (seedNonce === undefined || lastSeedNonceRef.current === seedNonce) return;
    lastSeedNonceRef.current = seedNonce;
    if (seedQuery) {
      setQuery(seedQuery);
      void runQuery(seedQuery);
    }
  }, [seedNonce]);

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 backdrop-blur-md p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Globe className="w-5 h-5 text-cyan-500" />
              <span>Live Google Search Grounding</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              Ask real-time questions grounded directly in live Google Search with transparent
              search queries and clickable cited sources.
            </p>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setHistory([]);
                setQuery('');
                setFollowUp('');
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-cyan-500 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>New Search</span>
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runQuery(query, false);
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="live-web-search-input" className="sr-only">
              Search live Google web data
            </label>
            <input
              id="live-web-search-input"
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Ask anything requiring current facts, news, releases, or live web data..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={isSearching}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl theme-btn-primary text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-50 shrink-0"
          >
            {isSearching ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Globe className="w-4 h-4" />
            )}
            <span>{isSearching ? 'Searching...' : 'Search Web'}</span>
          </button>
        </form>

        {history.length === 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            {QUICK_SEARCHES.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  setQuery(q);
                  void runQuery(q, false);
                }}
                className="text-left p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-cyan-500/50 bg-slate-50/50 dark:bg-slate-950/40 text-xs text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}
      </section>

      {isSearching && (
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 p-6 flex items-center gap-3 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="w-5 h-5 text-cyan-500 animate-spin shrink-0" />
          <span>Querying Google Search and verifying cited sources...</span>
        </div>
      )}

      {history.map((turn, idx) => (
        <article
          key={`${turn.query}-${idx}`}
          className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/85 p-5 sm:p-6 space-y-5"
        >
          <div className="space-y-2 pb-3 border-b border-slate-200/70 dark:border-slate-800">
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">{turn.query}</h3>
            {turn.response.searchQueries.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400">Searched:</span>
                {turn.response.searchQueries.map((sq) => (
                  <span
                    key={sq}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] text-slate-600 dark:text-slate-300"
                  >
                    <Search className="w-3 h-3 text-cyan-500" />
                    <span>{sq}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <MarkdownBlocks markdown={turn.response.answer} />

          {turn.response.citations.length > 0 && (
            <div className="pt-4 border-t border-slate-200/70 dark:border-slate-800 space-y-2.5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Cited Web Sources ({turn.response.citations.length})
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {turn.response.citations.map((src) => (
                  <a
                    key={src.url}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-cyan-500/60 bg-slate-50/50 dark:bg-slate-950/40 p-3 flex flex-col justify-between gap-2 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 line-clamp-2">
                        {src.title}
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    </div>
                    {src.citedText && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                        {src.citedText}
                      </p>
                    )}
                    <span className="text-[11px] font-medium text-cyan-600 dark:text-cyan-400 truncate">
                      {src.domain}
                    </span>
                  </a>
                ))}
              </div>
            </div>
          )}
        </article>
      ))}

      {history.length > 0 && !isSearching && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runQuery(followUp, true);
          }}
          className="flex items-center gap-2 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-3"
        >
          <label htmlFor="live-web-followup" className="sr-only">
            Ask a follow-up web search question
          </label>
          <input
            id="live-web-followup"
            type="text"
            value={followUp}
            onChange={(e) => setFollowUp(e.target.value)}
            placeholder="Ask a follow-up question..."
            className="flex-1 bg-transparent px-2 py-1.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!followUp.trim() || isSearching}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Ask</span>
          </button>
        </form>
      )}
    </div>
  );
};
